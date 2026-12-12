import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Bookmark, BookmarkPlus, BookOpen, ChevronLeft, ChevronRight,
  Columns2, Copy, Download, Headphones, Highlighter, Loader2, Maximize, MessageSquareText, Minus,
  NotebookPen, PanelLeft, Pause, Play, Plus, Power, Printer, Rows3, Search, Settings2, SkipBack,
  SkipForward, Square, StickyNote, Trash2, Underline, X,
} from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { TextLayer } from 'pdfjs-dist';
import type { Annotation as AnnotationRecord, Bookmark as BookmarkRecord, ReaderLayout, TtsVoiceInfo, ZoomMode } from '@shared/types';
import { useLibraryStore } from '../store';
import { displayTitle, loadPdf, pdfUrlForPath, searchInPdf, type SearchHit } from '../lib/pdf';
import { SettingsModal } from './Library';
import { MenuSelect } from './MenuSelect';

interface OutlineEntry { title: string; page: number | null; depth: number }
interface PageEntry {
  page: number;
  root: HTMLDivElement | null;
  canvas: HTMLCanvasElement | null;
  textEl: HTMLDivElement | null;
  annEl: HTMLDivElement | null;
  aspect: number;
  rendered: boolean;
  rendering: boolean;
  renderTask: RenderTask | null;
}
interface SelectionPopup {
  x: number; y: number; text: string; page: number;
  rects: { x: number; y: number; w: number; h: number }[];
}
type SidebarTab = 'toc' | 'bookmarks' | 'search' | 'notes';

/**
 * Light, saturated tints for highlights. Rendered with multiply blending over
 * the (always light) PDF page, so black text stays black and readable while
 * the colour remains clearly distinguishable.
 */
const HIGHLIGHT_COLORS = [
  { label: 'Yellow highlight', value: '#facc15' },
  { label: 'Green highlight', value: '#4ade80' },
  { label: 'Pink highlight', value: '#f472b6' },
  { label: 'Blue highlight', value: '#60a5fa' },
] as const;
const DEFAULT_HIGHLIGHT_COLOR: string = HIGHLIGHT_COLORS[0].value;
const UNDERLINE_COLOR = '#f97316';

