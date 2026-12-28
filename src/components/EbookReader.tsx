import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Bookmark, BookmarkPlus, BookOpen, ChevronLeft, ChevronRight,
  Download, Loader2, PanelLeft, Pause, Play, Search, Settings2, Trash2, X,
} from 'lucide-react';
import type { Bookmark as BookmarkRecord } from '@shared/types';
import { useLibraryStore } from '../store';
import { displayTitle, pdfUrlForPath } from '../lib/pdf';
import { foliateBookInfo } from '../lib/foliateBook';
import { SettingsModal } from './Library';

interface TocNode {
  label: string;
  href?: string;
  subitems?: TocNode[];
}
interface FlatToc { label: string; href: string; level: number }
interface SearchHitOut { excerpt: string; sectionLabel: string; value: string }

type SidebarTab = 'toc' | 'bookmarks' | 'search';

function flattenToc(nodes: TocNode[] | undefined, level = 0, out: FlatToc[] = []): FlatToc[] {
  if (!nodes) return out;
  for (const n of nodes) {
    if (n.href) out.push({ label: n.label || 'Untitled', href: n.href, level });
    flattenToc(n.subitems, level + 1, out);
  }
  return out;
}

/**
 * Ebook reader powered by foliate-js (vendored in ../lib/foliate): paginated
 * or scrolled rendering for EPUB/MOBI/KF8(AZW3)/FB2, with foliate's own TOC,
 * search (CFI-based), progress, and fixed-layout support. Penguin adds its
 * chrome: sidebar (contents/bookmarks/search), percent progress + bookmarks
 * persisted via the library API, and system read-aloud of the visible page.
 */
