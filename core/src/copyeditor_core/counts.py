# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""Word counts and chapter length bands.

``visible_word_count`` reproduces ``tools/validate_repo.py`` in the book
repository exactly, so the editor and ``make validate`` never disagree. Any
change here must be matched there, and the parity check
(``copyeditor-core parity``) exists to prove it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from html.parser import HTMLParser

from .manuscript import Block, parse_chapter

WORD = re.compile(r"\b[\w]+(?:['’][\w]+)*\b")


class _VisibleTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.hidden_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"head", "script", "style"}:
            self.hidden_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in {"head", "script", "style"} and self.hidden_depth:
            self.hidden_depth -= 1

    def handle_data(self, data: str) -> None:
        if not self.hidden_depth:
            self.parts.append(data)


def count_words(text: str) -> int:
    return len(WORD.findall(text))


def visible_word_count(source: str) -> int:
    """Visible words: prose, console output and spell code; markup excluded."""
    parser = _VisibleTextParser()
    parser.feed(source)
    return count_words(" ".join(parser.parts))


def prose_word_count(source_or_blocks: str | list[Block]) -> int:
    """Prose-only words: narration and dialogue, used for length bands."""
    blocks = parse_chapter(source_or_blocks) if isinstance(source_or_blocks, str) else source_or_blocks
    return sum(count_words(b.text) for b in blocks if b.is_prose)


@dataclass(frozen=True)
class Band:
    name: str
    low: int
    high: int

    def status(self, words: int) -> str:
        if words < self.low:
            return "under"
        if words > self.high:
            return "over"
        return "within"


DEFAULT_BANDS: dict[str, Band] = {
    "opener": Band("opener", 1500, 2500),
    "standard": Band("standard", 3000, 4500),
    "setpiece": Band("setpiece", 5000, 7000),
}
