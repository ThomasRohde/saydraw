// `saydraw diff`: compares the meaning of two texts, and draws both versions in one picture.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { cases, examples } from '../scripts/drawable.ts';
import { check, compare, COMPARED, compile, STYLES, type Compared } from '../src/index.ts';
import { embedFonts } from '../src/fonts.ts';
import { page } from '../src/help.ts';
import { changed } from './changes.ts';

const root = path.join(import.meta.dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saydraw-diff-')), at = (n: string) => path.join(dir, n); after(() => fs.rmSync(dir, { recursive: true, force: true }));
const run = (args: string[], input?: string) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(root, 'src/cli.ts'), ...args], { cwd: dir, encoding: 'utf8', input });
type Good = Extract<Compared, { ok: true }>;
const good = (a: string, b: string, o = {}) => { const r = compare(a, b, o); assert.ok(r.ok, JSON.stringify(r)); return r as Good; }, texts = (a: string, b: string) => good(a, b).differences.map(d => d.text);
const signs = (r: Good, change: string) => (r.drawing!.svg.match(new RegExp(`data-change="${change}"`, 'g')) ?? []).length;
const A = 'architecture "Shop"\nabout "x"\nservice web "Web"\nservice api "API" "v1"\nservice mail "Mail"\nweb -> api "HTTPS"\napi -> mail "SEND"\n';

