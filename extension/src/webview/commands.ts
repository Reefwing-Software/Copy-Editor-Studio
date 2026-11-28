// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** Editing commands specific to the manuscript block types. */

import { Fragment, type Node as PMNode, type NodeType } from "prosemirror-model";
import { type Command, TextSelection } from "prosemirror-state";
import { schema } from "../manuscript/schema";

const { paragraph, dialog, dialogue_line, console: consoleNode, console_line, spell, scene_break } = schema.nodes;

/** Index of the top-level block containing the selection head. */
function topLevel(state: Parameters<Command>[0]): { node: PMNode; pos: number; index: number } | null {
  const $head = state.selection.$head;
  if ($head.depth < 1) return null;
  const index = $head.index(0);
  return { node: state.doc.child(index), pos: $head.before(1), index };
}

/**
 * Enter on an empty line at the end of a dialogue section or console box
 * leaves the container and starts a new narration paragraph.
 */
export const exitContainerOnEmptyLine: Command = (state, dispatch) => {
  const { $head, empty } = state.selection;
  if (!empty || $head.depth !== 2) return false;
  const line = $head.parent;
  if (line.type !== dialogue_line && line.type !== console_line) return false;
  if (line.content.size !== 0) return false;
  const container = $head.node(1);
  const lineIndex = $head.index(1);
  if (lineIndex !== container.childCount - 1 || container.childCount === 1) return false;
  if (dispatch) {
    const lineStart = $head.before(2);
    const lineEnd = $head.after(2);
    const after = $head.after(1) - (lineEnd - lineStart);
    const tr = state.tr.delete(lineStart, lineEnd);
    tr.insert(after, paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

/** Mod-Enter inside a spell block leaves it for a new paragraph. */
export const exitSpell: Command = (state, dispatch) => {
  const top = topLevel(state);
  if (!top || top.node.type !== spell) return false;
  if (dispatch) {
    const after = top.pos + top.node.nodeSize;
    const tr = state.tr.insert(after, paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
    dispatch(tr.scrollIntoView());
  }
  return true;
};

function inlineOf(node: PMNode, target: NodeType): Fragment {
  if (target === console_line || target === spell) {
    return node.textContent ? Fragment.from(schema.text(node.textContent)) : Fragment.empty;
  }
  return node.content;
}

/**
 * Convert the block under the cursor into another manuscript type. Lines in
 * a dialogue section or console box are converted as a whole container.
 */
export function convertBlock(kind: "narration" | "dialogue" | "console" | "spell"): Command {
  return (state, dispatch) => {
    const top = topLevel(state);
    if (!top) return false;
    const { node, pos } = top;
    const lines: PMNode[] = [];
    if (node.type === dialog || node.type === consoleNode) node.forEach((l) => lines.push(l));
    else if (node.isTextblock) lines.push(node);
    else return false;

    let replacement: PMNode[];
    switch (kind) {
      case "narration":
        replacement = lines.map((l) => paragraph.create(null, inlineOf(l, paragraph)));
        break;
      case "dialogue":
        replacement = [dialog.create(null, lines.map((l) => dialogue_line.create(null, inlineOf(l, dialogue_line))))];
        break;
      case "console":
        replacement = [consoleNode.create(null, lines.map((l) => console_line.create(null, inlineOf(l, console_line))))];
        break;
      case "spell": {
        const code = lines.map((l) => l.textContent).join("\n");
        replacement = [spell.create(null, code ? schema.text(code) : null)];
        break;
      }
    }
    if (replacement.length === 1 && replacement[0].type === node.type && node.type !== paragraph) return false;
    if (dispatch) {
      const tr = state.tr.replaceWith(pos, pos + node.nodeSize, replacement);
      tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos + 2, tr.doc.content.size))));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

export const insertSceneBreak: Command = (state, dispatch) => {
  const top = topLevel(state);
  if (!top) return false;
  if (dispatch) {
    const after = top.pos + top.node.nodeSize;
    const tr = state.tr.insert(after, [scene_break.create(), paragraph.create()]);
    tr.setSelection(TextSelection.create(tr.doc, after + 2));
    dispatch(tr.scrollIntoView());
  }
  return true;
};
