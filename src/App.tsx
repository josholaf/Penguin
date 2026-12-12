import { useEffect } from 'react';
import { BookOpen, FolderOpen, Library as LibraryIcon, Loader2, MonitorSmartphone, ShieldCheck, Search, Bookmark } from 'lucide-react';
import { useLibraryStore } from './store';
import { LibraryShell } from './components/Library';
import { Reader } from './components/Reader';
import { PenguinIcon } from './components/PenguinIcon';

function WelcomeScreen() {
  const selectFolder = useLibraryStore((s) => s.selectFolder);
  const loading = useLibraryStore((s) => s.loading);
  const isElectron = useLibraryStore((s) => s.isElectron);
  const error = useLibraryStore((s) => s.error);

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[#f4f2ec] px-6 py-10 dark:bg-[#141518]">
      <div className="grid w-full max-w-4xl items-center gap-10 md:grid-cols-[1.15fr_1fr]">
        <div>
          <div className="mb-5 flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-lift ring-1 ring-black/10"><PenguinIcon className="h-9 w-9" /></span>
            <span className="text-lg font-bold">Penguin</span>
          </div>
          <h1 className="font-serif text-4xl font-bold leading-tight">Your books,<br />on your computer.</h1>
          <p className="mt-3 max-w-md text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300">
            Pick the folder where your PDFs live. Penguin indexes it in place — no copying,
            no uploading — and turns it into a personal library with a proper reading room.
          </p>
          <ul className="mt-6 space-y-3 text-sm text-neutral-600 dark:text-neutral-300">
            <li className="flex gap-2.5"><LibraryIcon className="mt-0.5 h-4 w-4 shrink-0 text-accent" /> Covers, titles, authors, and page counts extracted automatically</li>
            <li className="flex gap-2.5"><BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-accent" /> Reading progress saved per book and restored where you left off</li>
            <li className="flex gap-2.5"><Search className="mt-0.5 h-4 w-4 shrink-0 text-accent" /> Search inside documents, highlight, underline, and take notes</li>
            <li className="flex gap-2.5"><Bookmark className="mt-0.5 h-4 w-4 shrink-0 text-accent" /> Bookmarks, collections, and favorites — all stored locally</li>
          </ul>
        </div>

        <div className="rounded-3xl border border-black/[0.08] bg-white p-6 shadow-lift dark:border-white/[0.09] dark:bg-[#1d1f24]">
          <MonitorSmartphone className="mb-3 h-8 w-8 text-accent" strokeWidth={1.5} />
          <h2 className="text-lg font-semibold">Open your library folder</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
            Choose any folder containing PDFs — subfolders are included. Your files stay
            exactly where they are; new, renamed, or deleted PDFs are detected automatically.
          </p>
          <div className="mt-3 rounded-xl bg-black/[0.04] px-3 py-2.5 font-mono text-[11px] leading-relaxed text-neutral-500 dark:bg-white/[0.06] dark:text-neutral-400">
            Documents/My Library/<br />
            &nbsp;&nbsp;Anatomy.pdf<br />
            &nbsp;&nbsp;Pharmacology.pdf<br />
            &nbsp;&nbsp;Anaesthesia/Principles.pdf
          </div>
          {error && (
            <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700 dark:bg-red-900/25 dark:text-red-300">{error}</p>
          )}
          <button
            onClick={() => void selectFolder()}
            disabled={loading || !isElectron}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" />}
            {isElectron ? 'Select library folder' : 'Desktop app required'}
          </button>
          {!isElectron && (
            <p className="mt-2 text-center text-xs text-neutral-400">You are viewing this in a browser. Launch the packaged desktop app to open a folder.</p>
          )}
          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-neutral-400">
            <ShieldCheck className="h-3.5 w-3.5" /> Fully local and offline. Nothing leaves your machine.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const loaded = useLibraryStore((s) => s.loaded);
  const libraries = useLibraryStore((s) => s.libraries);
  const openDocumentId = useLibraryStore((s) => s.openDocumentId);
  const settings = useLibraryStore((s) => s.settings);
  const error = useLibraryStore((s) => s.error);
  const isElectron = useLibraryStore((s) => s.isElectron);
  const load = useLibraryStore((s) => s.load);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const root = document.documentElement;
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    const dark = settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
    root.classList.toggle('dark', dark);
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.dataset.accent = settings.accent;
  }, [settings.theme, settings.accent]);

  if (!loaded) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#f4f2ec] dark:bg-[#141518]">
        <Loader2 className="h-8 w-8 animate-spin text-accent" />
        <p className="text-sm text-neutral-500">Opening your library…</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {error && isElectron && !openDocumentId && libraries.length > 0 && (
        <div className="z-40 bg-red-700 px-4 py-1.5 text-center text-xs text-white">{error}</div>
      )}
      <div className="min-h-0 flex-1">
        {openDocumentId ? (
          <Reader key={openDocumentId} documentId={openDocumentId} />
        ) : libraries.length === 0 ? (
          <WelcomeScreen />
        ) : (
          <LibraryShell />
        )}
      </div>
    </div>
  );
}
