// Sağ paneldeki takvim: günlük notlar (nokta) ve görevi olan günler (halka). Güne tıklayınca o günün notu açılır,
// yoksa oluşturulur. Tarih hesabı shared/daily.js içindedir.
import { dailyNotes, monthGrid, monthNames, neighborDaily } from '../shared/daily.js';
import { L } from '../shared/i18n.js';
import { addDays, longDate, plainTaskText, todayStr } from '../shared/tasks.js';
import { icon } from './icons';
import { prefs } from './settings';
import './styles/calendar.css';
import type { Snapshot, Task } from './types';
import { h } from './ui';

export interface CalendarHost {
  notes(): Snapshot['notes'];
  /** Etkin not (takvimde günü seçili gösterilir). */
  currentPath(): string | null;
  /** Günün açık görevleri. */
  tasksOn(): Map<string, Task[]>;
  /** Günün notunu açar; yoksa oluşturur. */
  openDay(date: Date, newTab: boolean): unknown;
}

const WEEKDAYS = [L('Pt@@gün'), L('Sa@@gün'), L('Ça@@gün'), L('Pe@@gün'), L('Cu@@gün'), L('Ct@@gün'), L('Pz@@gün')];
const toDate = (date: string) => new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));

export function createCalendar(section: HTMLElement, host: CalendarHost) {
  let month = todayStr().slice(0, 7);
  /** Klavyeyle gezilen gün (yalnız biri sekme durağıdır). */
  let cursor = todayStr();
  let collapsed = localStorage.getItem('calendarCollapsed') === 'true';
  let lastPath: string | null = null;
  let memo: { notes: unknown; key: string; days: Map<string, string> } | null = null;

  /** Günlük notlar: tarih -> yol. Kasa ya da ayar değişmedikçe yeniden hesaplanmaz. */
  function dailies() {
    const notes = host.notes();
    const { dailyDir, dailyFormat } = prefs();
    const key = dailyDir + '\n' + dailyFormat;
    if (memo?.notes !== notes || memo.key !== key) memo = { notes, key, days: dailyNotes(notes.map((n) => n.path), dailyDir, dailyFormat) };
    return memo.days;
  }

  const caret = h('span', { className: 'caret' });
  caret.append(icon('chevron', 12));
  const head = h('h3', { id: 'calendar-head', title: L('Gizle / göster'), tabIndex: 0 }, caret, L('Takvim'));
  head.setAttribute('role', 'button');
  const title = h('button', { className: 'cal-title', title: L('Bu aya dön'), onclick: () => show(todayStr()) });
  const nav = (name: string, label: string, step: number) => {
    const btn = h('button', { className: 'icon-btn', title: label, ariaLabel: label, onclick: () => shift(step) });
    btn.append(icon(name, 15));
    return btn;
  };
  const grid = h('table', { className: 'cal-grid' });
  grid.setAttribute('role', 'grid');
  const body = h('div', { className: 'cal-body' }, h('div', { className: 'cal-nav' }, title, nav('arrow-left', L('Önceki ay'), -1), nav('arrow-right', L('Sonraki ay'), 1)), grid);
  section.replaceChildren(head, body);

  const setCollapsed = (value: boolean) => {
    collapsed = value;
    localStorage.setItem('calendarCollapsed', String(value));
    apply();
    render();
  };
  function apply() {
    section.classList.toggle('collapsed', collapsed);
    head.setAttribute('aria-expanded', String(!collapsed));
  }
  head.onclick = () => setCollapsed(!collapsed);
  head.onkeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    setCollapsed(!collapsed);
  };
  apply();

  function shift(step: number) {
    const index = +month.slice(0, 4) * 12 + +month.slice(5, 7) - 1 + step;
    month = `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
    cursor = month === todayStr().slice(0, 7) ? todayStr() : month + '-01';
    render();
  }
  /** Günün ayını gösterir ve günü klavye imleci yapar. */
  function show(date: string, focus = false) {
    cursor = date;
    month = date.slice(0, 7);
    render();
    if (focus) grid.querySelector<HTMLElement>(`[data-date="${date}"]`)?.focus();
  }

  grid.addEventListener('click', (e) => {
    const date = (e.target as HTMLElement).closest<HTMLElement>('[data-date]')?.dataset.date;
    if (!date) return;
    cursor = date;
    void host.openDay(toDate(date), e.ctrlKey || e.metaKey);
  });
  grid.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) show(addDays(cursor, step), true);
    else if (e.key === 'PageUp' || e.key === 'PageDown') {
      shift(e.key === 'PageUp' ? -1 : 1);
      show(cursor, true);
    } else return;
    e.preventDefault();
  });

  function render() {
    if (collapsed) return;
    const today = todayStr();
    const days = dailies();
    const tasks = host.tasksOn();
    const path = host.currentPath();
    const open = [...days].find(([, p]) => p === path)?.[0] ?? null;
    const [year, mon] = [+month.slice(0, 4), +month.slice(5, 7)];
    title.textContent = `${monthNames()[mon - 1]} ${year}`;
    const numbers = prefs().weekNumbers;
    const hadFocus = grid.contains(document.activeElement);
    const cell = ({ date, day, inMonth }: { date: string; day: number; inMonth: boolean }) => {
      const list = tasks.get(date) ?? [];
      const has = days.has(date);
      const late = date < today && list.some((t) => t.due === date);
      const info = [
        longDate(date),
        L(has ? 'Günlük not var' : 'Günlük not yok; tıklayınca oluşturulur'),
        list.length ? `${L`${list.length} görev:`}\n${list.slice(0, 5).map((t) => '• ' + plainTaskText(t.text)).join('\n')}${list.length > 5 ? '\n…' : ''}` : '',
      ].filter(Boolean);
      const btn = h(
        'button',
        {
          className: 'cal-day' + (inMonth ? '' : ' other') + (date === today ? ' today' : '') + (date === open ? ' open' : '') + (has ? ' has-note' : '') + (list.length ? ' has-tasks' : '') + (late ? ' late' : ''),
          title: info.join('\n'),
          ariaLabel: [...info.slice(0, 2), ...(list.length ? [L`${list.length} görev`] : [])].join(', '),
          tabIndex: date === cursor ? 0 : -1,
          dataset: { date },
        },
        String(day),
        h('span', { className: 'cal-marks' }, has && h('i', { className: 'cal-dot' }), list.length > 0 && h('i', { className: 'cal-ring' })),
      );
      if (date === today) btn.setAttribute('aria-current', 'date');
      return h('td', {}, btn);
    };
    grid.classList.toggle('with-weeks', numbers);
    grid.replaceChildren(
      h('thead', {}, h('tr', {}, numbers && h('th', { className: 'cal-week', title: L('Hafta numarası') }, L('H@@hafta')), ...WEEKDAYS.map((d) => h('th', {}, d)))),
      h('tbody', {}, ...monthGrid(year, mon).map((w) => h('tr', {}, numbers && h('th', { className: 'cal-week', title: L`${w.week}. hafta` }, String(w.week)), ...w.days.map(cell)))),
    );
    // İmleç gösterilen ayın dışındaysa da ızgaraya klavyeyle girilebilsin.
    if (!grid.querySelector('[tabindex="0"]')) grid.querySelector<HTMLElement>('.cal-day:not(.other)')!.tabIndex = 0;
    if (hadFocus) grid.querySelector<HTMLElement>('.cal-day[tabindex="0"]')?.focus();
  }

  return {
    render,
    /** Etkin not değişti: günlük notsa takvim onun ayına geçer. */
    follow() {
      const path = host.currentPath();
      if (path !== lastPath) {
        lastPath = path;
        const day = [...dailies()].find(([, p]) => p === path)?.[0];
        if (day) return show(day);
      }
      render();
    },
    /** Takvimi açar ve klavye odağını bugüne taşır. */
    focus() {
      if (collapsed) setCollapsed(false);
      show(todayStr(), true);
      section.scrollIntoView({ block: 'nearest' });
    },
    /** Etkin günlük nota (yoksa bugüne) göre önceki / sonraki var olan günlük not. */
    neighbor(step: -1 | 1): string | null {
      const days = dailies();
      const path = host.currentPath();
      const from = [...days].find(([, p]) => p === path)?.[0] ?? todayStr();
      const date = neighborDaily(days.keys(), from, step);
      return date ? days.get(date)! : null;
    },
  };
}
