# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""One-call chapter analysis used by the CLI and the JSON-RPC service."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import lints
from .counts import DEFAULT_BANDS, Band, count_words, prose_word_count, visible_word_count
from .manuscript import parse_document
from .readability import describe, flesch_reading_ease

CONFIG_FILE = ".copyeditor.json"
ALL_RULES = ("em-dash", "unwrapped-text", "long-sentence", "passive", "adverb", "ai-phrase")


@dataclass
class Config:
    """Per-book settings, read from ``.copyeditor.json`` at the book root.

    Example::

        {
          "rules": {"adverb": false},
          "longSentenceWords": 21,
          "aiPhrases": {"extra": ["a testament to"], "ignore": ["the use of"]},
          "bands": {"opener": [1500, 2500]}
        }
    """

    rules: dict[str, bool] = field(default_factory=lambda: {r: True for r in ALL_RULES})
    long_sentence_words: int = 21
    ai_extra: list[str] = field(default_factory=list)
    ai_ignore: list[str] = field(default_factory=list)
    bands: dict[str, Band] = field(default_factory=lambda: dict(DEFAULT_BANDS))

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> "Config":
        config = cls()
        if not data:
            return config
        for rule, enabled in (data.get("rules") or {}).items():
            config.rules[rule] = bool(enabled)
        config.long_sentence_words = int(data.get("longSentenceWords", config.long_sentence_words))
        phrases = data.get("aiPhrases") or {}
        config.ai_extra = [p.lower() for p in phrases.get("extra", [])]
        config.ai_ignore = [p.lower() for p in phrases.get("ignore", [])]
        for name, (low, high) in (data.get("bands") or {}).items():
            config.bands[name] = Band(name, int(low), int(high))
        return config

    @classmethod
    def find(cls, start: Path) -> "Config":
        """Load the nearest ``.copyeditor.json`` at or above ``start``."""
        for directory in [start, *start.parents] if start.is_dir() else [start.parent, *start.parent.parents]:
            candidate = directory / CONFIG_FILE
            if candidate.is_file():
                return cls.from_dict(json.loads(candidate.read_text(encoding="utf-8")))
        return cls()

    def phrases(self) -> list[str]:
        ignored = set(self.ai_ignore)
        merged = {p for p in lints.default_ai_phrases() if p not in ignored} | set(self.ai_extra)
        return sorted(merged, key=len, reverse=True)


def analyse_source(source: str, config: Config | None = None, band: str | None = None) -> dict[str, Any]:
    """Analyse one chapter's XHTML and return a JSON-serialisable report."""
    config = config or Config()
    blocks, stray = parse_document(source)

    issues: list[lints.Issue] = []
    if config.rules.get("em-dash", True):
        issues += lints.em_dashes(source)
    if config.rules.get("unwrapped-text", True):
        issues += lints.unwrapped(stray)
    if config.rules.get("long-sentence", True):
        issues += lints.long_sentences(blocks, config.long_sentence_words)
    if config.rules.get("passive", True):
        issues += lints.passive_voice(blocks)
    if config.rules.get("adverb", True):
        issues += lints.adverbs(blocks)
    if config.rules.get("ai-phrase", True):
        issues += lints.ai_phrases(blocks, config.phrases())
    issues.sort(key=lambda i: (i.line, i.column, i.rule))

    prose_sentences = [m.group(0) for b in blocks if b.is_prose for m in lints.sentences(b.text)]
    prose_words = [w for s in prose_sentences for w in re.findall(r"[A-Za-z’']+", s)]
    prose = prose_word_count(blocks)
    score = flesch_reading_ease(prose_words, len(prose_sentences))

    counts_by_rule: dict[str, int] = {}
    for issue in issues:
        counts_by_rule[issue.rule] = counts_by_rule.get(issue.rule, 0) + 1

    report: dict[str, Any] = {
        "counts": {
            "visible": visible_word_count(source),
            "prose": prose,
            "sentences": len(prose_sentences),
            "averageSentenceLength": round(prose / len(prose_sentences), 1) if prose_sentences else 0.0,
            "blocks": {kind: sum(1 for b in blocks if b.kind == kind) for kind in sorted({b.kind for b in blocks})},
            "consoleWords": sum(count_words(b.text) for b in blocks if b.kind in {"console", "spell"}),
        },
        "readability": {"fleschReadingEase": score, "description": describe(score)},
        "issues": [i.to_dict() for i in issues],
        "issueCounts": counts_by_rule,
    }
    if band:
        chosen = config.bands.get(band)
        if chosen is None:
            raise ValueError(f"unknown band: {band}")
        report["band"] = {"name": chosen.name, "low": chosen.low, "high": chosen.high, "status": chosen.status(prose)}
    return report
