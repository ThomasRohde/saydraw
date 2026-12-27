// The GitHub Action with mode: diff. It shows in a pull request what changed in the diagrams.
//
// It reads the two versions of each file through the API of GitHub, so it works without a checkout. The texts of a pull
// request are only data: nothing from it runs. The pictures go to a branch of their own, because a comment cannot hold an SVG.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { FILES = '.', STYLE = '', SAYDRAW, TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_PATH, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, GITHUB_API_URL = 'https://api.github.com', GITHUB_SERVER_URL = 'https://github.com' } = process.env;
const BRANCH = 'saydraw-diff', MARK = '<!-- saydraw-diff -->', BOT = 'github-actions[bot]', PICTURES = 20, LINES = 60, LENGTH = 60_000;
const README = 'The Saydraw action keeps the pictures for its comments on pull requests in this branch.\nYou can delete the branch: old comments then lose their pictures.\n';

const ALONE = 'This is the new version only, because the two versions cannot be compared:';

class Stop extends Error {}
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
const wait = ms => new Promise(r => setTimeout(r, ms)), segments = p => p.split('/').map(encodeURIComponent).join('/');
/** A text from a pull request as one line, so that it cannot write a command for the runner or more Markdown. */
const line = s => String(s).replace(/[\s\u0000-\u001f\u2028\u2029]+/g, ' ').trim(), code = s => `\`${line(s).replaceAll('`', "'")}\``;

