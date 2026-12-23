import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { buildGraph, compileGroups, DEFAULT_SETTINGS, GROUP_COLORS, groupColor, normalizeSettings } from '../shared/graph.js';
import { L } from './i18n';
import { icon } from './icons';
import './styles/graph.css';
import type { GraphData } from './types';
import { debounce, h } from './ui';

export type GraphSettings = ReturnType<typeof normalizeSettings>;
export type GraphNodeKind = 'note' | 'missing' | 'tag' | 'attachment';
export interface GraphNodeRef {
  id: string;
  label: string;
  exists: boolean;
  kind: GraphNodeKind;
}
export interface GraphOptions {
  current: string | null;
  onOpen: (node: GraphNodeRef) => void;
  /** true: kayıtlı kapsam ne olursa olsun yerel grafla açılır (kayıtlı kapsam değişmez). */
  local?: boolean;
  /** Ayarların saklanacağı yer (kasa başına). Verilmezse ayarlar yalnızca bu açılış için geçerlidir. */
  settings?: { load: () => unknown; save: (value: GraphSettings) => void };
}

interface GNode extends SimulationNodeDatum, GraphNodeRef {
  tags: string[];
  degree: number;
  /** Uyan ilk renk grubunun rengi. */
  color: string | null;
}
type GLink = SimulationLinkDatum<GNode>;
type NumberKey = 'depth' | 'nodeSize' | 'linkDistance' | 'repel' | 'labelZoom';
type ToggleKey = 'showTags' | 'showAttachments' | 'showMissing' | 'showOrphans' | 'labels';

/**
 * Notları ve bağlantılarını tuval üzerinde çizer; tuvalin kapsayıcısına bir ayar paneli ekler
 * (kapsam, filtreler, renk grupları, kuvvetler). Dönen işlev görünümü kapatır.
 */