export function Reader({ documentId }: { documentId: string }) {
  const doc = useLibraryStore((s) => s.documents.find((d) => d.id === documentId));
  const openDocument = useLibraryStore((s) => s.openDocument);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const settings = useLibraryStore((s) => s.settings);
  const updateSettings = useLibraryStore((s) => s.updateSettings);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [layout, setLayout] = useState<ReaderLayout>(settings.defaultLayout);
  const [zoomMode, setZoomMode] = useState<ZoomMode>(settings.defaultZoomMode);
  const [zoomScale, setZoomScale] = useState(settings.defaultZoomScale);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchProgress, setSearchProgress] = useState({ done: 0, total: 0 });
  const [activeHit, setActiveHit] = useState(0);
  const [selection, setSelection] = useState<SelectionPopup | null>(null);
  const [activeHighlightColor, setActiveHighlightColor] = useState<string>(DEFAULT_HIGHLIGHT_COLOR);
  const [noteDraft, setNoteDraft] = useState<SelectionPopup | null>(null);
  const [noteText, setNoteText] = useState('');
  const [editingAnnotation, setEditingAnnotation] = useState<AnnotationRecord | null>(null);
  const [editNoteText, setEditNoteText] = useState('');

  // ---- Listen (read-aloud) state --------------------------------------
  const [listenOpen, setListenOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [listenChapter, setListenChapter] = useState('');
  const [listenSentences, setListenSentences] = useState<{ text: string; page: number }[]>([]);
  const [listenIndex, setListenIndex] = useState(0);
  const [listenRate, setListenRate] = useState<number>(() => {
    try { return Number(localStorage.getItem('pdf-lib-listen-rate')) || 1; } catch { return 1; }
  });
  const [listenVoiceName, setListenVoiceName] = useState<string>(() => {
    try { return localStorage.getItem('pdf-lib-listen-voice') || ''; } catch { return ''; }
  });
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [piperVoices, setPiperVoices] = useState<TtsVoiceInfo[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsEngineRef = useRef(settings.ttsEngine);
  const ttsPiperVoiceRef = useRef(settings.ttsPiperVoice);
  const [listenError, setListenError] = useState<string | null>(null);
  const listenTokenRef = useRef(0);
  const listenSentencesRef = useRef<{ text: string; page: number }[]>([]);
  const listenIndexRef = useRef(0);
  const listenRateRef = useRef(1);
  const listenVoiceRef = useRef('');

  const scrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const pagesRef = useRef(new Map<number, PageEntry>());
  const baseSizeRef = useRef<{ w: number; h: number }>({ w: 612, h: 792 });
  const pageTextsRef = useRef(new Map<number, string>());
  const restoredRef = useRef(false);
  const currentPageRef = useRef(1);
  const numPagesRef = useRef(0);
  const zoomModeRef = useRef(zoomMode);
  const zoomScaleRef = useRef(zoomScale);
  const layoutRef = useRef(layout);
  const submittedQueryRef = useRef('');
  const annotationsRef = useRef<AnnotationRecord[]>([]);
  const observersRef = useRef<{ render: IntersectionObserver | null; current: IntersectionObserver | null }>({ render: null, current: null });
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialPageRef = useRef(doc?.lastPage ?? 1);

  const api = window.api;

  // Keep refs in sync for use inside observers / async loops.
  useEffect(() => { currentPageRef.current = currentPage; setPageInput(String(currentPage)); }, [currentPage]);
  useEffect(() => { numPagesRef.current = numPages; }, [numPages]);
  useEffect(() => { listenRateRef.current = listenRate; try { localStorage.setItem('pdf-lib-listen-rate', String(listenRate)); } catch { /* private mode */ } }, [listenRate]);
  useEffect(() => { listenVoiceRef.current = listenVoiceName; try { localStorage.setItem('pdf-lib-listen-voice', listenVoiceName); } catch { /* private mode */ } }, [listenVoiceName]);
  useEffect(() => { ttsEngineRef.current = settings.ttsEngine; }, [settings.ttsEngine]);
  useEffect(() => { ttsPiperVoiceRef.current = settings.ttsPiperVoice; }, [settings.ttsPiperVoice]);
  // Page layout lives in Settings now; follow changes live while reading.
  const settingsLayoutSeenRef = useRef(settings.defaultLayout);
  useEffect(() => {
    if (settingsLayoutSeenRef.current !== settings.defaultLayout) {
      settingsLayoutSeenRef.current = settings.defaultLayout;
      setLayout(settings.defaultLayout);
    }
  }, [settings.defaultLayout]);
  useEffect(() => { void window.api?.listTtsVoices().then(setPiperVoices).catch(() => undefined); }, []);
  useEffect(() => { listenSentencesRef.current = listenSentences; }, [listenSentences]);
  useEffect(() => { listenIndexRef.current = listenIndex; }, [listenIndex]);

  // Operating-system voices for read-aloud (Windows SAPI / OneCore, macOS, etc.).
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const load = () => { try { setSystemVoices(window.speechSynthesis.getVoices()); } catch { /* no voices */ } };
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);

  // Stop narration when leaving the reader.
  useEffect(() => () => {
    listenTokenRef.current++;
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
  }, []);

  const ensureEntry = useCallback((pageNum: number): PageEntry => {
    const existing = pagesRef.current.get(pageNum);
    if (existing) return existing;
    const created: PageEntry = {
      page: pageNum, root: null, canvas: null, textEl: null, annEl: null,
      aspect: 1.294, rendered: false, rendering: false, renderTask: null,
    };
    pagesRef.current.set(pageNum, created);
    return created;
  }, []);
  useEffect(() => { zoomModeRef.current = zoomMode; }, [zoomMode]);
  useEffect(() => { zoomScaleRef.current = zoomScale; }, [zoomScale]);
  useEffect(() => { layoutRef.current = layout; }, [layout]);
  useEffect(() => { submittedQueryRef.current = submittedQuery; }, [submittedQuery]);
  useEffect(() => { annotationsRef.current = annotations; }, [annotations]);

  const computeScale = useCallback((): number => {
    const container = scrollRef.current;
    const { w, h } = baseSizeRef.current;
    if (!container) return zoomScaleRef.current;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const mode = zoomModeRef.current;
    const lay = layoutRef.current;
    if (mode === 'custom') return Math.max(0.25, Math.min(4, zoomScaleRef.current));
    if (mode === 'fit-page' && lay === 'single') return Math.max(0.1, Math.min((cw - 48) / w, (ch - 48) / h));
    if (lay === 'two-page') return Math.max(0.1, (cw - 72) / 2 / w);
    return Math.max(0.1, (cw - 56) / w);
  }, []);

  const applyGeometry = useCallback(() => {
    const scale = computeScale();
    const { w } = baseSizeRef.current;
    const pageCssWidth = w * scale;
    const fallbackAspect = baseSizeRef.current.h / baseSizeRef.current.w;
    for (const entry of pagesRef.current.values()) {
      if (!entry.root) continue;
      const aspect = entry.rendered ? entry.aspect : fallbackAspect;
      entry.root.style.width = `${Math.round(pageCssWidth)}px`;
      entry.root.style.height = `${Math.round(pageCssWidth * aspect)}px`;
    }
    return scale;
  }, [computeScale]);

  const renderAnnotationsForPage = useCallback((entry: PageEntry) => {
    const el = entry.annEl;
    if (!el) return;
    el.innerHTML = '';
    for (const ann of annotationsRef.current.filter((a) => a.page === entry.page)) {
      for (const rect of ann.rects) {
        const div = document.createElement('div');
        div.style.left = `${rect.x * 100}%`;
        div.style.top = `${rect.y * 100}%`;
        div.style.width = `${Math.max(rect.w * 100, 0.5)}%`;
        div.style.height = `${Math.max(rect.h * 100, 0.4)}%`;
        if (ann.type === 'highlight') {
          div.className = 'pdf-annotation-highlight';
          div.style.background = `${ann.color}80`;
          // Tighten the bar to the glyph line (range rects include full
          // line-box leading, which made bars overlap adjacent lines).
          div.style.top = `${(rect.y + rect.h * 0.09) * 100}%`;
          div.style.height = `${Math.max(rect.h * 0.82 * 100, 0.4)}%`;
        } else if (ann.type === 'underline') {
          div.className = 'pdf-annotation-underline';
          div.style.borderBottomColor = ann.color;
        }
        el.appendChild(div);
      }
      if (ann.type === 'note' && ann.rects[0]) {
        const marker = document.createElement('button');
        marker.className = 'pdf-annotation-note-marker flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-amber-400 text-[10px] font-bold text-amber-950 shadow';
        marker.style.left = `${ann.rects[0].x * 100}%`;
        marker.style.top = `${ann.rects[0].y * 100}%`;
        marker.textContent = 'N';
        marker.title = ann.note || 'Note';
        marker.addEventListener('click', (e) => {
          e.stopPropagation();
          setEditingAnnotation(ann);
          setEditNoteText(ann.note);
        });
        el.appendChild(marker);
      }
    }
  }, []);

  const applySearchHighlights = useCallback((entry: PageEntry) => {
    const q = submittedQueryRef.current.trim().toLowerCase();
    if (!q || !entry.textEl) return;
    entry.textEl.querySelectorAll('span').forEach((span) => {
      if ((span as HTMLElement).dataset.highlighted) return;
      const text = span.textContent ?? '';
      const idx = text.toLowerCase().indexOf(q);
      if (idx < 0) return;
      (span as HTMLElement).dataset.highlighted = '1';
      const mark = document.createElement('mark');
      mark.className = 'pdf-search-hit';
      mark.textContent = text.slice(idx, idx + q.length);
      const before = document.createTextNode(text.slice(0, idx));
      const after = document.createTextNode(text.slice(idx + q.length));
      span.textContent = '';
      span.append(before, mark, after);
    });
  }, []);

  const unrenderPage = useCallback((pageNum: number) => {
    const entry = pagesRef.current.get(pageNum);
    if (!entry) return;
    entry.renderTask?.cancel();
    entry.renderTask = null;
    entry.rendered = false;
    entry.rendering = false;
    if (entry.canvas) { entry.canvas.width = 0; entry.canvas.height = 0; }
    if (entry.textEl) entry.textEl.innerHTML = '';
    if (entry.annEl) entry.annEl.innerHTML = '';
  }, []);

  const renderPage = useCallback(async (pageNum: number) => {
    const pdf = pdfRef.current;
    const entry = pagesRef.current.get(pageNum);
    if (!pdf || !entry || entry.rendered || entry.rendering || !entry.canvas || !entry.textEl) return;
    entry.rendering = true;
    try {
      const page: PDFPageProxy = await pdf.getPage(pageNum);
      const scale = computeScale();
      const viewport = page.getViewport({ scale });
      entry.aspect = viewport.height / viewport.width;
      if (entry.root) {
        entry.root.style.height = `${Math.round(viewport.height)}px`;
      }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const hiViewport = page.getViewport({ scale: scale * dpr });
      entry.canvas.width = Math.max(1, Math.floor(hiViewport.width));
      entry.canvas.height = Math.max(1, Math.floor(hiViewport.height));
      entry.canvas.style.width = `${viewport.width}px`;
      entry.canvas.style.height = `${viewport.height}px`;
      const ctx = entry.canvas.getContext('2d');
      if (!ctx) return;
      const task = page.render({ canvasContext: ctx, viewport: hiViewport });
      entry.renderTask = task;
      await task.promise;
      entry.renderTask = null;

      if (entry.textEl) {
        entry.textEl.innerHTML = '';
        const textLayer = new TextLayer({
          textContentSource: page.streamTextContent(),
          container: entry.textEl,
          viewport,
        });
        await textLayer.render();
      }
      entry.rendered = true;
      renderAnnotationsForPage(entry);
      applySearchHighlights(entry);
      page.cleanup();
    } catch {
      /* cancelled render tasks land here when a page scrolls away */
    } finally {
      entry.rendering = false;
    }
  }, [computeScale, renderAnnotationsForPage, applySearchHighlights]);

  const rerenderVisible = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const prevMax = container.scrollHeight - container.clientHeight;
    const prevFrac = prevMax > 0 ? container.scrollTop / prevMax : 0;
    for (const entry of pagesRef.current.values()) unrenderPage(entry.page);
    applyGeometry();
    const cRect = container.getBoundingClientRect();
    for (const entry of pagesRef.current.values()) {
      if (!entry.root) continue;
      const r = entry.root.getBoundingClientRect();
      const near = r.bottom > cRect.top - 1000 && r.top < cRect.bottom + 1000;
      if (near) void renderPage(entry.page);
    }
    if (layoutRef.current === 'single') void renderPage(currentPageRef.current);
    // Restore the same relative reading position at the new geometry.
    const newMax = container.scrollHeight - container.clientHeight;
    if (newMax > 0) container.scrollTop = prevFrac * newMax;
  }, [applyGeometry, renderPage, unrenderPage]);

  // ---- initial load -------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const apiRef = api;
    (async () => {
      const currentDoc = useLibraryStore.getState().documents.find((d) => d.id === documentId);
      if (!currentDoc || !apiRef) return;
      try { await apiRef.touchOpened(documentId); } catch { /* non-fatal */ }
      try {
        const pdf = await loadPdf(pdfUrlForPath(currentDoc.path));
        if (cancelled) { void pdf.destroy(); return; }
        pdfRef.current = pdf;
        setNumPages(pdf.numPages);
        const first = await pdf.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        baseSizeRef.current = { w: vp.width, h: vp.height };
        first.cleanup();

        // Table of contents from the PDF outline.
        try {
          const outline = await pdf.getOutline();
          if (outline && !cancelled) {
            const flat: OutlineEntry[] = [];
            const walk = async (items: typeof outline, depth: number) => {
              for (const item of items) {
                let page: number | null = null;
                try {
                  const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
                  const ref = Array.isArray(dest) ? dest[0] : null;
                  if (typeof ref === 'number') page = ref + 1;
                  else if (ref) page = (await pdf.getPageIndex(ref)) + 1;
                } catch { page = null; }
                flat.push({ title: item.title, page, depth });
                if (item.items?.length) await walk(item.items, depth + 1);
              }
            };
            await walk(outline, 0);
            if (!cancelled) setOutline(flat);
          }
        } catch { /* outline is optional */ }

        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : 'Could not open this PDF.');
          setLoading(false);
        }
      }
    })();
    (async () => {
      if (!apiRef) return;
      try {
        const [b, a] = await Promise.all([apiRef.listBookmarks(documentId), apiRef.listAnnotations(documentId)]);
        if (!cancelled) { setBookmarks(b); setAnnotations(a); }
      } catch { /* lists load lazily again on demand */ }
    })();

    return () => {
      cancelled = true;
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      void apiRef?.setProgress(documentId, currentPageRef.current, numPagesRef.current ? currentPageRef.current / numPagesRef.current : 0).catch(() => undefined);
      for (const p of pagesRef.current.keys()) unrenderPage(p);
      void pdfRef.current?.destroy();
      pdfRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // ---- geometry + observers -----------------------------------------
  const pageNumbers = useMemo(() => {
    if (layout === 'single') return [currentPage];
    return Array.from({ length: numPages }, (_, i) => i + 1);
  }, [layout, numPages, currentPage]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || numPages === 0) return;
    applyGeometry();

    observersRef.current.render?.disconnect();
    observersRef.current.current?.disconnect();

    if (layout !== 'single') {
      observersRef.current.render = new IntersectionObserver((entries) => {
        for (const en of entries) {
          const pageNum = Number((en.target as HTMLElement).dataset.page);
          if (!pageNum) continue;
          if (en.isIntersecting) void renderPage(pageNum);
          else if (pagesRef.current.get(pageNum)?.rendered) unrenderPage(pageNum);
        }
      }, { root: container, rootMargin: '900px 0px', threshold: 0 });

      observersRef.current.current = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            const pageNum = Number((en.target as HTMLElement).dataset.page);
            if (pageNum) setCurrentPage((prev) => (prev === pageNum ? prev : pageNum));
          }
        }
      }, { root: container, rootMargin: '-45% 0px -45% 0px', threshold: 0 });

      for (const entry of pagesRef.current.values()) {
        if (entry.root) {
          observersRef.current.render.observe(entry.root);
          observersRef.current.current.observe(entry.root);
        }
      }
    } else {
      void renderPage(currentPage);
    }

    if (!restoredRef.current) {
      restoredRef.current = true;
      const target = Math.min(Math.max(1, initialPageRef.current), numPages);
      setCurrentPage(target);
      if (layout !== 'single' && target > 1) {
        requestAnimationFrame(() => {
          const entry = pagesRef.current.get(target);
          if (entry?.root && scrollRef.current) {
            scrollRef.current.scrollTop = Math.max(0, entry.root.offsetTop - 20);
          }
          void renderPage(target);
        });
      }
    }

    return () => {
      observersRef.current.render?.disconnect();
      observersRef.current.current?.disconnect();
    };
  }, [numPages, layout, renderPage, unrenderPage, applyGeometry, currentPage]);

  // Re-render when annotations change (overlay only, no canvas re-render).
  useEffect(() => {
    for (const entry of pagesRef.current.values()) {
      if (entry.rendered) renderAnnotationsForPage(entry);
    }
  }, [annotations, renderAnnotationsForPage]);

  // Zoom / layout changes.
  const firstZoomRef = useRef(true);
  const prevLayoutRef = useRef(layout);
  useEffect(() => {
    if (firstZoomRef.current) { firstZoomRef.current = false; prevLayoutRef.current = layout; return; }
    if (numPages === 0) return;
    const layoutChanged = prevLayoutRef.current !== layout;
    prevLayoutRef.current = layout;
    rerenderVisible();
    if (layoutChanged && layout !== 'single') {
      // Land at the top of the current page in the new arrangement.
      requestAnimationFrame(() => {
        const entry = pagesRef.current.get(currentPageRef.current);
        const container = scrollRef.current;
        if (entry?.root && container) {
          container.scrollTop = Math.max(0, entry.root.offsetTop - 20);
          void renderPage(currentPageRef.current);
        }
      });
    }
  }, [zoomMode, zoomScale, layout, numPages, rerenderVisible, renderPage]);

  // Window resize in fit modes: recompute scale, debounce.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => {
      if (zoomModeRef.current === 'custom') return;
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = setTimeout(() => rerenderVisible(), 180);
    });
    ro.observe(container);
    return () => { ro.disconnect(); if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current); };
  }, [rerenderVisible]);

  // ---- progress -------------------------------------------------------
  useEffect(() => {
    if (loading || numPages === 0) return;
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = setTimeout(() => {
      const progress = Math.min(1, currentPage / numPages);
      patchDocument(documentId, { lastPage: currentPage, progress, lastOpenedAt: Date.now() });
      void api?.setProgress(documentId, currentPage, progress).catch(() => undefined);
    }, 450);
    return () => { if (progressTimerRef.current) clearTimeout(progressTimerRef.current); };
    // `doc` intentionally omitted: patching it below must not retrigger this effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, numPages, loading, documentId]);

  // ---- navigation -----------------------------------------------------
  const goToPage = useCallback((n: number) => {
    const target = Math.max(1, Math.min(numPages || 1, n));
    setCurrentPage(target);
    const entry = pagesRef.current.get(target);
    if (layoutRef.current === 'single') {
      void renderPage(target);
    } else if (entry?.root && scrollRef.current) {
      scrollRef.current.scrollTop = Math.max(0, entry.root.offsetTop - 20);
      void renderPage(target);
    }
  }, [numPages, renderPage]);

  const stepPage = useCallback((dir: 1 | -1) => {
    const delta = layoutRef.current === 'two-page' ? 2 * dir : dir;
    goToPage(currentPageRef.current + delta);
  }, [goToPage]);

  const zoomBy = useCallback((factor: number) => {
    const base = zoomModeRef.current === 'custom' ? zoomScaleRef.current : computeScale();
    const next = Math.max(0.25, Math.min(4, base * factor));
    setZoomMode('custom');
    setZoomScale(Math.round(next * 100) / 100);
  }, [computeScale]);

  const isBookmarked = bookmarks.some((b) => b.page === currentPage);
  const toggleBookmark = useCallback(async () => {
    if (!api) return;
    const existing = bookmarks.find((b) => b.page === currentPageRef.current);
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      await api.deleteBookmark(existing.id).catch(() => undefined);
    } else {
      const created = await api.addBookmark(documentId, currentPageRef.current, `Page ${currentPageRef.current}`).catch(() => null);
      if (created) setBookmarks((prev) => [...prev, created].sort((x, y) => x.page - y.page));
    }
  }, [api, bookmarks, documentId]);

  /** Left-rail behaviour: clicking the active panel hides the sidebar. */
  const toggleSidebarTab = useCallback((tab: SidebarTab) => {
    if (sidebarOpen && sidebarTab === tab) {
      setSidebarOpen(false);
    } else {
      setSidebarTab(tab);
      setSidebarOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidebarOpen, sidebarTab]);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    if (submittedQuery) {
      setSidebarTab('search');
      setSidebarOpen(true);
    }
    setTimeout(() => searchInputRef.current?.focus(), 60);
  }, [submittedQuery]);

  // ---- in-document search --------------------------------------------
  const runSearch = useCallback(async () => {
    const pdf = pdfRef.current;
    const q = searchQuery.trim();
    if (!pdf || !q) return;
    setSearching(true);
    setSidebarTab('search');
    setSidebarOpen(true);
    try {
      const hits = await searchInPdf(pdf, q, pageTextsRef.current, (done, total) => setSearchProgress({ done, total }));
      setSubmittedQuery(q);
      setSearchHits(hits);
      setActiveHit(0);
      for (const entry of pagesRef.current.values()) {
        if (entry.rendered) applySearchHighlights(entry);
      }
      if (hits[0]) goToPage(hits[0].page);
    } finally {
      setSearching(false);
    }
  }, [searchQuery, goToPage, applySearchHighlights]);

  const clearSearch = useCallback(() => {
    setSearchQuery('');
    setSubmittedQuery('');
    setSearchHits([]);
    for (const entry of pagesRef.current.values()) unrenderPage(entry.page);
    if (layoutRef.current === 'single') void renderPage(currentPageRef.current);
    else {
      const container = scrollRef.current;
      if (container) {
        const cRect = container.getBoundingClientRect();
        for (const entry of pagesRef.current.values()) {
          if (!entry.root) continue;
          const r = entry.root.getBoundingClientRect();
          if (r.bottom > cRect.top - 1000 && r.top < cRect.bottom + 1000) void renderPage(entry.page);
        }
      }
    }
  }, [renderPage, unrenderPage]);

  const jumpToHit = useCallback((idx: number) => {
    const hit = searchHits[idx];
    if (!hit) return;
    setActiveHit(idx);
    goToPage(hit.page);
  }, [searchHits, goToPage]);

  // ---- listen (read-aloud via operating-system voices) ------------------
  // The sentence queue + player UI are engine-agnostic: a future offline
  // neural engine (e.g. Piper) can feed the same queue with generated audio.
  const getPagePlainText = useCallback(async (pageNum: number): Promise<string> => {
    const pdf = pdfRef.current;
    if (!pdf) return '';
    const cached = pageTextsRef.current.get(pageNum);
    if (cached !== undefined) return cached;
    const page = await pdf.getPage(pageNum);
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ');
    pageTextsRef.current.set(pageNum, text);
    page.cleanup();
    return text;
  }, []);

  const splitSentences = useCallback((text: string, pageNum: number): { text: string; page: number }[] => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const parts = clean.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [clean];
    return parts.map((t) => t.trim()).filter((t) => t.length > 1).map((t) => ({ text: t, page: pageNum }));
  }, []);

  const speakSentenceRef = useRef<(index: number) => void>(() => undefined);

  const speakSystemSentence = useCallback((
    sentence: { text: string; page: number },
    token: number,
    advance: () => void,
  ) => {
    if (!('speechSynthesis' in window)) {
      setListening(false);
      setListenError('No narration voice is available. Install a Piper voice in Settings, or use a system with built-in voices.');
      return;
    }
    let chunk = sentence.text;
    if (chunk.length > 280) {
      const cut = chunk.slice(0, 280);
      const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(', '), cut.lastIndexOf(' '));
      chunk = boundary > 80 ? chunk.slice(0, boundary + 1) : cut;
    }
    const utter = new SpeechSynthesisUtterance(chunk);
    const voices = window.speechSynthesis.getVoices();
    const chosen = voices.find((v) => v.name === listenVoiceRef.current);
    if (chosen) utter.voice = chosen;
    utter.rate = listenRateRef.current;
    utter.onend = advance;
    utter.onerror = (e) => {
      if (listenTokenRef.current !== token) return;
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      setListening(false);
      setListenError('Narration stopped unexpectedly. Try again, or pick a different voice in the player.');
    };
    setListening(true);
    window.speechSynthesis.speak(utter);
  }, []);

  const speakSentence = useCallback((index: number) => {
    const sentences = listenSentencesRef.current;
    const token = ++listenTokenRef.current;
    const prevAudio = audioRef.current;
    if (prevAudio) {
      try { prevAudio.pause(); } catch { /* noop */ }
      prevAudio.onended = null;
      prevAudio.onerror = null;
    }
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    if (index < 0 || index >= sentences.length) {
      setListening(false);
      setListenIndex(Math.max(0, Math.min(index, sentences.length - 1)));
      return;
    }
    const sentence = sentences[index] as { text: string; page: number };
    setListenIndex(index);
    listenIndexRef.current = index;
    if (sentence.page !== currentPageRef.current) goToPageRef.current(sentence.page);
    const advance = () => {
      if (listenTokenRef.current === token) speakSentenceRef.current(index + 1);
    };

    if (ttsEngineRef.current === 'piper' && api) {
      const voiceId = ttsPiperVoiceRef.current;
      api.synthesizeSpeech(sentence.text, voiceId).then((fileName) => {
        if (listenTokenRef.current !== token) return;
        const audio = audioRef.current ?? new Audio();
        audioRef.current = audio;
        audio.onended = advance;
        audio.onerror = () => {
          if (listenTokenRef.current === token) speakSystemSentence(sentence, token, advance);
        };
        audio.src = `audiofile://cache/${fileName}`;
        audio.playbackRate = listenRateRef.current;
        audio.play()
          .then(() => { if (listenTokenRef.current === token) setListening(true); })
          .catch(() => { if (listenTokenRef.current === token) speakSystemSentence(sentence, token, advance); });
        const next = sentences[index + 1];
        if (next) void api.synthesizeSpeech(next.text, voiceId).catch(() => undefined);
      }).catch(() => {
        if (listenTokenRef.current === token) speakSystemSentence(sentence, token, advance);
      });
      return;
    }
    speakSystemSentence(sentence, token, advance);
  }, [api, speakSystemSentence]);
  useEffect(() => { speakSentenceRef.current = speakSentence; }, [speakSentence]);
  const goToPageRef = useRef(goToPage);
  useEffect(() => { goToPageRef.current = goToPage; }, [goToPage]);

  const stopListening = useCallback(() => {
    listenTokenRef.current++;
    const audio = audioRef.current;
    if (audio) {
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* noop */ }
    }
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    setListening(false);
  }, []);

  const startListening = useCallback(async (fromPage: number, toPage: number, label: string) => {
    const pdf = pdfRef.current;
    if (!pdf || numPagesRef.current === 0) return;
    if (ttsEngineRef.current === 'piper' && !api) {
      setListenError('The narration engine is unavailable in this preview. Launch the desktop app to listen.');
      setListenOpen(true);
      return;
    }
    if (ttsEngineRef.current !== 'piper' && !('speechSynthesis' in window)) {
      setListenError('Read-aloud is not available on this system (no operating-system voices were found).');
      setListenOpen(true);
      return;
    }
    setListenError(null);
    stopListening();
    const start = Math.max(1, fromPage);
    const end = Math.min(numPagesRef.current, Math.max(start, toPage));
    const all: { text: string; page: number }[] = [];
    for (let p = start; p <= end; p++) {
      all.push(...splitSentences(await getPagePlainText(p), p));
    }
    if (all.length === 0) {
      setListenError('No readable text was found in this chapter (it may be scanned images without a text layer).');
      setListenOpen(true);
      setListenChapter(label);
      setListenSentences([]);
      return;
    }
    listenSentencesRef.current = all;
    setListenSentences(all);
    setListenChapter(label);
    setListenOpen(true);
    // Speak after state settles so the player bar shows the first sentence.
    setTimeout(() => speakSentence(0), 60);
  }, [getPagePlainText, splitSentences, speakSentence, stopListening]);

  const chapterRangeForPage = useCallback((pageNum: number): { from: number; to: number; label: string } => {
    let from = 1;
    let label = 'From the beginning';
    let to = numPagesRef.current || pageNum;
    for (let i = 0; i < outline.length; i++) {
      const entry = outline[i] as OutlineEntry;
      if (entry.page !== null && entry.page <= pageNum) {
        from = entry.page;
        label = entry.title;
        const next = outline.slice(i + 1).find((e) => e.page !== null);
        to = next?.page ? next.page - 1 : (numPagesRef.current || pageNum);
      }
    }
    return { from, to, label };
  }, [outline]);

  const listenFromCurrentChapter = useCallback(() => {
    const range = chapterRangeForPage(currentPageRef.current);
    void startListening(range.from, range.to, range.label);
  }, [chapterRangeForPage, startListening]);

  const toggleListenPlayback = useCallback(() => {
    const audio = audioRef.current;
    if (ttsEngineRef.current === 'piper' && audio && audio.src) {
      if (!audio.paused) {
        audio.pause();
        setListening(false);
      } else {
        void audio.play().then(() => setListening(true)).catch(() => undefined);
      }
      return;
    }
    if (!('speechSynthesis' in window)) return;
    if (listening) {
      window.speechSynthesis.pause();
      setListening(false);
    } else if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      setListening(true);
    } else {
      speakSentence(listenIndexRef.current);
    }
  }, [listening, speakSentence]);

  // ---- selection / annotations ----------------------------------------
  const handleMouseUp = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) { setSelection(null); return; }
    const text = sel.toString().trim();
    if (!text) { setSelection(null); return; }
    const range = sel.getRangeAt(0);
    const anchorNode = range.startContainer;
    const pageRoot = (anchorNode instanceof Element ? anchorNode : anchorNode.parentElement)?.closest('[data-page]') as HTMLElement | null;
    if (!pageRoot) { setSelection(null); return; }
    const pageNum = Number(pageRoot.dataset.page);
    const rootRect = pageRoot.getBoundingClientRect();
    const rects: SelectionPopup['rects'] = [];
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 1 || r.height < 1) continue;
      const fx = Math.max(0, (r.left - rootRect.left) / rootRect.width);
      const fy = Math.max(0, (r.top - rootRect.top) / rootRect.height);
      rects.push({
        x: fx,
        y: fy,
        w: Math.max(0, Math.min(1 - fx, r.width / rootRect.width)),
        h: Math.max(0, Math.min(1 - fy, r.height / rootRect.height)),
      });
    }
    if (rects.length === 0) return;
    // Trust the browser's own per-line selection rects exactly. (Extending
    // them to PDF.js text-item bounds made highlights bleed across columns
    // and past the selected words in multi-column journal layouts.)
    const last = rects[rects.length - 1];
    const y = rootRect.top + (last.y + last.h) * rootRect.height;
    const x = rootRect.left + last.x * rootRect.width;
    setSelection({ x: Math.min(x, window.innerWidth - 350), y: Math.min(y + 10, window.innerHeight - 110), text, page: pageNum, rects });
  }, []);

  const copySelectionText = useCallback(async () => {
    if (!selection) return;
    const text = selection.text;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* clipboard API is preferred */ }
      ta.remove();
    }
    setSelection(null);
  }, [selection]);

  const addAnnotation = useCallback(async (type: 'highlight' | 'underline' | 'note', note: string) => {
    const target = noteDraft ?? selection;
    if (!target || !api) return;
    const created = await api.addAnnotation({
      documentId, page: target.page, type,
      text: target.text, color: type === 'underline' ? UNDERLINE_COLOR : activeHighlightColor,
      rects: target.rects, note,
    }).catch(() => null);
    if (created) setAnnotations((prev) => [...prev, created]);
    setSelection(null);
    setNoteDraft(null);
    setNoteText('');
    window.getSelection()?.removeAllRanges();
  }, [selection, noteDraft, api, documentId, activeHighlightColor]);

  // ---- print / export / fullscreen -------------------------------------
  const printCurrentPage = useCallback(async () => {
    const pdf = pdfRef.current;
    if (!pdf) return;
    const page = await pdf.getPage(currentPageRef.current);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    page.cleanup();
    const url = canvas.toDataURL('image/png');
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    iframe.srcdoc = `<!doctype html><html><head><title>Print page ${currentPageRef.current}</title><style>html,body{margin:0}img{width:100%}@page{margin:0}</style></head><body><img src="${url}"/></body></html>`;
    iframe.onload = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => iframe.remove(), 1000);
    };
    document.body.appendChild(iframe);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  }, []);

  /** Smooth slow scroll (PgUp/PgDn, arrows, Space) instead of page jumps. */
  const slowScroll = useCallback((dir: 1 | -1) => {
    const container = scrollRef.current;
    if (!container) return;
    if (layoutRef.current === 'single') {
      const max = container.scrollHeight - container.clientHeight;
      if (dir === 1 && container.scrollTop >= max - 4 && currentPageRef.current < numPagesRef.current) { stepPage(1); return; }
      if (dir === -1 && container.scrollTop <= 4 && currentPageRef.current > 1) { stepPage(-1); return; }
    }
    container.scrollBy({ top: dir * container.clientHeight * 0.45, behavior: 'smooth' });
  }, [stepPage]);

  // ---- keyboard ---------------------------------------------------------
  useEffect(() => {
    const container = scrollRef.current;
    container?.addEventListener('mouseup', handleMouseUp);
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField = !!target && typeof target.closest === 'function'
        ? !!target.closest('input, textarea, select')
        : false;
      if (e.key === 'Escape') {
        if (document.fullscreenElement) return;
        setSelection(null);
        if (!inField) openDocument(null);
        return;
      }
      if (inField) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 30);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.2); }
      else if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.2); }
      // Slow scrolling: PgUp/PgDn, ↑/↓ and Space glide like a normal scroll.
      else if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); slowScroll(1); }
      else if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); slowScroll(-1); }
      // Page-by-page: →/End next page, ←/Home previous page.
      else if (e.key === 'ArrowRight' || e.key === 'End') { e.preventDefault(); stepPage(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'Home') { e.preventDefault(); stepPage(-1); }
      else if (e.key === '+' || e.key === '=') zoomBy(1.2);
      else if (e.key === '-') zoomBy(1 / 1.2);
      else if (e.key === '0') { setZoomMode('fit-width'); }
      else if (e.key === 'f') toggleFullscreen();
      else if (e.key === 'b') void toggleBookmark();
      else if (e.key === 't') setSidebarOpen((v) => !v);
      else if (e.key === '1') setLayout('single');
      else if (e.key === '2') setLayout('continuous');
      else if (e.key === '3') setLayout('two-page');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      container?.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('keydown', onKey);
    };
  }, [handleMouseUp, openDocument, stepPage, zoomBy, toggleFullscreen, toggleBookmark, goToPage, numPages, slowScroll]);

  if (!doc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-sm text-neutral-500">This document is no longer in the library.</p>
        <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Back to library</button>
      </div>
    );
  }

  const zoomLabel = zoomMode === 'fit-width' ? 'Fit width' : zoomMode === 'fit-page' ? 'Fit page' : `${Math.round(zoomScale * 100)}%`;
  const toolbarBtn = 'rounded-lg p-2 text-neutral-600 hover:bg-black/[0.06] hover:text-neutral-900 disabled:opacity-35 dark:text-neutral-300 dark:hover:bg-white/[0.08] dark:hover:text-white';
  const tabBtn = (tab: SidebarTab) =>
    `flex flex-1 items-center justify-center gap-1.5 border-b-2 px-2 py-2 text-xs font-medium ${sidebarTab === tab ? 'border-accent text-accent' : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-white'}`;
  const railBtn = (active: boolean) =>
    `relative rounded-xl p-2.5 transition-colors ${active ? 'bg-accent text-white shadow-sm' : 'text-neutral-500 hover:bg-black/[0.06] hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/[0.08] dark:hover:text-white'}`;

  return (
    <div className="flex h-full flex-col bg-[#e9e6dd] dark:bg-[#26282d]">
      {/* Toolbar */}
      <header className="z-30 border-b border-black/[0.08] bg-white dark:border-white/[0.08] dark:bg-[#1b1c20]">
        <div className="flex flex-wrap items-center gap-1 px-3 py-2">
          <button onClick={() => openDocument(null)} className={toolbarBtn} title="Back to library (Esc)" aria-label="Back to library">
            <ArrowLeft className="h-[18px] w-[18px]" />
          </button>
          <div className="mr-2 min-w-0 max-w-[240px]">
            <div className="truncate text-[13px] font-semibold leading-tight">{displayTitle(doc)}</div>
            <div className="truncate text-[11px] leading-tight text-neutral-400">{doc.author ?? doc.filename}</div>
          </div>

          <div className="mx-1 flex items-center gap-0.5">
            <button onClick={() => stepPage(-1)} disabled={currentPage <= 1} className={toolbarBtn} title="Previous page" aria-label="Previous page"><ChevronLeft className="h-[18px] w-[18px]" /></button>
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={() => { const n = parseInt(pageInput, 10); if (n > 0) goToPage(n); else setPageInput(String(currentPage)); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { const n = parseInt(pageInput, 10); if (n > 0) goToPage(n); (e.target as HTMLInputElement).blur(); } }}
              className="w-12 rounded-md border border-black/10 bg-transparent px-1.5 py-1 text-center text-[13px] tabular-nums outline-none focus:border-accent dark:border-white/15"
              aria-label="Current page"
            />
            <span className="text-[13px] tabular-nums text-neutral-500">/ {numPages || '—'}</span>
            <button onClick={() => stepPage(1)} disabled={numPages > 0 && currentPage >= numPages} className={toolbarBtn} title="Next page" aria-label="Next page"><ChevronRight className="h-[18px] w-[18px]" /></button>
          </div>

          <div className="mx-1 flex items-center gap-0.5">
            <button onClick={() => zoomBy(1 / 1.2)} className={toolbarBtn} title="Zoom out (−)" aria-label="Zoom out"><Minus className="h-4 w-4" /></button>
            <MenuSelect
              value={zoomMode === 'custom' ? `custom-${zoomScale}` : zoomMode}
              onChange={(v) => {
                if (v === 'fit-width' || v === 'fit-page') setZoomMode(v);
                else { setZoomMode('custom'); setZoomScale(parseFloat(v.replace('custom-', ''))); }
              }}
              ariaLabel="Zoom level"
              triggerClassName="rounded-md bg-transparent px-1.5 py-1 text-[13px] tabular-nums hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              options={[
                { value: 'fit-width', label: 'Fit width' },
                { value: 'fit-page', label: 'Fit page' },
                ...[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => ({ value: `custom-${s}`, label: `${Math.round(s * 100)}%` })),
              ]}
            />
            <span className="sr-only">{zoomLabel}</span>
            <button onClick={() => zoomBy(1.2)} className={toolbarBtn} title="Zoom in (+)" aria-label="Zoom in"><Plus className="h-4 w-4" /></button>
          </div>
          {/* Page layout (single / continuous / two-page) lives in Settings now; keys 1/2/3 still switch it. */}

          <div className="flex-1" />

          {searchOpen && (
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => { e.preventDefault(); void runSearch(); }}
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input
                  ref={searchInputRef} value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search in document…"
                  className="w-44 rounded-lg border border-black/15 bg-transparent py-1.5 pl-7 pr-2 text-[13px] outline-none focus:border-accent dark:border-white/15"
                />
              </div>
              <button type="submit" disabled={searching || !searchQuery.trim()} className="rounded-lg bg-accent px-2.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40">
                {searching ? '…' : 'Find'}
              </button>
              <button type="button" onClick={() => jumpToHit(Math.max(0, activeHit - 1))} disabled={searchHits.length === 0} className={toolbarBtn} title="Previous match" aria-label="Previous match"><ChevronLeft className="h-4 w-4" /></button>
              <button type="button" onClick={() => jumpToHit(Math.min(searchHits.length - 1, activeHit + 1) || 0)} disabled={searchHits.length === 0} className={toolbarBtn} title="Next match" aria-label="Next match"><ChevronRight className="h-4 w-4" /></button>
              <button type="button" onClick={clearSearch} className={toolbarBtn} title="Clear search" aria-label="Clear search"><X className="h-4 w-4" /></button>
            </form>
          )}
          {!searchOpen && (
            <button onClick={openSearch} className={toolbarBtn} title="Search in document (Ctrl+F)" aria-label="Search in document"><Search className="h-[18px] w-[18px]" /></button>
          )}
          {/* Bookmark-this-page and panel toggles live on the left rail. */}
          <button
            onClick={() => { if (listenOpen) { stopListening(); setListenOpen(false); } else listenFromCurrentChapter(); }}
            className={listenOpen ? 'rounded-lg bg-accent p-2 text-white shadow-sm hover:bg-accent-hover' : toolbarBtn}
            title={listenOpen ? 'Turn off voice' : 'Listen to this chapter'} aria-label={listenOpen ? 'Turn off voice' : 'Listen to this chapter'}
          >
            {listenOpen ? <Power className="h-[18px] w-[18px]" /> : <Headphones className="h-[18px] w-[18px]" />}
          </button>
          <button onClick={() => void printCurrentPage()} className={toolbarBtn} title="Print current page" aria-label="Print current page"><Printer className="h-[18px] w-[18px]" /></button>
          <button onClick={() => void api?.exportCopy(doc.id).catch(() => undefined)} className={toolbarBtn} title="Export a copy" aria-label="Export a copy"><Download className="h-[18px] w-[18px]" /></button>
          <button onClick={toggleFullscreen} className={toolbarBtn} title="Fullscreen (F)" aria-label="Fullscreen"><Maximize className="h-[18px] w-[18px]" /></button>
          <button onClick={() => setSettingsOpen(true)} className={toolbarBtn} title="Settings" aria-label="Settings"><Settings2 className="h-[18px] w-[18px]" /></button>
        </div>

        {searching && (
          <div className="h-0.5 w-full bg-black/[0.06] dark:bg-white/[0.08]">
            <div className="h-full bg-accent transition-all" style={{ width: `${searchProgress.total ? Math.round((searchProgress.done / searchProgress.total) * 100) : 0}%` }} />
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Left icon rail: one-tap panel toggles (click the active icon again to hide) */}
        <nav aria-label="Reader panels" className="flex w-[52px] shrink-0 flex-col items-center gap-1 border-r border-black/[0.08] bg-white py-2 dark:border-white/[0.08] dark:bg-[#1b1c20]">
          <button
            onClick={() => toggleSidebarTab('toc')}
            className={railBtn(sidebarOpen && sidebarTab === 'toc')}
            title={sidebarOpen && sidebarTab === 'toc' ? 'Hide contents' : 'Table of contents (T)'} aria-label="Contents panel"
            aria-expanded={sidebarOpen && sidebarTab === 'toc'}
          >
            <PanelLeft className="h-5 w-5" />
          </button>
          <button
            onClick={openSearch}
            className={railBtn(searchOpen)}
            title="Search in document (Ctrl+F)" aria-label="Search panel"
          >
            <Search className="h-5 w-5" />
          </button>
          <button
            onClick={() => toggleSidebarTab('bookmarks')}
            className={railBtn(sidebarOpen && sidebarTab === 'bookmarks')}
            title={sidebarOpen && sidebarTab === 'bookmarks' ? 'Hide bookmarks' : isBookmarked ? 'Bookmarks — this page is bookmarked (B to remove)' : 'Bookmarks (B toggles this page)'} aria-label="Bookmarks panel"
            aria-expanded={sidebarOpen && sidebarTab === 'bookmarks'}
          >
            <Bookmark className={`h-5 w-5 ${isBookmarked ? 'fill-current' : ''}`} />
          </button>
          <button
            onClick={() => toggleSidebarTab('notes')}
            className={railBtn(sidebarOpen && sidebarTab === 'notes')}
            title={sidebarOpen && sidebarTab === 'notes' ? 'Hide notes' : 'Highlights and notes'} aria-label="Notes panel"
            aria-expanded={sidebarOpen && sidebarTab === 'notes'}
          >
            <NotebookPen className="h-5 w-5" />
          </button>
        </nav>

        {/* Reading sidebar */}
        {sidebarOpen && (
          <aside className="flex w-[300px] shrink-0 flex-col border-r border-black/[0.08] bg-white dark:border-white/[0.08] dark:bg-[#1b1c20]">
            <div className="flex border-b border-black/[0.07] dark:border-white/[0.08]">
              <button className={tabBtn('toc')} onClick={() => setSidebarTab('toc')}><BookOpen className="h-3.5 w-3.5" />Contents</button>
              <button className={tabBtn('bookmarks')} onClick={() => setSidebarTab('bookmarks')}><Bookmark className="h-3.5 w-3.5" />Bookmarks</button>
              <button className={tabBtn('search')} onClick={() => setSidebarTab('search')}><Search className="h-3.5 w-3.5" />Results</button>
              <button className={tabBtn('notes')} onClick={() => setSidebarTab('notes')}><StickyNote className="h-3.5 w-3.5" />Notes</button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {sidebarTab === 'toc' && (
                outline.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">This PDF has no built-in table of contents. Use bookmarks or search to navigate.</p>
                ) : (
                  <ul className="space-y-0.5">
                    {outline.map((entry, i) => (
                      <li key={i} className="group flex items-center">
                        <button
                          disabled={entry.page === null}
                          onClick={() => entry.page && goToPage(entry.page)}
                          className={`flex min-w-0 flex-1 items-baseline gap-2 rounded-md px-2 py-1 text-left text-[13px] hover:bg-black/[0.05] disabled:opacity-50 dark:hover:bg-white/[0.07] ${entry.page === currentPage ? 'font-semibold text-accent' : ''}`}
                          style={{ paddingLeft: `${8 + entry.depth * 14}px` }}
                        >
                          <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                          {entry.page && <span className="shrink-0 text-[11px] tabular-nums text-neutral-400">{entry.page}</span>}
                        </button>
                        {entry.page && (
                          <button
                            onClick={() => {
                              const next = outline.slice(i + 1).find((e) => e.page !== null);
                              void startListening(entry.page as number, next?.page ? next.page - 1 : numPages, entry.title);
                            }}
                            className="rounded-md p-1.5 text-neutral-400 opacity-0 hover:bg-black/[0.05] hover:text-accent group-hover:opacity-100 dark:hover:bg-white/[0.08]"
                            title={`Listen to “${entry.title}”`} aria-label={`Listen to chapter ${entry.title}`}
                          >
                            <Headphones className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )
              )}

              {sidebarTab === 'bookmarks' && (
                <div>
                  <button onClick={() => void toggleBookmark()} className="mb-2 flex w-full items-center gap-2 rounded-lg bg-accent px-3 py-2 text-[13px] font-medium text-white hover:bg-accent-hover">
                    {isBookmarked ? <Bookmark className="h-4 w-4 fill-white" /> : <BookmarkPlus className="h-4 w-4" />}
                    {isBookmarked ? `Remove bookmark · page ${currentPage}` : `Bookmark page ${currentPage}`}
                  </button>
                  {bookmarks.length === 0 ? (
                    <p className="px-2 py-2 text-[13px] text-neutral-400">No bookmarks yet. Press B to bookmark the current page.</p>
                  ) : (
                    <ul className="space-y-0.5">
                      {bookmarks.map((b) => (
                        <li key={b.id} className="group flex items-center">
                          <button onClick={() => goToPage(b.page)} className={`flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] ${b.page === currentPage ? 'font-semibold text-accent' : ''}`}>
                            <Bookmark className="h-3.5 w-3.5 shrink-0 fill-current" />
                            <span className="flex-1 truncate">{b.label}</span>
                            <span className="text-[11px] text-neutral-400">p. {b.page}</span>
                          </button>
                          <button
                            onClick={async () => { setBookmarks((p) => p.filter((x) => x.id !== b.id)); await api?.deleteBookmark(b.id).catch(() => undefined); }}
                            className="rounded p-1 text-neutral-400 opacity-0 hover:text-red-600 group-hover:opacity-100" aria-label="Delete bookmark"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {sidebarTab === 'search' && (
                searching ? (
                  <p className="flex items-center gap-2 px-2 py-3 text-[13px] text-neutral-500"><Loader2 className="h-4 w-4 animate-spin" /> Searching pages {searchProgress.done}/{searchProgress.total}…</p>
                ) : searchHits.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">
                    {submittedQuery ? `No matches for “${submittedQuery}”.` : 'Use the search box in the toolbar (Ctrl+F) to search the text of this document.'}
                  </p>
                ) : (
                  <div>
                    <p className="px-2 pb-1.5 text-xs text-neutral-400">{searchHits.length} match{searchHits.length === 1 ? '' : 'es'} for “{submittedQuery}”</p>
                    <ul className="space-y-0.5">
                      {searchHits.map((hit, i) => (
                        <li key={i}>
                          <button onClick={() => jumpToHit(i)} className={`w-full rounded-md px-2 py-1.5 text-left hover:bg-black/[0.05] dark:hover:bg-white/[0.07] ${i === activeHit ? 'bg-accent/[0.08] font-medium' : ''}`}>
                            <span className="block text-[11px] font-semibold text-accent">Page {hit.page}</span>
                            <span className="line-clamp-2 block text-xs leading-snug text-neutral-500 dark:text-neutral-400">{hit.snippet}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              )}

              {sidebarTab === 'notes' && (
                annotations.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-400">No highlights or notes yet. Select text on a page, then choose Highlight, Underline, or add a note.</p>
                ) : (
                  <ul className="space-y-1">
                    {annotations.map((a) => (
                      <li key={a.id} className="group rounded-lg border border-black/[0.06] px-2.5 py-2 dark:border-white/[0.08]">
                        <button onClick={() => goToPage(a.page)} className="block w-full text-left">
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-accent">
                            <span className="flex" style={a.type === 'note' ? undefined : { color: a.color }}>
                              {a.type === 'highlight' ? <Highlighter className="h-3.5 w-3.5" /> : a.type === 'underline' ? <Underline className="h-3.5 w-3.5" /> : <MessageSquareText className="h-3.5 w-3.5" />}
                            </span>
                            Page {a.page} · {a.type === 'note' ? 'Note' : a.type}
                          </span>
                          {a.text && <span className="mt-1 line-clamp-3 block text-xs leading-snug text-neutral-600 dark:text-neutral-300">“{a.text}”</span>}
                          {a.note && <span className="mt-1 line-clamp-3 block text-xs italic leading-snug text-neutral-500">Note: {a.note}</span>}
                        </button>
                        <button
                          onClick={async () => { setAnnotations((p) => p.filter((x) => x.id !== a.id)); await api?.deleteAnnotation(a.id).catch(() => undefined); }}
                          className="mt-1 flex items-center gap-1 text-[11px] text-neutral-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" /> Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>

            <div className="border-t border-black/[0.07] px-3 py-2 text-[11px] text-neutral-400 dark:border-white/[0.08]">
              {doc.pages ? `${doc.pages} pages` : ''}{doc.author ? ` · ${doc.author}` : ''} · progress saved automatically
            </div>
          </aside>
        )}

        {/* Pages */}
        <div className="relative min-w-0 flex-1">
          {loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#e9e6dd] dark:bg-[#26282d]">
              <Loader2 className="h-8 w-8 animate-spin text-accent" />
              <p className="text-sm text-neutral-500">Opening document…</p>
            </div>
          )}
          {loadError && !loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertTriangle className="h-10 w-10 text-red-600" />
              <p className="font-semibold">This PDF could not be opened</p>
              <p className="max-w-md break-words text-[13px] text-neutral-500">{loadError}</p>
              <p className="max-w-md break-all text-xs text-neutral-400">{doc.path}</p>
              <div className="mt-1 flex gap-2">
                <button onClick={() => void api?.reveal(doc.id).catch(() => undefined)} className="rounded-lg border border-black/15 px-3 py-1.5 text-sm hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10">Reveal in folder</button>
                <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white">Back to library</button>
              </div>
            </div>
          )}

          <div ref={scrollRef} className="h-full overflow-auto">
            <div
              className={
                layout === 'two-page'
                  ? 'flex flex-row flex-wrap items-start justify-center gap-x-4 gap-y-6 px-4 py-6'
                  : layout === 'single'
                    ? 'flex min-h-full items-center justify-center px-4 py-6'
                    : 'flex flex-col items-center gap-6 px-4 py-6'
              }
            >
              {pageNumbers.map((pageNum) => (
                <div
                  key={pageNum}
                  data-page={pageNum}
                  ref={(el) => { ensureEntry(pageNum).root = el; }}
                  className="relative shrink-0 overflow-hidden rounded-[2px] bg-white shadow-[0_2px_16px_rgba(0,0,0,0.28)]"
                  style={{ width: 612, height: 792 }}
                >
                  <canvas ref={(el) => { ensureEntry(pageNum).canvas = el; }} className="absolute inset-0 z-[1] block" />
                  <div ref={(el) => { ensureEntry(pageNum).textEl = el; }} className="pdf-text-layer" />
                  <div ref={(el) => { ensureEntry(pageNum).annEl = el; }} className="pdf-annotations" />
                  <span className="pointer-events-none absolute bottom-1 right-2 z-[4] text-[10px] tabular-nums text-neutral-300">{pageNum}</span>
                </div>
              ))}
            </div>
          </div>

          {!loading && !loadError && layout !== 'single' && !listenOpen && (
            <div className="pointer-events-none absolute bottom-3 right-4 rounded-full bg-black/55 px-2.5 py-1 text-[11px] tabular-nums text-white backdrop-blur">
              Page {currentPage} / {numPages || '—'}
            </div>
          )}

          {/* Listen player bar */}
          {listenOpen && (
            <div className="animate-pop-in absolute bottom-3 left-1/2 z-30 w-[min(740px,calc(100%-2rem))] -translate-x-1/2 rounded-2xl border border-black/10 bg-[#1b1c20]/95 p-3 text-white shadow-2xl backdrop-blur dark:border-white/10">
              <div className="flex items-center gap-2">
                <Headphones className="h-4 w-4 shrink-0 text-accent" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{listenChapter || 'Listening'}</span>
                {listenSentences.length > 0 && (
                  <span className="shrink-0 text-[11px] tabular-nums text-white/60">
                    {Math.min(listenIndex + 1, listenSentences.length)} / {listenSentences.length}
                  </span>
                )}
                <button onClick={() => { stopListening(); setListenOpen(false); }} className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white" title="Close player" aria-label="Close listen player"><X className="h-4 w-4" /></button>
              </div>
              {listenError ? (
                <p className="mt-2 text-[13px] leading-relaxed text-amber-200">{listenError}</p>
              ) : listenSentences.length > 0 ? (
                <p className="mt-1.5 line-clamp-2 min-h-10 text-[13px] leading-snug text-white/80">
                  {listenSentences[listenIndex]?.text ?? ''}
                </p>
              ) : (
                <p className="mt-1.5 text-[13px] text-white/60">Preparing narration…</p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => { listenTokenRef.current++; try { window.speechSynthesis?.cancel(); } catch { /* noop */ } speakSentence(Math.max(0, listenIndexRef.current - 1)); }}
                  disabled={listenSentences.length === 0} className="rounded-lg p-2 text-white/80 hover:bg-white/10 disabled:opacity-35" title="Previous sentence" aria-label="Previous sentence"
                ><SkipBack className="h-4 w-4" /></button>
                <button
                  onClick={toggleListenPlayback}
                  disabled={listenSentences.length === 0}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-white shadow hover:bg-accent-hover disabled:opacity-40"
                  title={listening ? 'Pause' : 'Play'} aria-label={listening ? 'Pause narration' : 'Play narration'}
                >
                  {listening ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
                </button>
                <button
                  onClick={() => { listenTokenRef.current++; try { window.speechSynthesis?.cancel(); } catch { /* noop */ } speakSentence(listenIndexRef.current + 1); }}
                  disabled={listenSentences.length === 0} className="rounded-lg p-2 text-white/80 hover:bg-white/10 disabled:opacity-35" title="Next sentence" aria-label="Next sentence"
                ><SkipForward className="h-4 w-4" /></button>
                <button onClick={stopListening} disabled={!listening && listenSentences.length === 0} className="rounded-lg p-2 text-white/80 hover:bg-white/10 disabled:opacity-35" title="Stop" aria-label="Stop narration"><Square className="h-3.5 w-3.5 fill-current" /></button>
                <button onClick={() => { stopListening(); setListenOpen(false); }} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/20" title="Turn off voice and close player" aria-label="Turn off voice"><Power className="h-3.5 w-3.5" /> Voice off</button>
                <MenuSelect
                  value={String(listenRate)}
                  onChange={(v) => {
                    const r = Number(v);
                    setListenRate(r);
                    listenRateRef.current = r;
                    const audio = audioRef.current;
                    if (audio && audio.src) audio.playbackRate = r;
                    else if (listening) speakSentence(listenIndexRef.current);
                  }}
                  ariaLabel="Narration speed"
                  direction="up"
                  triggerClassName="rounded-lg bg-white/10 px-2 py-1.5 text-[13px] tabular-nums text-white"
                  options={[0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => ({ value: String(r), label: `${r}×` }))}
                />
                <MenuSelect
                  value={settings.ttsEngine}
                  onChange={(v) => {
                    const engine = v as 'piper' | 'system';
                    ttsEngineRef.current = engine;
                    void updateSettings({ ttsEngine: engine });
                    if (listening) speakSentence(listenIndexRef.current);
                  }}
                  ariaLabel="Narration engine"
                  direction="up"
                  triggerClassName="rounded-lg bg-white/10 px-2 py-1.5 text-[13px] text-white"
                  options={[
                    { value: 'piper', label: 'Piper (offline)' },
                    { value: 'system', label: 'System voice' },
                  ]}
                />
                {settings.ttsEngine === 'piper' ? (
                  <MenuSelect
                    value={settings.ttsPiperVoice}
                    onChange={(v) => {
                      ttsPiperVoiceRef.current = v;
                      void updateSettings({ ttsPiperVoice: v });
                      if (listening) speakSentence(listenIndexRef.current);
                    }}
                    ariaLabel="Piper voice"
                    direction="up"
                    wrapperClassName="relative min-w-0 flex-1 max-w-[240px]"
                    triggerClassName="w-full rounded-lg bg-white/10 px-2 py-1.5 text-[13px] text-white"
                    options={piperVoices.length > 0
                      ? piperVoices.map((v) => ({ value: v.id, label: v.installed ? v.name : `${v.name} — download in Settings`, disabled: !v.installed }))
                      : [{ value: settings.ttsPiperVoice, label: settings.ttsPiperVoice }]}
                  />
                ) : (
                  <MenuSelect
                    value={listenVoiceName}
                    onChange={(v) => { setListenVoiceName(v); listenVoiceRef.current = v; if (listening) speakSentence(listenIndexRef.current); }}
                    ariaLabel="Narration voice"
                    direction="up"
                    wrapperClassName="relative min-w-0 flex-1 max-w-[220px]"
                    triggerClassName="w-full rounded-lg bg-white/10 px-2 py-1.5 text-[13px] text-white"
                    options={[
                      { value: '', label: 'System default voice' },
                      ...systemVoices.map((v) => ({ value: v.name, label: `${v.name} (${v.lang})` })),
                    ]}
                  />
                )}
              </div>
              {listenSentences.length > 0 && (
                <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/15">
                  <div className="h-full bg-accent transition-all" style={{ width: `${Math.round(((listenIndex + 1) / listenSentences.length) * 100)}%` }} />
                </div>
              )}
              <p className="mt-1.5 text-[11px] text-white/40">
                {settings.ttsEngine === 'piper'
                  ? 'Generated locally with Piper — works offline. Sentences are cached, so replay is instant.'
                  : 'Read aloud with your computer’s built-in voice. Pick a different voice above if available.'}
              </p>
            </div>
          )}

          {/* Selection popup */}
          {selection && (
            <div
              className="animate-pop-in fixed z-50 rounded-xl border border-black/10 bg-[#1b1c20] p-1.5 shadow-2xl"
              style={{ left: selection.x, top: selection.y }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-0.5">
                <button onClick={() => void copySelectionText()} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-white hover:bg-white/15" title="Copy selected text">
                  <Copy className="h-3.5 w-3.5" /> Copy
                </button>
                <button onClick={() => void addAnnotation('highlight', '')} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-white hover:bg-white/15">
                  <Highlighter className="h-3.5 w-3.5" style={{ color: activeHighlightColor }} /> Highlight
                </button>
                <button onClick={() => void addAnnotation('underline', '')} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-white hover:bg-white/15">
                  <Underline className="h-3.5 w-3.5 text-orange-300" /> Underline
                </button>
                <button onClick={() => { setNoteDraft(selection); setNoteText(''); }} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-white hover:bg-white/15">
                  <NotebookPen className="h-3.5 w-3.5 text-amber-200" /> Note
                </button>
              </div>
              <div className="mt-1 flex items-center gap-1.5 border-t border-white/10 px-1 pt-1.5" role="group" aria-label="Highlight colour">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    aria-label={c.label}
                    title={c.label}
                    aria-pressed={activeHighlightColor === c.value}
                    onClick={() => setActiveHighlightColor(c.value)}
                    className={`h-5 w-5 rounded-full transition-transform hover:scale-110 ${activeHighlightColor === c.value ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1b1c20]' : 'ring-1 ring-white/25'}`}
                    style={{ backgroundColor: c.value }}
                  />
                ))}
                <span className="ml-1 text-[10px] font-medium uppercase tracking-wide text-white/50">Colour</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Note draft modal */}
      {noteDraft && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4" onMouseDown={() => setNoteDraft(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-[#23252b]" onMouseDown={(e) => e.stopPropagation()}>
            <h3 className="flex items-center gap-2 text-sm font-semibold"><MessageSquareText className="h-4 w-4 text-accent" /> Note on page {noteDraft.page}</h3>
            <p className="mt-2 line-clamp-3 rounded-lg bg-amber-100/70 px-2.5 py-1.5 text-xs italic text-neutral-700 dark:bg-amber-400/10 dark:text-neutral-200">“{noteDraft.text}”</p>
            <textarea autoFocus value={noteText} onChange={(e) => setNoteText(e.target.value)} rows={4} placeholder="Write a note…"
              className="mt-3 w-full rounded-lg border border-black/15 px-2.5 py-2 text-sm outline-none focus:border-accent dark:border-white/15 dark:bg-white/[0.04]" />
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setNoteDraft(null)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Cancel</button>
              <button disabled={!noteText.trim()} onClick={() => void addAnnotation('note', noteText.trim())} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-40">Save note</button>
            </div>
          </div>
        </div>
      )}

      {/* Existing annotation modal */}
      {editingAnnotation && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4" onMouseDown={() => setEditingAnnotation(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl dark:bg-[#23252b]" onMouseDown={(e) => e.stopPropagation()}>
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              {editingAnnotation.type === 'note' ? <MessageSquareText className="h-4 w-4 text-accent" /> : <Highlighter className="h-4 w-4 text-accent" />}
              {editingAnnotation.type === 'note' ? 'Note' : editingAnnotation.type === 'highlight' ? 'Highlight' : 'Underline'} · page {editingAnnotation.page}
            </h3>
            {editingAnnotation.text && <p className="mt-2 line-clamp-4 rounded-lg bg-amber-100/70 px-2.5 py-1.5 text-xs italic text-neutral-700 dark:bg-amber-400/10 dark:text-neutral-200">“{editingAnnotation.text}”</p>}
            <textarea value={editNoteText} onChange={(e) => setEditNoteText(e.target.value)} rows={3} placeholder="Add a note…"
              className="mt-3 w-full rounded-lg border border-black/15 px-2.5 py-2 text-sm outline-none focus:border-accent dark:border-white/15 dark:bg-white/[0.04]" />
            <div className="mt-3 flex items-center gap-2">
              <button
                onClick={async () => {
                  const id = editingAnnotation.id;
                  setAnnotations((p) => p.filter((a) => a.id !== id));
                  setEditingAnnotation(null);
                  await api?.deleteAnnotation(id).catch(() => undefined);
                }}
                className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
              <div className="flex-1" />
              <button onClick={() => setEditingAnnotation(null)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10">Close</button>
              <button
                onClick={async () => {
                  const id = editingAnnotation.id;
                  setAnnotations((p) => p.map((a) => (a.id === id ? { ...a, note: editNoteText } : a)));
                  setEditingAnnotation(null);
                  await api?.updateAnnotationNote(id, editNoteText).catch(() => undefined);
                }}
                className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover"
              >
                Save note
              </button>
            </div>
          </div>
        </div>
      )}

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

