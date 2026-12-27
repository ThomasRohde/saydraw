// The GitHub Action with mode: diff, with a small copy of the API of GitHub that keeps one pull request in memory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saydraw-action-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
type File = { filename: string; status: string; previous_filename?: string };
type Hub = { old: Record<string, string>; now: Record<string, string>; files: File[]; blobs: Map<string, string>; trees: Map<string, Record<string, string>>; commits: Map<string, { tree: string; parents: string[] }>; branch: string | null; comments: { id: number; user: { login: string }; body: string }[]; refuse: RegExp | null; conflicts: number; heads: string[]; calls: string[] };
const hub = (old: Hub['old'], now: Hub['now'], more: Partial<Hub> = {}): Hub => ({ old, now, files: [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(f => old[f] !== now[f]).map(filename => ({ filename, status: !(filename in old) ? 'added' : filename in now ? 'modified' : 'removed' })), blobs: new Map(), trees: new Map(), commits: new Map(), branch: null, comments: [], refuse: null, conflicts: 0, heads: ['HEAD'], calls: [], ...more });
const id = (x: unknown) => createHash('sha1').update(JSON.stringify(x)).digest('hex');

function answer(h: Hub, method: string, url: URL, body: any): [number, unknown] {
  const p = decodeURIComponent(url.pathname).replace('/repos/o/r/', ''), call = `${method} ${p}`; h.calls.push(call);
  if (h.refuse?.test(call)) return [403, { message: 'Resource not accessible by integration' }];
  if (p === 'pulls/7') return [200, { base: { sha: 'BASE' }, head: { sha: h.heads.length > 1 ? h.heads.shift() : h.heads[0] } }];
  if (p === 'compare/BASE...HEAD') return [200, { merge_base_commit: { sha: 'MERGE' } }];
  if (p === 'pulls/7/files') return [200, url.searchParams.get('page') === '1' ? h.files : []];
  if (p.startsWith('contents/')) { const text = { MERGE: h.old, HEAD: h.now }[url.searchParams.get('ref')!]![p.slice(9)]; return text === undefined ? [404, {}] : [200, text]; }
  if (p === 'issues/7/comments') { if (method === 'GET') return [200, h.comments]; h.comments.push({ id: h.comments.length + 1, user: { login: 'github-actions[bot]' }, body: body.body }); return [201, {}]; }
  if (p.startsWith('issues/comments/')) { h.comments.find(c => c.id === +p.slice(16))!.body = body.body; return [200, {}]; }
  if (p === 'git/ref/heads/saydraw-diff') return h.branch ? [200, { object: { sha: h.branch } }] : [404, {}];
  if (p === 'git/blobs') { const sha = id(body); h.blobs.set(sha, Buffer.from(body.content, 'base64').toString()); return [201, { sha }]; }
  if (p === 'git/trees') { const tree = { ...(body.base_tree ? h.trees.get(body.base_tree) : {}) }; for (const t of body.tree) if (t.sha === null) delete tree[t.path]; else tree[t.path] = t.sha ?? t.content; const sha = id(tree); h.trees.set(sha, tree); return [201, { sha }]; }
  if (p.startsWith('git/trees/')) return [200, { tree: Object.keys(h.trees.get(p.slice(10))!).map(path => ({ path, type: 'blob' })) }];
  if (p === 'git/commits') { const sha = id([body, h.commits.size]); h.commits.set(sha, body); return [201, { sha }]; }
  if (p.startsWith('git/commits/')) return [200, { tree: { sha: h.commits.get(p.slice(12))!.tree } }];
  if (p === 'git/refs' || p === 'git/refs/heads/saydraw-diff') { if (h.conflicts-- > 0) return [422, { message: 'Update is not a fast forward' }]; assert.equal(body.force ?? false, false); assert.deepEqual(h.commits.get(body.sha)!.parents, h.branch ? [h.branch] : []); h.branch = body.sha; return [200, {}]; }
  return [500, { message: `unknown: ${call}` }];
}
const pictures = (h: Hub) => h.branch ? Object.keys(h.trees.get(h.commits.get(h.branch)!.tree)!).filter(p => p !== 'README.md') : [];
let runs = 0;
async function run(h: Hub, env: Record<string, string> = {}, event: unknown = { pull_request: { number: 7 } }) {
  const server = http.createServer((q, s) => { let text = ''; q.on('data', d => text += d); q.on('end', () => { const [status, body] = answer(h, q.method!, new URL(q.url!, 'http://x'), text ? JSON.parse(text) : undefined); s.writeHead(status); s.end(typeof body === 'string' ? body : JSON.stringify(body)); }); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const at = path.join(dir, String(++runs)); fs.mkdirSync(at); fs.writeFileSync(path.join(at, 'event'), JSON.stringify(event)); fs.writeFileSync(path.join(at, 'summary'), ''); fs.writeFileSync(path.join(at, 'output'), '');
  const child = spawn(process.execPath, [path.join(root, 'scripts/pull-request.mjs')], { cwd: at, env: { ...process.env, NO_PROXY: '127.0.0.1', NODE_NO_WARNINGS: '1', FILES: 'docs', STYLE: '', TOKEN: 't', SAYDRAW: path.join(root, 'src/cli.ts'), GITHUB_API_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`, GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', GITHUB_EVENT_PATH: path.join(at, 'event'), GITHUB_OUTPUT: path.join(at, 'output'), GITHUB_STEP_SUMMARY: path.join(at, 'summary'), ...env } });
  let out = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d); const status = await new Promise(r => child.on('close', r)); server.close();
  return { status, out, summary: fs.readFileSync(path.join(at, 'summary'), 'utf8'), changed: /changed=(\w+)/.exec(fs.readFileSync(path.join(at, 'output'), 'utf8'))?.[1] };
}

const A = 'architecture "Shop"\nabout "x"\nservice web "Web"\nservice api "API" "v1"\nweb -> api "HTTPS"\n', B = A.replace('"v1"', '"v2"').replace('web -> api', 'store db "Data"\nweb -> api') + 'api -> db "SQL"\n';
const md = (...t: string[]) => `# Page\n\n${t.map(x => `\`\`\`saydraw\n${x}\`\`\`\n`).join('\ntext\n\n')}`;

test('a pull request gets one comment with a picture and a list of the changes', async () => {
  const h = hub({ 'docs/shop.dd': A, 'docs/same.dd': A, 'other/x.dd': A, 'docs/a.txt': 'x' }, { 'docs/shop.dd': B, 'docs/same.dd': `# a comment\n${A}`, 'other/x.dd': B, 'docs/a.txt': 'y' });
  let r = await run(h); assert.equal(r.status, 0, r.out); assert.equal(r.changed, 'true'); assert.equal(h.comments.length, 1);
  const { body } = h.comments[0], [file] = pictures(h); assert.match(file, /^pr-7\/shop-[0-9a-f]{12}\.svg$/); assert.ok(body.includes(`https://github.com/o/r/raw/saydraw-diff/${file}`));
  assert.match(body, /### `docs\/shop\.dd`/); assert.match(body, /\n! changed service "API": "v1" -> "v2"\n\+ added store "Data"\n/); assert.doesNotMatch(body, /same\.dd|other|a\.txt/);
  assert.match([...h.blobs.values()][0], /<svg[^]*@font-face[^]*Added/);
  // The next run changes the same comment, and removes the old picture. A second run with no difference writes nothing.
  h.now['docs/shop.dd'] = B.replace('"v2"', '"v3"'); r = await run(h); assert.equal(r.status, 0, r.out); assert.equal(h.comments.length, 1); assert.match(h.comments[0].body, /"v1" -> "v3"/); assert.equal(pictures(h).length, 1); assert.notEqual(pictures(h)[0], file);
  h.calls = []; await run(h); assert.deepEqual(h.calls.filter(c => !c.startsWith('GET')), []);
  h.now['docs/shop.dd'] = A; r = await run(h); assert.equal(r.changed, 'false'); assert.match(h.comments[0].body, /same meaning as before/); assert.deepEqual(pictures(h), []);
});
test('without a change there is no comment and no branch', async () => { const h = hub({ 'docs/a.md': 'x' }, { 'docs/a.md': 'y' }), r = await run(h); assert.equal(r.status, 0, r.out); assert.equal(r.changed, 'false'); assert.equal(h.comments.length, 0); assert.equal(h.branch, null); });
test('new, removed and renamed files, and files with errors', async () => {
  const bad = A.replace('service web', 'servce web'), h = hub({ 'docs/gone.dd': A, 'docs/fixed.dd': bad, 'docs/broken.dd': A, 'docs/type.dd': A, 'docs/bar.dd': 'bar "Sales"\nabout "x"\nunit "EUR"\nbar "A" 1\nbar "B" 2\n', 'docs/old name.dd': A }, { 'docs/new.dd': A, 'docs/fixed.dd': A, 'docs/broken.dd': bad, 'docs/type.dd': 'sequence "S"\nabout "x"\nservice a "A"\nservice b "B"\na -> b "GO"\n', 'docs/bar.dd': 'bar "Sales"\nabout "x"\nunit "EUR"\nbar "A" 1\nbar "B" 3\n', 'docs/ny æ#1.dd': B });
  h.files = h.files.filter(f => !/name|ny/.test(f.filename)).concat({ filename: 'docs/ny æ#1.dd', previous_filename: 'docs/old name.dd', status: 'renamed' });
  const r = await run(h, { FILES: '  ./docs/  \n\n' }); assert.equal(r.status, 0, r.out); const part = (n: string) => h.comments[0].body.split('\n### ').find(p => p.startsWith(`\`docs/${n}`))!;
  assert.match(part('gone'), /is removed/); assert.doesNotMatch(part('gone'), /!\[/); assert.match(part('new'), /is new[^]*!\[/); assert.match(part('fixed'), /cannot be compared: `line 3: [^`]+`\n[^]*!\[/);
  assert.match(part('broken'), /has errors:[^]*# line 3: /); assert.match(part('type'), /only two diagrams of the same type[^]*!\[/); assert.doesNotMatch(part('bar'), /!\[/); assert.match(part('bar'), /```diff\n! changed/); assert.match(part('ny'), /!\[[^]*\+ added store "Data"/);
});
test('each diagram of a Markdown file', async () => {
  const S = 'state "Life"\nabout "x"\nstate a "A" initial\nstate b "B" final\na -> b "go"\n', h = hub({ 'docs/a.md': md(A, S), 'docs/b.md': '# no diagram' }, { 'docs/a.md': md(B, S), 'docs/b.md': md(S) }), r = await run(h); assert.equal(r.status, 0, r.out);
  const { body } = h.comments[0]; assert.match(body, /`docs\/a\.md`\n\n\*\*`Shop`\*\*\n\n!\[/); assert.equal(body.match(/`Life`/g)!.length, 1); assert.match(body, /`docs\/b\.md`\n\n\*\*`Life`\*\*\n\nThis diagram is new/); assert.equal(pictures(h).length, 2);
});
test('a text from the pull request cannot write Markdown or a command', async () => {
  const evil = '` @someone <img src=x> ``` ::error::x', h = hub({ 'docs/a.md': md(A) }, { 'docs/a.md': md(B.replace('"Shop"', `"Shop ${evil}"`).replace('"Data"', `"${evil}"`)) }), r = await run(h); assert.equal(r.status, 0, r.out);
  const left = h.comments[0].body.replace(/\n```diff\n[^]*?\n```\n/g, '').replace(/`[^`\n]*`/g, ''); assert.doesNotMatch(left, /@someone|<img/); assert.doesNotMatch(r.out, /^\s*::/m);
});
test('without the permission to write, the list is in the summary', async () => {
  const change = [{ 'docs/shop.dd': A }, { 'docs/shop.dd': B }] as const; let h = hub(...change, { refuse: /^(POST|PATCH)/ }), r = await run(h); assert.equal(r.status, 0, r.out); assert.equal(h.comments.length, 0); assert.match(r.summary, /added store "Data"[^]*pull-requests: write/); assert.doesNotMatch(r.summary, /!\[/); assert.match(r.out, /::warning::/);
  h = hub(...change, { refuse: /^POST git/ }); r = await run(h); assert.equal(r.status, 0, r.out); assert.match(h.comments[0].body, /added store "Data"[^]*cannot save the pictures/); assert.doesNotMatch(h.comments[0].body, /!\[/);
});
test('two runs at the same time, and a newer commit', async () => {
  const change = [{ 'docs/shop.dd': A }, { 'docs/shop.dd': B }] as const; let h = hub(...change, { conflicts: 2 }), r = await run(h); assert.equal(r.status, 0, r.out); assert.equal(pictures(h).length, 1);
  h = hub(...change, { heads: ['HEAD', 'NEWER'] }); r = await run(h); assert.equal(r.status, 0, r.out); assert.equal(h.comments.length, 0);
});
test('a wrong use tells what to do', async () => {
  let r = await run(hub({}, {}), {}, {}); assert.equal(r.status, 2); assert.match(r.out, /::error::.*on: pull_request/);
  r = await run(hub({ 'docs/shop.dd': A }, { 'docs/shop.dd': B }), { STYLE: 'signl' }); assert.equal(r.status, 2, r.out); assert.match(r.out, /::error::.*signl/);
});
