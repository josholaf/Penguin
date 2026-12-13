<p align="center">
  <img src="build/icon.png" width="128" alt="Penguin app icon" />
</p>

<h1 align="center">Penguin</h1>

<p align="center">
  <strong>Your PDFs. Your folder. Your reader.</strong><br />
  A calm, local-first library and professional PDF reader for Windows.<br />
  No uploads. No accounts. No cloud required.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white" alt="Platform: Windows 10/11" />
  <img src="https://img.shields.io/badge/Electron-47848F?logo=electron&logoColor=white" alt="Built with Electron" />
  <img src="https://img.shields.io/badge/React_%2B_TypeScript-61DAFB?logo=react&logoColor=black" alt="React and TypeScript" />
  <img src="https://img.shields.io/badge/100%25-Local--first-2E7D32" alt="100% local-first" />
</p>

Pick a folder containing PDFs and Penguin indexes it in place — files are
never copied, moved, or uploaded. Added, renamed, replaced, and deleted
PDFs are picked up automatically. Reading progress, bookmarks, highlights,
notes, collections, and settings live locally in SQLite, on your machine,
under your control.

## Screenshots

![Penguin library](docs/screenshots/library.png)

*The library — covers, collections, and reading progress at a glance.*

![Penguin reader](docs/screenshots/reader.png)

*The reader — Mozilla's official PDF.js viewer, bridged to Penguin for progress, annotations, and narration.*

![Penguin settings](docs/screenshots/settings-library.png)

*Settings — manage library folders; removing one only unregisters it, your files are never touched.*

## Why Penguin

- **Truly local-first** — everything runs on your disk. The only network
  use is at development/build time; reading never phones home.
- **Your folder, as-is** — no import step, no duplicate files, no lock-in.
  Leave Penguin at any time and your PDFs are exactly where you left them.
- **A proper reading room** — virtualized multi-layout reader, table of
  contents, in-document search, annotations, collections, and themes.
- **Listen, too** — text-to-speech narration with downloadable offline
  Piper voices, or your system's built-in voice.

## Features

- **Folder-based library** — recursive scan of one or more library folders,
  with automatic watching (rename detection preserves progress, favorites,
  bookmarks, and annotations).
- **Library views** — grid and list, Continue Reading shelf, sidebar
  navigation (All, Reading, Recently Added/Opened, Completed, Favorites,
  Collections), search by title/author/subject, sorting, status filters.
- **Metadata & covers** — title, author, subject, page count, and creation
  date extracted with PDF.js; first-page thumbnails generated in the
  background. Missing metadata falls back to the filename.
- **Professional reader** — Mozilla’s official PDF.js viewer (the
  Firefox-style interface: thumbnail/outline sidebar, find bar, zoom menu,
  secondary toolbar) embedded same-origin and bridged to Penguin for
  progress, narration, and persistence of Mozilla’s native editor
  annotations. Page layout (single / continuous / two-page) is set in
  Settings and applies live.
- **Reading progress** — saved automatically per document and restored on
  reopen.
- **Annotations** — Mozilla’s native Highlight and Free Text editors from
  the viewer toolbar (five colours, delete from the editor popup);
  Penguin persists them locally and restores them on reopen. Personal
  bookmarks are stored separately.
- **Narration** — listen to documents with system text-to-speech or
  downloadable offline Piper voices, managed from Settings.
- **Reader left rail** — slim icon rail (Contents, Search, Bookmarks,
  Notes) toggles each panel in one click; clicking the active icon again
  hides the sidebar.
- **Document management** — open, rename the file, reveal in folder,
  favorite, move between collections, export a copy, remove from library
  (original file untouched), or delete via the Recycle Bin.
- **Collections** — right-click a collection in the sidebar for Edit,
  Edit icon (searchable picker over all 1,600+ open-source Lucide icons,
  with colour), and Delete. Documents can be moved to a collection from
  their right-click menu.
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

## Get started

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

## Build Windows installers

```powershell
npm run build:win
```

Produces in `release/`:

- `Penguin-<version>-x64-setup.exe` — NSIS installer (per-user or custom path)
- `Penguin-<version>-x64-portable.exe` — portable executable, no install

For a quick unpacked build (no installer): `npm run pack:dir`.
Windows builds automatically fetch the Piper text-to-speech runtime into
`resources/piper/` (gitignored) via a pre-build script. Close any running
Penguin window before packaging if native-module files are locked by the
running app.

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
  (`%APPDATA%\Penguin\pdf-library.sqlite` on Windows; an existing
  PDF Library profile is migrated automatically on first launch).
  Documents are keyed by file path with rename detection via size +
  modification time.
- **Offline**: everything runs locally; the only network use is at
  development/build time.

## Tech stack

Electron · React + TypeScript · Vite · Mozilla PDF.js · SQLite
(better-sqlite3) · Zustand · Tailwind CSS · Lucide icons · Electron Builder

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

## App icon

The penguin artwork ships as `build/icon.ico` (multi-size Windows icon,
vector source in `build/icon.svg`). `build/icon.png` — used above and by
packaging — is exported from the ICO's largest frame:

```powershell
python scripts/make-icon.py   # writes build/icon.png from build/icon.ico
```
