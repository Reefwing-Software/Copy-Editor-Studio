# Copy Editor Studio

Writing tools for a novel kept as EPUB 3 XHTML in Git. The project is the successor to Copy Editor
and Copy Editor AI.

| Directory | Contents | Status |
| --- | --- | --- |
| `core/` | `copyeditor-core`: dependency-free Python analysis service (word counts, house-style lints, readability, JSON-RPC) | Phase 0, complete |
| `extension/` | VS Code extension: prose editor that round-trips chapter XHTML, Problems panel, word count status bar | Phase 1, first version |

The book repository remains the single source of truth. Chapters are never converted to another
storage format; exports (EPUB, manuscript DOCX, Royal Road HTML) are generated from them in a
later phase.

## Quick start

```bash
pip install -e core
cd extension && npm install && npm run package
code --install-extension copy-editor-studio-0.1.1.vsix
```

Open the book repository in VS Code. Then open a chapter and choose **Open in Prose Editor** from the
editor title bar.

## Gates

| Phase | Gate | Command |
| --- | --- | --- |
| 0 | Visible word counts equal `make validate` for every chapter | `copyeditor-core parity BOOK_ROOT` |
| 1 | Open and save of every chapter is byte-identical | `BOOK_ROOT=... npm test` in `extension/` |

## Licence

MIT
