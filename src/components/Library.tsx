import { createElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle, Archive, ArrowLeft, ArrowRight, ArrowRightLeft, Baby, BookOpen, Bookmark, Brain, Briefcase, Compass,
  CalendarPlus, Check, CheckCircle2, ChevronsUpDown, Clock, Download, ExternalLink, EyeOff, FileText, FlaskConical,
  Folder, FolderOpen, Globe, GraduationCap, Headphones, Heart, HeartPulse, Home, Languages, LayoutGrid,
  Library as LibraryIcon, List, Loader2, MoreVertical, NotebookPen, Palette, Pencil, Pill, Plus,
  RefreshCw, RotateCw, Search, Settings as SettingsIcon, Sparkles, Star, Stethoscope, Target, Trash2, X,
  icons as lucideIcons,
} from 'lucide-react';
import type { AccentColor, Collection, DownloadRecord, PdfDocumentRecord, TtsVoiceInfo } from '@shared/types';
import { useLibraryStore, type NavView, type SortKey, type StatusFilter } from '../store';
import { displayTitle, formatFileSize, formatRelativeTime } from '../lib/pdf';
import { MenuSelect } from './MenuSelect';
import { PenguinIcon } from './PenguinIcon';
import pkgJson from '../../package.json';

const COLLECTION_COLORS = ['#b42318', '#175cd3', '#067647', '#93370d', '#6941c6', '#363f72', '#b54708', '#027a48'];

const ACCENT_OPTIONS: { id: AccentColor; label: string; hex: string }[] = [
  { id: 'red', label: 'Red', hex: '#b42318' },
  { id: 'blue', label: 'Blue', hex: '#175cd3' },
  { id: 'green', label: 'Green', hex: '#067647' },
  { id: 'violet', label: 'Violet', hex: '#6941c6' },
];

/** Open-source Lucide icons a collection can wear. Keys are stored in SQLite. */
const COLLECTION_ICONS = {
  folder: Folder,
  book: BookOpen,
  library: LibraryIcon,
  bookmark: Bookmark,
  star: Star,
  heart: Heart,
  graduation: GraduationCap,
  medical: Stethoscope,
  pulse: HeartPulse,
  flask: FlaskConical,
  pill: Pill,
  brain: Brain,
  briefcase: Briefcase,
  home: Home,
  globe: Globe,
  language: Languages,
  note: NotebookPen,
  archive: Archive,
  sparkles: Sparkles,
  target: Target,
  baby: Baby,
} as const;
type CollectionIconKey = keyof typeof COLLECTION_ICONS;

/** Preset key -> Lucide component name (the full searchable set uses component names). */
const PRESET_COMPONENT_NAMES: Record<string, string> = {
  folder: 'Folder', book: 'BookOpen', library: 'Library', bookmark: 'Bookmark', star: 'Star',
  heart: 'Heart', graduation: 'GraduationCap', medical: 'Stethoscope', pulse: 'HeartPulse',
  flask: 'FlaskConical', pill: 'Pill', brain: 'Brain', briefcase: 'Briefcase', home: 'Home',
  globe: 'Globe', language: 'Languages', note: 'NotebookPen', archive: 'Archive',
  sparkles: 'Sparkles', target: 'Target', baby: 'Baby',
};

type IconComponent = typeof Folder;
/** The full Lucide set (1,600+ icons), imported statically so glyphs always resolve. */
const ALL_LUCIDE_ICONS = lucideIcons as unknown as Record<string, IconComponent>;

function CollectionGlyph({ icon, color, className }: { icon: string; color?: string; className?: string }) {
  const Icon = COLLECTION_ICONS[icon as CollectionIconKey] ?? ALL_LUCIDE_ICONS[icon] ?? Folder;
  return <Icon className={className} style={color ? { color } : undefined} />;
}

function IconPicker({ value, color, onChange }: { value: string; color: string; onChange: (key: string) => void }) {
  const [query, setQuery] = useState('');
  const entries: [string, IconComponent][] = Object.entries(ALL_LUCIDE_ICONS).sort(([a], [b]) => a.localeCompare(b));
  const qCompact = query.trim().toLowerCase().replace(/\s+/g, '');
  const qSpaced = query.trim().toLowerCase();
  const filtered = qCompact
    ? entries.filter(([name]) => {
        const lower = name.toLowerCase();
        const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
        return lower.includes(qCompact) || spaced.includes(qSpaced);
      })
    : entries;
  const visible = filtered.slice(0, 140);
  const selectedName = PRESET_COMPONENT_NAMES[value] ?? value;
  return (
    <div>
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search all Lucide icons… (e.g. graduation, stethoscope)"
          aria-label="Search icons"
          className="w-full rounded-lg border border-black/15 py-2 pl-9 pr-8 text-sm outline-none focus:border-accent dark:border-white/15 dark:bg-white/[0.04]"
        />
        {query && (
          <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-white" aria-label="Clear icon search">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="grid max-h-[240px] grid-cols-7 gap-1.5 overflow-y-auto pr-1" role="radiogroup" aria-label="Collection icon">
        {visible.map(([name, Icon]) => {
          const selected = selectedName === name;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Icon: ${name}`}
              title={name}
              onClick={() => onChange(name)}
              className={`flex h-9 items-center justify-center rounded-lg border transition-colors ${
                selected
                  ? 'border-accent bg-accent/10 ring-1 ring-accent'
                  : 'border-black/10 hover:bg-black/[0.04] dark:border-white/10 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="h-[18px] w-[18px]" style={{ color: selected ? color : undefined }} />
            </button>
          );
        })}
        {visible.length === 0 && (
          <p className="col-span-full py-3 text-center text-[13px] text-neutral-400">No icons match “{query}”.</p>
        )}
      </div>
      <p className="mt-1.5 text-[11px] text-neutral-400">
        {`${filtered.length.toLocaleString()} Lucide icons`}
        {filtered.length > visible.length && ` · showing first ${visible.length} — refine your search`}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- filtering

export function useFilteredDocuments(): PdfDocumentRecord[] {
  const documents = useLibraryStore((s) => s.documents);
  const view = useLibraryStore((s) => s.view);
  const search = useLibraryStore((s) => s.search);
  const sort = useLibraryStore((s) => s.sort);
  const statusFilter = useLibraryStore((s) => s.statusFilter);

  return useMemo(() => {
    let out = documents.filter((d) => !d.removed && !d.missing);
    if (view === 'reading') out = out.filter((d) => d.progress > 0 && d.progress < 0.99);
    else if (view === 'completed') out = out.filter((d) => d.progress >= 0.99);
    else if (view === 'favorites') out = out.filter((d) => d.favorite);
    else if (view === 'recent-opened') out = out.filter((d) => d.lastOpenedAt !== null);
    else if (view.startsWith('collection:')) {
      const cid = Number(view.split(':')[1]);
      out = out.filter((d) => d.collectionIds.includes(cid));
    }
    if (statusFilter === 'unread') out = out.filter((d) => d.progress === 0);
    else if (statusFilter === 'reading') out = out.filter((d) => d.progress > 0 && d.progress < 0.99);
    else if (statusFilter === 'completed') out = out.filter((d) => d.progress >= 0.99);
    else if (statusFilter === 'favorites') out = out.filter((d) => d.favorite);

    const q = search.trim().toLowerCase();
    if (q) {
      out = out.filter((d) => [displayTitle(d), d.author ?? '', d.filename, d.subject ?? '']
        .join(' ').toLowerCase().includes(q));
    }

    const effectiveSort: SortKey = view === 'recent-added' ? 'added' : view === 'recent-opened' ? 'opened' : sort;
    const by: Record<SortKey, (a: PdfDocumentRecord, b: PdfDocumentRecord) => number> = {
      title: (a, b) => displayTitle(a).localeCompare(displayTitle(b)),
      author: (a, b) => (a.author ?? '￿').localeCompare(b.author ?? '￿') || displayTitle(a).localeCompare(displayTitle(b)),
      added: (a, b) => b.addedAt - a.addedAt,
      opened: (a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0),
      pages: (a, b) => (b.pages ?? 0) - (a.pages ?? 0),
      size: (a, b) => b.fileSize - a.fileSize,
    };
    return [...out].sort(by[effectiveSort]);
  }, [documents, view, search, sort, statusFilter]);
}

// ---------------------------------------------------------------- primitives

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        className={`animate-pop-in max-h-[88vh] w-full ${wide ? 'max-w-lg' : 'max-w-md'} overflow-y-auto rounded-2xl border border-black/10 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1d1f24]`}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog" aria-label={title}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.08]">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-neutral-500 hover:bg-black/5 hover:text-neutral-800 dark:hover:bg-white/10 dark:hover:text-white" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

function NavItem({ icon, label, count, active, onClick, collapsed }: {
  icon: ReactNode; label: string; count?: number; active: boolean; onClick: () => void; collapsed?: boolean;
}) {
  if (collapsed) {
    return (
      <button
        onClick={onClick}
        title={label}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        className={`flex w-full items-center justify-center rounded-xl p-2.5 transition-colors ${
          active
            ? 'bg-accent text-white shadow-sm'
            : 'text-neutral-600 hover:bg-black/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.07]'
        }`}
      >
        <span className="shrink-0">{icon}</span>
      </button>
    );
  }
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-colors ${
        active
          ? 'bg-accent font-medium text-white shadow-sm'
          : 'text-neutral-700 hover:bg-black/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.07]'
      }`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${active ? 'bg-white/20' : 'bg-black/[0.06] dark:bg-white/[0.08]'}`}>{count}</span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------- book card

function CoverImage({ doc, className }: { doc: PdfDocumentRecord; className?: string }) {
  const showThumbnails = useLibraryStore((s) => s.settings.showThumbnails);
  if (showThumbnails && doc.thumbnail) {
    return <img src={doc.thumbnail} alt="" loading="lazy" className={className ?? 'h-full w-full object-cover object-top'} />;
  }
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#ece7db] via-[#e2dac6] to-[#cbbfa3] px-3 text-center dark:from-[#2a2c33] dark:via-[#23252c] dark:to-[#17191f]">
      <FileText className="h-8 w-8 text-[#8a7d5f] dark:text-neutral-500" strokeWidth={1.4} />
      <span className="line-clamp-3 font-serif text-[13px] font-semibold leading-snug text-[#5c5340] dark:text-neutral-300">
        {displayTitle(doc)}
      </span>
      <span className="text-[10px] uppercase tracking-[0.18em] text-[#8a7d5f] dark:text-neutral-500">{(doc.format || 'pdf').toUpperCase()}</span>
    </div>
  );
}

interface DocActions {
  onOpen: (doc: PdfDocumentRecord) => void;
  onMenu: (doc: PdfDocumentRecord, x: number, y: number) => void;
}

function useDocActions(): DocActions {
  const openDocument = useLibraryStore((s) => s.openDocument);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  // Menu opening is managed by LibraryShell through a custom event-free prop chain:
  // we stash the request on a module-level handler registered by the shell.
  return {
    onOpen: (doc) => openDocument(doc.id),
    onMenu: (doc, x, y) => menuHandler?.(doc, x, y),
  };
}
let menuHandler: ((doc: PdfDocumentRecord, x: number, y: number) => void) | null = null;
export function registerMenuHandler(fn: ((doc: PdfDocumentRecord, x: number, y: number) => void) | null): void {
  menuHandler = fn;
}

function FavoriteButton({ doc }: { doc: PdfDocumentRecord }) {
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const toggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !doc.favorite;
    patchDocument(doc.id, { favorite: next });
    try { await window.api?.setFavorite(doc.id, next); } catch { patchDocument(doc.id, { favorite: doc.favorite }); }
  };
  return (
    <button
      onClick={toggle}
      aria-label={doc.favorite ? 'Remove from favorites' : 'Add to favorites'}
      className="absolute right-2 top-2 z-10 rounded-full bg-black/35 p-1.5 text-white opacity-0 backdrop-blur transition-opacity hover:bg-black/55 group-hover:opacity-100 focus:opacity-100 data-[fav=true]:opacity-100"
      data-fav={doc.favorite}
    >
      <Star className={`h-3.5 w-3.5 ${doc.favorite ? 'fill-amber-300 text-amber-300' : ''}`} />
    </button>
  );
}

function ProgressBar({ doc }: { doc: PdfDocumentRecord }) {
  if (doc.progress <= 0) return null;
  const pct = Math.min(100, Math.round(doc.progress * 100));
  return (
    <div className="mt-2">
      <div className="h-1 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10">
        <div className="h-full rounded-full bg-[#067647] transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
        {doc.progress >= 0.99 ? 'Completed' : `${pct}% read`}
        {doc.lastPage > 1 && doc.pages ? ` · page ${doc.lastPage} of ${doc.pages}` : ''}
      </div>
    </div>
  );
}

function BookCard({ doc }: { doc: PdfDocumentRecord }) {
  const actions = useDocActions();
  return (
    <article
      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-black/[0.07] bg-white shadow-book transition-all duration-150 hover:-translate-y-0.5 hover:shadow-lift dark:border-white/[0.08] dark:bg-[#1d1f24]"
      onClick={() => actions.onOpen(doc)}
      onContextMenu={(e) => { e.preventDefault(); actions.onMenu(doc, e.clientX, e.clientY); }}
      title={doc.filename}
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#eee9dd]">
        <CoverImage doc={doc} />
        <FavoriteButton doc={doc} />
        {doc.error && (
          <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-red-700/90 px-1.5 py-0.5 text-[10px] font-medium text-white">
            <AlertTriangle className="h-3 w-3" /> Unreadable {(doc.format || 'pdf').toUpperCase()}
          </span>
        )}
      </div>
      <div className="relative flex flex-1 flex-col px-3 pb-3 pt-2.5">
        <h3 className="line-clamp-2 text-[13px] font-semibold leading-snug">{displayTitle(doc)}</h3>
        <p className="mt-0.5 truncate text-[12px] text-neutral-500 dark:text-neutral-400">
          {doc.author ? `by ${doc.author}` : 'Author unknown'}
        </p>
        <p className="mt-1 text-[11px] text-neutral-400 dark:text-neutral-500">
          {(doc.format || 'pdf').toUpperCase()}{(doc.format || 'pdf') === 'pdf' && doc.pages ? ` · ${doc.pages} page${doc.pages === 1 ? '' : 's'}` : ''} · {formatFileSize(doc.fileSize)}
        </p>
        <ProgressBar doc={doc} />
        <div className="mt-auto flex items-end justify-between pt-1">
          <span className="text-[11px] text-neutral-400">{doc.lastOpenedAt ? `Opened ${formatRelativeTime(doc.lastOpenedAt)}` : ''}</span>
          <button
            onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); actions.onMenu(doc, r.right - 180, r.bottom + 4); }}
            className="rounded-md p-1 text-neutral-400 opacity-0 hover:bg-black/5 hover:text-neutral-700 group-hover:opacity-100 dark:hover:bg-white/10 dark:hover:text-white"
            aria-label="Document actions"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </div>
      </div>
    </article>
  );
}

