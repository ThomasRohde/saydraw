import { byText } from '../src/foreign.ts';
import { fromArrows, isProse, noFence } from './first.ts';
import { check, compare, compile, type Difference, type Problem } from '../src/index.ts';

export type Drawing = { svg: string; error?: undefined; warning?: Problem; /** The Saydraw text and the name of the other language, if the reader wrote one, such as Mermaid. With `arrows`, the reader wrote only arrows. */ text?: string; from?: string } | { svg?: undefined; error: Problem; /** The text is ordinary sentences. */ prose?: boolean };

const read = (text: string) => { const other = byText(text), full = other ? undefined : fromArrows(text); return other ? { from: other.name, ...other.read(text) } : full ? { from: 'arrows' as const, ok: true as const, text: full } : undefined; };

/** Draws a text for the page. The page loads the fonts itself and gives the drawing its size. */
export function draw(source: string, style: string, slug: string): Drawing {
  const text = noFence(source), from = read(text); if (from && !from.ok) return { error: from.errors[0], prose: isProse(text) && /[.!?](\s|$)/.test(text) };
  const r = compile(from?.text ?? text, { style, slug, webFonts: false, legend: false });
  if (!r.ok) return { error: from ? { line: 1, msg: r.errors[0].msg } : r.errors[0], prose: isProse(text) };
  return { svg: sized(r.svg), warning: from ? undefined : r.warnings[0], text: from?.text, from: from?.from };
}

/** The page gives the drawing its size. */
const sized = (svg: string) => svg.replace(/^(<svg [^>]*?) width="[\d.]+" height="[\d.]+"/, '$1');
/** Draws what is different between two texts. */
export type Changed = { svg?: string; differences: Difference[]; error?: string };
export function changes(old: string, now: string, style: string, slug: string): Changed {
  const text = noFence(now), r = compare(old, text, { style, slug, webFonts: false, legend: false }); if (r.ok) return { svg: r.drawing && sized(r.drawing.svg), differences: r.differences };
  return { differences: [], error: r.types ? `The types are different: "${r.types[0]}" in the old text and "${r.types[1]}" here. Saydraw compares two diagrams of the same type.` : r.now[0] ? `Line ${r.now[0].line}: ${r.now[0].msg}` : `The old text, line ${r.old[0].line}: ${r.old[0].msg}` };
}

/** Makes the same file as the command, with the legend and the address of the fonts. */
export function file(written: string, style: string, kind: 'svg' | 'pptx'): { name: string; data: Blob } | undefined {
  const source = noFence(written), from = read(source), text = from?.ok ? from.text : source;
  const r = compile(text, { style }), title = check(text).model?.title ?? '';
  if (!r.ok) return undefined;
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'diagram';
  return kind === 'svg' ? { name: `${name}.svg`, data: new Blob([r.svg], { type: 'image/svg+xml' }) }
    : { name: `${name}.pptx`, data: new Blob([r.pptx()], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }) };
}