export function showGraph(canvas: HTMLCanvasElement, data: GraphData, opts: GraphOptions): () => void {
  const host = canvas.parentElement!;
  const ctx = canvas.getContext('2d')!;
  const colors = { text: '', muted: '', accent: '', border: '', tag: '', file: '' };
  const readColors = () => {
    const css = getComputedStyle(host);
    const color = (name: string) => css.getPropertyValue(name).trim();
    Object.assign(colors, {
      text: color('--text'),
      muted: color('--muted'),
      accent: color('--accent'),
      border: color('--faint'),
      tag: color('--graph-tag'),
      file: color('--graph-file'),
    });
  };
  readColors();

  // ---------- Ayarlar ----------

  const saved = normalizeSettings(opts.settings?.load());
  const settings: GraphSettings = { ...saved, groups: saved.groups.map((g) => ({ ...g })) };
  const canLocal = opts.current != null && data.nodes.some((n) => n.id === opts.current);
  let scopeTouched = !opts.local;
  if (opts.local && canLocal) settings.scope = 'local';
  const isLocal = () => settings.scope === 'local' && canLocal;
  const save = () => opts.settings?.save({ ...settings, scope: scopeTouched ? settings.scope : saved.scope });

  // ---------- Düğümler ve benzetim ----------

  /** Bir kez görülen her düğüm burada kalır; gizlenip geri gelen düğüm eski yerinde belirir. */
  const pool = new Map<string, GNode>();
  let nodes: GNode[] = [];
  let links: GLink[] = [];
  let byId = new Map<string, GNode>();
  let edgeKeys = new Set<string>();
  let neighbors = new Map<string, Set<string>>();
  const radius = (n: GNode) => (4 + Math.min(Math.sqrt(n.degree) * 1.8, 10)) * settings.nodeSize;

  let width = 0;
  let height = 0;
  const view = { x: 0, y: 0, k: 1 };
  let hover: GNode | null = null;
  let drag: { node: GNode | null; x: number; y: number; moved: boolean } | null = null;

  const linkForce = forceLink<GNode, GLink>([])
    .id((d) => d.id)
    .distance(settings.linkDistance);
  const charge = forceManyBody<GNode>().strength(-settings.repel);
  const sim = forceSimulation<GNode>([])
    .force('link', linkForce)
    .force('charge', charge)
    .force('x', forceX(0).strength(0.05))
    .force('y', forceY(0).strength(0.05))
    .on('tick', draw);

  /**
   * Görünür düğüm/kenar kümesini ayarlardan yeniden hesaplar. Küme değişmediyse benzetime
   * dokunmaz; değiştiyse kalan düğümler yerlerini korur, yalnızca yeni gelenler yerleştirilir.
   */
  function rebuild(recenter = false) {
    const graph = buildGraph(data, { ...settings, center: isLocal() ? opts.current : null });
    const keys = new Set(graph.edges.map((e) => e.source + '\n' + e.target));
    const same =
      graph.nodes.length === nodes.length &&
      keys.size === edgeKeys.size &&
      graph.nodes.every((n) => byId.has(n.id)) &&
      [...keys].every((k) => edgeKeys.has(k));
    if (!same) {
      const first = nodes.length === 0;
      edgeKeys = keys;
      neighbors = new Map();
      const link = (a: string, b: string) => (neighbors.get(a) ?? neighbors.set(a, new Set()).get(a)!).add(b);
      for (const e of graph.edges) (link(e.source, e.target), link(e.target, e.source));
      nodes = graph.nodes.map((n) => {
        let node = pool.get(n.id);
        if (!node) pool.set(n.id, (node = { ...n, degree: 0, color: null }));
        node.degree = neighbors.get(n.id)?.size ?? 0;
        return node;
      });
      byId = new Map(nodes.map((n) => [n.id, n]));
      // Yeni düğüm, yeri belli bir komşusunun yanında doğar; böylece yerleşim sıçramaz.
      for (const n of nodes) {
        if (n.x != null) continue;
        for (const id of neighbors.get(n.id) ?? []) {
          const other = byId.get(id);
          if (other?.x == null) continue;
          n.x = other.x + (Math.random() - 0.5) * 60;
          n.y = other.y! + (Math.random() - 0.5) * 60;
          break;
        }
      }
      links = graph.edges.map((e) => ({ source: e.source, target: e.target }));
      sim.nodes(nodes);
      linkForce.links(links);
      if (hover && !byId.has(hover.id)) hover = null;
      if (drag?.node && !byId.has(drag.node.id)) drag = null;
      sim.alpha(first ? 1 : 0.5).restart();
    }
    if (recenter) centerView();
    count.textContent = L`${nodes.length} düğüm · ${links.length} bağlantı`;
    empty.hidden = nodes.length > 0;
    recolor();
  }

  /** Kapsam değişince görünümü ortalar: yerelde geçerli not, tüm kasada ağırlık merkezi ortaya gelir. */
  function centerView() {
    const center = isLocal() ? byId.get(opts.current!) : null;
    let cx = center?.x ?? 0;
    let cy = center?.y ?? 0;
    if (!center && nodes.length) {
      cx = nodes.reduce((sum, n) => sum + (n.x ?? 0), 0) / nodes.length;
      cy = nodes.reduce((sum, n) => sum + (n.y ?? 0), 0) / nodes.length;
    }
    for (const n of pool.values()) {
      if (n.x == null) continue;
      n.x -= cx;
      n.y! -= cy;
    }
    if (width) Object.assign(view, { x: width / 2, y: height / 2 });
  }

  /** Renk grupları yalnızca boyamayı değiştirir; yerleşime dokunulmaz. */
  function recolor() {
    const groups = compileGroups(settings.groups);
    for (const n of nodes) n.color = groupColor(groups, n);
    draw();
  }

  function applyForces() {
    linkForce.distance(settings.linkDistance);
    charge.strength(-settings.repel);
    sim.alpha(Math.max(sim.alpha(), 0.3)).restart();
  }

  // ---------- Çizim ----------

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const first = width === 0;
    width = rect.width;
    height = rect.height;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    if (first) Object.assign(view, { x: width / 2, y: height / 2 });
    draw();
  }

  const baseColor = (n: GNode) =>
    n.color ?? (n.kind === 'tag' ? colors.tag : n.kind === 'attachment' ? colors.file : n.exists ? colors.muted : colors.border);

  function draw() {
    if (!width) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);
    const near = hover ? neighbors.get(hover.id) : null;
    const lit = (n: GNode) => !hover || n === hover || !!near?.has(n.id);
    // Görünen alanın dışındaki düğüm ve adlar çizilmez (büyük kasalarda belirgin fark eder).
    const pad = 120 / view.k;
    const x0 = -view.x / view.k - pad;
    const x1 = (width - view.x) / view.k + pad;
    const y0 = -view.y / view.k - pad;
    const y1 = (height - view.y) / view.k + pad;
    const visible = (n: GNode) => n.x! >= x0 && n.x! <= x1 && n.y! >= y0 && n.y! <= y1;

    // Kenarlar tek yolda toplanır; üzerine gelinen düğümünkiler ayrıca vurgulanır.
    ctx.lineWidth = 1 / view.k;
    ctx.strokeStyle = colors.border;
    ctx.globalAlpha = hover ? 0.2 : 0.55;
    ctx.beginPath();
    for (const l of links) {
      const s = l.source as GNode;
      const t = l.target as GNode;
      if (s === hover || t === hover) continue;
      ctx.moveTo(s.x!, s.y!);
      ctx.lineTo(t.x!, t.y!);
    }
    ctx.stroke();
    if (hover) {
      ctx.strokeStyle = colors.accent;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (const l of links) {
        const s = l.source as GNode;
        const t = l.target as GNode;
        if (s !== hover && t !== hover) continue;
        ctx.moveTo(s.x!, s.y!);
        ctx.lineTo(t.x!, t.y!);
      }
      ctx.stroke();
    }

    for (const n of nodes) {
      if (!visible(n)) continue;
      ctx.globalAlpha = lit(n) ? (n.exists ? 1 : 0.5) : 0.2;
      ctx.fillStyle = n.id === opts.current || n === hover ? colors.accent : baseColor(n);
      ctx.beginPath();
      ctx.arc(n.x!, n.y!, radius(n), 0, Math.PI * 2);
      ctx.fill();
    }
    // Geçerli not renk grubuna girse de bulunabilsin diye halkayla işaretlenir.
    const cur = opts.current != null ? byId.get(opts.current) : null;
    if (cur?.color) {
      ctx.globalAlpha = lit(cur) ? 1 : 0.2;
      ctx.strokeStyle = cur.color;
      ctx.lineWidth = 2 / view.k;
      ctx.beginPath();
      ctx.arc(cur.x!, cur.y!, radius(cur) + 3 / view.k, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.font = `${12 / view.k}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = colors.text;
    const zoomedIn = settings.labels && view.k > settings.labelZoom;
    for (const n of nodes) {
      const show = hover ? lit(n) : zoomedIn || (settings.labels && n.id === opts.current);
      if (!show || !visible(n)) continue;
      ctx.globalAlpha = n.exists ? 1 : 0.6;
      ctx.fillText(n.label, n.x!, n.y! + radius(n) + 13 / view.k);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Ayar paneli ----------

  const count = h('span', { className: 'graph-count' });
  const empty = h('div', { className: 'graph-empty', hidden: true }, L('Bu ayarlarla gösterilecek düğüm yok.'));
  const body = h('div', { className: 'graph-panel-body' });
  const chevron = icon('chevron', 14);
  const toggle = h('button', { className: 'graph-panel-toggle', title: L('Graf ayarlarını aç / kapat') }, chevron, h('span', {}, L('Graf ayarları')));
  const panel = h('div', { className: 'graph-panel' }, h('header', {}, toggle, count), body);
  const setOpen = (open: boolean) => {
    settings.open = open;
    panel.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.onclick = () => (setOpen(!settings.open), save());

  const section = (title: string, ...children: (Node | null)[]) =>
    h('section', {}, h('h5', {}, title), ...children);

  function slider(label: string, key: NumberKey, min: number, max: number, step: number, fmt: (v: number) => string, apply: () => void) {
    const out = h('output', {}, fmt(settings[key]));
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(settings[key]) });
    input.oninput = () => {
      settings[key] = Number(input.value);
      out.textContent = fmt(settings[key]);
      apply();
      save();
    };
    return h('label', { className: 'graph-row graph-slider' }, h('span', {}, label), input, out);
  }

  function check(label: string, key: ToggleKey, apply: () => void) {
    const input = h('input', { type: 'checkbox', checked: settings[key] });
    input.onchange = () => {
      settings[key] = input.checked;
      apply();
      save();
    };
    return h('label', { className: 'graph-row graph-check' }, input, h('span', {}, label));
  }

  function scopeSection() {
    const depth = slider(L('Derinlik'), 'depth', 1, 3, 1, (v) => L`${v} adım`, () => rebuild());
    depth.classList.add('graph-depth');
    const all = h('button', { className: 'graph-scope-all' }, L('Tüm kasa'));
    const local = h('button', {
      className: 'graph-scope-local',
      disabled: !canLocal,
      title: canLocal ? L('Geçerli not ve çevresindeki bağlantılar') : L('Yerel graf için önce bir not aç'),
    }, L('Yerel'));
    const sync = () => {
      all.classList.toggle('active', !isLocal());
      local.classList.toggle('active', isLocal());
      depth.hidden = !isLocal();
    };
    const pick = (scope: GraphSettings['scope']) => () => {
      scopeTouched = true;
      const changed = settings.scope !== scope;
      settings.scope = scope;
      sync();
      if (changed) rebuild(true);
      save();
    };
    all.onclick = pick('all');
    local.onclick = pick('local');
    sync();
    return section(L('Kapsam'), h('div', { className: 'segmented graph-scope' }, all, local), depth);
  }

  function filterSection() {
    const input = h('input', {
      className: 'graph-filter',
      type: 'search',
      spellcheck: false,
      placeholder: L('Filtre: kelime, #etiket, path:klasör…'),
      title: L('kelime (not adı) · #etiket ya da tag:etiket · path:klasör · file:ad · -hariç · a OR b · /regex/'),
      value: settings.filter,
    });
    const run = debounce(() => rebuild(), 140);
    input.oninput = () => {
      settings.filter = input.value;
      run();
      save();
    };
    const hasFiles = !!data.files?.length;
    return section(
      L('Filtreler'),
      input,
      check(L('Etiketler'), 'showTags', () => rebuild()),
      hasFiles ? check(L('Ekler'), 'showAttachments', () => rebuild()) : null,
      check(L('Henüz olmayan notlar'), 'showMissing', () => rebuild()),
      check(L('Yetim notlar'), 'showOrphans', () => rebuild()),
    );
  }

  function groupSection() {
    const list = h('div', { className: 'graph-groups' });
    const recolorSoon = debounce(recolor, 120);
    let picking = -1;
    const render = () => {
      list.replaceChildren(
        ...settings.groups.flatMap((group, i) => {
          const swatch = h('button', { className: 'graph-swatch', title: L('Renk seç') });
          swatch.style.background = group.color;
          swatch.onclick = () => ((picking = picking === i ? -1 : i), render());
          const query = h('input', {
            className: 'graph-group-query',
            type: 'text',
            spellcheck: false,
            placeholder: L('tag:proje, path:klasör, kelime…'),
            value: group.query,
          });
          query.oninput = () => {
            group.query = query.value;
            recolorSoon();
            save();
          };
          const remove = h('button', { className: 'icon-btn graph-group-remove', title: L('Grubu sil') }, icon('x', 13));
          remove.onclick = () => {
            settings.groups.splice(i, 1);
            picking = -1;
            render();
            recolor();
            save();
          };
          const row = h('div', { className: 'graph-group' }, swatch, query, remove);
          if (picking !== i) return [row];
          const presets = h(
            'div',
            { className: 'graph-swatches' },
            ...GROUP_COLORS.map((color) => {
              const b = h('button', { className: 'graph-swatch' + (color === group.color ? ' sel' : ''), title: color });
              b.style.background = color;
              b.onclick = () => {
                group.color = color;
                picking = -1;
                render();
                recolor();
                save();
              };
              return b;
            }),
          );
          return [row, presets];
        }),
      );
    };
    const add = h('button', { className: 'graph-group-add' }, icon('plus', 13), h('span', {}, L('Grup ekle')));
    add.onclick = () => {
      const used = new Set(settings.groups.map((g) => g.color));
      const color = GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[settings.groups.length % GROUP_COLORS.length];
      settings.groups.push({ query: '', color });
      picking = -1;
      render();
      save();
      list.querySelector<HTMLInputElement>('.graph-group:last-of-type input')?.focus();
    };
    render();
    return section(L('Renk grupları'), list, add);
  }

  function displaySection() {
    const zoom = slider(L('Ad eşiği'), 'labelZoom', 0.1, 2, 0.05, (v) => L`%${Math.round(v * 100)}`, draw);
    zoom.title = L('Not adları bu yakınlaştırma düzeyinden sonra görünür');
    zoom.hidden = !settings.labels;
    return section(
      L('Görünüm@@graf'),
      slider(L('Düğüm boyutu'), 'nodeSize', 0.5, 2.5, 0.1, (v) => `×${v.toFixed(1)}`, draw),
      slider(L('Bağlantı uzunluğu'), 'linkDistance', 20, 250, 5, String, applyForces),
      slider(L('İtme kuvveti'), 'repel', 20, 600, 10, String, applyForces),
      check(L('Not adları'), 'labels', () => ((zoom.hidden = !settings.labels), draw())),
      zoom,
    );
  }

  function renderPanel() {
    const reset = h('button', { className: 'graph-reset' }, L('Varsayılana dön'));
    reset.onclick = () => {
      const scopeChanged = settings.scope !== DEFAULT_SETTINGS.scope;
      Object.assign(settings, normalizeSettings(null), { open: settings.open });
      scopeTouched = true;
      renderPanel();
      applyForces();
      rebuild(scopeChanged);
      save();
    };
    body.replaceChildren(scopeSection(), filterSection(), groupSection(), displaySection(), reset);
  }

  // ---------- Etkileşim ----------

  const toWorld = (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / view.k, y: (e.clientY - rect.top - view.y) / view.k };
  };
  const hit = (e: MouseEvent) => {
    const p = toWorld(e);
    let best: GNode | null = null;
    let bestD = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.x! - p.x, n.y! - p.y);
      if (d < radius(n) + 4 / view.k && d < bestD) [best, bestD] = [n, d];
    }
    return best;
  };

  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    drag = { node: hit(e), x: e.clientX, y: e.clientY, moved: false };
  };
  const onMove = (e: MouseEvent) => {
    if (!drag) {
      // Panelin ya da başka bir öğenin üzerindeyken altındaki düğüm vurgulanmaz.
      const next = e.target === canvas ? hit(e) : null;
      if (next !== hover) {
        hover = next;
        canvas.style.cursor = hover ? 'pointer' : 'grab';
        draw();
      }
      return;
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    if (drag.node) {
      const p = toWorld(e);
      drag.node.fx = p.x;
      drag.node.fy = p.y;
      sim.alphaTarget(0.3).restart();
    } else {
      view.x += dx;
      view.y += dy;
      drag.x = e.clientX;
      drag.y = e.clientY;
      draw();
    }
  };
  const onUp = () => {
    if (!drag) return;
    const { node, moved } = drag;
    drag = null;
    if (node) {
      node.fx = node.fy = null;
      sim.alphaTarget(0);
      if (!moved) opts.onOpen({ id: node.id, label: node.label, exists: node.exists, kind: node.kind });
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const k = Math.min(Math.max(view.k * Math.exp(-e.deltaY * 0.0015), 0.1), 6);
    view.x = mx - ((mx - view.x) / view.k) * k;
    view.y = my - ((my - view.y) / view.k) * k;
    view.k = k;
    draw();
  };

  setOpen(settings.open);
  renderPanel();
  host.append(empty, panel);
  canvas.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const themeObserver = new MutationObserver(() => (readColors(), draw()));
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  resize();
  rebuild();

  return () => {
    sim.stop();
    observer.disconnect();
    themeObserver.disconnect();
    panel.remove();
    empty.remove();
    canvas.style.cursor = '';
    canvas.removeEventListener('mousedown', onDown);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    canvas.removeEventListener('wheel', onWheel);
  };
}
