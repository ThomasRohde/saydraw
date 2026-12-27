// Finds what is different between two diagrams of the same type. It also makes one model that has the parts of the two, and
// each part that is new, removed or different has a `change`. The layouts draw that model as they draw each other model.
import { pattern, type Item, type Link, type Model } from './language/check.ts';
import { TYPES } from './language/grammar.ts';
import type { Change } from './scene.ts';

/** The types that the program can draw with the changes in them. For the other types it only lists the changes. */
export const COMPARED = ['architecture', 'graph', 'flowchart', 'state', 'swimlane', 'dependency', 'it-state', 'high-level', 'process', 'data-flow', 'sequence', 'er', 'db-schema', 'uml-class'];

export type Difference = { change: Change; /** The keyword of the line, or "arrow", or "order". */ kind: string; /** The name that the reader sees. */ name: string;
  /** What is different, such as `"v8" -> "v9"`. */ what: string[]; /** The line in the new text. */ line?: number; /** The line in the old text. */ oldLine?: number; /** The drawing shows this change. */ drawn: boolean; /** The difference as one sentence. */ text: string };
export type Comparison = { differences: Difference[]; /** The parts of the two diagrams. */ model: Model };

const BLOCKS = ['alt', 'else', 'opt', 'loop', 'par', 'and'], NEXT = ['else', 'and'];
/** These say what is important, not what the parts are. The drawing of two versions does not show them. */
const QUIET = ['focal', 'why'], INTERNAL = ['pair', 'why'];
const quote = (v: unknown): string => Array.isArray(v) ? v.map(quote).join(' ') : typeof v === 'string' ? `"${v.replace(/\n/g, '\\n')}"` : String(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The pairs of equal parts in two lists, in the order of the two. */
function common<A, B>(a: A[], b: B[], equal: (a: A, b: B) => boolean): [number, number][] {
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i][j] = equal(a[i], b[j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const out: [number, number][] = []; for (let i = 0, j = 0; i < a.length && j < b.length;) if (equal(a[i], b[j])) out.push([i++, j++]); else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++;
  return out;
}

/** Compares two correct diagrams of the same type. */
export function compareModels(old: Model, now: Model): Comparison {
  const T = TYPES[now.type], timed = now.type === 'sequence', containers = new Set(T.stmts.flatMap(s => s.in!).filter(Boolean)), word = (p: string) => p.split(' ')[0];
  const formOf = (x: Item) => T.stmts.find(s => word(s.p) === x.kind && s.in!.includes(x.parent?.kind ?? '')) ?? T.stmts.find(s => word(s.p) === x.kind)!;
  /** Two kinds with the same place can replace each other, such as a service and a store. */
  const place = (x: Item) => `${formOf(x).in!.join()} ${containers.has(x.kind)}`;
  const items = (m: Model) => timed ? m.items.filter(x => !BLOCKS.includes(x.kind) && x.kind !== 'note') : m.items, A = items(old), B = items(now);

  // ---- which item is which
  const pair = new Map<Item, Item>(), taken = new Set<Item>(), join = (a: Item, b: Item) => { pair.set(a, b); taken.add(b); }, free = () => A.filter(x => !pair.has(x)), open = (test: (b: Item) => boolean) => B.filter(b => !taken.has(b) && test(b));
  for (const a of A) { const b = a.id && open(b => b.id === a.id && place(b) === place(a))[0]; if (b) join(a, b); }
  // There can be only one such line, so the two are the same thing.
  for (const l of T.limits ?? []) if (l.max === 1 && l.of.length === 1) { const a = free().find(x => x.kind === l.of[0]), b = open(b => b.kind === l.of[0])[0]; if (a && b) join(a, b); }
  const inside = (a: Item, b: Item) => a.parent ? pair.get(a.parent) === b.parent : !b.parent;
  // The author gave an item a different id, but the name is the same.
  for (const a of free()) if (a.id || containers.has(a.kind)) { const list = open(b => b.kind === a.kind && b.args[0] === a.args[0] && place(b) === place(a)), b = list.find(b => inside(a, b)) ?? (list.length === 1 || !a.id ? list[0] : undefined); if (b) join(a, b); }
  // A block with a new name still has most of its lines.
  const shared = (a: Item, b: Item) => a.children.filter(c => c.id ? pair.get(c)?.parent === b : b.children.some(d => !d.id && d.kind === c.kind && same(d.args[0], c.args[0]))).length;
  for (const a of free()) if (containers.has(a.kind)) { const [best] = open(b => place(b) === place(a)).map(b => ({ b, n: shared(a, b) })).sort((p, q) => q.n - p.n); const all = best ? Math.max(a.children.length, best.b.children.length) : 0; if (best && (a.id ? best.n > 1 && best.n * 3 >= all * 2 : best.n > 0 && best.n * 2 >= all)) join(a, best.b); }

  // ---- the ids of the old text, as ids of the new one
  const ids = new Map<string, string>(), known = new Set(B.flatMap(b => b.id ?? [])); for (const a of A) if (a.id) { const b = pair.get(a); let id = b?.id ?? a.id; if (!b) while (known.has(id)) id += '~'; known.add(id); ids.set(a.id, id); }
  const idOf = (id: string) => ids.get(id) ?? id;
  type Part = { args: any[]; props: Record<string, any>; flags: Set<string> };
  const atoms = (form: string, isLink = false) => { const p = pattern(form, isLink), plain = (a: string) => a.replace('?', '').split('=')[0].split('@')[0]; return { args: p.first.map(plain).filter(a => a !== 'id'), props: new Map([...p.need, ...p.may].map(([k, v]) => [k, v.map(plain)])) }; };
  const renamed = (x: Part, form: string, isLink = false): Part => { const p = atoms(form, isLink), one = (a: string | undefined, v: any) => a === 'ref' ? v && idOf(v) : a === 'refs' ? v.map(idOf) : v;
    return { args: x.args.map((v, i) => one(p.args[i], v)), props: Object.fromEntries(Object.entries(x.props).map(([k, v]) => { const a = p.props.get(k); return [k, k === 'references' ? [idOf(v[0]), v[1]] : a?.length === 1 ? one(a[0], v) : v]; })), flags: x.flags }; };

  // A line without an id can name other items, so it needs their new ids.
  for (const a of free()) if (!a.id && !containers.has(a.kind)) { const near = open(b => b.kind === a.kind && inside(a, b)), { args } = renamed(a, formOf(a).p), b = near.find(b => same(b.args, args)) ?? near.find(b => same(b.args[0], args[0])); if (b) join(a, b); }
  for (const a of free()) if (!a.id && a.kind === 'more') { const b = open(b => b.kind === 'more' && inside(a, b))[0]; if (b) join(a, b); }

  // ---- what is different in one part
  const nameOf = (x: Item) => x.kind === 'note' && timed ? quote(x.args[1]) : typeof x.args[0] === 'string' ? `"${x.args[0]}"` : x.id ?? (x.args.filter(a => a != null).map(quote).join(' ') || (x.props.at ? `at ${[x.props.at].flat().join(' ')}` : 'without a name')), full = (x: Item) => `${nameOf(x)}${x.parent && !x.id && !containers.has(x.kind) ? ` in ${nameOf(x.parent)}` : ''}`;
  const names = new Map<string, string>(); for (const x of A) if (x.id) names.set(idOf(x.id), nameOf(x)); for (const x of B) if (x.id) names.set(x.id, nameOf(x));
  const named = (id: string) => names.get(id) ?? id;
  const turn = (a: unknown, b: unknown, key = '') => { const k = key ? `${key} ` : ''; return a === undefined || a === null ? `now has ${k}${quote(b)}` : b === undefined || b === null ? `no longer has ${k}${quote(a)}` : `${k}${quote(a)} -> ${quote(b)}`; };
  function parts(a: Part, b: Part, form: string, isLink = false): { what: string[]; quiet: string[] } {
    const what: string[] = [], quiet: string[] = [], p = atoms(form, isLink);
    for (let i = 0; i < Math.max(a.args.length, b.args.length); i++) if (!same(a.args[i], b.args[i])) what.push(p.args[i] === 'refs' ? `${a.args[i].map(named).join(' ')} -> ${b.args[i].map(named).join(' ')}` : turn(a.args[i], b.args[i]));
    for (const k of new Set([...Object.keys(a.props), ...Object.keys(b.props)])) { const v = a.props[k], w = b.props[k]; if (INTERNAL.includes(k) || same(v, w)) continue;
      if (k === 'references') { const show = (r: any) => r && `${r[0]}.${r[1]}`; what.push(turn(v && show(v), w && show(w), k).replace(/"/g, '')); } else if (p.props.get(k)?.[0] === 'ref') what.push(`${k} ${v ? named(v) : 'nothing'} -> ${w ? named(w) : 'nothing'}`); else what.push(turn(v, w, k)); }
    for (const f of new Set([...a.flags, ...b.flags])) if (a.flags.has(f) !== b.flags.has(f)) (QUIET.includes(f) ? quiet : what).push(`${b.flags.has(f) ? 'now' : 'no longer'} ${f}`);
    if (!same(a.props.why, b.props.why)) quiet.push(turn(a.props.why, b.props.why, 'the reason'));
    return { what, quiet };
  }

  const found: Difference[] = [], VERB = { added: 'added', removed: 'removed', changed: 'changed' };
  const tell = (change: Change, kind: string, name: string, what: string[], lines: { line?: number; oldLine?: number }, drawn = true) => { found.push({ change, kind, name: name.replace(/"/g, ''), what, ...lines, drawn, text: `${VERB[change]} ${kind}${name ? ' ' : ''}${name}${what.length ? `: ${what.join(', ')}` : ''}` }); };
  const LINK = T.link ?? '', linkArgs = atoms(LINK, true).args;
  const arrow = (l: Pick<Link, 'from' | 'to' | 'args'>) => `${named(l.from)} -> ${named(l.to)}${l.args.map((v, i) => v === null || v === undefined || v === '' ? '' : ` ${linkArgs[i] === 'text' ? quote(v) : v}`).join('')}`;

  // ---- one model with the parts of the two
  let line = 1; const model: Model = { type: now.type, title: now.title, about: now.about, source: now.source, items: [], links: [], hints: now.hints };
  const made = new Map<Item, Item>();
  /** The new text, with the old one before it if the two can stand in one line. */
  const both = (a: any, b: any, atom: string | undefined) => atom === 'text' && typeof a === 'string' && typeof b === 'string' && a && b && a !== b && !/\n/.test(a + b) ? `${a} \u2192 ${b}` : b;
  // The most important item of each version is not important here: the changes are.
  const calm = (f: Set<string>) => new Set([...f].filter(x => !QUIET.includes(x)));
  const plain = (p: Record<string, any>) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'why'));
  const put = (x: Item, parent: Item | null, change: Change | undefined, p: Part, id = x.id): Item => { const out: Item = { ...x, id, line: ++line, args: p.args, props: plain(p.props), flags: calm(p.flags), parent, children: [], depth: parent ? parent.depth + 1 : 0, change }; model.items.push(out); parent?.children.push(out); made.set(x, out); return out; };
  /** An item of the new text. `a` is the same item in the old text. */
  const keep = (b: Item, a: Item | undefined, parent: Item | null) => {
    if (!a) { tell('added', b.kind, full(b), [], { line: b.line }); return put(b, parent, 'added', b); }
    const form = formOf(b).p, o = renamed(a, formOf(a).p), { what, quiet } = parts(o, b, form), p = atoms(form);
    if (a.kind !== b.kind) what.unshift(`${a.kind} -> ${b.kind}`);
    if (!inside(a, b) && !timed) what.push(`moved from ${a.parent ? `${a.parent.kind} ${nameOf(a.parent)}` : 'the top level'} to ${b.parent ? `${b.parent.kind} ${nameOf(b.parent)}` : 'the top level'}`);
    const name = full({ ...b, args: [a.args[0], ...b.args.slice(1)], id: b.id }); if (what.length) tell('changed', b.kind, name, [...what, ...quiet], { line: b.line, oldLine: a.line }); else if (quiet.length) tell('changed', b.kind, name, quiet, { line: b.line, oldLine: a.line }, false);
    if (!what.length) return put(b, parent, undefined, b);
    return put(b, parent, 'changed', { args: b.args.map((v, i) => both(o.args[i], v, p.args[i])), props: { ...Object.fromEntries(Object.entries(b.props).map(([k, v]) => [k, both(o.props[k], v, p.props.get(k)?.length === 1 ? p.props.get(k)![0] : undefined)])), ...(b.props.references && !same(o.props.references, b.props.references) ? { newReference: true } : {}) }, flags: b.flags });
  };
  const drop = (a: Item, parent: Item | null) => { tell('removed', a.kind, full(a), [], { oldLine: a.line }); const p = renamed(a, formOf(a).p); return put(a, parent, 'removed', { ...p, flags: new Set([...p.flags].filter(f => f !== 'initial')) }, a.id && idOf(a.id)); };

  // A removed item goes after the item that was before it.
  const back = new Map([...pair].map(([a, b]) => [b, a])), walk = (kids: Item[], gone: Item[], parent: Item | null) => {
    const order: { b?: Item; a?: Item }[] = kids.map(b => ({ b, a: back.get(b) }));
    for (const a of gone) { const list = a.parent ? a.parent.children : A.filter(x => !x.parent); let at = 0; for (let i = list.indexOf(a) - 1; i >= 0 && !at; i--) at = order.findIndex(q => q.a === list[i]) + 1; order.splice(at, 0, { a }); }
    for (const { a, b } of order) { const own = b ? keep(b, a, parent) : drop(a!, parent), lost = b ? a?.children ?? [] : a!.children; walk(b?.children ?? [], lost.filter(x => !pair.has(x) && A.includes(x)), own); }
  };
  walk(B.filter(b => !b.parent), A.filter(a => !a.parent && !pair.has(a)), null);

  // ---- arrows
  const link = (l: Link, change: Change | undefined, p: Part, from: string, to: string, parent: Item | null) => { model.links.push({ from, to, line: ++line, args: p.args, props: plain(p.props), flags: calm(p.flags), parent, change }); };
  const mapped = (l: Link) => { const p = renamed(l, LINK, true); return { ...p, from: idOf(l.from), to: idOf(l.to), line: l.line }; };
  const keepLink = (b: Link, a: Link | undefined, parent: Item | null) => {
    if (!a) { tell('added', 'arrow', arrow(b), [], { line: b.line }); return link(b, 'added', b, b.from, b.to, parent); }
    const o = mapped(a), { what, quiet } = parts(o, b, LINK, true), p = atoms(LINK, true), lines = { line: b.line, oldLine: a.line }; if (what.length) tell('changed', 'arrow', arrow({ ...b, args: b.args.map(() => null) }), [...what, ...quiet], lines); else if (quiet.length) tell('changed', 'arrow', arrow(b), quiet, lines, false);
    if (!what.length) return link(b, undefined, b, b.from, b.to, parent);
    link(b, 'changed', { args: b.args.map((v, i) => both(o.args[i], v, p.args[i])), props: Object.fromEntries(Object.entries(b.props).map(([k, v]) => [k, both(o.props[k], v, p.props.get(k)?.[0])])), flags: b.flags }, b.from, b.to, parent);
  };
  const dropLink = (a: Link, parent: Item | null) => { const o = mapped(a); tell('removed', 'arrow', arrow(o), [], { oldLine: a.line }); link(a, 'removed', o, o.from, o.to, parent); };

  if (timed) messages(); else {
    const twin = new Map<Link, Link>(), used = new Set<Link>(); 
    for (const exact of [true, false]) for (const a of old.links) { if (twin.has(a)) continue; const o = mapped(a), b = now.links.find(b => !used.has(b) && b.from === o.from && b.to === o.to && (!exact || same(b.args, o.args) && same([...b.flags].sort(), [...o.flags].sort()))); if (b) { twin.set(a, b); used.add(b); } }
    const from = new Map([...twin].map(([a, b]) => [b, a])), order: { a?: Link; b?: Link }[] = now.links.map(b => ({ b, a: from.get(b) }));
    old.links.forEach((a, k) => { if (twin.has(a)) return; let at = 0; for (let i = k - 1; i >= 0 && !at; i--) at = order.findIndex(q => q.a === old.links[i]) + 1; order.splice(at, 0, { a }); });
    for (const { a, b } of order) if (b) keepLink(b, a, null); else dropLink(a!, null);
  }

  /** The messages, the notes and the blocks of a `sequence`. Their order is their meaning. */
  function messages(): void {
    type Unit = { line: number; link?: Link; note?: Item; cases?: Item[] };
    const units = (m: Model, parent: Item | null): Unit[] => { const list: Unit[] = [...m.links.filter(l => l.parent === parent).map(l => ({ line: l.line, link: l })), ...m.items.filter(x => x.parent === parent && x.kind === 'note').map(x => ({ line: x.line, note: x })), ...m.items.filter(x => x.parent === parent && BLOCKS.includes(x.kind)).map(x => ({ line: x.line, cases: [x] }))].sort((p, q) => p.line - q.line), out: Unit[] = [];
      for (const u of list) if (u.cases && NEXT.includes(u.cases[0].kind) && out.at(-1)?.cases) out.at(-1)!.cases!.push(u.cases[0]); else out.push(u); return out; };
    const like = (exact: boolean) => (a: Unit, b: Unit): boolean => { if (a.link && b.link) { const o = mapped(a.link); return o.from === b.link.from && o.to === b.link.to && o.flags.has('return') === b.link.flags.has('return') && (!exact || same(o.args, b.link.args)); }
      if (a.note && b.note) return same(a.note.args[0].map(idOf), b.note.args[0]) && (!exact || a.note.args[1] === b.note.args[1]); return !!a.cases && !!b.cases && a.cases[0].kind === b.cases[0].kind && (!exact || a.cases[0].args[0] === b.cases[0].args[0]); };
    const all = (list: Unit[], m: Model, parent: Item | null, change: 'added' | 'removed') => { for (const u of list) if (u.link) change === 'added' ? keepLink(u.link, undefined, parent) : dropLink(u.link, parent); else for (const x of u.note ? [u.note] : u.cases!) { const own = change === 'added' ? keep(x, undefined, parent) : drop(x, parent); all(units(m, x), m, own, change); } };
    /** Two lists with the parts that are in the two, and what is between them. */
    const zip = <U>(a: U[], b: U[], exact: (a: U, b: U) => boolean, loose: (a: U, b: U) => boolean, each: (a: U | undefined, b: U | undefined) => void) => { let i = 0, j = 0;
      for (const [p, q] of [...common(a, b, exact), [a.length, b.length]]) { const x = a.slice(i, p), y = b.slice(j, q); let k = 0, n = 0; for (const [r, s] of [...common(x, y, loose), [x.length, y.length]]) { x.slice(k, r).forEach(v => each(v, undefined)); y.slice(n, s).forEach(v => each(undefined, v)); if (r < x.length) each(x[r], y[s]); k = r + 1; n = s + 1; } if (p < a.length) each(a[p], b[q]); i = p + 1; j = q + 1; } };
    const level = (a: Unit[], b: Unit[], parent: Item | null): void => zip(a, b, like(true), like(false), (x, y) => {
      if (!x) return all([y!], now, parent, 'added'); if (!y) return all([x], old, parent, 'removed');
      if (x.link) return keepLink(y.link!, x.link, parent); if (x.note) { keep(y.note!, x.note, parent); return; }
      zip(x.cases!, y.cases!, (p, q) => p.kind === q.kind && p.args[0] === q.args[0], (p, q) => p.kind === q.kind, (p, q) => { if (!p) return all([{ line: 0, cases: [q!] }], now, parent, 'added'); if (!q) return all([{ line: 0, cases: [p] }], old, parent, 'removed'); level(units(old, p), units(now, q), keep(q, p, parent)); });
    });
    level(units(old, null), units(now, null), null);
  }

  // A removed arrow can close a loop with the new arrows. Then it does not control the positions.
  const root = new Map<string, string>(), find = (x: string): string => { const r = root.get(x); return r === undefined || r === x ? x : find(r); }; for (const h of now.hints) if (h.kind === 'rank') for (const id of h.ids) if (find(id) !== find(h.ids[0])) root.set(find(id), find(h.ids[0]));
  if (T.loop) { const ahead = (l: Link) => !l.flags.has('return') && !l.flags.has('peering') && !l.props.pair, used = model.links.filter(l => l.change !== 'removed' && ahead(l)), reaches = (a: string, b: string, seen = new Set<string>()): boolean => a === b || !seen.has(a) && (seen.add(a), used.some(l => find(l.from) === a && l.from !== l.to && reaches(find(l.to), b, seen)));
    for (const l of model.links) if (l.change === 'removed' && l.from !== l.to && ahead(l)) if (reaches(find(l.to), find(l.from))) l.props.pair = true; else used.push(l); }

  // All items of a removed block can be in a different block now. An empty block has no size, so the drawing does not have it.
  for (let again = true; again;) { again = false; for (const x of model.items) if (x.change === 'removed' && T.full?.includes(x.kind) && !x.children.length && !timed) { again = true; model.items.splice(model.items.indexOf(x), 1); x.parent?.children.splice(x.parent.children.indexOf(x), 1); const d = found.find(d => d.change === 'removed' && d.kind === x.kind && d.name === full(x).replace(/"/g, '')); if (d) d.drawn = false;
    // A removed arrow at this block has no end in the drawing.
    for (const l of model.links.filter(l => l.change === 'removed' && (l.from === x.id || l.to === x.id))) { model.links.splice(model.links.indexOf(l), 1); const e = found.find(e => e.change === 'removed' && e.kind === 'arrow' && e.drawn && e.name === arrow(l).replace(/"/g, '')); if (e) e.drawn = false; } break; } }

  // ---- the rest of the text
  const head = (kind: string, a: string | undefined, b: string | undefined) => { if ((a ?? '') !== (b ?? '')) tell('changed', kind, '', [turn(a || undefined, b || undefined)], {}, false); };
  head('title', old.title, now.title); head('about', old.about, now.about); head('source', old.source, now.source);
  for (const kind of ['main', 'rank'] as const) { const list = (m: Model, map: (id: string) => string) => m.hints.filter(h => h.kind === kind).map(h => h.ids.map(map)), show = (l: string[][], name: (id: string) => string) => l.map(ids => ids.map(name).join(kind === 'main' ? ' -> ' : ' ')).join('; ') || 'nothing', a = list(old, idOf), b = list(now, x => x);
    // Two items can have the same name. Then only the ids tell what changed.
    if (!same(a, b)) { const name = show(a, named) === show(b, named) ? (x: string) => x : named; tell('changed', kind, '', [`was ${show(a, name)}, now ${show(b, name)}`], {}, false); } }
  // The order of the lines has a meaning in most types, but not for the boxes of a graph.
  const ordered = (x: Item) => timed || T.family !== 'Boxes and arrows' || ['arc-diagram', 'loop', 'medallion', 'railroad'].includes(now.type) || ['lane', 'stage', 'phase', 'station'].includes(x.kind), told = new Set<string>();
  for (const parent of [null, ...B.filter(b => b.children.length)]) { const list = B.filter(b => b.parent === parent && ordered(b) && pair.size && back.has(b) && inside(back.get(b)!, b)).map(b => A.indexOf(back.get(b)!)); if (!list.some((v, i) => i && v < list[i - 1])) continue; const name = parent ? `in ${nameOf(parent)}` : ''; if (!told.has(name)) { told.add(name); tell('changed', 'order', name, ['the lines have a different order'], {}, false); } }
  return { differences: found, model };
}
