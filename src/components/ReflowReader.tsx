import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Bookmark, BookmarkPlus, BookOpen, ChevronLeft, ChevronRight,
  Download, Loader2, PanelLeft, Search, Settings2, Trash2, X,
} from 'lucide-react';
import type { Bookmark as BookmarkRecord } from '@shared/types';
import { useLibraryStore } from '../store';
import { displayTitle, pdfUrlForPath } from '../lib/pdf';
import { SettingsModal } from './Library';
import type { BookTocEntry } from '../lib/formats';

interface DerivedTocEntry extends BookTocEntry { level: number }
interface SearchHitOut { snippet: string }

type SidebarTab = 'toc' | 'bookmarks' | 'search';

export function ReflowReader({ documentId }: { documentId: string }) {
  const doc = useLibraryStore((s) => s.documents.find((d) => d.id === documentId));
  const openDocument = useLibraryStore((s) => s.openDocument);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const api = window.api;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [html, setHtml] = useState('');
  const [providedToc, setProvidedToc] = useState<BookTocEntry[]>([]);
  const [objectUrls, setObjectUrls] = useState<string[]>([]);
  const [toc, setToc] = useState<DerivedTocEntry[]>([]);
  const [fontSize, setFontSize] = useState(18);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [currentPct, setCurrentPct] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [hits, setHits] = useState<SearchHitOut[]>([]);
  const [activeHit, setActiveHit] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pctRef = useRef(0);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const marksRef = useRef<HTMLElement[]>([]);
  const restoredRef = useRef(false);
  const initialPctRef = useRef(doc ? Math.min(100, Math.max(0, doc.lastPage)) : 0);
  const format = doc?.format || 'epub';

  const injectContent = useCallback((rawHtml: string) => {
    const el = contentRef.current;
    if (!el) return;
    el.innerHTML = rawHtml;
    const headings = [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')];
    const derived: DerivedTocEntry[] = [];
    headings.forEach((h, i) => {
      if (!h.id) h.id = `heading-${i}`;
      const label = h.textContent?.trim() ?? '';
      if (label) derived.push({ label: label.slice(0, 120), targetId: h.id, level: Number(h.tagName[1]) - 1 });
    });
    setToc(derived.slice(0, 300));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    (async () => {
      const current = useLibraryStore.getState().documents.find((d) => d.id === documentId);
      if (!current || !api) return;
      try { await api.touchOpened(documentId); } catch { /* non-fatal */ }
      try {
        const buffer = await (await fetch(pdfUrlForPath(current.path))).arrayBuffer();
        const { parseBookToHtml } = await import('../lib/formats');
        const parsed = await parseBookToHtml(buffer, current.format || 'epub');
        if (cancelled) return;
        urls.push(...parsed.objectUrls);
        setObjectUrls(parsed.objectUrls);
        setProvidedToc(parsed.toc);
        setHtml(parsed.html);
        if (parsed.title || parsed.author) {
          patchDocument(documentId, {
            title: parsed.title ?? current.title,
            author: parsed.author ?? current.author,
          });
        }
        setLoading(false);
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
      } catch { /* bookmarks are reloaded in the panel */ }
    })();
    return () => {
      cancelled = true;
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      void api?.setProgress(documentId, Math.round(pctRef.current * 100), pctRef.current).catch(() => undefined);
      for (const u of urls) URL.revokeObjectURL(u);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  useEffect(() => {
    if (!html) return;
    injectContent(html);
    if (!restoredRef.current && initialPctRef.current > 0) {
      restoredRef.current = true;
      requestAnimationFrame(() => {
        const c = scrollRef.current;
        if (!c) return;
        const max = c.scrollHeight - c.clientHeight;
        c.scrollTop = (initialPctRef.current / 100) * Math.max(0, max);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, injectContent]);

  const saveProgress = useCallback((frac: number) => {
    pctRef.current = frac;
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = setTimeout(() => {
      const pctInt = Math.round(frac * 100);
      patchDocument(documentId, { lastPage: pctInt, progress: frac, lastOpenedAt: Date.now() });
      void api?.setProgress(documentId, pctInt, frac).catch(() => undefined);
    }, 450);
  }, [api, documentId, patchDocument]);

  const onScroll = useCallback(() => {
    const c = scrollRef.current;
    if (!c) return;
    const max = c.scrollHeight - c.clientHeight;
    const frac = max > 0 ? Math.max(0, Math.min(1, c.scrollTop / max)) : 0;
    setCurrentPct(Math.round(frac * 100));
    saveProgress(frac);
  }, [saveProgress]);

  const scrollToFrac = useCallback((frac: number) => {
    const c = scrollRef.current;
    if (!c) return;
    const max = c.scrollHeight - c.clientHeight;
    c.scrollTo({ top: frac * Math.max(0, max), behavior: 'smooth' });
  }, []);

  const scrollToId = useCallback((targetId: string) => {
    const el = document.getElementById(targetId);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  const nearestHeadingLabel = useCallback((): string => {
    const c = scrollRef.current;
    const root = contentRef.current;
    if (!c || !root) return '';
    let label = '';
    root.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
      const el = h as HTMLElement;
      if (el.offsetTop <= c.scrollTop + 120) label = el.textContent?.trim() ?? label;
    });
    return label;
  }, []);

  const isBookmarked = bookmarks.some((b) => b.page === Math.round(currentPct));
  const toggleBookmark = useCallback(async () => {
    if (!api) return;
    const pctInt = Math.round(pctRef.current * 100);
    const existing = bookmarks.find((b) => b.page === pctInt);
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      await api.deleteBookmark(existing.id).catch(() => undefined);
    } else {
      const heading = nearestHeadingLabel();
      const label = heading ? `${heading.slice(0, 60)} · ${pctInt}%` : `At ${pctInt}%`;
      const created = await api.addBookmark(documentId, pctInt, label).catch(() => null);
      if (created) setBookmarks((prev) => [...prev, created].sort((a, b) => a.page - b.page));
    }
  }, [api, bookmarks, documentId, nearestHeadingLabel]);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 60);
  }, []);

  const clearSearch = useCallback(() => {
    setSearchQuery('');
    setHits([]);
    setActiveHit(0);
    marksRef.current = [];
    injectContent(html);
  }, [html, injectContent]);

  const jumpToHit = useCallback((idx: number) => {
    const mark = marksRef.current[idx];
    if (!mark) return;
    setActiveHit(idx);
    mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
    marksRef.current.forEach((m, i) => m.classList.toggle('reflow-hit-active', i === idx));
  }, []);

  const runSearch = useCallback(() => {
    const root = contentRef.current;
    const q = searchQuery.trim().toLowerCase();
    if (!root || !q) return;
    injectContent(html);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.textContent && n.textContent.toLowerCase().includes(q) && n.parentElement && !n.parentElement.closest('script, style')
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const nodes: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);

    const out: SearchHitOut[] = [];
    const marks: HTMLElement[] = [];
    for (const node of nodes) {
      if (out.length >= 200) break;
      const text = node.textContent ?? '';
      const lower = text.toLowerCase();
      const parent = node.parentNode;
      if (!parent) continue;
      const frag = document.createDocumentFragment();
      let pos = 0;
      let idx = lower.indexOf(q, pos);
      let nodeCount = 0;
      while (idx >= 0 && out.length < 200) {
        frag.appendChild(document.createTextNode(text.slice(pos, idx)));
        const mark = document.createElement('mark');
        mark.className = 'reflow-hit';
        mark.textContent = text.slice(idx, idx + q.length);
        frag.appendChild(mark);
        marks.push(mark);
        const start = Math.max(0, idx - 50);
        const end = Math.min(text.length, idx + q.length + 50);
        out.push({ snippet: `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}` });
        nodeCount++;
        pos = idx + q.length;
        idx = lower.indexOf(q, pos);
      }
      if (nodeCount === 0) continue;
      frag.appendChild(document.createTextNode(text.slice(pos)));
      parent.replaceChild(frag, node);
    }
    marksRef.current = marks;
    setHits(out);
    setSidebarTab('search');
    setSidebarOpen(true);
    if (marks[0]) {
      setActiveHit(0);
      marks[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      marks.forEach((m, i) => m.classList.toggle('reflow-hit-active', i === 0));
    }
  }, [searchQuery, html, injectContent]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField = !!target && typeof target.closest === 'function' && !!target.closest('input, textarea, select');
      if (e.key === 'Escape') { if (!inField) openDocument(null); return; }
      if (inField) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); }
      else if (e.key === 'b') void toggleBookmark();
      else if (e.key === 't') setSidebarOpen((v) => !v);
      else if (e.key === '+' || e.key === '=') setFontSize((s) => Math.min(26, s + 1));
      else if (e.key === '-') setFontSize((s) => Math.max(14, s - 1));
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
  const displayToc: DerivedTocEntry[] = providedToc.length ? providedToc.map((t) => ({ ...t, level: 0 })) : toc;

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
            <button onClick={() => setFontSize((s) => Math.max(14, s - 1))} className={`${toolbarBtn} text-sm font-semibold`} title="Smaller text (−)">A−</button>
            <span className="min-w-9 text-center text-xs tabular-nums text-neutral-500">{fontSize}px</span>
            <button onClick={() => setFontSize((s) => Math.min(26, s + 1))} className={`${toolbarBtn} text-base font-semibold`} title="Larger text (+)">A+</button>
          </div>
          <div className="flex-1" />
          {searchOpen && (
            <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); runSearch(); }}>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input ref={searchInputRef} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search in book…" className="w-44 rounded-lg border border-black/15 bg-transparent py-1.5 pl-7 pr-2 text-[13px] outline-none focus:border-accent dark:border-white/15" />
              </div>
              <button type="submit" disabled={!searchQuery.trim()} className="rounded-lg bg-accent px-2.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40">Find</button>
              <button type="button" onClick={() => jumpToHit(Math.max(0, activeHit - 1))} disabled={hits.length === 0} className={toolbarBtn} title="Previous match" aria-label="Previous match"><ChevronLeft className="h-4 w-4" /></button>
              <button type="button" onClick={() => jumpToHit(Math.min(hits.length - 1, activeHit + 1))} disabled={hits.length === 0} className={toolbarBtn} title="Next match" aria-label="Next match"><ChevronRight className="h-4 w-4" /></button>
              <button type="button" onClick={clearSearch} className={toolbarBtn} title="Clear search" aria-label="Clear search"><X className="h-4 w-4" /></button>
            </form>
          )}
          {!searchOpen && (
            <button onClick={openSearch} className={toolbarBtn} title="Search in book (Ctrl+F)" aria-label="Search in book"><Search className="h-[18px] w-[18px]" /></button>
          )}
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
                displayToc.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">No headings were found in this book. Scroll or search to navigate.</p>
                ) : (
                  <ul className="space-y-0.5">
                    {displayToc.map((entry, i) => (
                      <li key={`${entry.targetId}-${i}`}>
                        <button onClick={() => scrollToId(entry.targetId)} className="w-full truncate rounded-md px-2 py-1 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]" style={{ paddingLeft: `${8 + entry.level * 14}px` }} title={entry.label}>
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
                          <button onClick={() => scrollToFrac(b.page / 100)} className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]">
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
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">Use the search box in the toolbar (Ctrl+F) to search this book.</p>
                ) : (
                  <div>
                    <p className="px-2 pb-1.5 text-xs text-neutral-400">{hits.length} match{hits.length === 1 ? '' : 'es'}</p>
                    <ul className="space-y-0.5">
                      {hits.map((hit, i) => (
                        <li key={i}>
                          <button onClick={() => jumpToHit(i)} className={`block w-full rounded-md px-2 py-1.5 text-left text-xs leading-snug text-neutral-600 hover:bg-black/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.07] ${i === activeHit ? 'bg-accent/10 font-medium' : ''}`}>
                            <span className="line-clamp-2">{hit.snippet}</span>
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
          <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-auto">
            <article className="mx-auto my-4 w-[min(820px,calc(100%-2rem))] rounded-md bg-[#fbfaf7] px-7 py-9 shadow-[0_2px_16px_rgba(0,0,0,0.18)] sm:px-10">
              <div ref={contentRef} className="reflow-content" style={{ fontSize }} />
            </article>
          </div>
          {!loading && !loadError && (
            <div className="pointer-events-none absolute bottom-3 right-4 rounded-full bg-black/55 px-2.5 py-1 text-[11px] tabular-nums text-white backdrop-blur">{currentPct}% read</div>
          )}
        </div>
      </div>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      <span hidden>{objectUrls.length}</span>
    </div>
  );
}
