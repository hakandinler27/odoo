// Görev satırının editördeki işlemleri: kutuyu değiştirme (tamamlanma tarihi, tekrar), rozetler ve düzenleme penceresi.
// Satır biçimi ve tekrar kuralları shared/tasks.js içindedir.
import type { EditorView } from '@codemirror/view';
import {
  addDays,
  longDate,
  nextDate,
  parseRecurrence,
  parseTaskLine,
  PRIORITIES,
  type taskChip,
  todayStr,
  toggleTaskLine,
  updateTaskLine,
} from '../shared/tasks.js';
import { L } from '../shared/i18n.js';
import { h, openModal } from './ui';

/** Satırdaki görevi tamamlar ya da geri açar; tekrarlıysa sonraki tekrarı üst satıra ekler (tek adımda geri alınır). */
export function toggleTaskAt(view: EditorView, lineNumber: number): boolean {
  const doc = view.state.doc;
  if (lineNumber < 1 || lineNumber > doc.lines) return false;
  const line = doc.line(lineNumber);
  const task = parseTaskLine(line.text);
  const res = toggleTaskLine(line.text);
  if (!task || !res) return false;
  // Kutu ve satır sonu ayrı değişikliklerdir: aradaki metin yazılmaz, imleç yerinde kalır.
  const mark = task.prefix.length;
  const [old, next] = [line.text.slice(mark + 1), res.line.slice(mark + 1)];
  let from = 0;
  const max = Math.min(old.length, next.length);
  while (from < max && old[from] === next[from]) from++;
  let end = 0;
  while (end < max - from && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  const base = line.from + mark + 1;
  view.dispatch({
    changes: [
      ...(res.next != null ? [{ from: line.from, insert: res.next + '\n' }] : []),
      { from: line.from + mark, to: line.from + mark + 1, insert: res.line[mark] },
      ...(old !== next ? [{ from: base + from, to: base + old.length - end, insert: next.slice(from, next.length - end) }] : []),
    ],
    userEvent: 'input',
  });
  return true;
}

/** Rozet öğesi (canlı önizleme ve listeler). */
export const chipDom = (chip: ReturnType<typeof taskChip>) =>
  h('span', { className: chip.cls, title: chip.title }, h('span', { className: 'tc-sign' }, chip.sign), chip.text);

/** Önerilen kurallar arayüz dilindedir; iki dilde yazılan da okunur (shared/tasks.js: parseRecurrence). */
const RECURRENCES = [
  L('her gün'), L('hafta içi'), L('her hafta'), L('2 haftada bir'), L('her pazartesi'), L('her ay'), L('her ayın 1\'i'), L('her ayın son günü'),
  L('her yıl'), L('her hafta bitince'),
];
let seq = 0;

/** Görevin metnini, tarihlerini, önceliğini ve tekrarını düzenler. Yeni satırı, vazgeçilirse null döndürür. */
export function taskDialog(line: string, title = L('Görevi düzenle')): Promise<string | null> {
  const task = parseTaskLine(line);
  if (!task) return Promise.resolve(null);
  return new Promise((resolve) => {
    openModal(
      (close) => {
        const id = `task-dlg-${++seq}`;
        const today = todayStr();
        const text = h('input', { id: id + '-text', value: task.text, spellcheck: false, placeholder: L('Ne yapılacak?') });
        const dateInput = (key: string, value?: string) => h('input', { id: `${id}-${key}`, type: 'date', value: value ?? '', max: '9999-12-31' });
        const due = dateInput('due', task.due);
        const scheduled = dateInput('scheduled', task.scheduled);
        const reminder = h('input', { id: id + '-reminder', type: 'datetime-local', value: task.reminder?.replace(' ', 'T') ?? '', max: '9999-12-31T23:59' });
        const priority = h('select', { id: id + '-priority' }, h('option', { value: '' }, L('Yok@@öncelik')));
        for (const p of PRIORITIES) priority.append(h('option', { value: String(p.value), selected: p.value === task.priority }, `${p.sign} ${p.label}`));
        const recurrence = h('input', { id: id + '-recurrence', value: task.recurrence ?? '', spellcheck: false, placeholder: L('ör. her hafta, 2 haftada bir, every month') });
        const options = h('datalist', { id: id + '-options' }, ...RECURRENCES.map((value) => h('option', { value })));
        recurrence.setAttribute('list', options.id);
        const hint = h('div', { className: 'task-hint' });
        const error = h('div', { className: 'error' });
        error.setAttribute('role', 'alert');

        const showNext = () => {
          error.textContent = '';
          const value = recurrence.value.trim();
          const rule = value ? parseRecurrence(value) : null;
          hint.classList.toggle('bad', !!value && !rule);
          if (!value) hint.textContent = '';
          else if (!rule) hint.textContent = L('Anlaşılamadı. Örnek: her gün, hafta içi, her pazartesi, 3 günde bir, her ayın 15\'i');
          else {
            const ref = due.value || scheduled.value || reminder.value.slice(0, 10) || today;
            const next = longDate(nextDate(rule, rule.whenDone ? today : ref));
            hint.textContent = rule.whenDone ? L`Bugün tamamlanırsa sonraki: ${next}` : L`Sonraki tekrar: ${next}`;
          }
        };
        for (const el of [recurrence, due, scheduled, reminder]) el.addEventListener('input', showNext);
        text.addEventListener('input', () => (error.textContent = ''));
        showNext();

        const quick = (input: HTMLInputElement) =>
          h(
            'div',
            { className: 'task-quick' },
            ...([[L('Bugün'), today], [L('Yarın'), addDays(today, 1)], [L('+1 hafta'), addDays(today, 7)], [L('Temizle'), '']] as const).map(([label, value]) =>
              h('button', { type: 'button', onclick: () => ((input.value = value), showNext()) }, label),
            ),
          );
        const field = (label: string, input: HTMLElement, ...rest: (HTMLElement | null)[]) => {
          const lab = h('label', {}, label);
          lab.htmlFor = input.id;
          return h('div', { className: 'task-field' }, lab, h('div', {}, input, ...rest));
        };

        const form = h(
          'form',
          { className: 'modal task-dialog', noValidate: true },
          h('h4', {}, title),
          text,
          field(L('📅 Son tarih'), due, quick(due)),
          field(L('⏳ Planlanan'), scheduled, quick(scheduled)),
          field(L('⏰ Hatırlatma'), reminder, h('button', { type: 'button', className: 'task-clear', onclick: () => ((reminder.value = ''), showNext()) }, L('Temizle'))),
          field(L('Öncelik'), priority),
          field(L('🔁 Tekrar'), recurrence, options),
          hint,
          error,
          h('div', { className: 'actions' }, h('button', { type: 'button', onclick: () => (close(), resolve(null)) }, L('Vazgeç')), h('button', { type: 'submit', className: 'primary' }, L('Kaydet'))),
        );
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const rule = recurrence.value.trim();
          const problem = !text.value.trim() ? L('Görevin metni boş olamaz.') : rule && !parseRecurrence(rule) ? L('Tekrar kuralı anlaşılamadı.') : null;
          if (problem) {
            error.textContent = problem;
            return void (text.value.trim() ? recurrence : text).focus();
          }
          const next = updateTaskLine(line, {
            text: text.value,
            due: due.value || null,
            scheduled: scheduled.value || null,
            reminder: reminder.value ? reminder.value.slice(0, 16).replace('T', ' ') : null,
            priority: priority.value === '' ? null : Number(priority.value),
            recurrence: rule || null,
          });
          close();
          resolve(next);
        });
        queueMicrotask(() => (task.text ? due : text).focus());
        return form;
      },
      () => resolve(null),
    );
  });
}
