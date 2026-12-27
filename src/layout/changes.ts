// The signs on a drawing of two versions: + for a new part, a line for a removed part, and a dot for a different part.
// A sign says the same as the colour, for a reader who does not see the colours well.
import { overlaps, type Box, type Change, type LineMark, type Mark, type Path, type Pt } from '../scene.ts';
import { boxLook, textLength, type Style } from '../style.ts';
import { word } from '../words.ts';
import type { Drawing, LegendEntry } from './common.ts';

const WORD = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const, CHANGES = ['added', 'removed', 'changed'] as const;
const R = 8, LINE = 6, SMALL = 5;

/** A disc with a sign in it. */
export function sign(style: Style, change: Change, x: number, y: number, r = R): Mark {
  const a = r * 0.55, b = Math.max(0.8, r * 0.13), bar: Path = [['M', x - a, y - b], ['L', x + a, y - b], ['L', x + a, y + b], ['L', x - a, y + b], ['Z']], dot = r * 0.36;
  const plus: Path = [['M', x - a, y - b], ['L', x - b, y - b], ['L', x - b, y - a], ['L', x + b, y - a], ['L', x + b, y - b], ['L', x + a, y - b], ['L', x + a, y + b], ['L', x + b, y + b], ['L', x + b, y + a], ['L', x - b, y + a], ['L', x - b, y + b], ['L', x - a, y + b], ['Z']];
  const round: Path = [['M', x - dot, y], ['A', dot, dot, 0, 0, 1, x + dot, y], ['A', dot, dot, 0, 0, 1, x - dot, y], ['Z']];
  return { t: 'group', data: { name: word(style, WORD[change]), change }, marks: [{ t: 'circle', role: 'dot', at: { x, y }, r, change }, { t: 'area', role: 'clear', path: change === 'added' ? plus : change === 'removed' ? bar : round }] };
}

const flat = (marks: Mark[]): Exclude<Mark, { t: 'group' }>[] => marks.flatMap(m => m.t === 'group' ? flat(m.marks) : [m]);
const strip = (a: Pt, b: Pt): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
/** The best place for a sign on an arrow: near its middle, not at a bend, and clear of the boxes, the texts and the other arrows. */
function onLine(m: LineMark, full: Box[], others: Box[]): Pt {
  const size = m.points.slice(1).map((q, i) => Math.hypot(q.x - m.points[i].x, q.y - m.points[i].y)), all = size.reduce((s, v) => s + v, 0), edge = Math.min(all / 2, 18); let best = { cost: Infinity, at: m.points[0] };
  for (let d = edge; d <= all - edge + 0.01; d += 4) { let k = 0, left = d; while (k < size.length - 1 && left > size[k]) left -= size[k++];
    const a = m.points[k], b = m.points[k + 1], t = size[k] ? left / size[k] : 0, at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, box = { x: at.x - LINE, y: at.y - LINE, w: 2 * LINE, h: 2 * LINE };
    const cost = full.filter(o => overlaps(box, o)).length * 1000 + others.filter(o => overlaps(box, o, 1)).length * 200 + (Math.min(left, size[k] - left) < LINE + 6 ? 40 : 0) + Math.abs(d - all / 2) / all * 100; if (cost < best.cost) best = { cost, at }; }
  return { x: Math.round(best.at.x), y: Math.round(best.at.y) };
}

/** Puts the signs on the parts that have a change, and explains them in the legend. */
export function signs(d: Drawing, style: Style): Drawing {
  const marks = flat(d.marks), out: Mark[] = [], places: Box[] = [], used = new Set<Change>();
  const add = (change: Change, x: number, y: number, r = R) => { used.add(change); places.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r }); out.push(sign(style, change, x, y, r)); };
  for (const m of marks) { if (!m.change) continue;
    // A chevron is wide and has no corner on the right, so its sign is at the left.
    if (m.t === 'box' && !['header', 'tab'].includes(m.role)) { const { x, y, w, h } = m.box, shape = boxLook(style, m.role).shape; if (shape === 'diamond') add(m.change, x + w * 0.75, y + h / 4); else if (shape === 'chevron' || m.role === 'stage') add(m.change, x + 24, y); else if (m.role === 'tag') add(m.change, x + w, y, SMALL); else add(m.change, x + w - (shape === 'pill' ? h * 0.15 : 2), y + (shape === 'pill' ? h * 0.15 : 2)); }
    else if (m.t === 'area' && m.role === 'wash') { const [, x, y] = m.path[0] as ['M', number, number], bottom = m.path[2][2] as number; add(m.change, x + 9, (y + bottom) / 2, SMALL); }
    else if (m.t === 'line' && m.role === 'divider') add(m.change, m.points[0].x, m.points[0].y, LINE);
    else if (m.t === 'circle') used.add(m.change);
    // The name of a lane has no box around it. The first line of the name gets the sign.
    else if (m.t === 'text' && m.role === 'lane') { const first = marks[marks.indexOf(m) - 1]; if (first?.t === 'text' && first.role === 'lane' && first.change === m.change && Math.abs(first.at.x - m.at.x) < 1 && m.at.y - first.at.y < 24) continue; const w = textLength(style, 'lane', m.text); add(m.change, m.anchor === 'middle' ? m.at.x - w / 2 - 9 : m.at.x - 8, m.at.y - 3, SMALL); }
  }
  const full = [...marks.flatMap(m => m.t === 'text' && m.mask ? [m.mask] : m.t === 'box' && (m.name || ['table', 'header', 'activation', 'tab', 'artifact'].includes(m.role)) ? [m.box] : []), ...places], lines = marks.flatMap(m => m.t === 'line' && !['divider', 'rule', 'axis'].includes(m.role) ? [m] : []);
  for (const m of lines) { if (!m.change) continue; const at = onLine(m, full, lines.flatMap(q => q === m ? [] : q.points.slice(1).map((b, i) => strip(q.points[i], b)))); add(m.change, at.x, at.y, LINE); full.push(places.at(-1)!); }
  const legend: LegendEntry[] = CHANGES.filter(c => used.has(c)).map(c => ({ draw: (x, y) => [sign(style, c, x, y, 7)], text: word(style, WORD[c]) }));
  return { ...d, marks: [...d.marks, ...out], legend: [...legend, ...d.legend] };
}
