// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/** Chapter XHTML to a ProseMirror document. */

import { type Mark, type Node as PMNode } from "prosemirror-model";
import { schema, TAG_MARKS } from "./schema";
import { serializeBlock } from "./serialize";
import { parseFragment, splitUnits, type XElement, type XNode } from "./xhtml";

const CHAPTER_OPEN = /<section\b[^>]*\bepub:type="chapter"[^>]*>/;

export class ManuscriptFormatError extends Error {}

export function parseChapter(source: string): PMNode {
  const open = CHAPTER_OPEN.exec(source);
  if (!open) throw new ManuscriptFormatError('no <section epub:type="chapter"> found');
  const bodyStart = open.index + open[0].length;
  const bodyEnd = source.lastIndexOf("</section>");
  if (bodyEnd < bodyStart) throw new ManuscriptFormatError("chapter section is not closed");

  const { units, tail } = splitUnits(source.slice(bodyStart, bodyEnd));
  const blocks = units.map((unit) => {
    const node = unitToNode(unit.raw) ?? schema.nodes.raw.create({ raw: unit.raw });
    const withLead = node.type.create({ ...node.attrs, lead: unit.lead, raw: unit.raw }, node.content, node.marks);
    const canon = serializeBlock(withLead, { preferRaw: false });
    return withLead.type.create({ ...withLead.attrs, canon }, withLead.content);
  });
  if (blocks.length === 0) blocks.push(schema.nodes.paragraph.create({ lead: "\n\n" }));

  return schema.nodes.doc.create(
    { prefix: source.slice(0, bodyStart), suffix: source.slice(bodyEnd), tail },
    blocks,
  );
}

function significant(children: XNode[]): XNode[] | null {
  const out: XNode[] = [];
  for (const child of children) {
    if (child.kind === "text") {
      if (child.text.trim()) return null; // stray text between elements
    } else if (child.kind === "comment") {
      return null;
    } else {
      out.push(child);
    }
  }
  return out;
}

function isElement(node: XNode, tag: string, attrs?: string): node is XElement {
  return node.kind === "element" && node.tag === tag && (attrs === undefined || node.attrs.trim() === attrs);
}

function inlineContent(children: XNode[], marks: readonly Mark[] = []): PMNode[] | null {
  const out: PMNode[] = [];
  for (const child of children) {
    if (child.kind === "text") {
      if (child.text) out.push(schema.text(child.text, marks));
    } else if (child.kind === "element" && TAG_MARKS[child.tag] && child.attrs.trim() === "") {
      const mark = schema.marks[TAG_MARKS[child.tag]].create();
      if (mark.isInSet(marks)) return null;
      const inner = inlineContent(child.children, mark.addToSet(marks));
      if (!inner) return null;
      out.push(...inner);
    } else {
      return null;
    }
  }
  return out;
}

function plainText(children: XNode[]): string | null {
  let text = "";
  for (const child of children) {
    if (child.kind !== "text") return null;
    text += child.text;
  }
  return text;
}

function unitToNode(raw: string): PMNode | null {
  const tree = parseFragment(raw);
  if (!tree || tree.length !== 1 || tree[0].kind !== "element") return null;
  const el = tree[0];
  const attrs = el.attrs.trim();

  if (/^h[1-6]$/.test(el.tag)) {
    const content = inlineContent(el.children);
    return content && schema.nodes.heading.create({ level: Number(el.tag[1]), tagAttrs: el.attrs }, content);
  }

  if (el.tag === "p") {
    if (attrs === 'class="asterism"') {
      return plainText(el.children)?.trim() === "* * *" ? schema.nodes.scene_break.create({ tagAttrs: el.attrs }) : null;
    }
    const content = inlineContent(el.children);
    if (!content) return null;
    if (attrs === 'class="epigraph"') return schema.nodes.epigraph.create({ tagAttrs: el.attrs }, content);
    return schema.nodes.paragraph.create({ tagAttrs: el.attrs }, content);
  }

  if (el.tag === "section" && attrs === 'epub:type="dialog"') {
    const children = significant(el.children);
    if (!children || children.length === 0 || !children.every((c) => isElement(c, "p", ""))) return null;
    const lines: PMNode[] = [];
    for (const p of children as XElement[]) {
      const content = inlineContent(p.children);
      if (!content) return null;
      lines.push(schema.nodes.dialogue_line.create(null, content));
    }
    return schema.nodes.dialog.create({ tagAttrs: el.attrs }, lines);
  }

  if (el.tag === "div" && attrs === 'class="box"') {
    const children = significant(el.children);
    if (!children || children.length === 0) return null;
    if (children.length === 1 && isElement(children[0], "pre", "")) {
      const inner = significant(children[0].children);
      if (!inner || inner.length !== 1 || !isElement(inner[0], "code", "")) return null;
      const code = plainText(inner[0].children);
      if (code === null) return null;
      return schema.nodes.spell.create({ tagAttrs: el.attrs }, code ? schema.text(code) : null);
    }
    if (!children.every((c) => isElement(c, "p", ""))) return null;
    const lines: PMNode[] = [];
    for (const p of children as XElement[]) {
      const text = plainText(p.children);
      if (text === null) return null;
      lines.push(schema.nodes.console_line.create(null, text ? schema.text(text) : null));
    }
    return schema.nodes.console.create({ tagAttrs: el.attrs }, lines);
  }

  return null;
}
