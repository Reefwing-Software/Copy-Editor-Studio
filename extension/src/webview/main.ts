// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** Webview side of the prose editor. Bundled by esbuild into dist/webview.js. */

import { baseKeymap, chainCommands, splitBlock, toggleMark } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState, Plugin, PluginKey, TextSelection, type Command } from "prosemirror-state";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { parseChapter } from "../manuscript/parse";
import { schema } from "../manuscript/schema";
import { serializeChapter } from "../manuscript/serialize";
import { convertBlock, exitContainerOnEmptyLine, exitSpell, insertSceneBreak } from "./commands";
import type { HostMessage, Issue, Stats } from "./protocol";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const vscode = acquireVsCodeApi();

const EDIT_DELAY_MS = 150;
const LINTED_TYPES = new Set(["paragraph", "dialogue_line", "epigraph"]);

// ---------------------------------------------------------------- issues

const issueKey = new PluginKey<DecorationSet>("issues");

function issueDecorations(doc: PMNode, issues: Issue[]): DecorationSet {
  const seen = new Map<string, number>();
  const blocks: { pos: number; text: string }[] = [];
  doc.descendants((node, pos) => {
    if (LINTED_TYPES.has(node.type.name)) blocks.push({ pos: pos + 1, text: node.textContent.replace(/\s/g, " ") });
    return !node.isTextblock;
  });
  const decorations: Decoration[] = [];
  for (const issue of issues) {
    // em-dash excerpts are whole source lines; mark the dash itself instead
    const needle = issue.rule === "em-dash" ? "\u2014" : issue.excerpt;
    const key = `${issue.rule}\u0000${needle}`;
    const wanted = seen.get(key) ?? 0;
    seen.set(key, wanted + 1);
    let count = 0;
    search: for (const block of blocks) {
      let from = block.text.indexOf(needle);
      while (from >= 0) {
        if (count === wanted) {
          decorations.push(
            Decoration.inline(block.pos + from, block.pos + from + needle.length, {
              class: `ce-issue ce-${issue.severity}`,
              title: `${issue.message} [${issue.rule}]`,
            }),
          );
          break search;
        }
        count += 1;
        from = block.text.indexOf(needle, from + 1);
      }
    }
  }
  return DecorationSet.create(doc, decorations);
}

const issuePlugin = new Plugin<DecorationSet>({
  key: issueKey,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, set) {
      const issues = tr.getMeta(issueKey) as Issue[] | undefined;
      if (issues) return issueDecorations(tr.doc, issues);
      return set.map(tr.mapping, tr.doc);
    },
  },
  props: { decorations: (state) => issueKey.getState(state) },
});

// ---------------------------------------------------------------- commands

const splitConsoleLine: Command = (state, dispatch) =>
  state.selection.$head.parent.type === schema.nodes.console_line ? splitBlock(state, dispatch) : false;

const keys = keymap({
  "Mod-z": undo,
  "Shift-Mod-z": redo,
  "Mod-y": redo,
  "Mod-b": toggleMark(schema.marks.strong),
  "Mod-i": toggleMark(schema.marks.thought),
  "Mod-e": toggleMark(schema.marks.em),
  "Mod-Shift-c": toggleMark(schema.marks.code),
  "Mod-Alt-1": convertBlock("narration"),
  "Mod-Alt-2": convertBlock("dialogue"),
  "Mod-Alt-3": convertBlock("console"),
  "Mod-Alt-4": convertBlock("spell"),
  "Mod-Shift-Enter": insertSceneBreak,
  "Mod-Enter": exitSpell,
  Enter: chainCommands(exitContainerOnEmptyLine, splitConsoleLine, baseKeymap.Enter),
});

const plugins = [history(), keys, keymap(baseKeymap), issuePlugin];

// ---------------------------------------------------------------- toolbar

interface Button {
  label: string;
  title: string;
  command: Command;
}

