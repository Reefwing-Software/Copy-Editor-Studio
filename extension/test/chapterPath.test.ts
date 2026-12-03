import { strict as assert } from "node:assert";
import { test } from "node:test";
import { isChapterPath, skipReason } from "../src/chapterPath";

test("numbered chapters are analysed", () => {
  assert.ok(isChapterPath("/book/manuscript/chapter_99.html"));
  assert.ok(isChapterPath("C:\\book\\manuscript\\chapter_1.html"));
  assert.equal(skipReason("/book/manuscript/chapter_99.html"), undefined);
});

test("near misses in a manuscript folder get a reason", () => {
  for (const name of ["chapter_test.html", "Chapter_1.html", "chapter_1.xhtml", "notes.htm"]) {
    const reason = skipReason(`/book/manuscript/${name}`);
    assert.ok(reason?.startsWith(`${name} is not analysed`), name);
  }
});

test("files outside a manuscript folder or not markup are ignored quietly", () => {
  assert.equal(skipReason("/book/notes/chapter_test.html"), undefined);
  assert.equal(skipReason("/book/manuscript/outline.md"), undefined);
  assert.equal(skipReason("/book/manuscript/chapter_1.html.git"), undefined);
});
