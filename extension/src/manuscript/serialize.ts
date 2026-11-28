// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** ProseMirror document to chapter XHTML, byte-stable for unedited blocks. */

import type { Mark, Node as PMNode } from "prosemirror-model";
import { MARK_TAGS, schema } from "./schema";
import { escapeText } from "./xhtml";

export interface SerializeOptions {
  /** Emit a block's original source when it is unchanged (default true). */
  preferRaw?: boolean;
}

const INDENT = "    ";
const MARK_ORDER = Object.keys(schema.marks);

function sortMarks(marks: readonly Mark[]): Mark[] {
  return [...marks].sort((a, b) => MARK_ORDER.indexOf(a.type.name) - MARK_ORDER.indexOf(b.type.name));
}

/** Serialise inline content, opening and closing marks with minimal nesting. */
export function serializeInline(node: PMNode): string {
  let out = "";
  let open: Mark[] = [];
  node.forEach((child) => {
    const wanted = sortMarks(child.marks);
    let keep = 0;
    while (keep < open.length && keep < wanted.length && open[keep].eq(wanted[keep])) keep += 1;
    for (let i = open.length - 1; i >= keep; i -= 1) out += `</${MARK_TAGS[open[i].type.name]}>`;
    for (let i = keep; i < wanted.length; i += 1) out += `<${MARK_TAGS[wanted[i].type.name]}>`;
    open = wanted;
    out += escapeText(child.text ?? "");
  });
  for (let i = open.length - 1; i >= 0; i -= 1) out += `</${MARK_TAGS[open[i].type.name]}>`;
  return out;
}

function canonical(node: PMNode): string {
  const attrs: string = node.attrs.tagAttrs ?? "";
  switch (node.type.name) {
    case "paragraph":
      return `<p${attrs}>${serializeInline(node)}</p>`;
    case "epigraph":
      return `<p${attrs}>${serializeInline(node)}</p>`;
    case "heading":
      return `<h${node.attrs.level}${attrs}>${serializeInline(node)}</h${node.attrs.level}>`;
    case "scene_break":
      return `<p${attrs}>* * *</p>`;
    case "dialog": {
      const lines: string[] = [];
      node.forEach((line) => lines.push(`${INDENT}<p>${serializeInline(line)}</p>`));
      return `<section${attrs}>\n${lines.join("\n")}\n</section>`;
    }
    case "console": {
      const lines: string[] = [];
      node.forEach((line) => lines.push(`${INDENT}<p>${escapeText(line.textContent)}</p>`));
      return `<div${attrs}>\n${lines.join("\n")}\n</div>`;
    }
    case "spell":
      return `<div${attrs}>\n<pre><code>${escapeText(node.textContent)}</code></pre>\n</div>`;
    case "raw":
      return node.attrs.raw ?? "";
    default:
      throw new Error(`cannot serialise block type ${node.type.name}`);
  }
}

export function serializeBlock(node: PMNode, options: SerializeOptions = {}): string {
  const preferRaw = options.preferRaw ?? true;
  const text = canonical(node);
  if (preferRaw && node.attrs.raw != null && node.attrs.canon === text) return node.attrs.raw;
  return text;
}

export function serializeChapter(doc: PMNode, options: SerializeOptions = {}): string {
  let body = "";
  doc.forEach((block) => {
    body += (block.attrs.lead ?? "\n\n") + serializeBlock(block, options);
  });
  return doc.attrs.prefix + body + doc.attrs.tail + doc.attrs.suffix;
}