const buttons: Button[] = [
  { label: "Narration", title: "Narration (Cmd/Ctrl+Alt+1)", command: convertBlock("narration") },
  { label: "Dialogue", title: "Dialogue section (Cmd/Ctrl+Alt+2)", command: convertBlock("dialogue") },
  { label: "Console", title: "Console box (Cmd/Ctrl+Alt+3)", command: convertBlock("console") },
  { label: "Spell", title: "ArcaneScript block (Cmd/Ctrl+Alt+4)", command: convertBlock("spell") },
  { label: "* * *", title: "Scene break (Cmd/Ctrl+Shift+Enter)", command: insertSceneBreak },
  { label: "Thought", title: "Interior thought, <i> (Cmd/Ctrl+I)", command: toggleMark(schema.marks.thought) },
  { label: "Emphasis", title: "Speech or emphasis, <em> (Cmd/Ctrl+E)", command: toggleMark(schema.marks.em) },
  { label: "Code", title: "Inline code (Cmd/Ctrl+Shift+C)", command: toggleMark(schema.marks.code) },
];

const toolbar = document.getElementById("toolbar")!;
const statsBox = document.getElementById("stats")!;
const editorHost = document.getElementById("editor")!;
const errorBox = document.getElementById("error")!;

let view: EditorView | null = null;
let lastText = "";
let pendingEdit: ReturnType<typeof setTimeout> | undefined;

for (const button of buttons) {
  const el = document.createElement("button");
  el.textContent = button.label;
  el.title = button.title;
  el.addEventListener("mousedown", (event) => {
    event.preventDefault();
    if (view) {
      button.command(view.state, view.dispatch, view);
      view.focus();
    }
  });
  toolbar.appendChild(el);
}

function renderStats(stats: Stats): void {
  const parts = [`${stats.visible.toLocaleString()} visible`, `${stats.prose.toLocaleString()} prose`];
  if (stats.band) parts.push(`${stats.band.name} ${stats.band.low.toLocaleString()} to ${stats.band.high.toLocaleString()}: ${stats.band.status}`);
  if (stats.readability != null) parts.push(`Flesch ${stats.readability}`);
  statsBox.textContent = parts.join("  ·  ");
  statsBox.dataset.band = stats.band?.status ?? "";
}

// ---------------------------------------------------------------- document sync

function flushEdit(): void {
  pendingEdit = undefined;
  if (!view) return;
  const text = serializeChapter(view.state.doc);
  if (text === lastText) return;
  lastText = text;
  vscode.postMessage({ type: "edit", text });
}

function load(text: string): void {
  if (text === lastText && view) return;
  let doc: PMNode;
  try {
    doc = parseChapter(text);
  } catch (error) {
    errorBox.textContent = `This file is not in the manuscript format the prose editor understands: ${(error as Error).message}. Use Open XHTML Source instead.`;
    errorBox.hidden = false;
    return;
  }
  errorBox.hidden = true;
  lastText = text;

  if (!view) {
    view = new EditorView(editorHost, {
      state: EditorState.create({ doc, plugins }),
      dispatchTransaction(tr) {
        const next = view!.state.apply(tr);
        view!.updateState(next);
        if (tr.docChanged) {
          clearTimeout(pendingEdit);
          pendingEdit = setTimeout(flushEdit, EDIT_DELAY_MS);
        }
      },
    });
    return;
  }

  // External change (text editor, Git checkout): rebuild, keep the cursor near where it was.
  const head = Math.min(view.state.selection.head, doc.content.size);
  const state = EditorState.create({ doc, plugins });
  view.updateState(state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(head)))));
}

window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  switch (message.type) {
    case "load":
      load(message.text);
      break;
    case "analysis":
      renderStats(message.stats);
      if (view) view.dispatch(view.state.tr.setMeta(issueKey, message.issues).setMeta("addToHistory", false));
      break;
  }
});

window.addEventListener("blur", () => {
  if (pendingEdit) {
    clearTimeout(pendingEdit);
    flushEdit();
  }
});

vscode.postMessage({ type: "ready" });
