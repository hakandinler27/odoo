// setIcon / addIcon / getIcon: yaygın Lucide adları uygulamanın kendi ikonlarına ya da buradaki küçük sete
// eşlenir. Bilinmeyen adlar için nötr bir ikon (yuvarlak köşeli kare) çizilir. Çizimler 24x24, çizgi tabanlıdır.
import { icon as appIcon } from '../icons';

/** Lucide adı -> uygulamanın ikon adı. */
const ALIAS: Record<string, string> = {
  'file-plus': 'file-plus', 'file-plus-2': 'file-plus', 'folder-plus': 'folder-plus', calendar: 'calendar', 'calendar-days': 'calendar',
  'git-fork': 'graph', network: 'graph', 'share-2': 'graph', search: 'search', 'arrow-left': 'arrow-left', 'arrow-right': 'arrow-right',
  'chevron-right': 'chevron', sun: 'sun', moon: 'moon', plus: 'plus', x: 'x', cross: 'x', puzzle: 'puzzle', settings: 'settings', gear: 'settings',
  cog: 'settings', 'rotate-ccw': 'reset', reset: 'reset', 'undo-2': 'reset', columns: 'columns', 'columns-2': 'columns', 'arrow-left-right': 'swap',
  'app-window': 'window', vault: 'vault', 'panel-left': 'panel-left', 'panel-right': 'panel-right', 'sidebar-left': 'panel-left', 'sidebar-right': 'panel-right',
};

const PATHS: Record<string, string> = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checkmark: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  'check-square': '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12.5l3 3 5-6"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1L3.2 9.4l6.1-.8z"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  'trash-2': '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  edit: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  'file-text': '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  document: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
  'help-circle': '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17v.01"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17v.01"/>',
  'alert-triangle': '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.01"/>',
  'alert-circle': '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16v.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01"/>',
  'bullet-list': '<path d="M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01"/>',
  'list-checks': '<path d="M12 6h8M12 12h8M12 18h8M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  'refresh-cw': '<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  'rotate-cw': '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
  sync: '<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  clipboard: '<rect x="6" y="5" width="12" height="16" rx="2"/><path d="M9 5V3h6v2"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><path d="M7.5 8v.01"/>',
  tags: '<path d="M3 12V4h8l10 10-8 8z"/><path d="M7.5 8v.01"/>',
  hash: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M4 4l16 16M10 6.2A9 9 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-2.6 3.3M6.3 7.8A15 15 0 0 0 2.5 12s3.5 6 9.5 6a9 9 0 0 0 3.6-.8"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  'chevron-up': '<path d="M6 15l6-6 6 6"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
  'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
  'up-and-down-arrows': '<path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4"/>',
  'more-horizontal': '<path d="M5 12v.01M12 12v.01M19 12v.01"/>',
  'more-vertical': '<path d="M12 5v.01M12 12v.01M12 19v.01"/>',
  bookmark: '<path d="M6 4h12v17l-6-4-6 4z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  zap: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 8.5v.01M15.5 8.5v.01M12 12v.01M8.5 15.5v.01M15.5 15.5v.01"/>',
  dices: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 8.5v.01M15.5 8.5v.01M12 12v.01M8.5 15.5v.01M15.5 15.5v.01"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-4 4 3 3-2 4 3"/>',
  code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
  'code-2': '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
  terminal: '<path d="M5 7l5 5-5 5M12 18h7"/>',
  table: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M3 14.5h18M10 5v14"/>',
  'layout-dashboard': '<rect x="4" y="4" width="7" height="9" rx="1"/><rect x="13" y="4" width="7" height="5" rx="1"/><rect x="13" y="11" width="7" height="9" rx="1"/><rect x="4" y="15" width="7" height="5" rx="1"/>',
  'bar-chart': '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  'pie-chart': '<path d="M12 3v9h9A9 9 0 1 1 12 3z"/>',
  'message-square': '<path d="M4 5h16v11H9l-5 4z"/>',
  quote: '<path d="M5 17V11a4 4 0 0 1 4-4M13 17V11a4 4 0 0 1 4-4"/>',
  'quote-glyph': '<path d="M5 17V11a4 4 0 0 1 4-4M13 17V11a4 4 0 0 1 4-4"/>',
  languages: '<path d="M4 6h9M8.5 4v2c0 4-2 7-5 9M5.5 10c1 2.5 3 4 6 5M13 20l4-9 4 9M14.5 17h5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  minus: '<path d="M5 12h14"/>',
  'x-circle': '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
  'plus-circle': '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  'external-link': '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  save: '<path d="M5 4h11l4 4v12H5z"/><path d="M8 4v5h7M8 20v-6h8v6"/>',
  filter: '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
  wand: '<path d="M5 19L16 8M14 6l4 4M18 3v3M21 6h-3M7 4v2M6 5h2"/>',
  'wand-2': '<path d="M5 19L16 8M14 6l4 4M18 3v3M21 6h-3M7 4v2M6 5h2"/>',
  sparkles: '<path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6zM19 15v4M17 17h4M5 4v3M3.5 5.5h3"/>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h7M7 19h7M14 5l-4 14"/>',
  highlighter: '<path d="M9 14l5-9 5 3-5 9zM9 14l-2 4 5 1 2-2M4 20h6"/>',
  'heading-1': '<path d="M4 6v12M12 6v12M4 12h8M16 9l3-2v11"/>',
  type: '<path d="M5 6h14M12 6v13M9 19h6"/>',
  pilcrow: '<path d="M13 4v16M17 4v16M19 4H9.5a4 4 0 0 0 0 8H13"/>',
  'word-count': '<path d="M5 6h14M5 12h14M5 18h8"/>',
  layers: '<path d="M12 4l9 5-9 5-9-5zM3 14l9 5 9-5"/>',
  'git-branch': '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10c0 4-6 3-12 6"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v5h5M12 8v4l3 2"/>',
  send: '<path d="M4 4l17 8-17 8 3-8zM7 12h14"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  'lucide-fallback': '<rect x="5" y="5" width="14" height="14" rx="4"/>',
};

