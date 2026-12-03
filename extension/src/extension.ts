// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

import * as vscode from "vscode";
import { CHAPTER, isChapterPath, skipReason } from "./chapterPath";
import { CoreClient } from "./coreClient";
import type { Issue, Stats, WebviewMessage } from "./webview/protocol";

const VIEW_TYPE = "copyEditorStudio.prose";

interface Report {
  counts: { visible: number; prose: number };
  readability: { fleschReadingEase: number | null };
  issues: Issue[];
  band?: Stats["band"];
}

const SEVERITY: Record<Issue["severity"], vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
  hint: vscode.DiagnosticSeverity.Hint,
};

let core: CoreClient | undefined;
let output: vscode.OutputChannel;
let diagnostics: vscode.DiagnosticCollection;
let statusBar: vscode.StatusBarItem;
const panels = new Map<string, Set<vscode.WebviewPanel>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const latest = new Map<string, { stats: Stats; issues: Issue[] }>();
let warnedCore = false;
const reportedSkips = new Set<string>();

function config() {
  return vscode.workspace.getConfiguration("copyEditorStudio");
}

function getCore(): CoreClient {
  if (!core) {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    core = new CoreClient(config().get<string>("pythonPath", "python3"), folder, (l) => output.appendLine(l));
  }
  return core;
}

function isChapter(document: vscode.TextDocument): boolean {
  return document.uri.scheme === "file" && isChapterPath(document.uri.fsPath);
}

/** Chapter length band from `.copyeditor.json` "chapterBands": {"4": "standard"}. */
async function bandFor(document: vscode.TextDocument): Promise<string | undefined> {
  const number = CHAPTER.exec(document.uri.fsPath)?.[1];
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!number || !folder) return undefined;
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, ".copyeditor.json"));
    const data = JSON.parse(Buffer.from(bytes).toString("utf8"));
    return data?.chapterBands?.[number];
  } catch {
    return undefined;
  }
}

/** Say once per file why a near-miss manuscript file gets no analysis. */
function reportSkip(document: vscode.TextDocument): void {
  if (document.uri.scheme !== "file") return;
  const key = document.uri.toString();
  const reason = skipReason(document.uri.fsPath);
  if (!reason || reportedSkips.has(key)) return;
  reportedSkips.add(key);
  output.appendLine(`skipped ${document.uri.fsPath}: ${reason}`);
  void vscode.window.showInformationMessage(`Copy Editor Studio: ${reason}.`);
}

function scheduleAnalysis(document: vscode.TextDocument): void {
  if (!isChapter(document)) {
    reportSkip(document);
    return;
  }
  const key = document.uri.toString();
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => void analyse(document), config().get<number>("lintDelayMs", 400)));
}

async function analyse(document: vscode.TextDocument): Promise<void> {
  const key = document.uri.toString();
  let report: Report;
  try {
    report = await getCore().request<Report>("analyse", {
      source: document.getText(),
      path: document.uri.fsPath,
      band: await bandFor(document),
    });
  } catch (error) {
    output.appendLine(`analysis failed: ${(error as Error).message}`);
    if (!warnedCore) {
      warnedCore = true;
      void vscode.window
        .showWarningMessage(
          "Copy Editor Studio could not start copyeditor-core. Install it with `pip install -e core` and check the Python path setting.",
          "Open Settings",
        )
        .then((choice) => {
          if (choice) void vscode.commands.executeCommand("workbench.action.openSettings", "copyEditorStudio.pythonPath");
        });
    }
    return;
  }

  const showHints = config().get<boolean>("showHints", false);
  diagnostics.set(
    document.uri,
    report.issues
      .filter((i) => showHints || i.severity !== "hint")
      .map((issue) => {
        const range = new vscode.Range(
          issue.range.start.line - 1, issue.range.start.column - 1,
          issue.range.end.line - 1, issue.range.end.column - 1,
        );
        const d = new vscode.Diagnostic(range, issue.message, SEVERITY[issue.severity]);
        d.source = "copy-editor";
        d.code = issue.rule;
        return d;
      }),
  );

  const stats: Stats = {
    visible: report.counts.visible,
    prose: report.counts.prose,
    readability: report.readability.fleschReadingEase,
    band: report.band,
  };
  latest.set(key, { stats, issues: report.issues });
  for (const panel of panels.get(key) ?? []) void panel.webview.postMessage({ type: "analysis", stats, issues: report.issues });
  updateStatusBar();
}

