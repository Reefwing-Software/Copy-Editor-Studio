# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""House-style lints, ported from Copy Editor AI and made position-aware.

Copy Editor AI injected ``<mark>`` tags into rendered HTML. These lints instead
return issues with source line and column ranges, which an editor shell turns
into diagnostics or decorations without touching the document.

Passive voice and adverb detection are deliberately simple pattern heuristics
(no NLTK), reported at ``info`` or ``hint`` severity. They are prompts to look,
not errors.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from functools import lru_cache
from importlib import resources
from typing import Iterable, Iterator

from .counts import count_words
from .manuscript import Block

SEVERITIES = ("error", "warning", "info", "hint")

SENTENCE = re.compile(r"\S[^.!?…]*(?:[.!?…]+[\"”’')\]]*|$)")

_IRREGULAR_PARTICIPLES = (
    "begun broken brought built bought caught chosen done drawn driven eaten fallen felt "
    "forgotten forgiven found frozen given gone grown heard held hidden hit hurt kept known "
    "laid led left lent lost made meant met paid put read ridden rung risen run said seen "
    "sent set shaken shown shut sold spent spoken spun stolen struck stuck sung sworn taken "
    "taught thrown told torn understood woken won worn written"
).split()

PASSIVE = re.compile(
    r"\b(?:am|is|are|was|were|be|been|being|get|gets|got|gotten)\s+"
    r"(?:\w+ly\s+)?"
    r"(\w+ed|" + "|".join(_IRREGULAR_PARTICIPLES) + r")\b",
    re.IGNORECASE,
)

ADVERB = re.compile(r"\b\w{3,}ly\b", re.IGNORECASE)

# Common -ly words that are not adverbs, or are too frequent to be useful.
ADVERB_STOPLIST = frozenset(
    """
    only family early likely unlikely ugly holy belly bully jelly reply apply supply rely
    july italy silly friendly unfriendly lonely lovely daily weekly monthly yearly hourly
    nightly costly deadly elderly lively orderly fly ally rally tally assembly anomaly
    butterfly melancholy monopoly homily lily jolly folly curly burly surly wily oily
    chilly hilly smelly woolly bodily
    """.split()
)


@dataclass
class Issue:
    rule: str
    severity: str
    message: str
    line: int
    column: int
    end_line: int
    end_column: int
    excerpt: str
    block: int | None = None

    def to_dict(self) -> dict:
        data = asdict(self)
        return {
            "rule": data["rule"],
            "severity": data["severity"],
            "message": data["message"],
            "range": {
                "start": {"line": data["line"], "column": data["column"]},
                "end": {"line": data["end_line"], "column": data["end_column"]},
            },
            "excerpt": data["excerpt"],
            "block": data["block"],
        }


@lru_cache(maxsize=1)
def default_ai_phrases() -> tuple[str, ...]:
    text = resources.files("copyeditor_core").joinpath("data/ai_phrases.txt").read_text(encoding="utf-8")
    return tuple(sorted({p.strip().lower() for p in text.splitlines() if p.strip()}, key=len, reverse=True))


def sentences(text: str) -> Iterator[re.Match[str]]:
    return SENTENCE.finditer(text)


def _issue(rule: str, severity: str, message: str, block: Block, index: int | None, start: int, end: int) -> Issue:
    line, column = block.position(start)
    end_line, end_column = block.position(end)
    excerpt = " ".join(block.text[start:end].split())
    return Issue(rule, severity, message, line, column, end_line, end_column, excerpt, index)


def em_dashes(source: str) -> Iterator[Issue]:
    """House style: no em dashes anywhere in the file, markup included."""
    for number, text in enumerate(source.splitlines(), 1):
        for match in re.finditer("\u2014", text):
            col = match.start() + 1
            yield Issue("em-dash", "error", "Em dash: use a colon, semicolon, parentheses or a full stop",
                        number, col, number, col + 1, text.strip()[:80])


def unwrapped(blocks: list[Block]) -> Iterator[Issue]:
    """Text outside any block is invisible to the prose rules, so say so."""
    for block in blocks:
        yield _issue("unwrapped-text", "warning",
                     "Text outside a paragraph is not checked or counted as prose: wrap it in <p>",
                     block, None, 0, len(block.text))


def long_sentences(blocks: list[Block], limit: int) -> Iterator[Issue]:
    for index, block in enumerate(blocks):
        if not block.is_prose:
            continue
        for match in sentences(block.text):
            words = count_words(match.group(0))
            if words > limit:
                yield _issue("long-sentence", "info", f"Long sentence: {words} words (limit {limit})",
                             block, index, match.start(), match.end())


def passive_voice(blocks: list[Block]) -> Iterator[Issue]:
    for index, block in enumerate(blocks):
        if not block.is_prose:
            continue
        for match in PASSIVE.finditer(block.text):
            yield _issue("passive", "info", "Possible passive voice", block, index, match.start(), match.end())


def adverbs(blocks: list[Block]) -> Iterator[Issue]:
    for index, block in enumerate(blocks):
        if not block.is_prose:
            continue
        for match in ADVERB.finditer(block.text):
            if match.group(0).lower() in ADVERB_STOPLIST:
                continue
            yield _issue("adverb", "hint", f"Adverb: {match.group(0)}", block, index, match.start(), match.end())


def ai_phrases(blocks: list[Block], phrases: Iterable[str]) -> Iterator[Issue]:
    phrases = list(phrases)
    if not phrases:
        return
    pattern = re.compile(r"\b(?:" + "|".join(re.escape(p) for p in phrases) + r")\b", re.IGNORECASE)
    for index, block in enumerate(blocks):
        if block.kind not in {"narration", "dialogue", "epigraph"}:
            continue
        for match in pattern.finditer(block.text):
            yield _issue("ai-phrase", "warning", f"Overused AI phrase: \"{match.group(0)}\"",
                         block, index, match.start(), match.end())
