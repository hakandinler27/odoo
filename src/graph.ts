import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import type { GraphData } from './types';

interface GNode extends SimulationNodeDatum {
  id: string;
  label: string;
  exists: boolean;
  degree: number;
}
type GLink = SimulationLinkDatum<GNode>;

/** Notları ve bağlantılarını tuval üzerinde çizer. Dönen işlev görünümü kapatır. */
export function showGraph(
  canvas: HTMLCanvasElement,
  data: GraphData,
  opts: { current: string | null; onOpen: (node: { id: string; label: string; exists: boolean }) => void },
): () => void {
  const ctx = canvas.getContext('2d')!;
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const colors = { text: color('--text'), muted: color('--muted'), accent: color('--accent'), border: color('--bg-active') };

  const nodes: GNode[] = data.nodes.map((n) => ({ ...n, degree: 0 }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links: GLink[] = data.edges.filter((e) => byId.has(e.source) && byId.has(e.target)).map((e) => ({ ...e }));
  const neighbors = new Map<string, Set<string>>();
  for (const e of data.edges) {
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ]) {
      if (!neighbors.has(a)) neighbors.set(a, new Set());
      neighbors.get(a)!.add(b);
    }
  }
  for (const n of nodes) n.degree = neighbors.get(n.id)?.size ?? 0;
  const radius = (n: GNode) => 4 + Math.min(Math.sqrt(n.degree) * 1.8, 10);

  let width = 0;
  let height = 0;
  const view = { x: 0, y: 0, k: 1 };
  let hover: GNode | null = null;

  const sim = forceSimulation(nodes)
    .force('link', forceLink<GNode, GLink>(links).id((d) => d.id).distance(70))
    .force('charge', forceManyBody().strength(-160))
    .force('x', forceX(0).strength(0.05))
    .force('y', forceY(0).strength(0.05))
    .on('tick', draw);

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

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);
    const near = hover ? neighbors.get(hover.id) : null;
    const lit = (n: GNode) => !hover || n === hover || !!near?.has(n.id);

    ctx.lineWidth = 1 / view.k;
    for (const l of links) {
      const s = l.source as GNode;
      const t = l.target as GNode;
      const on = hover && (s === hover || t === hover);
      ctx.strokeStyle = on ? colors.accent : colors.border;
      ctx.globalAlpha = hover && !on ? 0.25 : 1;
      ctx.beginPath();
      ctx.moveTo(s.x!, s.y!);
      ctx.lineTo(t.x!, t.y!);
      ctx.stroke();
    }
    for (const n of nodes) {
      ctx.globalAlpha = lit(n) ? (n.exists ? 1 : 0.5) : 0.2;
      ctx.fillStyle = n.id === opts.current || n === hover ? colors.accent : n.exists ? colors.muted : colors.border;
      ctx.beginPath();
      ctx.arc(n.x!, n.y!, radius(n), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = `${12 / view.k}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = colors.text;
    for (const n of nodes) {
      const show = hover ? lit(n) : view.k > 0.6 || n.id === opts.current;
      if (!show) continue;
      ctx.globalAlpha = n.exists ? 1 : 0.6;
      ctx.fillText(n.label, n.x!, n.y! + radius(n) + 13 / view.k);
    }
    ctx.globalAlpha = 1;
  }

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

  let drag: { node: GNode | null; x: number; y: number; moved: boolean } | null = null;

  const onDown = (e: MouseEvent) => {
    drag = { node: hit(e), x: e.clientX, y: e.clientY, moved: false };
  };
  const onMove = (e: MouseEvent) => {
    if (!drag) {
      const next = hit(e);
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
      if (!moved) opts.onOpen(node);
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

  canvas.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return () => {
    sim.stop();
    observer.disconnect();
    canvas.removeEventListener('mousedown', onDown);
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    canvas.removeEventListener('wheel', onWheel);
  };
}
