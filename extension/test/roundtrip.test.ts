// Round-trip tests for the manuscript model.
//
// Set BOOK_ROOT to a Source Code checkout to also run the Phase 1 gate on real
// chapters:  BOOK_ROOT=~/Documents/GitHub/Source-Code npm test

import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { EditorState, TextSelection } from "prosemirror-state";
import { splitBlock } from "prosemirror-commands";
import { parseChapter } from "../src/manuscript/parse";
import { serializeChapter } from "../src/manuscript/serialize";
import { schema } from "../src/manuscript/schema";

const FIXTURE = readFileSync(join(__dirname, "..", "..", "test", "fixtures", "chapter_sample.html"), "utf8");

function blockTypes(source: string): string[] {
  const types: string[] = [];
  parseChapter(source).forEach((n) => types.push(n.type.name));
  return types;
}

function changedLines(a: string, b: string): number {
  const x = a.split("\n");
  const y = b.split("\n");
  let changed = Math.abs(x.length - y.length);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) if (x[i] !== y[i]) changed += 1;
  return changed;
}

test("fixture parses into manuscript block types", () => {
  assert.deepEqual(blockTypes(FIXTURE), [
    "heading", "epigraph", "paragraph", "dialog", "paragraph",
    "spell", "console", "scene_break", "paragraph", "paragraph",
  ]);
});

test("open and save is byte-identical", () => {
  assert.equal(serializeChapter(parseChapter(FIXTURE)), FIXTURE);
});

test("thought and emphasis become marks", () => {
  const doc = parseChapter(FIXTURE);
  const thought = doc.child(4);
  assert.ok(thought.firstChild!.marks.some((m) => m.type.name === "thought"));
  const dialog = doc.child(3);
  assert.ok(dialog.firstChild!.firstChild!.marks.some((m) => m.type.name === "em"));
});

test("console text is decoded and re-escaped", () => {
  const doc = parseChapter(FIXTURE);
  assert.match(doc.child(6).textContent, /100 -> 96/);
  const edited = doc.replace(0, 0, doc.slice(0, 0)); // no-op keeps raw
  assert.match(serializeChapter(edited), /-&gt; 96/);
});

test("editing one paragraph changes only its line", () => {
  const doc = parseChapter(FIXTURE);
  let state = EditorState.create({ doc, schema });
  let pos = 0;
  doc.forEach((node, offset, index) => {
    if (index === 2) pos = offset + 1;
  });
  state = state.apply(state.tr.insertText("Quietly, ", pos));
  const out = serializeChapter(state.doc);
  assert.notEqual(out, FIXTURE);
  assert.equal(changedLines(FIXTURE, out), 1);
  assert.match(out, /<p>Quietly, Mara found the lantern/);
});

test("splitting a paragraph yields two canonical paragraphs", () => {
  const doc = parseChapter(FIXTURE);
  let target = 0;
  doc.forEach((node, offset, index) => {
    if (index === 9) target = offset + 1 + "She stopped".length;
  });
  let state = EditorState.create({ doc, schema });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, target)));
  splitBlock(state, (tr) => {
    state = state.apply(tr);
  });
  const out = serializeChapter(state.doc);
  assert.match(out, /<p>She stopped<\/p>\n\n<p>\u2014there was a sound\.<\/p>/);
});

test("unsupported markup is preserved as a raw block", () => {
  const source = FIXTURE.replace("<p>She stopped", '<p class="note">A<br/>B</p>\n\n<p>She stopped');
  const doc = parseChapter(source);
  assert.ok(blockTypes(source).includes("raw"));
  assert.equal(serializeChapter(doc), source);
});

test("comments are preserved", () => {
  const source = FIXTURE.replace("<h2", "<!-- Chapter prose begins here. -->\n\n<h2");
  assert.equal(serializeChapter(parseChapter(source)), source);
});

const BOOK_ROOT = process.env.BOOK_ROOT;
test("Phase 1 gate: every chapter round-trips byte for byte", { skip: !BOOK_ROOT }, () => {
  const dir = join(BOOK_ROOT!, "manuscript");
  const chapters = readdirSync(dir).filter((f) => /^chapter_\d+\.html$/.test(f));
  assert.ok(chapters.length > 0);
  for (const file of chapters) {
    const source = readFileSync(join(dir, file), "utf8");
    const doc = parseChapter(source);
    assert.equal(serializeChapter(doc), source, `${file} changed on round trip`);
    const raw = blockTypes(source).filter((t) => t === "raw").length;
    const canonicalDiff = changedLines(source, serializeChapter(doc, { preferRaw: false }));
    console.log(`${file}: ${doc.childCount} blocks, ${raw} raw, canonical form differs on ${canonicalDiff} lines`);
  }
});
