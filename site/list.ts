import type { Difference } from '../src/compare.ts';

const SIGN = { added: '+', removed: '\u2212', changed: '\u2022' };
/** The list of the changes, as HTML. The first lines come from the script that makes the page. */
export const listOf = (list: Difference[]) => list.length ? `<ul>${list.map(d => `<li><span aria-hidden="true">${SIGN[d.change]}</span>${d.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/->/g, '\u2192')}</li>`).join('')}</ul>` : 'The two texts have the same meaning.';
