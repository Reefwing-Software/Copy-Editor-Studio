# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""Flesch reading ease without third-party dependencies.

    FRE = 206.835 - 1.015 (words / sentences) - 84.6 (syllables / words)

Syllables are estimated by counting vowel groups with the usual English
corrections (silent final e, -le endings). The estimate is within one or two
points of dictionary-based counters on fiction prose, which is adequate for a
trend indicator. Copy Editor AI reported no score below 100 words; that rule is
kept.
"""

from __future__ import annotations

import re

MIN_WORDS = 100
_VOWEL_GROUPS = re.compile(r"[aeiouy]+")


def syllables(word: str) -> int:
    w = word.lower().strip("'’")
    if not w:
        return 0
    if len(w) <= 3:
        return 1
    count = len(_VOWEL_GROUPS.findall(w))
    if w.endswith("e") and not w.endswith(("le", "ee", "ye")):
        count -= 1
    if w.endswith("le") and len(w) > 2 and w[-3] not in "aeiouy":
        count = max(count, 2)
    return max(count, 1)


def flesch_reading_ease(words: list[str], sentence_count: int) -> float | None:
    if len(words) < MIN_WORDS or sentence_count == 0:
        return None
    total_syllables = sum(syllables(w) for w in words)
    score = 206.835 - 1.015 * (len(words) / sentence_count) - 84.6 * (total_syllables / len(words))
    return round(score, 1)


def describe(score: float | None) -> str:
    if score is None:
        return "Not enough text"
    if score >= 90:
        return "Very easy"
    if score >= 80:
        return "Easy"
    if score >= 70:
        return "Fairly easy"
    if score >= 60:
        return "Standard"
    if score >= 50:
        return "Fairly difficult"
    if score >= 30:
        return "Difficult"
    return "Very difficult"
