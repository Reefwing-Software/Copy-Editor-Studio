# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""Manuscript analysis core for Copy Editor.

The package has no third-party dependencies so that it can be frozen into a
single executable and spawned by an editor shell (VS Code extension or Tauri).
"""

from .analysis import analyse_source
from .counts import prose_word_count, visible_word_count
from .manuscript import Block, parse_chapter, parse_document

__all__ = [
    "Block",
    "analyse_source",
    "parse_chapter",
    "parse_document",
    "prose_word_count",
    "visible_word_count",
]

__version__ = "0.1.1"