export function EbookReader({ documentId }: { documentId: string }) {
  const doc = useLibraryStore((s) => s.documents.find((d) => d.id === documentId));
  const openDocument = useLibraryStore((s) => s.openDocument);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const api = window.api;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toc, setToc] = useState<FlatToc[]>([]);
  const [fontSize, setFontSize] = useState(17);
  const [flow, setFlow] = useState<'paginated' | 'scrolled'>('paginated');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [currentPct, setCurrentPct] = useState(0);
  const [currentLabel, setCurrentLabel] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [hits, setHits] = useState<SearchHitOut[]>([]);
  const [activeHit, setActiveHit] = useState(0);
  const [listening, setListening] = useState(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<any>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pctRef = useRef(0);
  const labelRef = useRef('');
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTokenRef = useRef(0);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const initialPctRef = useRef(doc ? Math.min(100, Math.max(0, doc.lastPage)) : 0);
  const format = doc?.format || 'epub';

  const saveProgress = useCallback((frac: number) => {
    pctRef.current = frac;
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = setTimeout(() => {
      const pctInt = Math.round(frac * 100);
      patchDocument(documentId, { lastPage: pctInt, progress: frac, lastOpenedAt: Date.now() });
      void api?.setProgress(documentId, pctInt, frac).catch(() => undefined);
    }, 450);
  }, [api, documentId, patchDocument]);

  const stopListening = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    utteranceRef.current = null;
    setListening(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let view: any = null;
    (async () => {
      const current = useLibraryStore.getState().documents.find((d) => d.id === documentId);
      const host = hostRef.current;
      if (!current || !api || !host) return;
      try { await api.touchOpened(documentId); } catch { /* non-fatal */ }
      try {
        const file = await (await fetch(pdfUrlForPath(current.path))).blob().then(async (b) => {
          // foliate sniffs the container by bytes; the name only helps FB2 detection.
          return new File([b], current.filename, { type: b.type });
        });
        const mod = await import('../lib/foliate/view.js');
        view = document.createElement('foliate-view');
        viewRef.current = view;
        host.append(view);
        await view.open(file);
        if (cancelled) return;

        const onRelocate = (e: any) => {
          const d = e?.detail ?? {};
          const frac = typeof d.fraction === 'number' ? d.fraction : 0;
          setCurrentPct(Math.round(frac * 100));
          const label = d.tocItem?.label ?? d.pageItem?.label ?? '';
          setCurrentLabel(label);
          labelRef.current = label;
          saveProgress(frac);
        };
        view.addEventListener('relocate', onRelocate);
        view.addEventListener('external-link', (e: any) => {
          const href = e?.detail?.href_ ?? e?.detail?.href;
          if (href) void window.api?.openExternal(href).catch(() => undefined);
          e?.preventDefault?.();
        });

        await view.init({ lastLocation: initialPctRef.current / 100 > 0 ? { fraction: initialPctRef.current / 100 } : undefined, showTextStart: true });
        if (cancelled) return;

        const book = view.book;
        setToc(flattenToc(book?.toc).slice(0, 500));
        setLoading(false);

        const info = await foliateBookInfo(book);
        if ((info.title || info.author) && !cancelled) {
          patchDocument(documentId, {
            title: info.title ?? current.title,
            author: info.author ?? current.author,
          });
        }
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : 'Could not open this book.');
          setLoading(false);
        }
      }
    })();
    (async () => {
      if (!api) return;
      try {
        const b = await api.listBookmarks(documentId);
        if (!cancelled) setBookmarks(b);
      } catch { /* bookmarks reload in the panel */ }
    })();
    return () => {
      cancelled = true;
      stopListening();
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      void api?.setProgress(documentId, Math.round(pctRef.current * 100), pctRef.current).catch(() => undefined);
      try { view?.close?.(); } catch { /* already gone */ }
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // Typographic CSS injected into foliate's section documents.
  useEffect(() => {
    const view = viewRef.current;
    if (!loading && view?.renderer?.setStyles) {
      try {
        view.renderer.setStyles(`
          html { color-scheme: light dark; }
          body { font-family: Georgia, 'Iowan Old Style', 'Times New Roman', serif; font-size: ${fontSize}px; line-height: 1.65; }
          p, li, blockquote, dd { line-height: 1.65; orphans: 2; widows: 2; }
          img { max-width: 100%; height: auto; }
          a { color: #175cd3; }
        `);
      } catch { /* renderer not ready yet */ }
    }
  }, [fontSize, loading]);

  // Flow (paginated vs scrolled) is a renderer attribute.
  useEffect(() => {
    const view = viewRef.current;
    try { view?.renderer?.setAttribute?.('flow', flow); } catch { /* noop */ }
  }, [flow, loading]);

  const isBookmarked = bookmarks.some((b) => b.page === Math.round(currentPct));
  const toggleBookmark = useCallback(async () => {
    if (!api) return;
    const pctInt = Math.round(pctRef.current * 100);
    const existing = bookmarks.find((b) => b.page === pctInt);
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      await api.deleteBookmark(existing.id).catch(() => undefined);
    } else {
      const heading = labelRef.current;
      const label = heading ? `${heading.slice(0, 60)} · ${pctInt}%` : `At ${pctInt}%`;
      const created = await api.addBookmark(documentId, pctInt, label).catch(() => null);
      if (created) setBookmarks((prev) => [...prev, created].sort((a, b) => a.page - b.page));
    }
  }, [api, bookmarks, documentId]);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 60);
  }, []);

  const clearSearch = useCallback(() => {
    searchTokenRef.current++;
    setSearchQuery('');
    setHits([]);
    setActiveHit(0);
    setSearchBusy(false);
    try { viewRef.current?.clearSearch?.(); } catch { /* noop */ }
  }, []);

  const runSearch = useCallback(async () => {
    const view = viewRef.current;
    const q = searchQuery.trim();
    if (!view?.search || !q) return;
    const token = ++searchTokenRef.current;
    setSearchBusy(true);
    setHits([]);
    setActiveHit(0);
    setSidebarTab('search');
    setSidebarOpen(true);
    const out: SearchHitOut[] = [];
    try {
      for await (const result of view.search({ query: q })) {
        if (searchTokenRef.current !== token) return;
        if (result === 'done') break;
        if (result?.subitems) {
          const label = result.label ?? '';
          for (const s of result.subitems) {
            out.push({ excerpt: s.excerpt ?? '', sectionLabel: label, value: s.cfi ?? '' });
          }
          setHits([...out]);
        }
      }
    } catch { /* search failed; keep partial results */ }
    if (searchTokenRef.current === token) setSearchBusy(false);
  }, [searchQuery]);

  const jumpToHit = useCallback((idx: number) => {
    const hit = hits[idx];
    if (!hit?.value) return;
    setActiveHit(idx);
    void viewRef.current?.goTo?.(hit.value)?.catch?.(() => undefined);
  }, [hits]);

  const speakVisible = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    if (listening) { stopListening(); return; }
    try {
      const contents = view.renderer?.getContents?.() ?? [];
      const texts = contents
        .map((c: any) => c.doc?.body?.innerText)
        .filter(Boolean);
      const text = texts.join('\n');
      if (!text.trim() || !('speechSynthesis' in window)) return;
      const u = new SpeechSynthesisUtterance(text.slice(0, 12000));
      u.onend = () => { utteranceRef.current = null; setListening(false); };
      u.onerror = () => { utteranceRef.current = null; setListening(false); };
      utteranceRef.current = u;
      window.speechSynthesis.speak(u);
      setListening(true);
    } catch { /* speech unavailable */ }
  }, [listening, stopListening]);

  useEffect(() => () => stopListening(), [stopListening]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField = !!target && typeof target.closest === 'function' && !!target.closest('input, textarea, select');
      if (e.key === 'Escape') { if (!inField) openDocument(null); return; }
      if (inField) return;
      const view = viewRef.current;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); }
      else if (e.key === 'b') void toggleBookmark();
      else if (e.key === 't') setSidebarOpen((v) => !v);
      else if (e.key === '+' || e.key === '=') setFontSize((s) => Math.min(24, s + 1));
      else if (e.key === '-') setFontSize((s) => Math.max(13, s - 1));
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); void view?.goLeft?.(); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); void view?.goRight?.(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openDocument, openSearch, toggleBookmark]);

  if (!doc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-sm text-neutral-500">This document is no longer in the library.</p>
        <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Back to library</button>
      </div>
    );
  }

  const toolbarBtn = 'rounded-lg p-2 text-neutral-600 hover:bg-black/[0.06] hover:text-neutral-900 disabled:opacity-35 dark:text-neutral-300 dark:hover:bg-white/[0.08] dark:hover:text-white';
  const tabBtn = (tab: SidebarTab) =>
    `flex flex-1 items-center justify-center gap-1.5 border-b-2 px-2 py-2 text-xs font-medium ${sidebarTab === tab ? 'border-accent text-accent' : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-white'}`;

  return (
    <div className="flex h-full flex-col bg-[#e9e6dd] dark:bg-[#26282d]">
      <header className="z-30 border-b border-black/[0.08] bg-white dark:border-white/[0.08] dark:bg-[#1b1c20]">
        <div className="flex flex-wrap items-center gap-1 px-3 py-2">
          <button onClick={() => openDocument(null)} className={toolbarBtn} title="Back to library (Esc)" aria-label="Back to library"><ArrowLeft className="h-[18px] w-[18px]" /></button>
          <div className="mr-2 min-w-0 max-w-[260px]">
            <div className="truncate text-[13px] font-semibold leading-tight">{displayTitle(doc)}</div>
            <div className="truncate text-[11px] leading-tight text-neutral-400">{doc.author ? `${doc.author} · ` : ''}{format.toUpperCase()}</div>
          </div>
          <span className="mx-1 rounded-md bg-black/[0.05] px-2 py-1 text-[13px] tabular-nums dark:bg-white/[0.08]" aria-label="Reading progress">{currentPct}%</span>
          <div className="mx-1 flex items-center gap-0.5" aria-label="Text size">
            <button onClick={() => setFontSize((s) => Math.max(13, s - 1))} className={`${toolbarBtn} text-sm font-semibold`} title="Smaller text (−)">A−</button>
            <span className="min-w-9 text-center text-xs tabular-nums text-neutral-500">{fontSize}px</span>
            <button onClick={() => setFontSize((s) => Math.min(24, s + 1))} className={`${toolbarBtn} text-base font-semibold`} title="Larger text (+)">A+</button>
          </div>
          <div className="mx-1 flex items-center gap-0.5" aria-label="Reading flow">
            <button onClick={() => setFlow('paginated')} className={`${toolbarBtn} ${flow === 'paginated' ? 'bg-black/[0.07] dark:bg-white/[0.12]' : ''} text-xs font-medium`} title="Paginated (page turns)">Pages</button>
            <button onClick={() => setFlow('scrolled')} className={`${toolbarBtn} ${flow === 'scrolled' ? 'bg-black/[0.07] dark:bg-white/[0.12]' : ''} text-xs font-medium`} title="Scrolled (continuous)">Scroll</button>
          </div>
          <div className="flex-1" />
          {searchOpen && (
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); void runSearch(); }}>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input ref={searchInputRef} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search in book…" className="w-44 rounded-lg border border-black/15 bg-transparent py-1.5 pl-7 pr-2 text-[13px] outline-none focus:border-accent dark:border-white/15" />
              </div>
              <button type="submit" disabled={!searchQuery.trim() || searchBusy} className="rounded-lg bg-accent px-2.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40">{searchBusy ? '…' : 'Find'}</button>
              <button type="button" onClick={() => jumpToHit(Math.max(0, activeHit - 1))} disabled={hits.length === 0} className={toolbarBtn} title="Previous match" aria-label="Previous match"><ChevronLeft className="h-4 w-4" /></button>
              <button type="button" onClick={() => jumpToHit(Math.min(hits.length - 1, activeHit + 1))} disabled={hits.length === 0} className={toolbarBtn} title="Next match" aria-label="Next match"><ChevronRight className="h-4 w-4" /></button>
              <button type="button" onClick={clearSearch} className={toolbarBtn} title="Clear search" aria-label="Clear search"><X className="h-4 w-4" /></button>
            </form>
          )}
          {!searchOpen && (
            <button onClick={openSearch} className={toolbarBtn} title="Search in book (Ctrl+F)" aria-label="Search in book"><Search className="h-[18px] w-[18px]" /></button>
          )}
          <button onClick={speakVisible} className={toolbarBtn} title={listening ? 'Stop read-aloud' : 'Read this page aloud'} aria-label="Read aloud">
            {listening ? <Pause className="h-[18px] w-[18px]" /> : <Play className="h-[18px] w-[18px]" />}
          </button>
          <button onClick={() => void toggleBookmark()} className={toolbarBtn} title={isBookmarked ? 'Remove bookmark here (B)' : 'Bookmark here (B)'} aria-label="Toggle bookmark here">
            {isBookmarked ? <Bookmark className="h-[18px] w-[18px] fill-accent text-accent" /> : <BookmarkPlus className="h-[18px] w-[18px]" />}
          </button>
          <button onClick={() => setSidebarOpen((v) => !v)} className={toolbarBtn} title="Toggle sidebar (T)" aria-label="Toggle sidebar"><PanelLeft className="h-[18px] w-[18px]" /></button>
          <button onClick={() => void api?.exportCopy(doc.id).catch(() => undefined)} className={toolbarBtn} title="Export a copy" aria-label="Export a copy"><Download className="h-[18px] w-[18px]" /></button>
          <button onClick={() => setSettingsOpen(true)} className={toolbarBtn} title="Settings" aria-label="Settings"><Settings2 className="h-[18px] w-[18px]" /></button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {sidebarOpen && (
          <aside className="flex w-[300px] shrink-0 flex-col border-r border-black/[0.08] bg-white dark:border-white/[0.08] dark:bg-[#1b1c20]">
            <div className="flex border-b border-black/[0.07] dark:border-white/[0.08]">
              <button className={tabBtn('toc')} onClick={() => setSidebarTab('toc')}><BookOpen className="h-3.5 w-3.5" />Contents</button>
              <button className={tabBtn('bookmarks')} onClick={() => setSidebarTab('bookmarks')}><Bookmark className="h-3.5 w-3.5" />Bookmarks</button>
              <button className={tabBtn('search')} onClick={() => setSidebarTab('search')}><Search className="h-3.5 w-3.5" />Results</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {sidebarTab === 'toc' && (
                toc.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">No table of contents in this book. Use search or page keys to navigate.</p>
                ) : (
                  <ul className="space-y-0.5">
                    {toc.map((entry, i) => (
                      <li key={`${entry.href}-${i}`}>
                        <button
                          onClick={() => {
                            const v = viewRef.current;
                            if (!v) return;
                            void v.goTo?.(entry.href)?.catch?.(() => undefined);
                          }}
                          className="w-full truncate rounded-md px-2 py-1 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                          style={{ paddingLeft: `${8 + entry.level * 14}px` }}
                          title={entry.label}
                        >
                          {entry.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              )}
              {sidebarTab === 'bookmarks' && (
                <div>
                  <button onClick={() => void toggleBookmark()} className="mb-2 flex w-full items-center gap-2 rounded-lg bg-accent px-3 py-2 text-[13px] font-medium text-white hover:bg-accent-hover">
                    {isBookmarked ? <Bookmark className="h-4 w-4 fill-white" /> : <BookmarkPlus className="h-4 w-4" />}
                    {isBookmarked ? `Remove bookmark · ${currentPct}%` : `Bookmark here (${currentPct}%)`}
                  </button>
                  {bookmarks.length === 0 ? (
                    <p className="px-2 py-2 text-[13px] text-neutral-400">No bookmarks yet. Press B to bookmark this spot.</p>
                  ) : (
                    <ul className="space-y-0.5">
                      {bookmarks.map((b) => (
                        <li key={b.id} className="group flex items-center">
                          <button
                            onClick={() => {
                              const v = viewRef.current;
                              if (!v) return;
                              void v.goToFraction?.(b.page / 100)?.catch?.(() => undefined);
                            }}
                            className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                          >
                            <Bookmark className="h-3.5 w-3.5 shrink-0 fill-accent text-accent" />
                            <span className="flex-1 truncate">{b.label}</span>
                            <span className="text-[11px] text-neutral-400">{b.page}%</span>
                          </button>
                          <button onClick={async () => { setBookmarks((p) => p.filter((x) => x.id !== b.id)); await api?.deleteBookmark(b.id).catch(() => undefined); }} className="rounded p-1 text-neutral-400 opacity-0 hover:text-red-600 group-hover:opacity-100" aria-label="Delete bookmark"><Trash2 className="h-3.5 w-3.5" /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {sidebarTab === 'search' && (
                hits.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">
                    {searchBusy ? 'Searching…' : 'Use the search box in the toolbar (Ctrl+F) to search this book.'}
                  </p>
                ) : (
                  <div>
                    <p className="px-2 pb-1.5 text-xs text-neutral-400">{hits.length} match{hits.length === 1 ? '' : 'es'}</p>
                    <ul className="space-y-0.5">
                      {hits.map((hit, i) => (
                        <li key={i}>
                          <button onClick={() => jumpToHit(i)} className={`block w-full rounded-md px-2 py-1.5 text-left text-xs leading-snug text-neutral-600 hover:bg-black/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.07] ${i === activeHit ? 'bg-accent/10 font-medium' : ''}`}>
                            {hit.sectionLabel && <span className="block font-medium text-neutral-500 dark:text-neutral-400">{hit.sectionLabel}</span>}
                            <span className="line-clamp-2">{hit.excerpt}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              )}
            </div>
            <div className="border-t border-black/[0.07] px-3 py-2 text-[11px] text-neutral-400 dark:border-white/[0.08]">
              {format.toUpperCase()} · {currentPct}% read · progress saved automatically
            </div>
          </aside>
        )}

        <div className="relative min-w-0 flex-1">
          {loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#e9e6dd] dark:bg-[#26282d]">
              <Loader2 className="h-8 w-8 animate-spin text-accent" />
              <p className="text-sm text-neutral-500">Opening book…</p>
            </div>
          )}
          {loadError && !loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertTriangle className="h-10 w-10 text-red-600" />
              <p className="font-semibold">This book could not be opened</p>
              <p className="max-w-md text-[13px] leading-relaxed text-neutral-500">{loadError}</p>
              <p className="max-w-md break-all text-xs text-neutral-400">{doc.path}</p>
              <div className="mt-1 flex gap-2">
                <button onClick={() => void api?.reveal(doc.id).catch(() => undefined)} className="rounded-lg border border-black/15 px-3 py-1.5 text-sm hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10">Reveal in folder</button>
                <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white">Back to library</button>
              </div>
            </div>
          )}
          <div ref={hostRef} className="h-full w-full" />
          {!loading && !loadError && (
            <div className="pointer-events-none absolute bottom-3 right-4 rounded-full bg-black/55 px-2.5 py-1 text-[11px] tabular-nums text-white backdrop-blur">{currentPct}% read</div>
          )}
        </div>
      </div>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
