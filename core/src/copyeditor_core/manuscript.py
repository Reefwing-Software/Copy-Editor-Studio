# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""Parse a chapter in the Source Code manuscript vocabulary into blocks.

The vocabulary (see the book repository README) is:

| Markup                               | Block kind    |
|--------------------------------------|---------------|
| ``<h1>`` to ``<h6>``                 | ``heading``   |
| ``<p class="epigraph">``             | ``epigraph``  |
| ``<p class="asterism">``             | ``scene_break`` |
| ``<section epub:type="dialog"><p>``  | ``dialogue``  |
| ``<div class="box">`` with ``<pre>`` | ``spell``     |
| ``<div class="box">`` otherwise      | ``console``   |
| any other ``<p>``                    | ``narration`` |

Inline ``<i>`` is recorded as a ``thought`` span and ``<em>`` as an ``emphasis``
span. Each block keeps enough source position data to map a character offset in
its text back to a line and column in the file, which is what editor
diagnostics need.
"""

from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass, field
from html.parser import HTMLParser

PROSE_KINDS = frozenset({"narration", "dialogue"})
HEADING_TAGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
HIDDEN_TAGS = frozenset({"head", "script", "style"})
# Elements whose direct text is outside any block in the manuscript vocabulary.
CONTAINER_TAGS = frozenset({"body", "section", "article", "main", "div", "blockquote"})


@dataclass
class Span:
    kind: str
    start: int
    end: int


@dataclass
class Block:
    kind: str
    text: str
    line: int
    column: int
    spans: list[Span] = field(default_factory=list)
    # (offset in text, source line, source column) for each data chunk
    _chunks: list[tuple[int, int, int]] = field(default_factory=list, repr=False)

    @property
    def is_prose(self) -> bool:
        return self.kind in PROSE_KINDS

    def position(self, offset: int) -> tuple[int, int]:
        """Return the 1-based (line, column) in the source for a text offset.

        Columns are exact unless a character reference (for example ``&gt;``)
        appears earlier on the same source line inside the same chunk.
        """
        if not self._chunks:
            return self.line, self.column
        starts = [c[0] for c in self._chunks]
        index = max(bisect_right(starts, offset) - 1, 0)
        chunk_offset, line, column = self._chunks[index]
        consumed = self.text[chunk_offset:offset]
        newlines = consumed.count("\n")
        if newlines:
            return line + newlines, len(consumed) - consumed.rfind("\n")
        return line, column + len(consumed)


def _classes(attrs: dict[str, str | None]) -> set[str]:
    return set((attrs.get("class") or "").split())


class _ChapterParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[Block] = []
        self.stack: list[tuple[str, dict[str, str | None]]] = []
        self.hidden_depth = 0
        self.current: Block | None = None
        self.block_tag: str | None = None
        self.block_depth = 0
        self.open_spans: list[tuple[str, str, int]] = []
        self.saw_pre = False
        # Non-blank text directly inside a container, outside any block.
        self.unwrapped: list[Block] = []

    def _in_dialog(self) -> bool:
        return any(
            tag == "section" and "dialog" in (attrs.get("epub:type") or "")
            for tag, attrs in self.stack
        )

    def _start_block(self, kind: str, tag: str) -> None:
        line, col = self.getpos()
        self.current = Block(kind=kind, text="", line=line, column=col + 1)
        self.block_tag = tag
        self.block_depth = len(self.stack)
        self.saw_pre = False

    def handle_starttag(self, tag: str, attrs_list: list[tuple[str, str | None]]) -> None:
        attrs = dict(attrs_list)
        if tag in HIDDEN_TAGS:
            self.hidden_depth += 1
        self.stack.append((tag, attrs))
        if self.hidden_depth:
            return

        if self.current is None:
            classes = _classes(attrs)
            if tag in HEADING_TAGS:
                self._start_block("heading", tag)
            elif tag == "div" and "box" in classes:
                self._start_block("console", tag)
            elif tag == "p":
                if "epigraph" in classes:
                    kind = "epigraph"
                elif "asterism" in classes:
                    kind = "scene_break"
                elif self._in_dialog():
                    kind = "dialogue"
                else:
                    kind = "narration"
                self._start_block(kind, tag)
            return

        if tag == "pre":
            self.saw_pre = True
        elif tag == "i":
            self.open_spans.append(("thought", tag, len(self.current.text)))
        elif tag == "em":
            self.open_spans.append(("emphasis", tag, len(self.current.text)))
        elif tag == "br":
            self.current.text += "\n"

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "br" and self.current is not None and not self.hidden_depth:
            self.current.text += "\n"

    def handle_endtag(self, tag: str) -> None:
        # Pop to the matching tag; tolerate sloppy nesting.
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break
        if tag in HIDDEN_TAGS and self.hidden_depth:
            self.hidden_depth -= 1
            return
        if self.current is None:
            return

        for index in range(len(self.open_spans) - 1, -1, -1):
            kind, span_tag, start = self.open_spans[index]
            if span_tag == tag:
                self.current.spans.append(Span(kind, start, len(self.current.text)))
                del self.open_spans[index]
                break

        if tag == self.block_tag and len(self.stack) <= self.block_depth:
            if self.current.kind == "console" and self.saw_pre:
                self.current.kind = "spell"
            self.blocks.append(self.current)
            self.current = None
            self.block_tag = None
            self.open_spans = []

    def handle_data(self, data: str) -> None:
        if self.hidden_depth:
            return
        if self.current is None:
            self._record_unwrapped(data)
            return
        line, col = self.getpos()
        self.current._chunks.append((len(self.current.text), line, col + 1))
        self.current.text += data


    def _record_unwrapped(self, data: str) -> None:
        if not data.strip() or not self.stack or self.stack[-1][0] not in CONTAINER_TAGS:
            return
        if not any(tag == "body" for tag, _ in self.stack):
            return
        line, col = self.getpos()
        lead = len(data) - len(data.lstrip())
        text = data.strip()
        skipped = data[:lead]
        newlines = skipped.count("\n")
        if newlines:
            line, col = line + newlines, len(skipped) - skipped.rfind("\n") - 1
        else:
            col += lead
        block = Block(kind="unwrapped", text=text, line=line, column=col + 1)
        block._chunks.append((0, line, col + 1))
        self.unwrapped.append(block)


def _parse(source: str) -> _ChapterParser:
    parser = _ChapterParser()
    parser.feed(source)
    parser.close()
    return parser


def parse_chapter(source: str) -> list[Block]:
    """Parse chapter XHTML into an ordered list of blocks."""
    return _parse(source).blocks


def parse_document(source: str) -> tuple[list[Block], list[Block]]:
    """Parse chapter XHTML into blocks plus any unwrapped text.

    Unwrapped text sits directly in ``<body>``, ``<section>``, ``<div>`` or a
    similar container. It belongs to no block, so it is not counted as prose and
    no prose rule checks it. It usually means a missing ``<p>``.
    """
    parser = _parse(source)
    return parser.blocks, parser.unwrapped
