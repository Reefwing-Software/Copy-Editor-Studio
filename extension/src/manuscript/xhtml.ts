// Copyright (c) 2026 David Such
//
// This software is released under the MIT License.
// https://opensource.org/licenses/MIT

/**
 * A small, position-preserving XHTML reader. It does not need a DOM, so the
 * same code runs in the webview, the extension host and Node tests.
 */

export interface XText {
  kind: "text";
  text: string;
}

export interface XElement {
  kind: "element";
  tag: string;
  attrs: string; // attribute source exactly as written, including the leading space
  children: XNode[];
}

export interface XComment {
  kind: "comment";
  raw: string;
}

export type XNode = XText | XElement | XComment;

const TOKEN = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body] ?? whole;
  });
}

/**
 * Escape text for XHTML content. Only `&` and `<` must be escaped; `>` is
 * left literal because the manuscript writes console arrows as `->`. A
 * non-breaking space is written as `&#160;` so it stays visible in source.
 */
export function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\]\]>/g, "]]&gt;").replace(/\u00a0/g, "&#160;");
}

/** A top-level unit of the chapter body with its exact source text. */
export interface Unit {
  lead: string;
  raw: string;
}

/**
 * Split a chapter body into top-level units. Whitespace before each unit is
 * kept as its `lead`; whitespace after the last unit is returned as `tail`.
 */
export function splitUnits(body: string): { units: Unit[]; tail: string } {
  const units: Unit[] = [];
  let pos = 0;
  while (pos < body.length) {
    const ws = /^\s*/.exec(body.slice(pos))![0];
    const start = pos + ws.length;
    if (start >= body.length) {
      return { units, tail: body.slice(pos) };
    }
    const end = unitEnd(body, start);
    units.push({ lead: ws, raw: body.slice(start, end) });
    pos = end;
  }
  return { units, tail: "" };
}

function unitEnd(body: string, start: number): number {
  if (body.startsWith("<!--", start)) {
    const close = body.indexOf("-->", start + 4);
    return close < 0 ? body.length : close + 3;
  }
  if (body[start] !== "<") {
    const next = body.indexOf("<", start);
    return next < 0 ? body.length : next;
  }
  TOKEN.lastIndex = start;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(body))) {
    if (match.index !== start && depth === 0) break;
    const [whole, closing, , , selfClosing] = match;
    if (whole.startsWith("<!--")) continue;
    if (closing) depth -= 1;
    else if (!selfClosing) depth += 1;
    if (depth <= 0) return match.index + whole.length;
  }
  return body.length;
}

/** Parse a fragment into a tree. Returns null if tags are unbalanced. */
export function parseFragment(source: string): XNode[] | null {
  const root: XElement = { kind: "element", tag: "#root", attrs: "", children: [] };
  const stack: XElement[] = [root];
  let pos = 0;
  TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(source))) {
    if (match.index > pos) {
      stack[stack.length - 1].children.push({ kind: "text", text: decodeEntities(source.slice(pos, match.index)) });
    }
    pos = match.index + match[0].length;
    const [whole, closing, tag, attrs, selfClosing] = match;
    const parent = stack[stack.length - 1];
    if (whole.startsWith("<!--")) {
      parent.children.push({ kind: "comment", raw: whole });
    } else if (closing) {
      if (parent.tag !== tag) return null;
      stack.pop();
    } else {
      const element: XElement = { kind: "element", tag, attrs: attrs ?? "", children: [] };
      parent.children.push(element);
      if (!selfClosing) stack.push(element);
    }
  }
  if (pos < source.length) {
    stack[stack.length - 1].children.push({ kind: "text", text: decodeEntities(source.slice(pos)) });
  }
  return stack.length === 1 ? root.children : null;
}