/** addIcon ile kaydedilen ikonlar: Obsidian bunları 0-100 koordinatlarında bekler. */
const custom = new Map<string, string>();

function make(inner: string, viewBox: string, strokeWidth: number, id: string) {
  const svg = appIcon('', 16);
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.classList.add('svg-icon', 'lucide-' + id.replace(/[^a-z0-9-]/gi, '-'));
  svg.innerHTML = inner;
  return svg;
}

const clean = (id: string) => String(id ?? '').replace(/^lucide-/, '');

/** Bilinen bir ikon mu (takma ad, yerleşik set ya da addIcon ile eklenmiş)? */
export const hasIcon = (id: string) => custom.has(id) || clean(id) in ALIAS || clean(id) in PATHS;

/** İkonu SVG öğesi olarak verir; bilinmiyorsa null (Obsidian'ın getIcon davranışı). */
export function getIcon(id: string): SVGSVGElement | null {
  if (custom.has(id)) return make(custom.get(id)!, '0 0 100 100', 0, id);
  const name = clean(id);
  if (name in ALIAS) {
    const svg = appIcon(ALIAS[name], 16);
    svg.classList.add('svg-icon', 'lucide-' + name);
    return svg;
  }
  return name in PATHS ? make(PATHS[name], '0 0 24 24', 1.8, name) : null;
}

/** Öğenin içeriğini ikonla değiştirir; bilinmeyen adlarda nötr ikon çizilir. */
export function setIcon(parent: HTMLElement, id: string) {
  if (!parent) return;
  const svg = getIcon(id) ?? make(PATHS['lucide-fallback'], '0 0 24 24', 1.8, 'fallback');
  svg.dataset.icon = String(id);
  parent.replaceChildren(svg);
}

export function addIcon(id: string, svgContent: string) {
  custom.set(String(id), String(svgContent));
}
export const removeIcon = (id: string) => void custom.delete(String(id));
export const getIconIds = () => [...new Set([...custom.keys(), ...Object.keys(ALIAS), ...Object.keys(PATHS)])];