function BookListRow({ doc }: { doc: PdfDocumentRecord }) {
  const actions = useDocActions();
  const pct = Math.round(doc.progress * 100);
  return (
    <div
      className="group flex cursor-pointer items-center gap-4 rounded-xl border border-black/[0.06] bg-white px-3 py-2.5 shadow-sm transition-colors hover:border-black/[0.12] dark:border-white/[0.07] dark:bg-[#1d1f24] dark:hover:border-white/[0.16]"
      onClick={() => actions.onOpen(doc)}
      onContextMenu={(e) => { e.preventDefault(); actions.onMenu(doc, e.clientX, e.clientY); }}
    >
      <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-md bg-[#eee9dd]">
        <CoverImage doc={doc} />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-semibold">{displayTitle(doc)}</h3>
        <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">
          {doc.author ? `by ${doc.author}` : 'Author unknown'}
          {doc.subject ? ` · ${doc.subject}` : ''}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-neutral-400">{doc.path}</p>
      </div>
      <div className="hidden w-28 shrink-0 text-right sm:block">
        <div className="text-xs text-neutral-600 dark:text-neutral-300">{(doc.format || 'pdf') === 'pdf' ? (doc.pages ? `${doc.pages} page${doc.pages === 1 ? '' : 's'}` : '—') : (doc.format || '').toUpperCase()}</div>
        <div className="text-[11px] text-neutral-400">{formatFileSize(doc.fileSize)}</div>
      </div>
      <div className="hidden w-36 shrink-0 md:block">
        {doc.progress > 0 ? (
          <>
            <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10">
              <div className="h-full bg-[#067647]" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1 text-[11px] text-neutral-500">{doc.progress >= 0.99 ? 'Completed' : `${pct}% read`}</div>
          </>
        ) : (
          <span className="text-[11px] text-neutral-400">Not started</span>
        )}
      </div>
      <div className="hidden w-28 shrink-0 text-right text-[11px] text-neutral-400 lg:block">
        {doc.lastOpenedAt ? formatRelativeTime(doc.lastOpenedAt) : 'Never opened'}
      </div>
      <button
        onClick={(e) => { e.stopPropagation(); void window.api?.setFavorite(doc.id, !doc.favorite); useLibraryStore.getState().patchDocument(doc.id, { favorite: !doc.favorite }); }}
        className="shrink-0 rounded-md p-1.5 text-neutral-400 hover:bg-black/5 dark:hover:bg-white/10"
        aria-label="Toggle favorite"
      >
        <Star className={`h-4 w-4 ${doc.favorite ? 'fill-amber-400 text-amber-400' : ''}`} />
      </button>
      <button
        onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); actions.onMenu(doc, r.right - 180, r.bottom + 4); }}
        className="shrink-0 rounded-md p-1.5 text-neutral-400 opacity-0 hover:bg-black/5 hover:text-neutral-700 group-hover:opacity-100 dark:hover:bg-white/10 dark:hover:text-white"
        aria-label="Document actions"
      >
        <MoreVertical className="h-4 w-4" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- dialogs

type DialogState =
  | { kind: 'rename'; doc: PdfDocumentRecord }
  | { kind: 'remove'; doc: PdfDocumentRecord }
  | { kind: 'delete'; doc: PdfDocumentRecord }
  | { kind: 'collections'; doc: PdfDocumentRecord }
  | { kind: 'move-collection'; doc: PdfDocumentRecord }
  | { kind: 'collection-new' }
  | { kind: 'collection-edit'; collection: Collection }
  | { kind: 'collection-icon'; collection: Collection }
  | null;