async function api(method, url, body, raw = false) {
  for (let n = 1; ; n++) {
    let r; try { r = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${url}`, { method, headers: { authorization: `Bearer ${TOKEN}`, accept: `application/vnd.github${raw ? '.raw' : ''}+json`, 'x-github-api-version': '2022-11-28', 'user-agent': 'saydraw-action' }, body: body && JSON.stringify(body) }); }
    catch (e) { if (n < 4) { await wait(1000 * n); continue; } throw e; }
    if (r.ok) return raw ? Buffer.from(await r.arrayBuffer()) : r.status === 204 ? null : r.json();
    if (r.status >= 500 && n < 4) { await wait(1000 * n); continue; }
    throw new Refused(r.status, `GitHub answered ${r.status} to ${method} ${url.split('?')[0]}: ${line(await r.text()).slice(0, 200)}`);
  }
}
async function pages(url, most = 30) { const all = []; for (let p = 1; p <= most; p++) { const list = await api('GET', `${url}?per_page=100&page=${p}`); all.push(...list); if (list.length < 100) break; } return all; }

/** Runs saydraw and gives its JSON. */
const saydraw = args => new Promise((done, fail) => execFile(process.execPath, [SAYDRAW, ...args, '--json', ...(STYLE ? ['--style', STYLE] : [])], { maxBuffer: 1 << 28 }, (e, out, err) => {
  let j; try { j = JSON.parse(out); } catch { return fail(new Error(`saydraw stopped: ${line(err || e?.message)}`)); }
  if (e?.code === 2 && /has (no diagram|.*but no diagram)/.test(j.error)) return done({ code: 0, diagrams: [] });
  if (e && ![1, 3].includes(e.code)) return fail(new Stop(line(j.error ?? 'saydraw has a fault.')));
  done({ ...j, code: e?.code ?? 0 });
}));

/** The parts of a file to show: { title, note, why, output, changes }. `old` or `now` is null if the pull request adds or removes the file. */
async function parts(old, now, markdown, dir) {
  const ext = markdown ? '.md' : '.dd', out = path.join(dir, 'out'), a = path.join(dir, `old${ext}`), b = path.join(dir, `new${ext}`);
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(a, old ?? ''); fs.writeFileSync(b, now ?? '');
  const draw = ['-o', markdown ? out : path.join(out, 'new.svg'), '--embed-fonts'];
  const errors = j => j.problems.filter(p => p.level === 'error').map(p => ({ sign: ' ', text: `line ${p.line}: ${line(p.message)}` }));
  if (markdown) {
    let j = await saydraw(['diff', a, b, ...draw]), why;
    if (j.code === 1) { why = errors(j)[0]?.text; fs.writeFileSync(a, ''); j = await saydraw(['diff', a, b, ...draw]); if (j.code === 1) return [{ note: 'The new version has errors:', list: errors(j) }]; }
    return j.diagrams.filter(d => d.change !== 'same').map(d => ({ title: d.title, why, note: why ? ALONE : { added: 'This diagram is new.', removed: 'This diagram is removed.', changed: '' }[d.change], output: d.output, changes: d.changes }));
  }
  if (!now) return [{ note: 'This diagram is removed.' }];
  let note = 'This diagram is new.', why;
  if (old) { const j = await saydraw(['diff', a, b, ...draw]); if (j.code !== 1) return j.changes.length ? [{ output: j.output, changes: j.changes }] : []; note = ALONE; why = errors(j)[0]?.text; }
  const j = await saydraw([b, ...draw]); return [j.ok ? { note, why, output: j.output } : { note: 'The new version has errors:', list: errors(j) }];
}

/** Puts the pictures of this pull request in the branch, and removes its old pictures. */
async function keep(number, pictures) {
  const own = `pr-${number}/`;
  for (let n = 1; ; n++) try {
    let head = null; try { head = (await api('GET', `git/ref/heads/${BRANCH}`)).object.sha; } catch (e) { if (e.status !== 404) throw e; }
    if (!head && !pictures.length) return;
    const base = head && (await api('GET', `git/commits/${head}`)).tree.sha, there = base ? (await api('GET', `git/trees/${base}?recursive=1`)).tree.filter(t => t.type === 'blob').map(t => t.path) : [];
    const fresh = pictures.filter(p => !there.includes(p.path)), gone = there.filter(p => p.startsWith(own) && !pictures.some(q => q.path === p));
    if (!fresh.length && !gone.length) return;
    const file = { mode: '100644', type: 'blob' }, tree = there.includes('README.md') ? [] : [{ ...file, path: 'README.md', content: README }];
    for (const p of fresh) { p.sha ??= (await api('POST', 'git/blobs', { content: fs.readFileSync(p.file).toString('base64'), encoding: 'base64' })).sha; tree.push({ ...file, path: p.path, sha: p.sha }); }
    for (const p of gone) tree.push({ ...file, path: p, sha: null });
    const next = await api('POST', 'git/trees', { ...(base && { base_tree: base }), tree }), commit = await api('POST', 'git/commits', { message: `The pictures of pull request ${number}`, tree: next.sha, parents: head ? [head] : [] });
    if (head) await api('PATCH', `git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false }); else await api('POST', 'git/refs', { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
    return;
  } catch (e) { if (n < 6 && [409, 422].includes(e.status)) await wait(500 * n + Math.random() * 1000); else throw e; } // Another run changed the branch.
}

function write(files, urls, notes) {
  let body = `${MARK}\n## Changes in the diagrams\n`, left = 0;
  for (const f of files) {
    let text = `\n### ${code(f.name)}\n`;
    for (const p of f.parts) {
      if (p.title) text += `\n**${code(p.title)}**\n`;
      if (p.note) text += `\n${p.note}${p.why ? ` ${code(p.why)}` : ''}\n`;
      const url = urls.get(p.output); if (url) text += `\n![The diagram with its changes](${url})\n`;
      const all = p.list ?? (p.changes ?? []).map(c => ({ sign: { added: '+', removed: '-', changed: '!' }[c.change], text: line(c.text) + (url && !c.drawn ? ' (not in the drawing)' : '') }));
      if (!all.length) continue;
      const list = `\n\`\`\`diff\n${all.slice(0, LINES).map(l => `${l.sign === ' ' ? '#' : l.sign} ${l.text}`).join('\n')}${all.length > LINES ? `\n# and ${all.length - LINES} more` : ''}\n\`\`\`\n`;
      text += url ? `\n<details><summary>${all.length === 1 ? '1 change' : `${all.length} changes`}</summary>\n${list}\n</details>\n` : list;
    }
    if (body.length + text.length > LENGTH) left++; else body += text;
  }
  if (!files.length) body += '\nThe diagrams in this pull request have the same meaning as before.\n';
  if (left) body += `\n${left === 1 ? '1 more file has changes, but it does' : `${left} more files have changes, but they do`} not fit in this comment.\n`;
  if (files.some(f => f.parts.some(p => urls.get(p.output)))) body += '\nGreen with + is new, red with - is removed, and yellow with a dot is different.\n';
  return body + notes.map(n => `\n${n}\n`).join('');
}

async function main() {
  const event = JSON.parse(fs.readFileSync(GITHUB_EVENT_PATH, 'utf8')), number = event.pull_request?.number;
  if (!number) throw new Stop('mode: diff works only in a pull request. Start the workflow with "on: pull_request".');
  const pull = await api('GET', `pulls/${number}`), head = pull.head.sha, base = (await api('GET', `compare/${pull.base.sha}...${head}`)).merge_base_commit.sha;
  const wanted = FILES.split('\n').map(f => f.trim().replace(/^\.\/+/, '').replace(/\/+$/, '')).filter(Boolean), kind = name => /\.dd$/i.test(name) ? 'dd' : /\.(md|markdown)$/i.test(name) ? 'md' : null;
  if (!wanted.length) throw new Stop('files is empty. Give a file or a folder.');
  const ours = name => kind(name) && wanted.some(w => w === '.' || name === w || name.startsWith(`${w}/`));
  const read = async (name, ref) => api('GET', `contents/${segments(name)}?ref=${ref}`, undefined, true), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'saydraw-diff-')), files = [];
  for (const [i, f] of (await pages(`pulls/${number}/files`)).entries()) {
    const now = f.filename, old = f.previous_filename ?? now; if (!ours(now) && !(f.previous_filename && ours(old))) continue;
    if (!kind(now)) { files.push({ name: old, parts: [{ note: 'This file is removed.' }] }); continue; }
    const texts = [['added', 'copied'].includes(f.status) || kind(old) !== kind(now) ? null : await read(old, base), f.status === 'removed' ? null : await read(now, head)];
    const list = await parts(...texts, kind(now) === 'md', path.join(temp, String(i))); if (list.length) files.push({ name: now, parts: list });
  }
  fs.appendFileSync(GITHUB_OUTPUT, `changed=${files.length > 0}\n`);
  console.log(files.length ? `Diagrams with changes: ${files.map(f => line(f.name)).join(', ')}` : 'No diagram has a different meaning.');

  const drawn = files.flatMap(f => f.parts.filter(p => p.output).map(p => ({ p, name: `${path.posix.basename(f.name).replace(/\.\w+$/, '')} ${p.title ?? ''}` }))), notes = [];
  if (drawn.length > PICTURES) notes.push(`Only the first ${PICTURES} of ${drawn.length} drawings have a picture here.`);
  const pictures = drawn.slice(0, PICTURES).map(({ p, name }) => { const hash = createHash('sha256').update(fs.readFileSync(p.output)).digest('hex').slice(0, 12); return { file: p.output, path: `pr-${number}/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'diagram'}-${hash}.svg` }; });
  const unique = [...new Map(pictures.map(p => [p.path, p])).values()], urls = new Map(pictures.map(p => [p.file, `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/raw/${BRANCH}/${p.path}`]));
  // A new commit starts a new run. An old run must not write over its result.
  if ((await api('GET', `pulls/${number}`)).head.sha !== head) { console.log('The pull request has a newer commit, so this run writes nothing.'); return; }

  const refused = e => { if (![401, 403, 404].includes(e.status)) throw e; console.log(e.message); return true; }, needs = p => `The action cannot ${p}. It needs these permissions in the workflow: \`contents: write\` and \`pull-requests: write\`. GitHub does not give them to a pull request from a fork.`;
  const summary = () => { urls.clear(); fs.appendFileSync(GITHUB_STEP_SUMMARY, write(files, urls, [...notes, needs('write a comment')])); console.log('::warning::The action cannot write a comment, so the changes are in the summary of this run. It needs contents: write and pull-requests: write.'); };
  let mine; try { mine = (await pages(`issues/${number}/comments`)).find(c => c.user?.login === BOT && c.body?.startsWith(MARK)); } catch (e) { if (refused(e)) { if (files.length) summary(); return; } }
  if (!files.length && !mine) return;
  try { await keep(number, unique); } catch (e) { if (refused(e)) { urls.clear(); if (drawn.length) notes.push(needs('save the pictures')); } }
  try { const body = write(files, urls, notes); if (!mine) await api('POST', `issues/${number}/comments`, { body }); else if (mine.body !== body) await api('PATCH', `issues/comments/${mine.id}`, { body }); }
  catch (e) { if (refused(e) && files.length) summary(); }
}

main().catch(e => { console.log(`::error::${line(e.message).replaceAll('%', '%25')}`); if (!(e instanceof Stop)) console.error(e.stack?.split('\n').slice(1).join('\n')); process.exitCode = e instanceof Stop ? 2 : 1; });
