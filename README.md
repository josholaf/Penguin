# PDF Library

A local-first desktop PDF library and professional reader for Windows.
Pick a folder containing PDFs and the app indexes it in place — files are
never copied, moved, or uploaded. Reading progress, bookmarks, highlights,
notes, collections, and settings are stored locally in SQLite.

Built with Electron, React + TypeScript, Vite, Mozilla PDF.js, SQLite
(better-sqlite3), Zustand, Tailwind CSS, and Lucide icons. Packaged with
Electron Builder (NSIS installer + portable executable).

## Features

- **Folder-based library** — recursive scan of one or more library folders,
  with automatic watching: added, renamed, replaced, and deleted PDFs are
  picked up without a manual rescan (rename detection preserves progress,
  favorites, bookmarks, and annotations).
- **Library views** — grid and list, Continue Reading shelf, sidebar
  navigation (All, Reading, Recently Added/Opened, Completed, Favorites,
  Collections), search by title/author/subject, sorting, status filters.
- **Metadata & covers** — title, author, subject, page count, and creation
  date extracted with PDF.js; first-page thumbnails generated in the
  background. Missing metadata falls back to the filename.
- **Professional reader** — single-page, continuous-scroll, and two-page
  layouts; fit-width / fit-page / percentage zoom; virtualized rendering
  (only nearby pages are kept in memory); selectable text; table of
  contents from the PDF outline; in-document text search with hit list;
  fullscreen; print current page; export a copy.
- **Reading progress** — saved automatically per document and restored on
  reopen.
- **Annotations** — highlight selected text in four colours (yellow, green,
  pink, blue — light tints blended so text stays readable), underline,
  and notes; personal bookmarks. All stored locally.
- **Reader left rail** — slim icon rail (Contents, Search, Bookmarks,
  Notes) toggles each panel in one click; clicking the active icon again
  hides the sidebar.
- **Document management** — open, rename the file, reveal in folder,
  favorite, move between collections, export a copy, remove from library
  (original file untouched), or delete via the Recycle Bin.
- **Collections** — right-click a collection in the sidebar for Edit,
  Edit icon (searchable picker over all 1,600+ open-source Lucide icons),
  and Delete.
  Documents can be moved to a collection from their right-click menu.
- **Themes** — light, dark, and system, plus four accent colours
  (red, blue, green, violet). Theme and accent are changed in Settings.

### Keyboard shortcuts (reader)

| Key | Action |
| --- | --- |
| `PageUp` / `PageDown`, `↑` / `↓`, `Space` | Slow scroll (smooth) |
| `←` / `→`, `Home` / `End` | Previous / next page |
| `+` / `-`, `0` | Zoom in / out, fit width |
| `Ctrl+F` | Search in document |
| `B` | Bookmark current page |
| `T` | Toggle sidebar (or use the left icon rail) |
| `1` / `2` / `3` | Single / continuous / two-page layout |
| `F` | Fullscreen |
| `Esc` | Back to library |

## Develop

Prerequisites: Node.js 22+, npm. Python 3 is used only for the helper
scripts (icon/sample generation).

```powershell
npm install
npm run rebuild:electron   # fetch the Electron-ABI better-sqlite3 prebuild
npm run dev                # Vite + Electron with hot reload
```

> The `rebuild:electron` step matters: `npm install` builds better-sqlite3
> for your system Node's ABI, which Electron cannot load. The script
> downloads the matching Electron prebuild instead of compiling.

If your npm blocks install scripts (recent npm versions prompt with
`install-scripts approve`), approve `electron`, `esbuild`, and
`better-sqlite3`, then re-run `node node_modules/electron/install.js` if the
Electron binary is missing.

### Sample PDFs for testing

```powershell
python scripts/make-sample-pdfs.py   # writes ./test-library/*.pdf
npm run start                          # production build + launch
```

Then select the `test-library` folder in the app. The samples include
embedded metadata, a PDF outline, and a file with no metadata (filename
fallback).

### Icon

```powershell
python scripts/make-icon.py   # regenerates build/icon.png (512x512)
```

## Build Windows installers

```powershell
npm run build:win
```

Produces in `release/`:

- `PDF Library-<version>-x64-setup.exe` — NSIS installer (per-user or custom path)
- `PDF Library-<version>-x64-portable.exe` — portable executable, no install

For a quick unpacked build (no installer): `npm run pack:dir`.
Close any running PDF Library window before packaging if native-module
files are locked by the running app.

## How it works

```
Electron main ── filesystem watchers, SQLite, pdffile:// protocol, dialogs
      │            (context-isolated preload exposes a typed window.api)
React renderer ── library UI + PDF.js reader (virtualized pages, text layer)
      └── Zustand store ── background metadata/thumbnail extraction queue
```

- **Security**: `contextIsolation` on, `nodeIntegration` off, sandboxed
  preload exposing only approved IPC methods, all inputs validated in the
  main process, and filesystem access restricted to registered library
  folders (the `pdffile://` protocol refuses paths outside them).
- **Storage**: SQLite database in the OS app-data folder
  (`%APPDATA%\PDF Library\pdf-library.sqlite` on Windows). Documents are
  keyed by file path with rename detection via size + modification time.
- **Offline**: everything runs locally; the only network use is at
  development/build time.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Development (Vite + Electron) |
| `npm run build` | Production renderer + main/preload bundles |
| `npm run typecheck` | TypeScript checks (renderer, main, preload) |
| `npm run start` | Build and launch the production app |
| `npm run rebuild:electron` | Electron-ABI better-sqlite3 prebuild |
| `npm run build:win` | Windows installer + portable executable |
| `npm run pack:dir` | Unpacked Windows build in `release/win-unpacked/` |
