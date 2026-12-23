// ```görevler bloklarının durağan (salt okunur) çıktısı: yalnız dışa aktarılan notlardaki görevler, dışa aktarma
// günündeki tarihe göre süzülür. Süzme ve gruplama uygulamadakiyle aynıdır (shared/tasks.js).
import { escapeHtml as esc } from '../../shared/site.js';
import { noteName } from '../../shared/links.js';
import { L } from '../../shared/i18n.js';
import { isTasksQuery, parseTasks, parseTaskSpec, plainTaskText, runTaskSpec, taskChips } from '../../shared/tasks.js';

export function tasksHtml(source: string, texts: Map<string, string>, from: string, noteLink: (path: string, text: string) => string): string {
  if (isTasksQuery(source)) return `<pre><code>${esc(source)}</code></pre>`;
  const { spec, errors } = parseTaskSpec(source);
  if (errors.length) return `<div class="tk-error">${errors.map(esc).join('<br>')}</div>`;
  const tasks = [...texts].flatMap(([path, text]) => parseTasks(text).map((t: object) => ({ ...t, path })));
  const { groups } = runTaskSpec(spec, tasks as never, { from });
  const title = spec.title ? `<div class="tk-title">${esc(spec.title)}</div>` : '';
  if (!groups.length) return `${title}<div class="tk-empty">${L('Eşleşen görev yok.')}</div>`;
  const row = (t: (typeof groups)[number]['tasks'][number]) => {
    const chips = taskChips(t, { fixed: true }).map((c) => `<span class="${c.cls}" title="${esc(c.title)}"><span class="tc-sign">${c.sign}</span>${esc(c.text)}</span>`);
    const note = spec.group === 'note' ? '' : noteLink(t.path!, noteName(t.path!));
    return (
      `<div class="tk-row${t.done ? ' done' : ''}"><input type="checkbox" disabled${t.done ? ' checked' : ''}><div class="tk-main">` +
      `<div class="tk-text">${esc(plainTaskText(t.text))}</div><div class="tk-meta">${chips.join('')}${note}</div></div></div>`
    );
  };
  return (
    title +
    groups
      .map((g) => `<div class="tk-group">${g.label ? `<div class="tk-head">${esc(g.label)} <span class="tk-count">${g.tasks.length}</span></div>` : ''}${g.tasks.map(row).join('')}</div>`)
      .join('')
  );
}