test('a comment, an empty line and a different order are no change', () => assert.deepEqual(texts(A, '# note\n' + A.replace('service web "Web"\nservice api "API" "v1"\n', 'service api "API" "v1"\n\nservice web "Web"\n')), []));
test('added, removed and changed parts are in the list and in the drawing', () => {
  const r = good(A, A.replace('"v1"', '"v2"').replace('service mail "Mail"', 'store db "Data"').replace('api -> mail "SEND"', 'api -> db "SQL"').replace('"HTTPS"', '"HTTP/3"'));
  assert.deepEqual(r.differences.map(d => d.text), ['changed service "API": "v1" -> "v2"', 'removed service "Mail"', 'added store "Data"', 'changed arrow "Web" -> "API": "HTTPS" -> "HTTP/3"', 'removed arrow "API" -> "Mail" "SEND"', 'added arrow "API" -> "Data" "SQL"']);
  assert.ok(r.differences.every(d => d.drawn)); const { svg } = r.drawing!; for (const w of ['v1 → v2', 'Mail', 'Data', 'Added', 'Removed', 'Changed']) assert.ok(svg.includes(w), w);
  for (const c of ['added', 'removed', 'changed']) assert.equal(signs(r, c), 3, `${c}: two parts and the legend`);
  assert.deepEqual([r.differences[0].line, r.differences[0].oldLine, r.differences[1].line, r.differences[2].oldLine], [4, 4, undefined, undefined]);
});
test('a new id with the same name is the same item, and a new name with the same id also', () => {
  assert.deepEqual(texts(A, A.replaceAll('api', 'backend')), []); assert.deepEqual(texts(A, A.replace('"Mail"', '"Post"')), ['changed service "Mail": "Mail" -> "Post"']);
});
test('a change that a drawing does not show is only in the list', () => { const r = good(A, A.replace('"Shop"', '"Web shop"').replace('"Web"', '"Web" focal')); assert.equal(r.differences.length, 2); assert.ok(r.differences.every(d => !d.drawn)); assert.equal(signs(r, 'changed'), 0); });
test('a removed arrow that closes a loop with the new arrows does not stop the drawing', () => { const r = good(A, A.replace('api -> mail', 'mail -> api')); assert.equal(signs(r, 'removed'), 2); assert.equal(signs(r, 'added'), 2); });
test('an arrow of a removed group, if its boxes are now in a different group', () => {
  const g = 'graph "G"\nabout "x"\n', r = good(g + 'group g "One"\n  box a "A"\ngroup h "Two"\n  box c "C"\nbox b "B"\ng -> b\nc -> b\n', g + 'group h "Two"\n  box c "C"\n  box a "A"\nbox b "B"\na -> b\nc -> b\n');
  assert.deepEqual(r.differences.filter(d => d.change === 'removed').map(d => [d.text, d.drawn]), [['removed group "One"', false], ['removed arrow "One" -> "B"', false]]); assert.equal(signs(r, 'added'), 2);
});
test('the order of the lines is a change if it has a meaning', () => {
  const p = 'arc-diagram "P"\nabout "x"\n', a = 'package a "A"\n', b = 'package b "B"\n', c = 'package c "C"\na -> c\nb -> c\n'; assert.deepEqual(texts(p + a + b + c, p + b + a + c), ['changed order: the lines have a different order']);
});
test('ids, not names, tell which item a line means', () => {
  const g = 'graph "G"\nabout "x"\nbox a "Same"\nbox b "Same"\nbox c "End"\na -> c\nb -> c\n'; assert.deepEqual(texts(g + 'main a -> c\n', g + 'main b -> c\n'), ['changed main: was a -> c, now b -> c']);
  const { text } = examples.find(e => check(e.text).model.type === 'raci')!; assert.deepEqual(texts(text, text.replace(/\bbuyer\b/g, 'purchasing')), []);
  for (const e of [...examples, ...cases]) { const { model, errors } = check(e.text), id = !errors.length && model.items.find(x => x.id && !/^(x|to|at|from)$/.test(x.id) && !new RegExp(`"[^"\\n]*\\b${x.id}\\b`).test(e.text))?.id; if (!id) continue;
    const t = e.text.replace(new RegExp(`(?<![\\w"-])${id}(?![\\w"-])`, 'g'), 'zz9'); if (!check(t).errors.length) assert.deepEqual(texts(e.text, t).filter(x => !x.includes('zz9')), [], e.name); }
});
test('two types, and errors on each side', () => {
  const s = 'sequence "S"\nabout "x"\nservice a "A"\nservice b "B"\na -> b "GO"\n', two = compare(A, s), bad = compare(A.replace('service web', 'servic web'), A), worse = compare(A, A + 'x -> y\n');
  assert.ok(!two.ok && two.types?.join() === 'architecture,sequence'); assert.ok(!bad.ok && bad.old[0].line === 3 && !bad.now.length); assert.ok(!worse.ok && !worse.old.length && worse.now[0].line === 8);
});
test('each type in COMPARED marks a new part, in each style, SVG and PowerPoint', () => {
  for (const type of COMPARED) { const { text } = examples.find(e => check(e.text).model.type === type)!, lines = text.trimEnd().split('\n');
    // The version before: without the last line that can go.
    let old = ''; for (let i = lines.length - 1; i > 1 && !old; i--) { const t = [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n'); if (check(t).errors.length === 0) { const r = compare(t, text); if (r.ok && r.differences.some(d => d.drawn)) old = t; } }
    assert.ok(old, type); assert.equal(good(text, text).differences.length, 0, type);
    for (const style of Object.keys(STYLES)) { const add = good(old, text, { style }), gone = good(text, old, { style }); assert.ok(signs(add, 'added') + signs(add, 'changed') > 1, `${type} ${style}`); assert.ok(signs(gone, 'removed') + signs(gone, 'changed') > 1, `${type} ${style}`); assert.ok(add.drawing!.pptx().length > 1000); }
  }
});
test('a drawing without a change is the same as before', () => { for (const type of COMPARED) { const { text } = examples.find(e => check(e.text).model.type === type)!, r = compile(text); assert.ok(r.ok); assert.doesNotMatch(r.svg, /data-change/); } });
test('random changes give a list, and a drawing without a fault', () => {
  const src = [...examples, ...cases], styles = Object.keys(STYLES); let n = 0;
  changed(41, 300).forEach(({ name, text }, i) => { const old = src[i % src.length].text; if (check(text).errors.length || check(old).errors.length) return;
    for (const [a, b] of [[old, text], [text, old]]) { const r = good(a, b, { style: styles[i % styles.length] }); for (const d of r.differences) assert.doesNotMatch(d.text, /undefined|\[object|null/, name); if (r.drawing) { n++; assert.doesNotMatch(r.drawing.svg, /NaN|undefined|Infinity/, name); } } });
  assert.ok(n > 25, `only ${n} drawings`);
});
test('the command: files, exit codes and JSON', () => {
  const B = A.replace('"v1"', '"v2"'); fs.writeFileSync(at('a.dd'), A); fs.writeFileSync(at('b.dd'), B); fs.writeFileSync(at('bad.dd'), A + 'x -> y\n');
  let r = run(['diff', 'a.dd', 'b.dd']); assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, 'b-diff.svg\n  changed service "API": "v1" -> "v2"\n'); assert.match(fs.readFileSync(at('b-diff.svg'), 'utf8'), /data-change/);
  r = run(['diff', 'a.dd', 'a.dd']); assert.equal(r.status, 2); r = run(['diff', 'a.dd']); assert.equal(r.status, 2); assert.match(r.stderr, /two files/);
  r = run(['diff', '-', 'b.dd', '--json', '-o', 'x.pptx'], A); const j = JSON.parse(r.stdout); assert.equal(j.ok, true); assert.equal(j.output, 'x.pptx'); assert.deepEqual(j.changes.map((c: { change: string; name: string; line: number }) => [c.change, c.name, c.line]), [['changed', 'API', 4]]);
  r = run(['diff', 'a.dd', 'bad.dd']); assert.equal(r.status, 1); assert.match(r.stderr, /bad\.dd:8: /);
  fs.writeFileSync(at('c.dd'), 'bar "Sales"\nabout "x"\nunit "EUR"\nbar "A" 1\nbar "B" 2\n'); fs.writeFileSync(at('d.dd'), 'bar "Sales"\nabout "x"\nunit "EUR"\nbar "A" 1\nbar "B" 3\n'); r = run(['diff', 'c.dd', 'd.dd']); assert.equal(r.status, 3); assert.match(r.stdout, /changed bar "B"/); assert.match(r.stderr, /cannot draw them/);
  r = run(['diff', 'a.dd', 'c.dd']); assert.equal(r.status, 1); assert.match(r.stderr, /same type/);
});
test('the command compares each diagram of two Markdown files, also if one has none', () => {
  const md = (t: string) => `# x\n\n\`\`\`saydraw\n${t}\`\`\`\n`; fs.writeFileSync(at('a.md'), md(A)); fs.writeFileSync(at('b.md'), md(A.replace('"v1"', '"v2"'))); fs.writeFileSync(at('none.md'), '# x\n');
  let j = JSON.parse(run(['diff', 'a.md', 'b.md', '--json', '-o', 'out']).stdout); assert.equal(j.diagrams[0].change, 'changed'); assert.ok(fs.existsSync(path.resolve(dir, j.diagrams[0].output)));
  j = JSON.parse(run(['diff', 'none.md', 'b.md', '--json', '-o', 'out']).stdout); assert.equal(j.diagrams[0].change, 'added'); j = JSON.parse(run(['diff', 'b.md', 'none.md', '--json', '-o', 'out']).stdout); assert.equal(j.diagrams[0].change, 'removed');
  fs.writeFileSync(at('none2.md'), '# y\n'); assert.equal(run(['diff', 'none.md', 'none2.md']).status, 2);
});
test('the drawing in the README is up to date, and the help names each type', () => {
  const read = (n: string) => fs.readFileSync(path.join(root, 'docs/diff', n), 'utf8'), r = good(read('payments-old.dd'), read('payments.dd'), { slug: 'payments diff' });
  assert.equal(read('payments-diff.svg').trim(), embedFonts(r.drawing!.svg).text.trim(), 'run: node src/cli.ts diff docs/diff/payments-old.dd docs/diff/payments.dd -o docs/diff/payments-diff.svg --embed-fonts');
  assert.ok(fs.readFileSync(path.join(root, 'README.md'), 'utf8').includes(read('payments-old.dd').trim())); for (const t of COMPARED) assert.ok(page('diff')!.includes(t));
});
