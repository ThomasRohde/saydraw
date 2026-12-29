// The VS Code extension: the drawing next to the text, the errors in the text, and the diagrams in the Markdown preview.
import * as vscode from 'vscode';
import { compile, STYLES, type Options } from '../../src/index.ts';
import { draw, markdown, page } from './render.ts';

type Style = Options['style'];
let style: Style = 'editorial';
const setting = () => vscode.workspace.getConfiguration('saydraw').get<string>('style') || 'editorial';
const styleFile = () => { const root = vscode.workspace.workspaceFolders?.[0]?.uri, name = setting(); return Object.hasOwn(STYLES, name) || !root ? undefined : vscode.Uri.joinPath(root, name); };

/** Reads the setting. A name of a style or a taste is used as it is: if it is not known, `compile` tells it. */
async function readStyle() {
  const file = styleFile(); style = setting(); if (!file || !file.path.endsWith('.json')) return;
  try { style = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(file))); }
  catch (e) { style = 'editorial'; void vscode.window.showErrorMessage(`Saydraw cannot read the style ${file.path}: ${(e as Error).message}`); }
}

export async function activate(context: vscode.ExtensionContext) {
  const problems = vscode.languages.createDiagnosticCollection('saydraw'), closed = new Set<string>(), timers = new Map<string, ReturnType<typeof setTimeout>>();
  let drawing: { panel: vscode.WebviewPanel; key: string; svg?: string } | undefined;
  const isDiagram = (d: vscode.TextDocument) => d.languageId === 'saydraw';

  function update(d: vscode.TextDocument) {
    if (!isDiagram(d)) return;
    const r = draw(d.getText(), style), at = (severity: vscode.DiagnosticSeverity) => (p: { line: number; msg: string }) => {
      const line = d.lineAt(Math.min(Math.max(p.line, 1), d.lineCount) - 1), found = new vscode.Diagnostic(new vscode.Range(line.lineNumber, line.firstNonWhitespaceCharacterIndex, line.lineNumber, line.text.length), p.msg, severity); found.source = 'saydraw'; return found;
    };
    problems.set(d.uri, [...r.errors.map(at(vscode.DiagnosticSeverity.Error)), ...r.warnings.map(at(vscode.DiagnosticSeverity.Warning))]);
    if (drawing?.key !== d.uri.toString()) return;
    drawing.svg = r.svg ?? drawing.svg; drawing.panel.webview.html = page(drawing.svg, r.errors);
  }
  const updateAll = () => vscode.workspace.textDocuments.forEach(update);
  const forget = (key: string) => { clearTimeout(timers.get(key)); timers.delete(key); };

  async function save() {
    const d = vscode.window.activeTextEditor?.document; if (!d || !isDiagram(d)) return;
    const { svg, errors } = draw(d.getText(), style); if (!svg) { void vscode.window.showErrorMessage(`Line ${errors[0].line}: ${errors[0].msg}`); return; }
    const target = await vscode.window.showSaveDialog({ defaultUri: d.uri.with({ path: d.uri.path.replace(/\.dd$/, '') + '.svg' }), filters: { 'SVG': ['svg'], 'PowerPoint': ['pptx'], 'HTML': ['html'] } }); if (!target) return;
    const r = compile(d.getText(), { style }); if (!r.ok) return;
    await vscode.workspace.fs.writeFile(target, target.path.endsWith('.pptx') ? r.pptx() : new TextEncoder().encode(target.path.endsWith('.html') ? r.html : r.svg));
  }

  const keyOf = (t: vscode.Tab) => t.input instanceof vscode.TabInputText ? t.input.uri.toString() : undefined;
  /** Shows a diagram in the drawing next to the text. There is one drawing, and it follows the text that the person looks at. */
  function show(d: vscode.TextDocument, column?: vscode.ViewColumn) {
    const key = d.uri.toString(), title = `Drawing: ${d.uri.path.split('/').pop()}`; closed.delete(key);
    if (!drawing) {
      const panel = vscode.window.createWebviewPanel('saydraw.preview', title, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: false, localResourceRoots: [] });
      drawing = { panel, key }; panel.onDidDispose(() => { if (drawing && vscode.window.tabGroups.all.some(g => g.tabs.some(t => keyOf(t) === drawing?.key))) closed.add(drawing.key); drawing = undefined; });
    } else {
      // If the person used the drawing, the next text opens on top of it: the text goes back to the left. In the first column, the drawing goes to the right.
      if (drawing.panel.viewColumn !== column) { if (!drawing.panel.visible) drawing.panel.reveal(undefined, true); }
      else if (column && column > 1) void vscode.commands.executeCommand('moveActiveEditor', { to: 'left', by: 'group' });
      else drawing.panel.reveal(vscode.ViewColumn.Beside, true);
      if (drawing.key !== key) { drawing.key = key; drawing.svg = undefined; drawing.panel.title = title; }
    }
    update(d);
  }
  const preview = () => { const e = vscode.window.activeTextEditor; if (e && isDiagram(e.document)) show(e.document, e.viewColumn); };
  /** Opens the drawing with the text. If the person closes it, it stays closed for that file. A comparison of two versions gets no drawing. */
  function follow(e: vscode.TextEditor | undefined) {
    if (!e || !isDiagram(e.document) || !e.viewColumn || !['file', 'untitled', 'vscode-remote', 'vscode-vfs'].includes(e.document.uri.scheme)) return;
    const key = e.document.uri.toString(); if (drawing?.key === key || closed.has(key) || !vscode.workspace.getConfiguration('saydraw').get<boolean>('openDrawing', true)) return;
    show(e.document, e.viewColumn);
  }

  async function selectStyle() {
    const chosen = await vscode.window.showQuickPick(Object.values(STYLES).map(s => ({ label: s.name, detail: s.description })), { placeHolder: 'The style of all Saydraw drawings' });
    if (chosen) await vscode.workspace.getConfiguration('saydraw').update('style', chosen.label, vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global);
  }

  const styleChanged = async () => { await readStyle(); updateAll(); void vscode.commands.executeCommand('markdown.preview.refresh'); };
  context.subscriptions.push(problems,
    vscode.commands.registerCommand('saydraw.preview', preview), vscode.commands.registerCommand('saydraw.style', selectStyle), vscode.commands.registerCommand('saydraw.save', save),
    vscode.window.onDidChangeActiveTextEditor(follow), vscode.window.tabGroups.onDidChangeTabs(e => e.closed.forEach(t => closed.delete(keyOf(t) ?? ''))), vscode.workspace.onDidOpenTextDocument(update),
    vscode.workspace.onDidChangeTextDocument(e => { if (!isDiagram(e.document)) return; const key = e.document.uri.toString(); clearTimeout(timers.get(key)); timers.set(key, setTimeout(() => { timers.delete(key); update(e.document); }, 150)); }),
    vscode.workspace.onDidCloseTextDocument(d => { forget(d.uri.toString()); problems.delete(d.uri); }),
    vscode.workspace.onDidSaveTextDocument(d => { if (d.uri.toString() === styleFile()?.toString()) void styleChanged(); }),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('saydraw.style')) void styleChanged(); }));
  await readStyle(); updateAll(); follow(vscode.window.activeTextEditor);
  return { extendMarkdownIt: (md: any) => markdown(md, () => style) };
}
