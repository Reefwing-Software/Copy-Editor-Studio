# Copy Editor Studio (VS Code extension)

A prose editor for chapters written as EPUB 3 XHTML in a Git repository. It shows dialogue,
interior thought, console boxes and ArcaneScript spells as formatted text. On save it writes the
same XHTML back: blocks you did not edit keep their bytes exactly, and edited blocks use the house
format.

## Features

- **Prose view** for `manuscript/chapter_*.html`. Choose *Open in Prose Editor* from the editor
  title bar, or *Reopen Editor With...*, to switch between the prose view and the XHTML source.
- **Block types:** narration, dialogue section, console box, spell, scene break, epigraph and
  heading. Markup the editor does not model is kept unchanged as a read-only source block.
- **Live analysis** from `copyeditor-core`. Issues appear in the Problems panel and as underlines
  in the prose view. The status bar shows visible and prose word counts. Text outside a paragraph
  is flagged, because it is neither counted nor checked.
- **Only numbered chapters are analysed.** A markup file in `manuscript/` with any other name, such
  as `chapter_test.html`, gets a one-time notice and a line in the *Copy Editor Studio* output
  channel saying why it was skipped.
- **Make check:** *Copy Editor: Run make check* runs the book's continuity gate in a terminal.

## Keys

| Action | Key |
| --- | --- |
| Narration, dialogue, console, spell | Cmd/Ctrl+Alt+1 to 4 |
| Scene break | Cmd/Ctrl+Shift+Enter |
| Thought (`<i>`), emphasis (`<em>`), bold, inline code | Cmd/Ctrl+I, Cmd/Ctrl+E, Cmd/Ctrl+B, Cmd/Ctrl+Shift+C |
| Leave a dialogue or console block | Enter on an empty last line |
| Leave a spell block | Cmd/Ctrl+Enter |

## Setup

```bash
pip install -e ../core          # into the Python that VS Code should use
code --install-extension copy-editor-studio-0.1.1.vsix
```

If `python3` on your PATH is not the interpreter where `copyeditor-core` is installed, set
`copyEditorStudio.pythonPath`. To assign chapter length bands, add `chapterBands` to
`.copyeditor.json` at the book root:

```json
{ "chapterBands": { "1": "opener", "2": "opener", "4": "standard", "6": "setpiece" } }
```

## Development

```bash
npm install
npm run build
npm test                                             # unit tests
BOOK_ROOT=~/path/to/book npm test    # plus the round-trip gate on real chapters
npm run package                                      # builds the .vsix
```
