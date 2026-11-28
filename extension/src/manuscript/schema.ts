// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/**
 * ProseMirror schema mirroring the Source Code manuscript vocabulary.
 *
 * Every top-level block carries three attributes used for byte-stable saving:
 *   lead   whitespace that preceded the block in the source file
 *   raw    the block's exact source text when it was loaded
 *   canon  the canonical serialisation of the block when it was loaded
 * On save a block whose canonical serialisation still equals `canon` is
 * written back as `raw`, so opening and saving a chapter never changes bytes
 * that were not edited.
 */

import { Schema, type NodeSpec, type MarkSpec } from "prosemirror-model";

const stable = {
  lead: { default: "\n\n" },
  raw: { default: null as string | null },
  canon: { default: null as string | null },
};

const nodes: Record<string, NodeSpec> = {
  doc: {
    content: "block+",
    attrs: {
      prefix: { default: "" },
      suffix: { default: "" },
      tail: { default: "\n\n" },
    },
  },

  paragraph: {
    group: "block",
    content: "inline*",
    attrs: { ...stable, tagAttrs: { default: "" } },
    parseDOM: [{ tag: "p" }],
    toDOM: () => ["p", { class: "ce-narration" }, 0],
  },

  heading: {
    group: "block",
    content: "inline*",
    defining: true,
    attrs: { ...stable, level: { default: 2 }, tagAttrs: { default: ' class="chapter"' } },
    toDOM: (node) => [`h${node.attrs.level}`, { class: "ce-heading" }, 0],
  },

  epigraph: {
    group: "block",
    content: "inline*",
    attrs: { ...stable, tagAttrs: { default: ' class="epigraph"' } },
    toDOM: () => ["p", { class: "ce-epigraph" }, 0],
  },

  scene_break: {
    group: "block",
    atom: true,
    selectable: true,
    attrs: { ...stable, tagAttrs: { default: ' class="asterism"' } },
    toDOM: () => ["p", { class: "ce-scene-break", contenteditable: "false" }, "* * *"],
  },

  dialog: {
    group: "block",
    content: "dialogue_line+",
    attrs: { ...stable, tagAttrs: { default: ' epub:type="dialog"' } },
    toDOM: () => ["section", { class: "ce-dialog" }, 0],
  },

  dialogue_line: {
    content: "inline*",
    toDOM: () => ["p", { class: "ce-dialogue" }, 0],
  },

  console: {
    group: "block",
    content: "console_line+",
    attrs: { ...stable, tagAttrs: { default: ' class="box"' } },
    toDOM: () => ["div", { class: "ce-console" }, 0],
  },

  console_line: {
    content: "text*",
    marks: "",
    code: true,
    toDOM: () => ["p", { class: "ce-console-line" }, 0],
  },

  spell: {
    group: "block",
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    attrs: { ...stable, tagAttrs: { default: ' class="box"' } },
    toDOM: () => ["pre", { class: "ce-spell", spellcheck: "false" }, ["code", 0]],
  },

  raw: {
    group: "block",
    atom: true,
    selectable: true,
    attrs: { ...stable },
    toDOM: (node) => ["pre", { class: "ce-raw", contenteditable: "false", title: "Preserved source (edit in XHTML view)" }, node.attrs.raw ?? ""],
  },

  text: { group: "inline" },
};

const marks: Record<string, MarkSpec> = {
  // Order matters: it is the nesting order used by the serialiser.
  thought: { toDOM: () => ["i", { class: "ce-thought" }, 0], parseDOM: [{ tag: "i" }] },
  em: { toDOM: () => ["em", 0], parseDOM: [{ tag: "em" }] },
  strong: { toDOM: () => ["strong", 0], parseDOM: [{ tag: "strong" }, { tag: "b" }] },
  // Inline code: identifiers such as [ash] or universalAccess in narration.
  code: { toDOM: () => ["code", { class: "ce-code" }, 0], parseDOM: [{ tag: "code" }], excludes: "" },
};

export const schema = new Schema({ nodes, marks });

export const MARK_TAGS: Record<string, string> = { thought: "i", em: "em", strong: "strong", code: "code" };
export const TAG_MARKS: Record<string, string> = { i: "thought", em: "em", strong: "strong", b: "strong", code: "code" };
