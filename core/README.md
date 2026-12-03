# copyeditor-core

The analysis core for the next version of Copy Editor. It reads chapters written in the Source Code
manuscript vocabulary (EPUB 3 XHTML), and it reports word counts and house-style issues with source
positions. An editor shell (a VS Code extension first, possibly Tauri later) calls it as a
long-running JSON-RPC service.

This is Phase 0 of the plan. It has no third-party dependencies, so it can later be frozen into a
single executable.

## Install and run

```bash
cd core
python3 -m venv .venv && . .venv/bin/activate
pip install -e '.[test]'
pytest -q

copyeditor-core count  ~/path/to/book/manuscript/chapter_*.html
copyeditor-core lint   ~/path/to/book/manuscript/chapter_*.html          # errors and warnings
copyeditor-core lint   --all ~/path/to/book/manuscript/chapter_4.html    # plus info and hints
copyeditor-core analyse --band standard ~/path/to/book/manuscript/chapter_4.html
copyeditor-core parity ~/path/to/book                                    # Phase 0 gate
copyeditor-core serve                                                                    # JSON-RPC on stdio
```

## Word counts

| Count | Definition | Used for |
| --- | --- | --- |
| Visible | All text outside `head`, `script` and `style`, using the regex in `tools/validate_repo.py` | Progress tracking; must equal `make validate` |
| Prose | Narration and dialogue blocks only (no headings, epigraphs, console boxes or spells) | Chapter length bands |

`copyeditor-core parity BOOK_ROOT` runs the book's own validator and compares its visible counts with
the core's, chapter by chapter.

## Block model

| Markup | Block kind |
| --- | --- |
| `<h1>` to `<h6>` | `heading` |
| `<p class="epigraph">` | `epigraph` |
| `<p class="asterism">` | `scene_break` |
| `<section epub:type="dialog"><p>` | `dialogue` |
| `<div class="box">` containing `<pre>` | `spell` |
| `<div class="box">` otherwise | `console` |
| any other `<p>` | `narration` |

Inline `<i>` becomes a `thought` span, and inline `<em>` becomes an `emphasis` span.

## Rules

| Rule | Severity | Scope | Notes |
| --- | --- | --- | --- |
| `em-dash` | error | Whole file | Same check as `make validate`; `lint` exits 1 |
| `unwrapped-text` | warning | Text directly in `<body>`, `<section>` or `<div>` | Such text is not counted or checked; usually a missing `<p>` |
| `ai-phrase` | warning | Narration, dialogue, epigraph | List from Copy Editor AI (`data/ai_phrases.txt`) |
| `long-sentence` | info | Narration, dialogue | More than 21 words by default |
| `passive` | info | Narration, dialogue | Pattern heuristic: a form of *be* or *get*, then a participle |
| `adverb` | hint | Narration, dialogue | `-ly` words, minus a stoplist of common non-adverbs |

Flesch reading ease is calculated on prose only. It is reported once a chapter reaches 100 words.

## Per-book configuration

Put a `.copyeditor.json` file at the book root:

```json
{
  "rules": { "adverb": false },
  "longSentenceWords": 25,
  "aiPhrases": { "extra": ["a testament to"], "ignore": ["the use of"] },
  "bands": { "opener": [1500, 2500], "standard": [3000, 4500], "setpiece": [5000, 7000] }
}
```

## JSON-RPC methods

The service reads one JSON-RPC 2.0 request per line and writes one response per line.

| Method | Params | Result |
| --- | --- | --- |
| `ping` | none | `"pong"` |
| `version` | none | Version string |
| `count` | `source` | `{visible, prose}` |
| `analyse` | `source`, optional `path` (for config lookup) and `band` | Report |
| `analyseFile` | `path`, optional `band` | Report |
| `shutdown` | none | `null`, then the service exits |

Each issue has a 1-based `range.start` and `range.end` (line and column), a `rule`, a `severity`, a
`message` and an `excerpt`. A column can drift by a few characters on a line where a character
reference such as `&gt;` appears before the issue.