function Dialogs({ dialog, setDialog }: { dialog: DialogState; setDialog: (d: DialogState) => void }) {
  const applyState = useLibraryStore((s) => s.applyState);
  const collections = useLibraryStore((s) => s.collections);
  const [name, setName] = useState('');
  const [color, setColor] = useState(COLLECTION_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<number[]>([]);
  const [icon, setIcon] = useState<string>('folder');
  const [moveTarget, setMoveTarget] = useState<number>(-1);

  useEffect(() => {
    setError(null); setBusy(false);
    if (dialog?.kind === 'rename') setName(dialog.doc.filename.replace(/\.(pdf|epub|docx|doc|pptx|mobi|azw3|txt|html?|fb2)$/i, ''));
    if (dialog?.kind === 'collections') setMemberships(dialog.doc.collectionIds);
    if (dialog?.kind === 'move-collection') setMoveTarget(-1);
    if (dialog?.kind === 'collection-new') { setName(''); setColor(COLLECTION_COLORS[0]); setIcon('folder'); }
    if (dialog?.kind === 'collection-edit') {
      setName(dialog.collection.name); setColor(dialog.collection.color); setIcon(dialog.collection.icon || 'folder');
    }
    if (dialog?.kind === 'collection-icon') {
      setColor(dialog.collection.color); setIcon(dialog.collection.icon || 'folder');
    }
  }, [dialog]);

  if (!dialog) return null;
  const api = window.api;
  const close = () => setDialog(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); close(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); setBusy(false); }
  };

  if (dialog.kind === 'rename') {
    const doc = dialog.doc;
    return (
      <Modal title="Rename document" onClose={close}>
        <p className="mb-1 text-xs text-neutral-500">This renames the actual file in your library folder.</p>
        <label className="mb-1 block text-xs font-medium text-neutral-600 dark:text-neutral-300">File name</label>
        <div className="flex items-center gap-1 rounded-lg border border-black/15 px-2.5 py-2 focus-within:border-accent dark:border-white/15">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void run(async () => { const s = await api?.renameFile(doc.id, name); if (s) applyState(s); }); }}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          <span className="text-sm text-neutral-400">.{doc.format || 'pdf'}</span>
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={close} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
          <button disabled={busy || !name.trim()} onClick={() => void run(async () => { const s = await api?.renameFile(doc.id, name); if (s) applyState(s); })}
            className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-40">
            {busy ? 'Renaming…' : 'Rename file'}
          </button>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'remove' || dialog.kind === 'delete') {
    const doc = dialog.doc;
    const isDelete = dialog.kind === 'delete';
    return (
      <Modal title={isDelete ? 'Delete this file?' : 'Remove from library?'} onClose={close}>
        <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
          <span className="font-semibold text-neutral-800 dark:text-white">{displayTitle(doc)}</span>
        </p>
        <p className="mt-2 text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
          {isDelete
            ? 'The file will be moved to the Recycle Bin. This affects the original PDF in your folder.'
            : 'The original file stays exactly where it is. It will simply stop appearing in Penguin (you can restore it from Settings).'}
        </p>
        <p className="mt-2 break-all rounded-lg bg-black/[0.04] px-2.5 py-1.5 text-[11px] text-neutral-500 dark:bg-white/[0.06]">{doc.path}</p>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={close} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
          <button disabled={busy} onClick={() => void run(async () => {
            const s = isDelete ? await api?.deleteFile(doc.id) : await api?.removeFromLibrary(doc.id);
            if (s) applyState(s);
          })} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-40">
            {busy ? 'Working…' : isDelete ? 'Move to Recycle Bin' : 'Remove from library'}
          </button>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'collections') {
    const doc = dialog.doc;
    return (
      <Modal title="Collections" onClose={close}>
        <p className="mb-3 truncate text-sm text-neutral-500">Add <span className="font-medium text-neutral-800 dark:text-white">{displayTitle(doc)}</span> to:</p>
        <div className="space-y-1">
          {collections.length === 0 && <p className="text-sm text-neutral-400">No collections yet.</p>}
          {collections.map((c) => {
            const assigned = memberships.includes(c.id);
            return (
              <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                <input type="checkbox" checked={assigned} className="h-4 w-4 accent-accent"
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setMemberships((prev) => (next ? [...prev, c.id] : prev.filter((x) => x !== c.id)));
                    await api?.setCollectionMembership(doc.id, c.id, next).catch(() => undefined);
                  }} />
                <CollectionGlyph icon={c.icon} color={c.color} className="h-4 w-4 shrink-0" />
                <span className="flex-1 truncate">{c.name}</span>
              </label>
            );
          })}
        </div>
        <button onClick={() => setDialog({ kind: 'collection-new' })} className="mt-3 flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">
          <Plus className="h-4 w-4" /> Create collection
        </button>
      </Modal>
    );
  }

  if (dialog.kind === 'collection-icon') {
    const collection = dialog.collection;
    return (
      <Modal title={`Edit icon — ${collection.name}`} onClose={close}>
        <p className="mb-3 flex items-center gap-2 text-[13px] text-neutral-500 dark:text-neutral-400">
          <CollectionGlyph icon={icon} color={color} className="h-5 w-5" />
          Pick a Lucide icon and its colour. Both save immediately and appear in the sidebar.
        </p>
        <IconPicker value={icon} color={color} onChange={(key) => {
          setIcon(key);
          void run(async () => { await api?.renameCollection(collection.id, collection.name, color, key); });
        }} />
        <label className="mb-1.5 mt-4 block text-xs font-medium text-neutral-600 dark:text-neutral-300">Icon colour</label>
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Icon colour">
          {COLLECTION_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={`Icon colour ${c}`}
              title={c}
              onClick={() => {
                setColor(c);
                void run(async () => { await api?.renameCollection(collection.id, collection.name, c, icon); });
              }}
              className={`h-8 w-8 rounded-full transition-transform hover:scale-110 ${color === c ? 'ring-2 ring-offset-2 ring-neutral-700 dark:ring-white' : 'ring-1 ring-black/15 dark:ring-white/20'}`}
              style={{ backgroundColor: c }}
            />
          ))}
          <span className="ml-1 text-sm text-neutral-500">{color}</span>
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      </Modal>
    );
  }

  if (dialog.kind === 'move-collection') {
    const doc = dialog.doc;
    return (
      <Modal title="Move to collection" onClose={close}>
        <p className="mb-3 truncate text-sm text-neutral-500">
          Move <span className="font-medium text-neutral-800 dark:text-white">{displayTitle(doc)}</span> out of its current collections into:
        </p>
        <div className="space-y-1" role="radiogroup" aria-label="Target collection">
          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
            <input type="radio" checked={moveTarget === -1} onChange={() => setMoveTarget(-1)} className="h-4 w-4 accent-accent" />
            <X className="h-4 w-4 text-neutral-400" />
            <span className="flex-1">No collection</span>
          </label>
          {collections.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
              <input type="radio" checked={moveTarget === c.id} onChange={() => setMoveTarget(c.id)} className="h-4 w-4 accent-accent" />
              <CollectionGlyph icon={c.icon} color={c.color} className="h-4 w-4 shrink-0" />
              <span className="flex-1 truncate">{c.name}</span>
              <span className="text-[11px] text-neutral-400">{c.documentCount} doc{c.documentCount === 1 ? '' : 's'}</span>
            </label>
          ))}
          {collections.length === 0 && <p className="px-2 text-xs text-neutral-400">No collections yet — create one from the sidebar first.</p>}
        </div>
        {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={close} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
          <button disabled={busy} onClick={() => void run(async () => {
            for (const c of collections) {
              await api?.setCollectionMembership(doc.id, c.id, c.id === moveTarget);
            }
            const s = await api?.getState();
            if (s) applyState(s);
          })} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-40">
            {busy ? 'Moving…' : 'Move here'}
          </button>
        </div>
      </Modal>
    );
  }

  // collection-new / collection-edit
  const editing = dialog.kind === 'collection-edit' ? dialog.collection : null;
  return (
    <Modal title={editing ? 'Edit collection' : 'New collection'} onClose={close}>
      <label className="mb-1 block text-xs font-medium text-neutral-600 dark:text-neutral-300">Name</label>
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Anaesthesia revision"
        onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void run(async () => {
          if (editing) await api?.renameCollection(editing.id, name.trim(), color, icon);
          else await api?.createCollection(name.trim(), color, icon);
        }); }}
        className="w-full rounded-lg border border-black/15 px-2.5 py-2 text-sm outline-none focus:border-accent dark:border-white/15 dark:bg-white/[0.04]" />
      <label className="mb-1 mt-3 block text-xs font-medium text-neutral-600 dark:text-neutral-300">Colour</label>
      <div className="flex gap-2">
        {COLLECTION_COLORS.map((c) => (
          <button key={c} onClick={() => setColor(c)} aria-label={`Colour ${c}`}
            className={`h-7 w-7 rounded-full ${color === c ? 'ring-2 ring-offset-2 ring-neutral-700 dark:ring-white' : ''}`} style={{ background: c }} />
        ))}
      </div>
      <label className="mb-1 mt-3 flex items-center gap-2 text-xs font-medium text-neutral-600 dark:text-neutral-300">
        Icon <CollectionGlyph icon={icon} color={color} className="h-4 w-4" />
      </label>
      <IconPicker value={icon} color={color} onChange={setIcon} />
      {editing && (
        <button onClick={() => void run(async () => { const s = await api?.deleteCollection(editing.id); if (s) applyState(s); })}
          className="mt-4 flex items-center gap-1.5 text-sm text-red-600 hover:underline">
          <Trash2 className="h-4 w-4" /> Delete collection
        </button>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={close} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
        <button disabled={busy || !name.trim()} onClick={() => void run(async () => {
          if (editing) await api?.renameCollection(editing.id, name.trim(), color, icon);
          else await api?.createCollection(name.trim(), color, icon);
        })} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-40">
          {editing ? 'Save' : 'Create'}
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- settings

function SettingRow({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm text-neutral-800 dark:text-neutral-100">{title}</div>
        {desc && <div className="mt-0.5 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">{desc}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function ToggleSwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors ${checked ? 'bg-accent' : 'bg-black/25 dark:bg-white/20'}`}
    >
      <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
    </button>
  );
}

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const settings = useLibraryStore((s) => s.settings);
  const libraries = useLibraryStore((s) => s.libraries);
  const excludedCount = useLibraryStore((s) => s.excludedCount);
  const stats = useLibraryStore((s) => s.stats);
  const updateSettings = useLibraryStore((s) => s.updateSettings);
  const selectFolder = useLibraryStore((s) => s.selectFolder);
  const removeLibrary = useLibraryStore((s) => s.removeLibrary);
  const restoreExcluded = useLibraryStore((s) => s.restoreExcluded);
  const rescan = useLibraryStore((s) => s.rescan);
  const loading = useLibraryStore((s) => s.loading);
  const [ttsVoices, setTtsVoices] = useState<TtsVoiceInfo[]>([]);
  const [ttsProgress, setTtsProgress] = useState<{ voiceId: string; received: number; total: number } | null>(null);
  const [ttsBusyId, setTtsBusyId] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [section, setSection] = useState<'general' | 'appearance' | 'narration' | 'library'>('general');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!window.api) return;
    void window.api.listTtsVoices().then(setTtsVoices).catch(() => undefined);
    const off = window.api.onTtsDownloadProgress((p) => setTtsProgress(p));
    return off;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const show = (...words: string[]) => !q || words.join(' ').toLowerCase().includes(q);

  const navItems: { id: typeof section; label: string; icon: React.ReactNode; keywords: string }[] = [
    { id: 'general', label: 'General', icon: <SettingsIcon className="h-4 w-4" />, keywords: 'general covers thumbnails documents storage finished library stats search engine google duckduckgo bing brave browser internal external web' },
    { id: 'appearance', label: 'Appearance', icon: <Palette className="h-4 w-4" />, keywords: 'appearance theme dark light system accent colour color layout single continuous two page zoom fit' },
    { id: 'narration', label: 'Narration', icon: <Headphones className="h-4 w-4" />, keywords: 'narration voice piper engine tts download pack lessac amy alan system' },
    { id: 'library', label: 'Library', icon: <FolderOpen className="h-4 w-4" />, keywords: 'library folders folder rescan restore watch directory excluded' },
  ];
  const visibleNav = navItems.filter((n) => show(n.keywords));
  const searching = q.length > 0;
  const showSection = (id: typeof section, keywords: string) =>
    searching ? show(keywords) : section === id;

  const ctrlCls = 'w-[180px] rounded-lg border border-black/15 px-2.5 py-2 text-sm dark:border-white/15 dark:bg-white/[0.04]';
  const cardCls = 'divide-y divide-black/[0.06] rounded-2xl border border-black/[0.07] bg-black/[0.03] dark:divide-white/[0.07] dark:border-white/[0.08] dark:bg-white/[0.04]';
  const sectionTitleCls = 'mb-3 text-[15px] font-semibold text-neutral-800 dark:text-neutral-100';

  const generalSection = (
    <section>
      <h3 className={sectionTitleCls}>General</h3>
      <div className={cardCls}>
        {show('covers thumbnails previews') && (
          <SettingRow title="Show document covers" desc="Show generated first-page covers in the library.">
            <ToggleSwitch checked={settings.showThumbnails} onChange={(v) => void updateSettings({ showThumbnails: v })} label="Show document covers" />
          </SettingRow>
        )}
      </div>
      <h3 className={`${sectionTitleCls} mt-6`}>Web search</h3>
      <div className={cardCls}>
        {show('search engine google duckduckgo bing brave default') && (
          <SettingRow title="Default search engine" desc="Used when you search selected text from a book.">
            <MenuSelect
              value={settings.searchEngine}
              onChange={(v) => void updateSettings({ searchEngine: v as 'google' | 'duckduckgo' | 'bing' | 'brave' })}
              ariaLabel="Default search engine"
              triggerClassName={ctrlCls}
              options={[
                { value: 'google', label: 'Google' },
                { value: 'duckduckgo', label: 'DuckDuckGo' },
                { value: 'bing', label: 'Bing' },
                { value: 'brave', label: 'Brave Search' },
              ]}
            />
          </SettingRow>
        )}
        {show('search open browser internal external window selected text') && (
          <SettingRow title="Open searches in" desc="Book links always open in Penguin’s internal browser.">
            <MenuSelect
              value={settings.searchOpenTarget}
              onChange={(v) => void updateSettings({ searchOpenTarget: v as 'internal' | 'external' })}
              ariaLabel="Open searches in"
              triggerClassName={ctrlCls}
              options={[
                { value: 'internal', label: 'Internal browser' },
                { value: 'external', label: 'External browser' },
              ]}
            />
          </SettingRow>
        )}
      </div>
      <h3 className={`${sectionTitleCls} mt-6`}>Library</h3>
      <div className={cardCls}>
        {show('documents count files') && (
          <SettingRow title="Documents" desc="PDFs indexed across your library folders.">
            <span className="text-sm font-medium tabular-nums">{stats.documentCount}</span>
          </SettingRow>
        )}
        {show('storage size disk space') && (
          <SettingRow title="Size on disk" desc="Total size of indexed PDFs.">
            <span className="text-sm font-medium tabular-nums">{formatFileSize(stats.totalSize)}</span>
          </SettingRow>
        )}
        {show('finished completed reading') && (
          <SettingRow title="Finished" desc="Books read to the end.">
            <span className="text-sm font-medium tabular-nums">{stats.completedCount}</span>
          </SettingRow>
        )}
      </div>
    </section>
  );

  const appearanceSection = (
    <section>
      <h3 className={sectionTitleCls}>Appearance</h3>
      <div className={cardCls}>
        {show('theme dark light system mode') && (
          <SettingRow title="Theme" desc="Light, dark, or follow your system.">
            <MenuSelect
              value={settings.theme}
              onChange={(v) => void updateSettings({ theme: v as AppSettingsTheme })}
              ariaLabel="Theme"
              triggerClassName={ctrlCls}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </SettingRow>
        )}
        {show('accent colour color') && (
          <SettingRow title="Accent colour" desc="Used for buttons, active states, links, and reader highlights.">
            <span className="text-xs capitalize text-neutral-500">
              {ACCENT_OPTIONS.find((o) => o.id === settings.accent)?.label ?? 'Red'}
            </span>
            <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Accent colour">
              {ACCENT_OPTIONS.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={settings.accent === o.id}
                  aria-label={`${o.label} accent`}
                  title={`${o.label} accent`}
                  onClick={() => void updateSettings({ accent: o.id })}
                  className={`h-5 w-5 rounded-full transition-transform hover:scale-110 ${settings.accent === o.id ? 'ring-2 ring-offset-1 ring-neutral-700 dark:ring-white' : 'ring-1 ring-black/15 dark:ring-white/20'}`}
                  style={{ backgroundColor: o.hex }}
                />
              ))}
            </div>
          </SettingRow>
        )}
        {show('layout single continuous two page scrolling spread') && (
          <SettingRow title="Page layout" desc="Single page, continuous scrolling, or two pages. Applies immediately to the open book; keys 1/2/3 also switch while reading.">
            <MenuSelect
              value={settings.defaultLayout}
              onChange={(v) => void updateSettings({ defaultLayout: v as 'single' | 'continuous' | 'two-page' })}
              ariaLabel="Page layout"
              triggerClassName={ctrlCls}
              options={[
                { value: 'continuous', label: 'Continuous scrolling' },
                { value: 'single', label: 'Single page' },
                { value: 'two-page', label: 'Two pages' },
              ]}
            />
          </SettingRow>
        )}
        {show('zoom fit width page percent scale') && (
          <SettingRow title="Default zoom" desc="Initial zoom when opening a book.">
            <MenuSelect
              value={settings.defaultZoomMode}
              onChange={(v) => void updateSettings({ defaultZoomMode: v as 'fit-width' | 'fit-page' | 'custom' })}
              ariaLabel="Default zoom"
              triggerClassName={ctrlCls}
              options={[
                { value: 'fit-width', label: 'Fit width' },
                { value: 'fit-page', label: 'Fit page' },
                { value: 'custom', label: '100%' },
              ]}
            />
          </SettingRow>
        )}
      </div>
    </section>
  );

  const narrationSection = (
    <section>
      <h3 className={sectionTitleCls}>Narration voice</h3>
      <div className={cardCls}>
        {show('engine piper system offline tts read aloud') && (
          <SettingRow title="Narration engine" desc="Piper voices are generated fully offline; the system voice uses your computer’s built-in voices.">
            <MenuSelect
              value={settings.ttsEngine}
              onChange={(v) => void updateSettings({ ttsEngine: v as 'piper' | 'system' })}
              ariaLabel="Narration engine"
              triggerClassName={ctrlCls}
              options={[
                { value: 'piper', label: 'Piper — offline neural' },
                { value: 'system', label: 'System voice' },
              ]}
            />
          </SettingRow>
        )}
        {settings.ttsEngine === 'piper' && ttsVoices.map((v) => {
          if (!show('voice pack download', v.name, v.language, v.id)) return null;
          const active = settings.ttsPiperVoice === v.id;
          const progress = ttsProgress?.voiceId === v.id && ttsProgress.total > 0
            ? Math.round((ttsProgress.received / ttsProgress.total) * 100) : 0;
          return (
            <div key={v.id} className="flex items-center gap-4 px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-neutral-800 dark:text-neutral-100">{v.name}</div>
                <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">{v.language} · {v.quality} · {v.sizeLabel}{v.bundled ? ' · bundled' : ''}</div>
              </div>
              <div className="flex w-[150px] shrink-0 flex-col items-end gap-1.5">
                <div className="flex items-center gap-1.5">
                  {v.installed ? (
                    <>
                      {active ? (
                        <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-white">In use</span>
                      ) : (
                        <button onClick={() => void updateSettings({ ttsPiperVoice: v.id })} className="rounded-lg border border-black/15 px-2.5 py-1 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10">Use</button>
                      )}
                      {!v.bundled && (
                        <button
                          onClick={() => {
                            setTtsBusyId(v.id); setTtsError(null);
                            void window.api?.deleteTtsVoice(v.id)
                              .then((list) => {
                                setTtsVoices(list);
                                if (settings.ttsPiperVoice === v.id) void updateSettings({ ttsPiperVoice: 'en_US-lessac-medium' });
                              })
                              .catch((e) => setTtsError(e instanceof Error ? e.message : 'Could not delete that voice.'))
                              .finally(() => setTtsBusyId(null));
                          }}
                          disabled={ttsBusyId !== null}
                          className="rounded-lg px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-900/20"
                        >Delete</button>
                      )}
                    </>
                  ) : (
                    <button
                      onClick={() => {
                        setTtsBusyId(v.id); setTtsError(null); setTtsProgress({ voiceId: v.id, received: 0, total: 0 });
                        void window.api?.downloadTtsVoice(v.id)
                          .then((list) => { setTtsVoices(list); void updateSettings({ ttsPiperVoice: v.id }); })
                          .catch((e) => setTtsError(e instanceof Error ? e.message : 'Voice download failed.'))
                          .finally(() => { setTtsBusyId(null); setTtsProgress(null); });
                      }}
                      disabled={ttsBusyId !== null}
                      className="rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-40"
                    >{ttsBusyId === v.id ? 'Downloading…' : 'Download'}</button>
                  )}
                </div>
                {ttsBusyId === v.id && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10">
                    <div className="h-full bg-accent transition-all" style={{ width: `${progress}%` }} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {settings.ttsEngine === 'piper' && ttsVoices.length === 0 && show('voice') && (
          <SettingRow title="Voice packs" desc="Loading voices…">
            <span />
          </SettingRow>
        )}
      </div>
      {ttsError && <p className="mt-2 text-xs text-red-600">{ttsError}</p>}
      <p className="mt-2 text-xs leading-relaxed text-neutral-400">
        Voice packs download once and are stored locally. Use the headphones button in the reader to listen to a chapter.
      </p>
    </section>
  );

  const librarySection = (
    <section>
      <h3 className={sectionTitleCls}>Library folders</h3>
      <div className={cardCls}>
        {libraries.map((lib) => (
          <div key={lib} className="flex items-center gap-2.5 px-4 py-3">
            <FolderOpen className="h-4 w-4 shrink-0 text-neutral-500" />
            <span className="min-w-0 flex-1 truncate text-[13px]" title={lib}>{lib}</span>
            <button onClick={() => void removeLibrary(lib)} className="rounded-md p-1 text-neutral-500 hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-900/40" aria-label="Remove library folder">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {libraries.length === 0 && (
          <div className="px-4 py-3 text-[13px] text-neutral-400">No library folder selected.</div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
          {excludedCount > 0 && (
            <button onClick={() => void restoreExcluded()} className="flex items-center gap-1.5 rounded-lg border border-black/15 px-3 py-1.5 text-sm hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10">
              <Archive className="h-4 w-4" /> Restore {excludedCount} removed document{excludedCount === 1 ? '' : 's'}
            </button>
          )}
          <button onClick={() => void rescan()} disabled={loading} className="flex items-center gap-1.5 rounded-lg border border-black/15 px-3 py-1.5 text-sm hover:bg-black/5 disabled:opacity-40 dark:border-white/15 dark:hover:bg-white/10">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Rescan folders
          </button>
          <button onClick={() => void selectFolder()} className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover">
            <Plus className="h-4 w-4" /> Add folder
          </button>
        </div>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-neutral-400">
        Removing a folder only unregisters it from Penguin — your files are never touched. Folders are watched
        automatically: added, renamed, replaced, and deleted PDFs are picked up without a manual rescan.
      </p>
    </section>
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        className="animate-pop-in flex h-[min(640px,92vh)] w-[min(920px,95vw)] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1e1f24] dark:text-neutral-200"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog" aria-label="Settings"
      >
        {/* Left nav (Obsidian-style) */}
        <aside className="flex w-[248px] shrink-0 flex-col border-r border-black/[0.07] bg-black/[0.03] dark:border-white/[0.07] dark:bg-black/25">
          <div className="p-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search settings…"
                aria-label="Search settings"
                className="w-full rounded-lg bg-black/[0.05] py-2 pl-9 pr-8 text-sm outline-none placeholder:text-neutral-400 focus:ring-1 focus:ring-accent dark:bg-white/[0.07]"
              />
              {query && (
                <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-white" aria-label="Clear search">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
            <div className="px-2 pb-1 pt-2 text-[11px] font-semibold text-neutral-400">Options</div>
            {visibleNav.map((item) => (
              <button
                key={item.id}
                onClick={() => setSection(item.id)}
                aria-current={section === item.id && !searching ? 'page' : undefined}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-colors ${
                  section === item.id && !searching
                    ? 'bg-black/[0.07] font-medium text-neutral-900 dark:bg-white/[0.09] dark:text-white'
                    : 'text-neutral-600 hover:bg-black/[0.04] dark:text-neutral-300 dark:hover:bg-white/[0.05]'
                }`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="flex-1 truncate">{item.label}</span>
              </button>
            ))}
            {visibleNav.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-neutral-400">No settings match “{query}”.</p>
            )}
          </nav>
        </aside>

        {/* Right content pane */}
        <main className="relative min-w-0 flex-1 overflow-y-auto p-6">
          <button onClick={onClose} className="absolute right-3 top-3 rounded-md p-1.5 text-neutral-400 hover:bg-black/5 hover:text-neutral-700 dark:hover:bg-white/10 dark:hover:text-white" aria-label="Close settings">
            <X className="h-4 w-4" />
          </button>
          <div className="space-y-8 pr-4">
            {showSection('general', 'general covers thumbnails documents storage finished library stats') && generalSection}
            {showSection('appearance', 'appearance theme accent colour color layout single continuous two page zoom fit') && appearanceSection}
            {showSection('narration', 'narration voice piper engine tts download pack lessac amy alan system') && narrationSection}
            {showSection('library', 'library folders folder rescan restore watch directory excluded') && librarySection}
            {searching && visibleNav.length === 0 && (
              <p className="text-sm text-neutral-400">No settings match “{query}”.</p>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function libraryDisplayName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** Obsidian-style vault manager, adapted to Penguin libraries (folders of PDFs). */
function ManageLibrariesModal({ onClose }: { onClose: () => void }) {
  const libraries = useLibraryStore((s) => s.libraries);
  const selectFolder = useLibraryStore((s) => s.selectFolder);
  const removeLibrary = useLibraryStore((s) => s.removeLibrary);
  const [kebabFor, setKebabFor] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const openPicker = () => {
    onClose();
    void selectFolder();
  };
  const menuItemCls = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] text-neutral-700 hover:bg-black/[0.05] dark:text-neutral-200 dark:hover:bg-white/[0.08]';

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        className="animate-pop-in flex h-[min(560px,92vh)] w-[min(880px,95vw)] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1e1f24] dark:text-neutral-200"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog" aria-label="Manage libraries"
      >
        {/* Existing libraries */}
        <aside className="w-[280px] shrink-0 overflow-y-auto border-r border-black/[0.07] bg-black/[0.03] p-2.5 dark:border-white/[0.07] dark:bg-black/25">
          {libraries.map((lib) => (
            <div key={lib} className="relative rounded-xl px-2.5 py-2.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{libraryDisplayName(lib)}</div>
                  <div className="truncate text-xs text-neutral-400" title={lib}>{lib}</div>
                </div>
                <button
                  onClick={() => setKebabFor((v) => (v === lib ? null : lib))}
                  className="rounded-md p-1 text-neutral-400 hover:bg-black/5 hover:text-neutral-700 dark:hover:bg-white/10 dark:hover:text-white"
                  aria-label={`Options for ${libraryDisplayName(lib)}`} aria-haspopup="menu" aria-expanded={kebabFor === lib}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </div>
              {kebabFor === lib && (
                <div className="animate-pop-in absolute right-2 top-10 z-50 w-52 rounded-xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#23252b]" onMouseDown={(e) => e.stopPropagation()}>
                  <button className={menuItemCls} onClick={() => { setKebabFor(null); void window.api?.revealFolder(lib).catch(() => undefined); }}>
                    <FolderOpen className="h-4 w-4" /> Reveal in Explorer
                  </button>
                  <button className={`${menuItemCls} !text-red-600 dark:!text-red-400`} onClick={() => { setKebabFor(null); setConfirmRemove(lib); }}>
                    <Trash2 className="h-4 w-4" /> Remove library…
                  </button>
                </div>
              )}
            </div>
          ))}
          {libraries.length === 0 && (
            <p className="px-2.5 py-4 text-[13px] leading-relaxed text-neutral-400">
              No libraries yet. Open a folder containing PDFs to get started.
            </p>
          )}
        </aside>

        {/* Create / open */}
        <main className="relative flex min-w-0 flex-1 flex-col items-center overflow-y-auto px-6 py-8">
          <button onClick={onClose} className="absolute right-3 top-3 rounded-md p-1.5 text-neutral-400 hover:bg-black/5 hover:text-neutral-700 dark:hover:bg-white/10 dark:hover:text-white" aria-label="Close manage libraries">
            <X className="h-4 w-4" />
          </button>
          <PenguinIcon className="mt-4 h-20 w-20" />
          <h2 className="mt-3 text-3xl font-bold">Penguin</h2>
          <p className="mt-1 text-sm text-neutral-400">Version {pkgJson.version}</p>

          <div className="mt-9 w-full max-w-[480px] divide-y divide-black/[0.06] rounded-2xl border border-black/[0.07] bg-black/[0.03] dark:divide-white/[0.07] dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-neutral-800 dark:text-neutral-100">Open folder as library</div>
                <div className="mt-0.5 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">Choose an existing folder containing PDF books.</div>
              </div>
              <button onClick={openPicker} className="shrink-0 rounded-lg bg-accent px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-accent-hover">Open</button>
            </div>
            <div className="flex items-center gap-4 px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-neutral-800 dark:text-neutral-100">Create new library folder</div>
                <div className="mt-0.5 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">Create a new empty folder and open it as a library.</div>
              </div>
              <button onClick={openPicker} className="shrink-0 rounded-lg border border-black/15 px-5 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10">Create</button>
            </div>
          </div>
        </main>
      </div>

      {confirmRemove && (
        <Modal title="Remove library?" onClose={() => setConfirmRemove(null)}>
          <p className="text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
            <span className="font-semibold text-neutral-900 dark:text-white">{libraryDisplayName(confirmRemove)}</span> will be removed from Penguin.
            The folder and your PDF files on disk are not touched.
          </p>
          <p className="mt-2 break-all rounded-lg bg-black/[0.04] px-2.5 py-1.5 text-[11px] text-neutral-500 dark:bg-white/[0.06]">{confirmRemove}</p>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => setConfirmRemove(null)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
            <button
              onClick={() => {
                const lib = confirmRemove;
                setConfirmRemove(null);
                void removeLibrary(lib);
              }}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover"
            >Remove library</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

type AppSettingsTheme = 'light' | 'dark' | 'system';

// ---------------------------------------------------------------- shell

interface MenuState { doc: PdfDocumentRecord; x: number; y: number }
interface CollectionMenuState { collection: Collection; x: number; y: number }

const NAV_LABELS: Record<string, string> = {
  all: 'All Documents', reading: 'Currently Reading', 'recent-added': 'Recently Added',
  'recent-opened': 'Recently Opened', completed: 'Completed', favorites: 'Favorites', discover: 'Discover', downloads: 'Downloads',
};

const DISCOVER_HOME = 'https://welib.gl/';

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** In-app browser for discovering/reading books online (WeLib). Electron embeds a <webview>; Tauri overlays a native child webview positioned over the frame. */
function DiscoverView({ active = true }: { active?: boolean }) {
  const webviewRef = useRef<any>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const api = window.api;
  const [urlText, setUrlText] = useState(DISCOVER_HOME);
  const [loading, setLoading] = useState(true);
  const [canBack, setCanBack] = useState(false);
  const [canFwd, setCanFwd] = useState(false);

  // Electron <webview> events.
  useEffect(() => {
    if (IS_TAURI) return;
    const wv = webviewRef.current as any;
    if (!wv) return;
    const syncNav = () => {
      try {
        setCanBack(wv.canGoBack());
        setCanFwd(wv.canGoForward());
      } catch { /* webview not ready */ }
    };
    const onNavigate = (e: any) => {
      if (e?.url) setUrlText(e.url);
      syncNav();
    };
    const onStart = () => setLoading(true);
    const onStop = () => { setLoading(false); syncNav(); };
    // Heavy pages keep connections open long after the main frame is done;
    // dismiss the spinner on finish-load instead of waiting for stop.
    const onFinish = () => setLoading(false);
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    wv.addEventListener('did-start-loading', onStart);
    wv.addEventListener('did-stop-loading', onStop);
    wv.addEventListener('did-finish-load', onFinish);
    return () => {
      try {
        wv.removeEventListener('did-navigate', onNavigate);
        wv.removeEventListener('did-navigate-in-page', onNavigate);
        wv.removeEventListener('did-start-loading', onStart);
        wv.removeEventListener('did-stop-loading', onStop);
        wv.removeEventListener('did-finish-load', onFinish);
      } catch { /* tearing down */ }
    };
  }, []);

  // Tauri: keep the native child webview positioned over the frame.
  useEffect(() => {
    if (!IS_TAURI || !api?.discoverShow) return;
    if (!active) {
      void api.discoverHide?.().catch(() => undefined);
      return;
    }
    const sync = () => {
      const el = frameRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      void api.discoverShow?.({ x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => undefined);
    };
    sync();
    const ro = new ResizeObserver(sync);
    if (frameRef.current) ro.observe(frameRef.current);
    window.addEventListener('resize', sync);
    const t = setTimeout(sync, 350);
    const unsub = api.onDiscoverState?.((e) => {
      if (e.url) setUrlText(e.url);
      setLoading(e.loading);
      setCanBack(true);
      setCanFwd(true);
    });
    return () => {
      clearTimeout(t);
      ro.disconnect();
      window.removeEventListener('resize', sync);
      unsub?.();
      void api.discoverHide?.().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const resolveDiscoverInput = (raw: string): string => {
    const text = raw.trim();
    if (/^https?:\/\//i.test(text)) return text;
    // Domain-like input (no spaces, contains a dot) navigates; anything else is a book search.
    if (/^[^\s]+\.[^\s]+$/.test(text)) return `https://${text}`;
    return `https://welib.gl/search?q=${encodeURIComponent(text)}`;
  };

  const navigateTo = (raw: string) => {
    if (!raw.trim()) return;
    const u = resolveDiscoverInput(raw);
    if (IS_TAURI) {
      void api?.discoverNavigate?.(u).catch(() => undefined);
    } else {
      try { webviewRef.current?.loadURL(u); } catch { /* not ready */ }
    }
  };
  const goBack = () => {
    if (IS_TAURI) void api?.discoverBack?.().catch(() => undefined);
    else { try { webviewRef.current?.goBack(); } catch { /* noop */ } }
  };
  const goFwd = () => {
    if (IS_TAURI) void api?.discoverForward?.().catch(() => undefined);
    else { try { webviewRef.current?.goForward(); } catch { /* noop */ } }
  };
  const reload = () => {
    if (IS_TAURI) void api?.discoverReload?.().catch(() => undefined);
    else { try { webviewRef.current?.reload(); } catch { /* noop */ } }
  };
  const btnCls = 'rounded-lg p-2 text-neutral-500 transition-colors hover:bg-black/5 hover:text-neutral-800 disabled:opacity-35 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1.5 px-3 pt-3">
        <button className={btnCls} disabled={!canBack} onClick={goBack} title="Back" aria-label="Back"><ArrowLeft className="h-4 w-4" /></button>
        <button className={btnCls} disabled={!canFwd} onClick={goFwd} title="Forward" aria-label="Forward"><ArrowRight className="h-4 w-4" /></button>
        <button className={btnCls} onClick={reload} title="Reload" aria-label="Reload"><RotateCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
        <button className={btnCls} onClick={() => navigateTo(DISCOVER_HOME)} title="WeLib home" aria-label="WeLib home"><Home className="h-4 w-4" /></button>
        <form
          className="relative min-w-0 flex-1"
          onSubmit={(e) => { e.preventDefault(); navigateTo(urlText); }}
        >
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            aria-label="Discover address bar"
            placeholder="Search books or enter a web address"
            className="w-full rounded-lg border border-black/10 bg-white py-2 pl-9 pr-8 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-accent dark:border-white/10 dark:bg-[#1d1f24]"
          />
        </form>
        <button
          className={btnCls}
          title="Open in external browser"
          aria-label="Open in external browser"
          onClick={() => {
            const u = resolveDiscoverInput(urlText);
            void window.api?.openExternal(u).catch(() => undefined);
          }}
        ><ExternalLink className="h-4 w-4" /></button>
      </div>
      <p className="px-3 pb-2 pt-1 text-[11px] leading-relaxed text-neutral-400">
        Downloads save into your current library folder and appear in your library automatically. Only download content you have the rights to use.
      </p>
      <div ref={frameRef} className="relative min-h-0 flex-1 overflow-hidden bg-white dark:bg-[#141518]">
        {IS_TAURI ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="flex items-center gap-2 text-[13px] font-medium text-neutral-400">
              <Loader2 className="h-4 w-4 animate-spin text-accent" /> Loading WeLib…
            </span>
          </div>
        ) : createElement('webview', {
          ref: webviewRef,
          src: DISCOVER_HOME,
          partition: 'persist:discover',
          className: 'absolute inset-0 h-full w-full',
          allowpopups: 'true',
        })}
        {loading && !IS_TAURI && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-white/60 dark:bg-black/40">
            <span className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[13px] font-medium shadow-lift dark:bg-[#23252b]">
              <Loader2 className="h-4 w-4 animate-spin text-accent" /> Loading…
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Downloads started from Discover, with progress and shortcuts to the saved file. */
function DownloadsView() {
  const downloads = useLibraryStore((s) => s.downloads);
  const setDownloads = useLibraryStore((s) => s.setDownloads);
  const libraries = useLibraryStore((s) => s.libraries);
  const currentLibraryPath = useLibraryStore((s) => s.settings.currentLibraryPath);
  const api = window.api;

  useEffect(() => {
    void api?.listDownloads().then((d) => setDownloads(d)).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasFinished = downloads.some((d) => d.state !== 'progressing');
  const targetDir = libraries.includes(currentLibraryPath) ? currentLibraryPath : libraries[0];
  const iconBtn = 'rounded-lg p-2 text-neutral-500 transition-colors hover:bg-black/5 hover:text-neutral-800 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-serif text-[26px] font-bold leading-tight">Downloads</h1>
          <p className="mt-0.5 text-[13px] text-neutral-500 dark:text-neutral-400">
            {`Files downloaded from Discover save into your current library folder${targetDir ? ` (${targetDir})` : ''} and appear in your library automatically.`}
          </p>
        </div>
        {hasFinished && (
          <button
            onClick={() => void api?.clearFinishedDownloads().then((d) => setDownloads(d)).catch(() => undefined)}
            className="rounded-lg border border-black/10 bg-white px-3 py-1.5 text-[13px] hover:bg-black/5 dark:border-white/10 dark:bg-[#1d1f24] dark:hover:bg-white/10"
          >
            Clear finished
          </button>
        )}
      </div>

      {downloads.length === 0 ? (
        <div className="mt-10 flex flex-col items-center gap-2 text-center">
          <Download className="h-8 w-8 text-neutral-300 dark:text-neutral-600" strokeWidth={1.4} />
          <p className="text-sm text-neutral-500 dark:text-neutral-400">No downloads yet. Books you download in Discover will show up here.</p>
        </div>
      ) : (
        <ul className="mt-5 space-y-2">
          {downloads.map((d) => {
            const pct = d.state === 'completed' ? 100 : d.totalBytes > 0 ? Math.min(99, Math.round((d.receivedBytes / d.totalBytes) * 100)) : null;
            return (
              <li key={d.id} className="flex items-center gap-3 rounded-xl border border-black/[0.06] bg-white px-4 py-3 shadow-sm dark:border-white/[0.07] dark:bg-[#1d1f24]">
                <FileText className={`h-5 w-5 shrink-0 ${d.state === 'completed' ? 'text-[#067647]' : d.state === 'progressing' ? 'text-accent' : 'text-neutral-400'}`} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={d.path || d.filename}>{d.filename}</p>
                  {d.state === 'progressing' ? (
                    <div className="mt-1.5">
                      <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10">
                        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${pct ?? 8}%` }} />
                      </div>
                      <p className="mt-1 text-[11px] text-neutral-400">
                        {pct !== null ? `${pct}% · ` : ''}{formatFileSize(d.receivedBytes)}{d.totalBytes > 0 ? ` of ${formatFileSize(d.totalBytes)}` : ''} downloaded
                      </p>
                    </div>
                  ) : (
                    <p className="mt-0.5 truncate text-[11px] text-neutral-400">
                      {d.state === 'completed' ? `Saved · ${formatFileSize(d.receivedBytes)} · ${formatRelativeTime(d.startedAt)}`
                        : d.state === 'cancelled' ? 'Cancelled' : 'Interrupted — try downloading again'}
                      {d.path ? ` · ${d.path}` : ''}
                    </p>
                  )}
                </div>
                {d.state === 'completed' && (
                  <>
                    <button className={iconBtn} title="Open file" aria-label="Open file" onClick={() => void api?.openDownload(d.id).catch(() => undefined)}>
                      <ExternalLink className="h-4 w-4" />
                    </button>
                    <button className={iconBtn} title="Reveal in folder" aria-label="Reveal in folder" onClick={() => void api?.revealDownload(d.id).catch(() => undefined)}>
                      <FolderOpen className="h-4 w-4" />
                    </button>
                  </>
                )}
                {d.state === 'progressing' && (
                  <button className={iconBtn} title="Cancel download" aria-label="Cancel download" onClick={() => void api?.cancelDownload(d.id).catch(() => undefined)}>
                    <X className="h-4 w-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function LibraryShell() {
  const documents = useLibraryStore((s) => s.documents);
  const collections = useLibraryStore((s) => s.collections);
  const libraries = useLibraryStore((s) => s.libraries);
  const view = useLibraryStore((s) => s.view);
  const setView = useLibraryStore((s) => s.setView);
  const search = useLibraryStore((s) => s.search);
  const setSearch = useLibraryStore((s) => s.setSearch);
  const sort = useLibraryStore((s) => s.sort);
  const setSort = useLibraryStore((s) => s.setSort);
  const statusFilter = useLibraryStore((s) => s.statusFilter);
  const setStatusFilter = useLibraryStore((s) => s.setStatusFilter);
  const displayMode = useLibraryStore((s) => s.displayMode);
  const setDisplayMode = useLibraryStore((s) => s.setDisplayMode);
  const loading = useLibraryStore((s) => s.loading);
  const rescan = useLibraryStore((s) => s.rescan);
  const selectFolder = useLibraryStore((s) => s.selectFolder);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const updateSettings = useLibraryStore((s) => s.updateSettings);
  const currentLibraryPath = useLibraryStore((s) => s.settings.currentLibraryPath);
  const downloads = useLibraryStore((s) => s.downloads);

  const filtered = useFilteredDocuments();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [collectionMenu, setCollectionMenu] = useState<CollectionMenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem('penguin-sidebar-collapsed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('penguin-sidebar-collapsed', sidebarCollapsed ? '1' : '0'); } catch { /* private mode */ }
  }, [sidebarCollapsed]);
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  // Keep Discover mounted after its first visit so returning is instant
  // (cold webview startup + welib.gl reload made it feel slow).
  const [discoverMounted, setDiscoverMounted] = useState(false);
  useEffect(() => {
    if (view === 'discover') setDiscoverMounted(true);
  }, [view]);
  useEffect(() => {
    if (!vaultMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-vault-switcher]')) setVaultMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setVaultMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [vaultMenuOpen]);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    registerMenuHandler((doc, x, y) => {
      const w = 230; const h = 320;
      setCollectionMenu(null);
      setMenu({ doc, x: Math.min(x, window.innerWidth - w - 8), y: Math.min(y, window.innerHeight - h - 8) });
    });
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
      if (e.key === 'Escape') { setMenu(null); setCollectionMenu(null); }
    };
    const onClick = () => { setMenu(null); setCollectionMenu(null); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      registerMenuHandler(null);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, []);

  const visible = documents.filter((d) => !d.removed && !d.missing);
  const reading = visible.filter((d) => d.progress > 0 && d.progress < 0.99);
  const continueReading = [...reading].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, 10);
  const showShelf = view === 'all' && !search.trim() && statusFilter === 'all';
  const collectionView = view.startsWith('collection:') ? collections.find((c) => c.id === Number(view.split(':')[1])) : undefined;
  const heading = view.startsWith('collection:') ? (collectionView?.name ?? 'Collection') : NAV_LABELS[view] ?? 'Documents';

  const api = window.api;
  const menuItemCls = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] text-neutral-700 hover:bg-black/[0.05] dark:text-neutral-200 dark:hover:bg-white/[0.08]';

  return (
    <div className="flex h-full">
      {/* Sidebar */}
      <aside className={`flex shrink-0 flex-col border-r border-black/[0.07] bg-[#efece3]/70 transition-[width] duration-200 dark:border-white/[0.07] dark:bg-[#17181c] ${sidebarCollapsed ? 'w-[68px]' : 'w-[238px]'}`}>
        <div className={sidebarCollapsed ? 'px-2 pb-3 pt-4' : 'px-4 pb-3 pt-4'}>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`flex w-full items-center gap-2.5 rounded-xl ${sidebarCollapsed ? 'justify-center' : ''}`}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-black/10 dark:bg-white"><PenguinIcon className="h-9 w-9" /></span>
            {!sidebarCollapsed && (
              <span className="min-w-0 text-left">
                <span className="block text-sm font-bold leading-tight">Penguin</span>
                <span className="block truncate text-[11px] text-neutral-500 dark:text-neutral-400" title={libraries.join('\n')}>
                  {libraries.length ? `${visible.length} document${visible.length === 1 ? '' : 's'}` : 'No folder selected'}
                </span>
              </span>
            )}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3">
          <NavItem icon={<LibraryIcon className="h-4 w-4" />} label="All Documents" count={visible.length} active={view === 'all'} onClick={() => setView('all')} collapsed={sidebarCollapsed} />
          <NavItem icon={<BookOpen className="h-4 w-4" />} label="Currently Reading" count={reading.length} active={view === 'reading'} onClick={() => setView('reading')} collapsed={sidebarCollapsed} />
          <NavItem icon={<CalendarPlus className="h-4 w-4" />} label="Recently Added" active={view === 'recent-added'} onClick={() => setView('recent-added')} collapsed={sidebarCollapsed} />
          <NavItem icon={<Clock className="h-4 w-4" />} label="Recently Opened" active={view === 'recent-opened'} onClick={() => setView('recent-opened')} collapsed={sidebarCollapsed} />
          <NavItem icon={<CheckCircle2 className="h-4 w-4" />} label="Completed" count={visible.filter((d) => d.progress >= 0.99).length} active={view === 'completed'} onClick={() => setView('completed')} collapsed={sidebarCollapsed} />
          <NavItem icon={<Star className="h-4 w-4" />} label="Favorites" count={visible.filter((d) => d.favorite).length} active={view === 'favorites'} onClick={() => setView('favorites')} collapsed={sidebarCollapsed} />
          <NavItem icon={<Compass className="h-4 w-4" />} label="Discover" active={view === 'discover'} onClick={() => setView('discover')} collapsed={sidebarCollapsed} />
          <NavItem icon={<Download className="h-4 w-4" />} label="Downloads" count={downloads.filter((d) => d.state === 'progressing').length || undefined} active={view === 'downloads'} onClick={() => setView('downloads')} collapsed={sidebarCollapsed} />

          {sidebarCollapsed ? (
            <div className="mx-2 my-3 border-t border-black/[0.08] dark:border-white/[0.08]" />
          ) : (
            <div className="flex items-center justify-between px-2.5 pb-1 pt-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">Collections</span>
              <button onClick={() => setDialog({ kind: 'collection-new' })} className="rounded p-0.5 text-neutral-500 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Create collection">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {collections.map((c) => (
            <div key={c.id} className="group flex items-center">
              <button
                onClick={() => setView(`collection:${c.id}` as NavView)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu(null);
                  setCollectionMenu({
                    collection: c,
                    x: Math.min(e.clientX, window.innerWidth - 240),
                    y: Math.min(e.clientY, window.innerHeight - 250),
                  });
                }}
                title={sidebarCollapsed ? `${c.name} (right-click for options)` : 'Right-click for collection options'}
                aria-label={sidebarCollapsed ? c.name : undefined}
                className={`flex flex-1 items-center rounded-lg text-left text-[13px] ${sidebarCollapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-2.5 py-[7px]'} ${view === `collection:${c.id}` ? 'bg-accent font-medium text-white' : 'text-neutral-700 hover:bg-black/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.07]'}`}
              >
                <CollectionGlyph icon={c.icon} color={view === `collection:${c.id}` ? '#fff' : c.color} className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span className="flex-1 truncate">{c.name}</span>}
                {!sidebarCollapsed && <span className={`text-[11px] tabular-nums ${view === `collection:${c.id}` ? 'text-white/80' : 'text-neutral-400'}`}>{c.documentCount}</span>}
              </button>
            </div>
          ))}
          {collections.length === 0 && !sidebarCollapsed && <p className="px-2.5 text-xs text-neutral-400">Create one to group related books.</p>}

        </nav>

        {/* Library switcher (Obsidian-style vault button) + Settings */}
        <div className="relative border-t border-black/[0.07] p-2.5 dark:border-white/[0.07]" data-vault-switcher>
          {vaultMenuOpen && (
            <div
              className={`animate-pop-in absolute z-50 w-[300px] rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#23252b] ${sidebarCollapsed ? 'bottom-0 left-full ml-2' : 'bottom-full left-2.5 mb-2'}`}
              onMouseDown={(e) => e.stopPropagation()}
              role="menu" aria-label="Libraries"
            >
              <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">Penguin libraries</div>
              {libraries.map((lib) => (
                <button
                  key={lib}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                  title={lib}
                  onClick={() => { setVaultMenuOpen(false); void updateSettings({ currentLibraryPath: lib }); void window.api?.revealFolder(lib).catch(() => undefined); }}
                >
                  <FolderOpen className="h-4 w-4 shrink-0 text-neutral-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-neutral-800 dark:text-neutral-100">{libraryDisplayName(lib)}</span>
                    <span className="block truncate text-[11px] text-neutral-400">{lib}</span>
                  </span>
                  {(currentLibraryPath === lib || (!currentLibraryPath && libraries[0] === lib)) && (
                    <Check className="h-4 w-4 shrink-0 text-accent" />
                  )}
                </button>
              ))}
              {libraries.length === 0 && (
                <p className="px-2.5 py-2 text-[13px] text-neutral-400">No libraries yet</p>
              )}
              <div className="mx-2 my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
              <button
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-neutral-700 hover:bg-black/[0.05] dark:text-neutral-200 dark:hover:bg-white/[0.08]"
                onClick={() => { setVaultMenuOpen(false); setManageOpen(true); }}
              >
                <LibraryIcon className="h-4 w-4 shrink-0" /> Manage libraries…
              </button>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVaultMenuOpen((v) => !v)}
              aria-expanded={vaultMenuOpen}
              aria-label="Switch library"
              title={sidebarCollapsed ? 'Libraries' : undefined}
              className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-[7px] text-[13px] transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07] ${sidebarCollapsed ? 'justify-center' : ''}`}
            >
              <FolderOpen className="h-4 w-4 shrink-0 text-neutral-500" />
              {!sidebarCollapsed && (
                <>
                  <span className="min-w-0 flex-1 truncate text-left font-medium">
                    {libraries.length === 0 ? 'No library' : libraries.length === 1 ? libraryDisplayName(libraries[0] as string) : `${libraries.length} libraries`}
                  </span>
                  <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
              className={`shrink-0 rounded-lg p-2 transition-colors ${settingsOpen ? 'bg-accent text-white shadow-sm' : 'text-neutral-500 hover:bg-black/[0.05] hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-white/[0.07] dark:hover:text-white'}`}
            >
              <SettingsIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main column */}
      <main className="flex min-w-0 flex-1 flex-col">
        {view !== 'discover' && view !== 'downloads' && (
        <header className="flex flex-wrap items-center gap-2 border-b border-black/[0.07] px-5 py-3 dark:border-white/[0.07]">
          <div className="relative min-w-[220px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            <input
              ref={searchRef}
              value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, author, subject…"
              className="w-full rounded-lg border border-black/10 bg-white py-2 pl-9 pr-8 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-accent dark:border-white/10 dark:bg-[#1d1f24]"
            />
            {search && (
              <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-white" aria-label="Clear search">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <MenuSelect
            value={statusFilter}
            onChange={(v) => setStatusFilter(v as StatusFilter)}
            ariaLabel="Filter by reading status"
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'unread', label: 'Unread' },
              { value: 'reading', label: 'Reading' },
              { value: 'completed', label: 'Completed' },
              { value: 'favorites', label: 'Favorites only' },
            ]}
          />
          <MenuSelect
            value={sort}
            onChange={(v) => setSort(v as SortKey)}
            ariaLabel="Sort documents"
            align="right"
            options={[
              { value: 'title', label: 'Sort: Title' },
              { value: 'author', label: 'Sort: Author' },
              { value: 'added', label: 'Sort: Date added' },
              { value: 'opened', label: 'Sort: Last opened' },
              { value: 'pages', label: 'Sort: Pages' },
              { value: 'size', label: 'Sort: File size' },
            ]}
          />
          <div className="flex overflow-hidden rounded-lg border border-black/10 dark:border-white/10">
            <button onClick={() => setDisplayMode('grid')} aria-label="Grid view" className={`p-2 ${displayMode === 'grid' ? 'bg-accent text-white' : 'bg-white hover:bg-black/5 dark:bg-[#1d1f24] dark:hover:bg-white/10'}`}>
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button onClick={() => setDisplayMode('list')} aria-label="List view" className={`p-2 ${displayMode === 'list' ? 'bg-accent text-white' : 'bg-white hover:bg-black/5 dark:bg-[#1d1f24] dark:hover:bg-white/10'}`}>
              <List className="h-4 w-4" />
            </button>
          </div>
          <button onClick={() => void rescan()} disabled={loading} title="Rescan library folders" className="flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2.5 py-2 text-[13px] hover:bg-black/5 disabled:opacity-40 dark:border-white/10 dark:bg-[#1d1f24] dark:hover:bg-white/10">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Rescan
          </button>
        </header>
        )}

        {discoverMounted && (
          <div className={view === 'discover' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
            <DiscoverView active={view === 'discover'} />
          </div>
        )}

        {view === 'discover' ? null : view === 'downloads' ? (
          <DownloadsView />
        ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <h1 className="font-serif text-[26px] font-bold leading-tight">{heading}</h1>
          <p className="mb-4 mt-0.5 text-[13px] text-neutral-500 dark:text-neutral-400">
            {filtered.length} document{filtered.length === 1 ? '' : 's'}
            {search.trim() && <> matching “{search.trim()}”</>}
          </p>

          {showShelf && continueReading.length > 0 && (
            <section className="mb-7">
              <h2 className="mb-2.5 text-sm font-semibold">Continue reading</h2>
              <div className="no-scrollbar -mx-5 flex gap-3 overflow-x-auto px-5 pb-1">
                {continueReading.map((doc) => (
                  <button key={doc.id} onClick={() => useLibraryStore.getState().openDocument(doc.id)}
                    className="group w-[150px] shrink-0 text-left">
                    <div className="relative aspect-[3/4] overflow-hidden rounded-lg border border-black/[0.08] shadow-book transition-transform group-hover:-translate-y-0.5 dark:border-white/[0.09]">
                      <CoverImage doc={doc} />
                    </div>
                    <div className="mt-1.5 line-clamp-1 text-xs font-medium">{displayTitle(doc)}</div>
                    <div className="text-[11px] text-neutral-500">{Math.round(doc.progress * 100)}% read · page {doc.lastPage}</div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-black/15 py-16 text-center dark:border-white/15">
              <BookOpen className="mb-3 h-10 w-10 text-neutral-300 dark:text-neutral-600" strokeWidth={1.4} />
              <p className="text-sm font-medium">
                {libraries.length === 0 ? 'No library folder selected yet' : search.trim() ? 'No documents match your search' : 'No documents here yet'}
              </p>
              <p className="mt-1 max-w-sm px-4 text-[13px] text-neutral-500 dark:text-neutral-400">
                {libraries.length === 0
                  ? 'Choose a folder and every PDF inside it (including subfolders) will appear here automatically.'
                  : search.trim() ? 'Try a different title or author.' : 'Add PDFs to your library folder, or pick a different view.'}
              </p>
              {libraries.length === 0 && (
                <button onClick={() => void selectFolder()} className="mt-4 flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover">
                  <FolderOpen className="h-4 w-4" /> Select library folder
                </button>
              )}
            </div>
          ) : displayMode === 'grid' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-4">
              {filtered.map((doc) => <BookCard key={doc.id} doc={doc} />)}
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((doc) => <BookListRow key={doc.id} doc={doc} />)}
            </div>
          )}
        </div>
        )}
      </main>

      {/* Context menu */}
      {menu && (
        <div
          className="animate-pop-in fixed z-[90] w-[232px] rounded-xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#23252b]"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button className={menuItemCls} onClick={() => { useLibraryStore.getState().openDocument(menu.doc.id); setMenu(null); }}>
            <BookOpen className="h-4 w-4" /> Open reader
          </button>
          <button className={menuItemCls} onClick={() => { void api?.reveal(menu.doc.id).catch(() => undefined); setMenu(null); }}>
            <ExternalLink className="h-4 w-4" /> Reveal in folder
          </button>
          <button className={menuItemCls} onClick={() => { setDialog({ kind: 'rename', doc: menu.doc }); setMenu(null); }}>
            <Pencil className="h-4 w-4" /> Rename file…
          </button>
          <button className={menuItemCls} onClick={() => {
            const next = !menu.doc.favorite;
            patchDocument(menu.doc.id, { favorite: next });
            void api?.setFavorite(menu.doc.id, next).catch(() => patchDocument(menu.doc.id, { favorite: menu.doc.favorite }));
            setMenu(null);
          }}>
            <Star className={`h-4 w-4 ${menu.doc.favorite ? 'fill-amber-400 text-amber-400' : ''}`} /> {menu.doc.favorite ? 'Remove favorite' : 'Add to favorites'}
          </button>
          <button className={menuItemCls} onClick={() => { setDialog({ kind: 'move-collection', doc: menu.doc }); setMenu(null); }}>
            <ArrowRightLeft className="h-4 w-4" /> Move to collection…
          </button>
          <button className={menuItemCls} onClick={() => { setDialog({ kind: 'collections', doc: menu.doc }); setMenu(null); }}>
            <Archive className="h-4 w-4" /> Manage collections…
          </button>
          <div className="mx-2 my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
          <button className={menuItemCls} onClick={() => { void api?.exportCopy(menu.doc.id).catch(() => undefined); setMenu(null); }}>
            <Download className="h-4 w-4" /> Export a copy…
          </button>
          <button className={menuItemCls} onClick={() => { setDialog({ kind: 'remove', doc: menu.doc }); setMenu(null); }}>
            <EyeOff className="h-4 w-4" /> Remove from library…
          </button>
          <button className={`${menuItemCls} !text-red-600 dark:!text-red-400`} onClick={() => { setDialog({ kind: 'delete', doc: menu.doc }); setMenu(null); }}>
            <Trash2 className="h-4 w-4" /> Delete file…
          </button>
        </div>
      )}

      {/* Collection context menu (right-click a collection in the sidebar) */}
      {collectionMenu && (
        <div
          className="animate-pop-in fixed z-[90] w-[228px] rounded-xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#23252b]"
          style={{ left: collectionMenu.x, top: collectionMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2 px-2.5 pb-1.5 pt-1">
            <CollectionGlyph icon={collectionMenu.collection.icon} color={collectionMenu.collection.color} className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{collectionMenu.collection.name}</span>
            <span className="text-[11px] text-neutral-400">{collectionMenu.collection.documentCount}</span>
          </div>
          <button className={menuItemCls} onClick={() => { setView(`collection:${collectionMenu.collection.id}` as NavView); setCollectionMenu(null); }}>
            <BookOpen className="h-4 w-4" /> Open collection
          </button>
          <button className={menuItemCls} onClick={() => { setDialog({ kind: 'collection-edit', collection: collectionMenu.collection }); setCollectionMenu(null); }}>
            <Pencil className="h-4 w-4" /> Edit collection…
          </button>
          <button className={menuItemCls} onClick={() => { setDialog({ kind: 'collection-icon', collection: collectionMenu.collection }); setCollectionMenu(null); }}>
            <Palette className="h-4 w-4" /> Edit icon…
          </button>
          <div className="mx-2 my-1 border-t border-black/[0.07] dark:border-white/[0.08]" />
          <button className={`${menuItemCls} !text-red-600 dark:!text-red-400`} onClick={() => { setDialog({ kind: 'collection-edit', collection: collectionMenu.collection }); setCollectionMenu(null); }}>
            <Trash2 className="h-4 w-4" /> Delete collection…
          </button>
        </div>
      )}

      <Dialogs dialog={dialog} setDialog={setDialog} />
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {manageOpen && <ManageLibrariesModal onClose={() => setManageOpen(false)} />}
    </div>
  );
}