function updateStatusBar(): void {
  const active = vscode.window.activeTextEditor?.document.uri.toString() ?? activePanelKey();
  const entry = active ? latest.get(active) : undefined;
  if (!entry) {
    statusBar.hide();
    return;
  }
  const { stats } = entry;
  statusBar.text = `$(book) ${stats.visible.toLocaleString()} words (${stats.prose.toLocaleString()} prose)`;
  statusBar.tooltip = stats.band
    ? `Band ${stats.band.name}: ${stats.band.low} to ${stats.band.high} prose words, ${stats.band.status}`
    : "Visible words match make validate; prose excludes headings, epigraphs and console boxes";
  statusBar.show();
}

function activePanelKey(): string | undefined {
  for (const [key, set] of panels) for (const panel of set) if (panel.active) return key;
  return undefined;
}

/** Replace only the changed middle of the document so undo and Git diffs stay small. */
function minimalEdit(document: vscode.TextDocument, text: string): vscode.WorkspaceEdit | null {
  const current = document.getText();
  if (current === text) return null;
  let start = 0;
  while (start < current.length && start < text.length && current[start] === text[start]) start += 1;
  let endA = current.length;
  let endB = text.length;
  while (endA > start && endB > start && current[endA - 1] === text[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(endA)), text.slice(start, endB));
  return edit;
}

class ProseEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extensionUri: vscode.Uri) {}

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const key = document.uri.toString();
    const webview = panel.webview;
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist"), vscode.Uri.joinPath(this.extensionUri, "media")] };
    webview.html = this.html(webview);

    if (!panels.has(key)) panels.set(key, new Set());
    panels.get(key)!.add(panel);

    let fromWebview: string | null = null;
    const send = () => void webview.postMessage({ type: "load", text: document.getText() });

    const subscriptions = [
      webview.onDidReceiveMessage(async (message: WebviewMessage) => {
        if (message.type === "ready") {
          send();
          const known = latest.get(key);
          if (known) void webview.postMessage({ type: "analysis", ...known });
          scheduleAnalysis(document);
        } else if (message.type === "edit") {
          const edit = minimalEdit(document, message.text);
          if (edit) {
            fromWebview = message.text;
            await vscode.workspace.applyEdit(edit);
          }
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() !== key || event.contentChanges.length === 0) return;
        if (event.document.getText() !== fromWebview) send();
        fromWebview = null;
      }),
      panel.onDidChangeViewState(() => updateStatusBar()),
    ];

    panel.onDidDispose(() => {
      subscriptions.forEach((s) => s.dispose());
      panels.get(key)?.delete(panel);
    });
  }

  private html(webview: vscode.Webview): string {
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "webview.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "media", "editor.css"));
    const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${style}">
</head>
<body>
<div id="bar"><div id="toolbar"></div><div id="stats"></div></div>
<div id="error" hidden></div>
<div id="editor" spellcheck="true" lang="en-AU"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}

function findBookRoot(): vscode.Uri | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel("Copy Editor Studio");
  diagnostics = vscode.languages.createDiagnosticCollection("copy-editor");
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);

  context.subscriptions.push(
    output,
    diagnostics,
    statusBar,
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, new ProseEditorProvider(context.extensionUri), {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.onDidOpenTextDocument(scheduleAnalysis),
    vscode.workspace.onDidChangeTextDocument((e) => scheduleAnalysis(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => {
      if (!panels.get(d.uri.toString())?.size) diagnostics.delete(d.uri);
    }),
    vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("copyEditorStudio.pythonPath")) {
        core?.dispose();
        core = undefined;
        warnedCore = false;
      }
    }),
    vscode.commands.registerCommand("copyEditorStudio.openProse", (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) void vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE);
    }),
    vscode.commands.registerCommand("copyEditorStudio.openSource", () => {
      const key = activePanelKey();
      if (key) void vscode.commands.executeCommand("vscode.openWith", vscode.Uri.parse(key), "default");
    }),
    vscode.commands.registerCommand("copyEditorStudio.runCheck", () => {
      const root = findBookRoot();
      if (!root) return;
      const folder = vscode.workspace.getWorkspaceFolder(root)!;
      const task = new vscode.Task({ type: "shell" }, folder, "make check", "copy-editor", new vscode.ShellExecution("make check"));
      void vscode.tasks.executeTask(task);
    }),
    vscode.commands.registerCommand("copyEditorStudio.restartCore", () => {
      core?.dispose();
      core = undefined;
      warnedCore = false;
      vscode.workspace.textDocuments.forEach(scheduleAnalysis);
    }),
    { dispose: () => core?.dispose() },
  );

  vscode.workspace.textDocuments.forEach(scheduleAnalysis);
}

export function deactivate(): void {
  core?.dispose();
}
