import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ALargeSmall, AlertTriangle, ArrowLeft, Bookmark, BookmarkPlus, ChevronDown, ChevronLeft,
  BookOpen, ChevronRight, Copy, Download, Globe, Highlighter, Languages, ListTree, Loader2, NotebookPen, PanelLeft,
  PanelLeftClose, Pause, Play, Search, Trash2, Underline, Volume2, X,
} from 'lucide-react';
import type {
  Annotation as AnnotationRecord, Bookmark as BookmarkRecord,
} from '@shared/types';
import { useLibraryStore } from '../store';
import { audioCacheUrl, displayTitle, pdfUrlForPath } from '../lib/pdf';
import {
  foliateBookInfo, normalizeToc, setFoliateMarginals, type FoliateLocation, type FoliateTocNode,
} from '../lib/foliateBook';
import { BrowserPanel, WebSearchPopover, type BrowserOpenRequest } from './BrowserPanel';
import { LookupPanel } from './LookupPanel';
import { engineHome, isExternalProtocolUrl, isSafeWebUrl, searchEngineLabel, searchUrlFor } from '../lib/searchEngines';
interface SearchHitOut { excerpt: string; sectionLabel: string; value: string }
type SidebarTab = 'contents' | 'annotations' | 'bookmarks';
type ReadingTheme = 'auto' | 'light' | 'sepia' | 'dark' | 'black';
type Spread = 'single' | 'two';

interface SelectionState {
  cfi: string;
  text: string;
  index: number;
  selDoc: Document;
  /** Selection box in main-window coordinates (for anchoring the toolbar). */
  rect: { x: number; y: number; w: number; h: number } | null;
}

type LookupTabKind = 'dictionary' | 'wikipedia' | 'translation';
type FontKind = 'publisher' | 'serif' | 'sans' | 'mono';

const HIGHLIGHT_COLORS = ['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#c084fc'];

const READING_THEMES: Record<Exclude<ReadingTheme, 'auto'>, {
  label: string; pageBg: string; fg: string; link: string; selection: string; wrapper: string;
}> = {
  light: { label: 'Light', pageBg: '#ffffff', fg: '#1c1a17', link: '#175cd3', selection: '#fde68a', wrapper: '#ddd9ce' },
  sepia: { label: 'Sepia', pageBg: '#f4ecd8', fg: '#4a3826', link: '#9a3412', selection: '#fcd34d', wrapper: '#e3d5b8' },
  dark: { label: 'Dark', pageBg: '#232529', fg: '#e8e6e1', link: '#7dd3fc', selection: '#854d0e', wrapper: '#17181c' },
  black: { label: 'Black', pageBg: '#000000', fg: '#d6d3cd', link: '#7dd3fc', selection: '#854d0e', wrapper: '#000000' },
};

function readPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch { return fallback; }
}
function writePref(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

const cfiKey = (documentId: string) => `penguin-ebook-cfi:${documentId}`;
const PREF_KEYS = {
  theme: 'penguin-ebook-theme',
  fontSize: 'penguin-ebook-font-size',
  spacing: 'penguin-ebook-spacing',
  flow: 'penguin-ebook-flow',
  spread: 'penguin-ebook-spread',
  fontKind: 'penguin-ebook-font-kind',
  justify: 'penguin-ebook-justify',
  hyphenate: 'penguin-ebook-hyphenate',
  animatePages: 'penguin-ebook-animate',
  keepPublisher: 'penguin-ebook-keep-publisher',
  marginPct: 'penguin-ebook-margin-pct',
  lineWidth: 'penguin-ebook-line-width',
};

/**
 * Ebook reader powered by foliate-js (vendored engine in ../lib/foliate):
 * Library sidebar (cover/title/author, contents, annotations, bookmarks),
 * two-page paginated spread with `Loc. X of Y` marginals, search slide-over,
 * reading-theme popover, and CFI-anchored bookmarks/annotations persisted via
 * the library API (Calibre highlights embedded in the file are imported once).
 */
export function EbookReader({ documentId }: { documentId: string }) {
  const doc = useLibraryStore((s) => s.documents.find((d) => d.id === documentId));
  const openDocument = useLibraryStore((s) => s.openDocument);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const settings = useLibraryStore((s) => s.settings);
  const api = window.api;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isFixed, setIsFixed] = useState(false);
  const [tocTree, setTocTree] = useState<FoliateTocNode[]>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [bookTitle, setBookTitle] = useState<string | null>(null);
  const [bookAuthors, setBookAuthors] = useState<string[]>([]);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('contents');
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationRecord[]>([]);
  const [currentPct, setCurrentPct] = useState(0);
  const [currentFrac, setCurrentFrac] = useState(0);
  const [currentLabel, setCurrentLabel] = useState('');
  const [currentHref, setCurrentHref] = useState<string | null>(null);
  const [currentCfi, setCurrentCfi] = useState<string | null>(null);
  const [location, setLocation] = useState<FoliateLocation | null>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [hits, setHits] = useState<SearchHitOut[]>([]);
  const [activeHit, setActiveHit] = useState(0);
  const [listening, setListening] = useState(false);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [selNoteOpen, setSelNoteOpen] = useState(false);
  const [selNoteText, setSelNoteText] = useState('');
  const [activeAnnotation, setActiveAnnotation] = useState<AnnotationRecord | null>(null);
  const [annNoteDraft, setAnnNoteDraft] = useState('');
  const [browser, setBrowser] = useState<BrowserOpenRequest | null>(null);
  const [browserExpanded, setBrowserExpanded] = useState(false);
  const [browserWarm, setBrowserWarm] = useState(false);
  const browserNonceRef = useRef(0);
  const [webSearchOpen, setWebSearchOpen] = useState(false);
  const [webQuery, setWebQuery] = useState('');
  const [lookupTab, setLookupTab] = useState<LookupTabKind | null>(null);
  const [selColor, setSelColor] = useState(HIGHLIGHT_COLORS[0]);

  const [readingTheme, setReadingTheme] = useState<ReadingTheme>(() => readPref(PREF_KEYS.theme, 'auto'));
  const [fontSize, setFontSize] = useState<number>(() => readPref(PREF_KEYS.fontSize, 17));
  const [lineSpacing, setLineSpacing] = useState<number>(() => readPref(PREF_KEYS.spacing, 1.65));
  const [flow, setFlow] = useState<'paginated' | 'scrolled'>(() => readPref(PREF_KEYS.flow, 'paginated'));
  const [spread, setSpread] = useState<Spread>(() => readPref(PREF_KEYS.spread, 'two'));
  const [fontKind, setFontKind] = useState<FontKind>(() => readPref(PREF_KEYS.fontKind, 'serif'));
  const [justify, setJustify] = useState<boolean>(() => readPref(PREF_KEYS.justify, false));
  const [hyphenate, setHyphenate] = useState<boolean>(() => readPref(PREF_KEYS.hyphenate, false));
  const [animatePages, setAnimatePages] = useState<boolean>(() => readPref(PREF_KEYS.animatePages, true));
  const [keepPublisher, setKeepPublisher] = useState<boolean>(() => readPref(PREF_KEYS.keepPublisher, false));
  const [marginPct, setMarginPct] = useState<number>(() => readPref(PREF_KEYS.marginPct, 6));
  const [lineWidth, setLineWidth] = useState<number>(() => readPref(PREF_KEYS.lineWidth, 720));

  const hostRef = useRef<HTMLDivElement>(null);
  const readerBoxRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const viewRef = useRef<any>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fracRef = useRef(0);
  const cfiRef = useRef<string | null>(null);
  const labelRef = useRef('');
  const locationRef = useRef<FoliateLocation | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTokenRef = useRef(0);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listenTokenRef = useRef(0);
  const listenSentencesRef = useRef<string[]>([]);
  const ttsEngineRef = useRef(settings.ttsEngine);
  const ttsVoiceRef = useRef(settings.ttsPiperVoice);
  const listenRateRef = useRef(1);
  const speakSentenceRef = useRef<(index: number) => void>(() => undefined);
  const annotationsRef = useRef<AnnotationRecord[]>([]);
  const coverUrlRef = useRef<string | null>(null);
  const suppressSelUntilRef = useRef(0);
  const keyHandlerRef = useRef<(e: any) => void>(() => undefined);
  const initialPctRef = useRef(doc ? Math.min(100, Math.max(0, doc.lastPage)) : 0);
  const format = doc?.format || 'epub';
  const effectiveTheme: Exclude<ReadingTheme, 'auto'> = readingTheme === 'auto'
    ? (settings.theme === 'dark' || (settings.theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
      ? 'dark'
      : 'light')
    : readingTheme;
  const theme = READING_THEMES[effectiveTheme];

  useEffect(() => { annotationsRef.current = annotations; }, [annotations]);
  useEffect(() => { ttsEngineRef.current = settings.ttsEngine; }, [settings.ttsEngine]);
  useEffect(() => { ttsVoiceRef.current = settings.ttsPiperVoice; }, [settings.ttsPiperVoice]);
  useEffect(() => { writePref(PREF_KEYS.theme, readingTheme); }, [readingTheme]);
  useEffect(() => { writePref(PREF_KEYS.fontSize, fontSize); }, [fontSize]);
  useEffect(() => { writePref(PREF_KEYS.spacing, lineSpacing); }, [lineSpacing]);
  useEffect(() => { writePref(PREF_KEYS.flow, flow); }, [flow]);
  useEffect(() => { writePref(PREF_KEYS.spread, spread); }, [spread]);
  useEffect(() => { writePref(PREF_KEYS.fontKind, fontKind); }, [fontKind]);
  useEffect(() => { writePref(PREF_KEYS.justify, justify); }, [justify]);
  useEffect(() => { writePref(PREF_KEYS.hyphenate, hyphenate); }, [hyphenate]);
  useEffect(() => { writePref(PREF_KEYS.animatePages, animatePages); }, [animatePages]);
  useEffect(() => { writePref(PREF_KEYS.keepPublisher, keepPublisher); }, [keepPublisher]);
  useEffect(() => { writePref(PREF_KEYS.marginPct, marginPct); }, [marginPct]);
  useEffect(() => { writePref(PREF_KEYS.lineWidth, lineWidth); }, [lineWidth]);

  const applyMarginals = useCallback(() => {
    setFoliateMarginals(viewRef.current, locationRef.current, labelRef.current || null);
  }, []);

  const saveProgress = useCallback((frac: number, cfi?: string | null) => {
    fracRef.current = frac;
    if (cfi) {
      cfiRef.current = cfi;
      try { localStorage.setItem(cfiKey(documentId), cfi); } catch { /* storage unavailable */ }
    }
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = setTimeout(() => {
      const pctInt = Math.round(frac * 100);
      patchDocument(documentId, { lastPage: pctInt, progress: frac, lastOpenedAt: Date.now() });
      void api?.setProgress(documentId, pctInt, frac).catch(() => undefined);
    }, 450);
  }, [api, documentId, patchDocument]);

  const stopListening = useCallback(() => {
    listenTokenRef.current++;
    const audio = audioRef.current;
    if (audio) {
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* noop */ }
    }
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    utteranceRef.current = null;
    setListening(false);
  }, []);

  const openBrowser = useCallback((url: string) => {
    if (!isSafeWebUrl(url)) return;
    setBrowserExpanded(false);
    browserNonceRef.current += 1;
    setBrowser({ url, nonce: browserNonceRef.current });
  }, []);

  // Warm the browser process (hidden panel on the engine home page) as soon
  // as the user selects text, so the first search/link open is instant.
  useEffect(() => {
    if (selection) setBrowserWarm(true);
  }, [selection]);

  const submitWebSearch = useCallback((query: string, define = false) => {
    const q = define ? `${query} definition` : query;
    const url = searchUrlFor(settings.searchEngine, q);
    setWebSearchOpen(false);
    if (settings.searchOpenTarget === 'external') {
      void api?.openExternal(url).catch(() => undefined);
    } else {
      openBrowser(url);
    }
  }, [api, openBrowser, settings.searchEngine, settings.searchOpenTarget]);

  const toFoliateAnnotation = useCallback((a: AnnotationRecord) => ({
    value: a.cfi ?? '', color: a.color, type: a.type, text: a.text, note: a.note,
  }), []);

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
          return new File([b], current.filename, { type: b.type });
        });
        const mod = await import('../lib/foliate/view.js');
        const { Overlayer } = await import('../lib/foliate/overlayer.js');
        view = document.createElement('foliate-view');
        view.style.display = 'block';
        view.style.width = '100%';
        view.style.height = '100%';
        viewRef.current = view;
        host.append(view);
        await view.open(file);
        if (cancelled) return;
        setIsFixed(!!view.isFixedLayout);

        view.addEventListener('draw-annotation', (e: any) => {
          const { draw, annotation } = e.detail ?? {};
          const color = annotation?.color || '#facc15';
          try {
            if (annotation?.type === 'underline') draw(Overlayer.underline, { color });
            else draw(Overlayer.highlight, { color });
          } catch { /* overlay not ready */ }
        });

        view.addEventListener('show-annotation', (e: any) => {
          const value = e?.detail?.value as string | undefined;
          if (!value) return;
          const found = annotationsRef.current.find((a) => a.cfi === value);
          if (found) {
            setActiveAnnotation(found);
            setAnnNoteDraft(found.note ?? '');
          }
        });

        view.addEventListener('create-overlay', () => {
          for (const a of annotationsRef.current) {
            if (!a.cfi) continue;
            void view.addAnnotation(toFoliateAnnotation(a))?.catch?.(() => undefined);
          }
        });

        view.addEventListener('relocate', (e: any) => {
          const d = e?.detail ?? {};
          const frac = typeof d.fraction === 'number' ? d.fraction : 0;
          const loc: FoliateLocation | null = d.location ?? null;
          const label = d.tocItem?.label ?? d.pageItem?.label ?? '';
          const cfi: string | null = typeof d.cfi === 'string' ? d.cfi : null;
          setCurrentPct(Math.round(frac * 100));
          setCurrentFrac(frac);
          setCurrentLabel(label);
          setCurrentHref(typeof d.tocItem?.href === 'string' ? d.tocItem.href : null);
          if (cfi) setCurrentCfi(cfi);
          setLocation(loc);
          labelRef.current = label;
          locationRef.current = loc;
          // Page turns invalidate the floating selection toolbar's anchor.
          if (d.reason && d.reason !== 'selection') {
            suppressSelUntilRef.current = Date.now() + 400;
            setSelection(null);
            setSelNoteOpen(false);
            setLookupTab(null);
          }
          saveProgress(frac, cfi);
          setFoliateMarginals(view, loc, label || null);
        });

        view.addEventListener('external-link', (e: any) => {
          const href = e?.detail?.href_ ?? e?.detail?.href;
          e?.preventDefault?.();
          if (!href) return;
          if (isSafeWebUrl(href)) openBrowser(href);
          else if (isExternalProtocolUrl(href)) void window.api?.openExternal(href).catch(() => undefined);
        });

        view.addEventListener('load', (e: any) => {
          const loadDoc = e?.detail?.doc as Document | undefined;
          const index = e?.detail?.index as number | undefined;
          if (!loadDoc || typeof index !== 'number') return;
          let selTimer: ReturnType<typeof setTimeout> | null = null;
          loadDoc.addEventListener('selectionchange', () => {
            if (selTimer) clearTimeout(selTimer);
            selTimer = setTimeout(() => {
              if (Date.now() < suppressSelUntilRef.current) return;
              let sel: Selection | null = null;
              try { sel = loadDoc.getSelection(); } catch { return; }
              if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
                // Clicking Penguin's own toolbar/panel buttons blurs the book
                // document and can collapse its selection — that must not
                // dismiss the toolbar. Only clear on collapse while the book
                // document itself has focus (user clicked in the book).
                let focused = true;
                try { focused = loadDoc.hasFocus(); } catch { /* assume focused */ }
                if (!focused) return;
                setSelection((prev) => (prev && prev.selDoc === loadDoc ? null : prev));
                setLookupTab(null);
                return;
              }
              const range = sel.getRangeAt(0);
              const text = range.toString().replace(/\s+/g, ' ').trim();
              if (!text) {
                setSelection((prev) => (prev && prev.selDoc === loadDoc ? null : prev));
                return;
              }
              const v = viewRef.current;
              if (!v?.getCFI) return;
              let cfi = '';
              try { cfi = v.getCFI(index, range.cloneRange()); } catch { return; }
              if (!cfi) return;
              let rect: SelectionState['rect'] = null;
              try {
                const rr = range.getBoundingClientRect();
                const frameEl = loadDoc.defaultView?.frameElement as HTMLElement | null;
                const fr = frameEl?.getBoundingClientRect();
                if (fr && rr.width > 0) {
                  rect = { x: fr.left + rr.left, y: fr.top + rr.top, w: rr.width, h: rr.height };
                }
              } catch { /* anchor is best-effort */ }
              setSelection({ cfi, text: text.slice(0, 4000), index, selDoc: loadDoc, rect });
              setSelNoteOpen(false);
              setSelNoteText('');
            }, 180);
          });
          // Shortcuts must also work while focus is inside the book iframe.
          loadDoc.addEventListener('keydown', (e: Event) => keyHandlerRef.current(e));
          setTimeout(() => setFoliateMarginals(viewRef.current, locationRef.current, labelRef.current || null), 0);
        });

        let savedCfi: string | null = null;
        try { savedCfi = localStorage.getItem(cfiKey(documentId)); } catch { /* storage unavailable */ }
        const frac0 = initialPctRef.current / 100;
        const lastLocation = savedCfi || (frac0 > 0 ? { fraction: frac0 } : undefined);
        await view.init({ lastLocation, showTextStart: true });
        if (cancelled) return;

        const book = view.book;
        setTocTree(normalizeToc(book?.toc));
        setLoading(false);

        const info = await foliateBookInfo(book);
        if (cancelled) return;
        if (info.title || info.author) {
          setBookTitle(info.title);
          patchDocument(documentId, {
            title: info.title ?? current.title,
            author: info.author ?? current.author,
          });
        }
        setBookAuthors(info.authors);
        if (info.coverUrl) {
          coverUrlRef.current = info.coverUrl;
          setCoverUrl(info.coverUrl);
        }

        // Import highlights/bookmarks Calibre embedded in the file (once per CFI).
        try {
          const calibre = await book?.getCalibreBookmarks?.();
          if (Array.isArray(calibre) && calibre.length) {
            const cfiMod: any = await import('../lib/foliate/epubcfi.js');
            const existing = new Set(annotationsRef.current.map((a) => a.cfi).filter(Boolean));
            let imported = false;
            for (const obj of calibre) {
              if (!obj || obj.type !== 'highlight') continue;
              let value = '';
              try { value = cfiMod.fromCalibreHighlight(obj); } catch { continue; }
              if (!value || existing.has(value)) continue;
              const which = obj.style?.which;
              const color = typeof which === 'string' && /^[a-zA-Z#][\w#()%,. ]*$/.test(which) ? which : '#facc15';
              const created = await api.addAnnotation({
                documentId,
                page: 0,
                type: 'highlight',
                text: typeof obj.text === 'string' ? obj.text.slice(0, 4000) : '',
                color,
                rects: [],
                note: typeof obj.notes === 'string' ? obj.notes.slice(0, 5000) : '',
                cfi: value,
              }).catch(() => null);
              if (created) {
                imported = true;
                existing.add(value);
                setAnnotations((prev) => [...prev, created]);
                void view.addAnnotation(toFoliateAnnotation(created))?.catch?.(() => undefined);
              }
            }
            void imported;
          }
        } catch { /* Calibre import is best-effort */ }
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
        const [b, a] = await Promise.all([
          api.listBookmarks(documentId),
          api.listAnnotations(documentId),
        ]);
        if (cancelled) return;
        setBookmarks(b);
        const ebookAnns = a.filter((x) => x.cfi);
        setAnnotations(ebookAnns);
        annotationsRef.current = ebookAnns;
        const v = viewRef.current;
        if (v) {
          for (const ann of ebookAnns) {
            void v.addAnnotation(toFoliateAnnotation(ann))?.catch?.(() => undefined);
          }
        }
      } catch { /* panels reload on demand */ }
    })();

    return () => {
      cancelled = true;
      stopListening();
      if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
      void api?.setProgress(documentId, Math.round(fracRef.current * 100), fracRef.current).catch(() => undefined);
      try { view?.close?.(); } catch { /* already gone */ }
      if (coverUrlRef.current) {
        try { URL.revokeObjectURL(coverUrlRef.current); } catch { /* noop */ }
        coverUrlRef.current = null;
      }
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  // Typographic + theme CSS injected into foliate's section documents.
  useEffect(() => {
    const view = viewRef.current;
    if (loading || !view?.renderer?.setStyles) return;
    try {
      const fontStack = fontKind === 'serif'
        ? "Georgia, 'Iowan Old Style', 'Times New Roman', serif"
        : fontKind === 'sans'
          ? "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
          : fontKind === 'mono'
            ? "ui-monospace, 'Cascadia Mono', Consolas, monospace"
            : null;
      const typo = !keepPublisher;
      view.renderer.setStyles(`
        @namespace epub "http://www.idpf.org/2007/ops";
        html { color-scheme: light dark; }
        body {
          background: ${theme.pageBg};
          color: ${theme.fg};
          ${fontStack ? `font-family: ${fontStack};` : ''}
          font-size: ${fontSize}px;
          ${typo ? `line-height: ${lineSpacing};` : ''}
          ${justify ? 'text-align: justify;' : ''}
          ${hyphenate ? '-webkit-hyphens: auto; hyphens: auto;' : ''}
        }
        ${typo ? `p, li, blockquote, dd { line-height: ${lineSpacing}; orphans: 2; widows: 2; }` : ''}
        img { max-width: 100%; height: auto; }
        a { color: ${theme.link}; }
        ::selection { background: ${theme.selection}; }
      `);
    } catch { /* renderer not ready yet */ }
    const t = setTimeout(applyMarginals, 60);
    return () => clearTimeout(t);
  }, [loading, fontSize, lineSpacing, readingTheme, effectiveTheme, theme, applyMarginals, fontKind, justify, hyphenate, keepPublisher]);

  // Flow / spread / margins / line width / animation are paginator attributes
  // (ignored for fixed-layout books).
  useEffect(() => {
    const view = viewRef.current;
    if (loading || !view?.renderer?.setAttribute) return;
    try {
      view.renderer.setAttribute('flow', flow);
      if (animatePages) view.renderer.setAttribute('animated', '');
      else view.renderer.removeAttribute?.('animated');
      if (!isFixed) {
        view.renderer.setAttribute('max-column-count', spread === 'two' ? '2' : '1');
        view.renderer.setAttribute('max-inline-size', `${lineWidth}px`);
        const containerW = hostRef.current?.clientWidth ?? 1000;
        const marginPx = Math.max(12, Math.min(140, Math.round((containerW * marginPct) / 100)));
        view.renderer.setAttribute('margin', `${marginPx}px`);
      }
    } catch { /* noop */ }
    const t = setTimeout(applyMarginals, 60);
    return () => clearTimeout(t);
  }, [loading, flow, spread, isFixed, applyMarginals, lineWidth, marginPct, animatePages]);

  // Keep the current TOC entry visible in the sidebar.
  useEffect(() => {
    if (!currentHref || !sidebarOpen) return;
    const el = asideRef.current?.querySelector<HTMLElement>('[data-toc-current="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [currentHref, sidebarOpen, sidebarTab]);

  const isBookmarked = bookmarks.some(
    (b) => (b.cfi && currentCfi && b.cfi === currentCfi) || (!b.cfi && b.page === currentPct),
  );

  const toggleBookmark = useCallback(async () => {
    if (!api) return;
    const pctInt = Math.round(fracRef.current * 100);
    const existing = bookmarks.find(
      (b) => (b.cfi && cfiRef.current && b.cfi === cfiRef.current) || (!b.cfi && b.page === pctInt),
    );
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      await api.deleteBookmark(existing.id).catch(() => undefined);
    } else {
      const heading = labelRef.current;
      const loc = locationRef.current;
      const label = heading
        ? heading.slice(0, 60)
        : loc ? `Loc. ${loc.current} of ${loc.total}` : `At ${pctInt}%`;
      const created = await api.addBookmark(documentId, pctInt, label, cfiRef.current).catch(() => null);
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

  const closeSearch = useCallback(() => {
    clearSearch();
    setSearchOpen(false);
  }, [clearSearch]);

  const runSearch = useCallback(async () => {
    const view = viewRef.current;
    const q = searchQuery.trim();
    if (!view?.search || !q) return;
    const token = ++searchTokenRef.current;
    setSearchBusy(true);
    setHits([]);
    setActiveHit(0);
    const out: SearchHitOut[] = [];
    try {
      for await (const result of view.search({ query: q })) {
        if (searchTokenRef.current !== token) return;
        if (result === 'done') break;
        if (result?.subitems) {
          const label = result.label ?? '';
          for (const s of result.subitems) {
            // foliate excerpts are {pre, match, post} objects — flatten to text.
            const ex = s.excerpt;
            const excerpt = typeof ex === 'string'
              ? ex
              : ex && typeof ex === 'object'
                ? [ex.pre, ex.match, ex.post].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
                : '';
            out.push({ excerpt, sectionLabel: label, value: s.cfi ?? '' });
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

  const clearSelectionBar = useCallback((removeRanges: boolean) => {
    suppressSelUntilRef.current = Date.now() + 700;
    if (removeRanges) {
      try { selection?.selDoc?.getSelection?.()?.removeAllRanges(); } catch { /* noop */ }
    }
    setSelection(null);
    setSelNoteOpen(false);
    setSelNoteText('');
    setLookupTab(null);
  }, [selection]);

  const deleteAnnotationRecord = useCallback(async (a: AnnotationRecord) => {
    setAnnotations((prev) => prev.filter((x) => x.id !== a.id));
    if (activeAnnotation?.id === a.id) setActiveAnnotation(null);
    if (a.cfi) {
      try { void viewRef.current?.deleteAnnotation?.({ value: a.cfi })?.catch?.(() => undefined); } catch { /* noop */ }
    }
    await api?.deleteAnnotation(a.id).catch(() => undefined);
  }, [api, activeAnnotation]);

  const createAnnotation = useCallback(async (type: 'highlight' | 'underline', note: string, colorOverride?: string) => {
    if (!selection || !api || !selection.cfi) return;
    const color = colorOverride || (type === 'underline' ? '#e11d48' : '#facc15');
    const created = await api.addAnnotation({
      documentId,
      page: Math.round(fracRef.current * 100),
      type,
      text: selection.text,
      color,
      rects: [],
      note,
      cfi: selection.cfi,
    }).catch(() => null);
    if (created) {
      setAnnotations((prev) => [...prev, created]);
      try { void viewRef.current?.addAnnotation?.(toFoliateAnnotation(created))?.catch?.(() => undefined); } catch { /* noop */ }
      setSidebarTab('annotations');
    }
    clearSelectionBar(false);
  }, [api, clearSelectionBar, documentId, selection, toFoliateAnnotation]);

  const applyHighlightColor = async (color: string) => {
    setSelColor(color);
    if (existingForSelection) {
      const note = existingForSelection.note ?? '';
      await deleteAnnotationRecord(existingForSelection);
      await createAnnotation('highlight', note, color);
    } else {
      await createAnnotation('highlight', '', color);
    }
  };

  const applyUnderline = async () => {
    if (existingForSelection) {
      const note = existingForSelection.note ?? '';
      await deleteAnnotationRecord(existingForSelection);
      await createAnnotation('underline', note, selColor);
    } else {
      await createAnnotation('underline', '', selColor);
    }
  };

  const saveActiveNote = useCallback(async () => {
    if (!activeAnnotation || !api) return;
    const note = annNoteDraft;
    setAnnotations((prev) => prev.map((x) => (x.id === activeAnnotation.id ? { ...x, note } : x)));
    setActiveAnnotation({ ...activeAnnotation, note });
    await api.updateAnnotationNote(activeAnnotation.id, note).catch(() => undefined);
  }, [activeAnnotation, annNoteDraft, api]);

  // Read-aloud uses the same Piper narration engine as the PDF reader
  // (settings.ttsEngine / ttsPiperVoice), falling back to system voices.
  const speakSystemSentence = (text: string, token: number, advance: () => void) => {
    if (!('speechSynthesis' in window)) { setListening(false); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.rate = listenRateRef.current;
    u.onend = advance;
    u.onerror = (e) => {
      if (listenTokenRef.current !== token) return;
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      setListening(false);
    };
    utteranceRef.current = u;
    window.speechSynthesis.speak(u);
    setListening(true);
  };

  const speakSentence = (index: number) => {
    const token = ++listenTokenRef.current;
    const sentences = listenSentencesRef.current;
    if (index < 0 || index >= sentences.length) { setListening(false); return; }
    const text = sentences[index];
    const advance = () => {
      if (listenTokenRef.current === token) speakSentenceRef.current(index + 1);
    };
    if (ttsEngineRef.current === 'piper' && api) {
      api.synthesizeSpeech(text, ttsVoiceRef.current).then((fileName) => {
        if (listenTokenRef.current !== token) return;
        const audio = audioRef.current ?? new Audio();
        audioRef.current = audio;
        audio.onended = advance;
        audio.onerror = () => {
          if (listenTokenRef.current === token) speakSystemSentence(text, token, advance);
        };
        audio.src = audioCacheUrl(fileName);
        audio.playbackRate = listenRateRef.current;
        audio.play()
          .then(() => { if (listenTokenRef.current === token) setListening(true); })
          .catch(() => { if (listenTokenRef.current === token) speakSystemSentence(text, token, advance); });
        const next = sentences[index + 1];
        if (next) void api.synthesizeSpeech(next, ttsVoiceRef.current).catch(() => undefined);
      }).catch(() => {
        if (listenTokenRef.current === token) speakSystemSentence(text, token, advance);
      });
      return;
    }
    speakSystemSentence(text, token, advance);
  };
  useEffect(() => { speakSentenceRef.current = speakSentence; });

  const startNarrationFromVisible = () => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const contents = view.renderer?.getContents?.() ?? [];
      const texts = contents
        .map((c: any) => c.doc?.body?.innerText)
        .filter(Boolean);
      const clean = texts.join('\n').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      try { listenRateRef.current = Number(localStorage.getItem('pdf-lib-listen-rate')) || 1; } catch { listenRateRef.current = 1; }
      const parts = clean.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [clean];
      const sentences: string[] = [];
      for (const part of parts) {
        let t = part.trim();
        if (t.length < 2) continue;
        while (t.length > 350) {
          const cut = t.slice(0, 350);
          const boundary = cut.lastIndexOf(' ');
          const head = boundary > 80 ? cut.slice(0, boundary + 1) : cut;
          sentences.push(head.trim());
          t = t.slice(head.length).trim();
        }
        if (t) sentences.push(t);
      }
      if (!sentences.length) return;
      listenSentencesRef.current = sentences;
      speakSentenceRef.current(0);
    } catch { /* narration unavailable */ }
  };

  const speakVisible = useCallback(() => {
    if (listening) { stopListening(); return; }
    startNarrationFromVisible();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening, stopListening]);

  const readFromHere = () => {
    if (!selection) return;
    stopListening();
    clearSelectionBar(false);
    setTimeout(() => startNarrationFromVisible(), 400);
  };

  useEffect(() => () => stopListening(), [stopListening]);

  keyHandlerRef.current = (e: any) => {
    const target = e?.target as HTMLElement | null;
    const inField = !!target && typeof target.closest === 'function' && !!target.closest('input, textarea, select');
    if (e.key === 'Escape') {
      if (activeAnnotation) { setActiveAnnotation(null); return; }
      if (webSearchOpen) { setWebSearchOpen(false); return; }
      if (lookupTab) { setLookupTab(null); return; }
      if (browser) { setBrowser(null); return; }
      if (readingOpen) { setReadingOpen(false); return; }
      if (searchOpen) { closeSearch(); return; }
      if (selection) { clearSelectionBar(true); return; }
      if (!inField) openDocument(null);
      return;
    }
    if (inField) return;
    const view = viewRef.current;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); openSearch(); }
    else if (e.key === 'b') void toggleBookmark();
    else if (e.key === 't') setSidebarOpen((v) => !v);
    else if (e.key === '+' || e.key === '=') setFontSize((s) => Math.min(26, s + 1));
    else if (e.key === '-') setFontSize((s) => Math.max(13, s - 1));
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); void view?.goLeft?.(); }
    else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); void view?.goRight?.(); }
  };

  useEffect(() => {
    const dispatch = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', dispatch);
    return () => window.removeEventListener('keydown', dispatch);
  }, []);

  if (!doc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#17181c] text-neutral-200">
        <p className="text-sm text-neutral-400">This document is no longer in the library.</p>
        <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Back to library</button>
      </div>
    );
  }

  const existingForSelection = selection
    ? annotations.find((a) => a.cfi && a.cfi === selection.cfi)
    : undefined;

  // Floating selection toolbar anchor (above the selection when it fits).
  const readerBoxRect = readerBoxRef.current?.getBoundingClientRect();
  const selEstH = lookupTab ? 440 : selNoteOpen ? 190 : 132;
  let selPos: { left: number; top: number; above: boolean } | null = null;
  if (selection?.rect && readerBoxRect) {
    const ax = selection.rect.x - readerBoxRect.left + selection.rect.w / 2;
    const ay = selection.rect.y - readerBoxRect.top;
    const ab = ay + selection.rect.h;
    const cardW = lookupTab ? 380 : 360;
    const above = ay - selEstH - 12 > 8 || ab + selEstH + 12 > readerBoxRect.height;
    // Off-screen selections (keyboard/programmatic) fall back to bottom-center.
    if (ab > -40 && ay < readerBoxRect.height + 40) {
      selPos = {
        left: Math.max(8, Math.min(Math.max(8, readerBoxRect.width - cardW - 8), ax - cardW / 2)),
        top: above ? ay - 12 : ab + 12,
        above,
      };
    }
  }

  const toolbarBtn = 'rounded-lg p-2 text-neutral-300 hover:bg-white/10 hover:text-white disabled:opacity-35';
  const selActionBtn = 'flex flex-col items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] text-neutral-300 hover:bg-white/10 hover:text-white';
  const sideTabBtn = (tab: SidebarTab) =>
    `flex flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium ${
      sidebarTab === tab ? 'text-white' : 'text-neutral-500 hover:text-neutral-200'
    }`;

  const renderTocNodes = (nodes: FoliateTocNode[], depth: number, prefix: string): React.ReactNode => (
    <ul>
      {nodes.map((node, i) => {
        const path = `${prefix}${i}`;
        const hasKids = !!node.subitems?.length;
        const isCollapsed = !!collapsed[path];
        const isCurrent = !!node.href && !!currentHref && node.href === currentHref;
        return (
          <li key={path}>
            <div className="flex items-center" style={{ paddingLeft: `${4 + depth * 14}px` }}>
              {hasKids ? (
                <button
                  onClick={() => setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }))}
                  className="rounded p-0.5 text-neutral-500 hover:text-neutral-200"
                  aria-label={isCollapsed ? 'Expand section' : 'Collapse section'}
                >
                  {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              ) : (
                <span className="w-[18px]" />
              )}
              <button
                data-toc-current={isCurrent ? 'true' : undefined}
                disabled={!node.href}
                onClick={() => {
                  if (!node.href) return;
                  void viewRef.current?.goTo?.(node.href)?.catch?.(() => undefined);
                }}
                className={`flex-1 truncate rounded-md px-1.5 py-1 text-left text-[13px] leading-snug ${
                  isCurrent
                    ? 'bg-accent/25 font-semibold text-white'
                    : node.href
                      ? 'text-neutral-300 hover:bg-white/[0.07] hover:text-white'
                      : 'cursor-default font-medium text-neutral-400'
                }`}
                title={node.label}
              >
                {node.label}
              </button>
            </div>
            {hasKids && !isCollapsed && renderTocNodes(node.subitems as FoliateTocNode[], depth + 1, `${path}.`)}
          </li>
        );
      })}
    </ul>
  );

  const displayBookTitle = bookTitle || displayTitle(doc);
  const displayAuthor = bookAuthors.join(', ') || doc.author || '';
  const coverSrc = coverUrl || doc.thumbnail || null;
  const locText = location ? `Loc. ${location.current} of ${location.total}` : '';

  return (
    <div className="flex h-full bg-[#17181c] text-neutral-100">
      {sidebarOpen && (
        <aside ref={asideRef} className="flex w-[300px] shrink-0 flex-col border-r border-white/[0.08] bg-[#17181c]">
          <div className="flex items-center gap-1 px-3 pb-1 pt-3">
            <span className="text-sm font-semibold tracking-wide">Library</span>
            <div className="flex-1" />
            <button onClick={() => setSidebarOpen(false)} className={toolbarBtn} title="Hide sidebar (T)" aria-label="Hide sidebar"><PanelLeftClose className="h-[18px] w-[18px]" /></button>
          </div>

          <div className="flex items-start gap-3 px-4 pb-3 pt-1">
            {coverSrc ? (
              <img src={coverSrc} alt="" className="h-20 w-14 shrink-0 rounded-sm object-cover shadow-lg" />
            ) : (
              <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-sm bg-white/[0.07] shadow-lg">
                <BookOpenFallback />
              </div>
            )}
            <div className="min-w-0 pt-0.5">
              <div className="line-clamp-3 text-[13px] font-semibold leading-snug">{displayBookTitle}</div>
              {displayAuthor && <div className="mt-1 line-clamp-2 text-xs leading-snug text-neutral-400">{displayAuthor}</div>}
              <div className="mt-1 text-[11px] uppercase tracking-wide text-neutral-500">{format.toUpperCase()}</div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {sidebarTab === 'contents' && (
              tocTree.length === 0 ? (
                <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-500">
                  No table of contents in this book. Use search or page keys to navigate.
                </p>
              ) : renderTocNodes(tocTree, 0, '')
            )}

            {sidebarTab === 'annotations' && (
              <div>
                {annotations.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] leading-relaxed text-neutral-500">
                    No annotations yet. Select text in the book, then choose Highlight or Underline.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {annotations.map((a) => (
                      <li key={a.id} className="group flex items-start">
                        <button
                          onClick={() => {
                            setActiveAnnotation(a);
                            setAnnNoteDraft(a.note ?? '');
                            if (a.cfi) void viewRef.current?.goTo?.(a.cfi)?.catch?.(() => undefined);
                          }}
                          className={`flex flex-1 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-white/[0.07] ${activeAnnotation?.id === a.id ? 'bg-white/[0.09]' : ''}`}
                        >
                          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: a.color || '#facc15' }} />
                          <span className="min-w-0 flex-1">
                            <span className="block line-clamp-2 text-[13px] leading-snug text-neutral-200">{a.text || '(no text)'}</span>
                            {a.note && <span className="mt-0.5 block line-clamp-2 text-xs italic leading-snug text-neutral-400">{a.note}</span>}
                            <span className="mt-0.5 block text-[11px] text-neutral-500">
                              {a.type === 'underline' ? 'Underline' : 'Highlight'}
                              {a.createdAt ? ` · ${new Date(a.createdAt).toLocaleDateString()}` : ''}
                            </span>
                          </span>
                        </button>
                        <button onClick={() => void deleteAnnotationRecord(a)} className="rounded p-1 text-neutral-500 opacity-0 hover:text-red-400 group-hover:opacity-100" aria-label="Delete annotation"><Trash2 className="h-3.5 w-3.5" /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {sidebarTab === 'bookmarks' && (
              <div>
                <button onClick={() => void toggleBookmark()} className="mb-2 flex w-full items-center gap-2 rounded-lg bg-accent px-3 py-2 text-[13px] font-medium text-white hover:bg-accent-hover">
                  {isBookmarked ? <Bookmark className="h-4 w-4 fill-white" /> : <BookmarkPlus className="h-4 w-4" />}
                  {isBookmarked ? `Remove bookmark · ${currentPct}%` : `Bookmark here (${currentPct}%)`}
                </button>
                {bookmarks.length === 0 ? (
                  <p className="px-2 py-2 text-[13px] text-neutral-500">No bookmarks yet. Press B to bookmark this spot.</p>
                ) : (
                  <ul className="space-y-0.5">
                    {bookmarks.map((b) => (
                      <li key={b.id} className="group flex items-center">
                        <button
                          onClick={() => {
                            const v = viewRef.current;
                            if (!v) return;
                            if (b.cfi) void v.goTo?.(b.cfi)?.catch?.(() => undefined);
                            else void v.goToFraction?.(b.page / 100)?.catch?.(() => undefined);
                          }}
                          className="flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-white/[0.07]"
                        >
                          <Bookmark className="h-3.5 w-3.5 shrink-0 fill-accent text-accent" />
                          <span className="flex-1 truncate">{b.label}</span>
                          <span className="text-[11px] text-neutral-500">{b.page}%</span>
                        </button>
                        <button onClick={async () => { setBookmarks((p) => p.filter((x) => x.id !== b.id)); await api?.deleteBookmark(b.id).catch(() => undefined); }} className="rounded p-1 text-neutral-500 opacity-0 hover:text-red-400 group-hover:opacity-100" aria-label="Delete bookmark"><Trash2 className="h-3.5 w-3.5" /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <nav className="flex border-t border-white/[0.08]">
            <button className={sideTabBtn('contents')} onClick={() => setSidebarTab('contents')} aria-pressed={sidebarTab === 'contents'}>
              <ListTree className="h-4 w-4" />Contents
            </button>
            <button className={sideTabBtn('annotations')} onClick={() => setSidebarTab('annotations')} aria-pressed={sidebarTab === 'annotations'}>
              <Highlighter className="h-4 w-4" />Annotations
              {annotations.length > 0 && <span className="text-[10px] leading-none text-neutral-500">{annotations.length}</span>}
            </button>
            <button className={sideTabBtn('bookmarks')} onClick={() => setSidebarTab('bookmarks')} aria-pressed={sidebarTab === 'bookmarks'}>
              <Bookmark className="h-4 w-4" />Bookmarks
              {bookmarks.length > 0 && <span className="text-[10px] leading-none text-neutral-500">{bookmarks.length}</span>}
            </button>
          </nav>
        </aside>
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="z-30 flex h-11 shrink-0 items-center gap-1 border-b border-white/[0.08] bg-[#1b1c20] px-2">
          {!sidebarOpen && (
            <button onClick={() => setSidebarOpen(true)} className={toolbarBtn} title="Show sidebar (T)" aria-label="Show sidebar"><PanelLeft className="h-[18px] w-[18px]" /></button>
          )}
          <button onClick={() => openDocument(null)} className={toolbarBtn} title="Back to library (Esc)" aria-label="Back to library"><ArrowLeft className="h-[18px] w-[18px]" /></button>
          <div className="min-w-0 max-w-[320px] px-1">
            <div className="truncate text-[13px] font-medium leading-tight">{displayBookTitle}</div>
            {displayAuthor && <div className="truncate text-[11px] leading-tight text-neutral-500">{displayAuthor}</div>}
          </div>
          <span className="mx-1 rounded-md bg-white/[0.08] px-2 py-1 text-[13px] tabular-nums" aria-label="Reading progress">{currentPct}%</span>
          <div className="flex-1" />
          <button onClick={openSearch} className={toolbarBtn} title="Search in book (Ctrl+F)" aria-label="Search in book"><Search className="h-[18px] w-[18px]" /></button>
          <button onClick={speakVisible} className={toolbarBtn} title={listening ? 'Stop read-aloud' : settings.ttsEngine === 'piper' ? 'Listen with Piper voice' : 'Read aloud'} aria-label="Read aloud">
            {listening ? <Pause className="h-[18px] w-[18px]" /> : <Play className="h-[18px] w-[18px]" />}
          </button>
          <button onClick={() => void toggleBookmark()} className={toolbarBtn} title={isBookmarked ? 'Remove bookmark here (B)' : 'Bookmark here (B)'} aria-label="Toggle bookmark here">
            {isBookmarked ? <Bookmark className="h-[18px] w-[18px] fill-accent text-accent" /> : <BookmarkPlus className="h-[18px] w-[18px]" />}
          </button>
          <button onClick={() => setReadingOpen((v) => !v)} className={toolbarBtn} title="Reading settings" aria-label="Reading settings" aria-expanded={readingOpen}><ALargeSmall className="h-[18px] w-[18px]" /></button>
          <button onClick={() => void api?.exportCopy(doc.id).catch(() => undefined)} className={toolbarBtn} title="Export a copy" aria-label="Export a copy"><Download className="h-[18px] w-[18px]" /></button>
        </header>

        <div ref={readerBoxRef} className="relative min-h-0 flex-1" style={{ background: theme.wrapper }}>
          {loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3" style={{ background: theme.wrapper }}>
              <Loader2 className="h-8 w-8 animate-spin text-accent" />
              <p className="text-sm text-neutral-500">Opening book…</p>
            </div>
          )}
          {loadError && !loading && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#17181c] px-6 text-center">
              <AlertTriangle className="h-10 w-10 text-red-500" />
              <p className="font-semibold">This book could not be opened</p>
              <p className="max-w-md text-[13px] leading-relaxed text-neutral-400">{loadError}</p>
              <p className="max-w-md break-all text-xs text-neutral-500">{doc.path}</p>
              <div className="mt-1 flex gap-2">
                <button onClick={() => void api?.reveal(doc.id).catch(() => undefined)} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">Reveal in folder</button>
                <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white">Back to library</button>
              </div>
            </div>
          )}

          <div ref={hostRef} className="h-full w-full" />

          {!loading && !loadError && (
            <>
              <button
                onClick={() => void viewRef.current?.goLeft?.()}
                className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/45 p-2 text-white opacity-60 shadow backdrop-blur hover:opacity-100"
                title="Previous page" aria-label="Previous page"
              ><ChevronLeft className="h-5 w-5" /></button>
              <button
                onClick={() => void viewRef.current?.goRight?.()}
                className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full bg-black/45 p-2 text-white opacity-60 shadow backdrop-blur hover:opacity-100"
                title="Next page" aria-label="Next page"
              ><ChevronRight className="h-5 w-5" /></button>
            </>
          )}

          {readingOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setReadingOpen(false)} />
              <div className="absolute right-3 top-3 z-40 max-h-[calc(100%-24px)] w-[340px] max-w-[92vw] overflow-y-auto rounded-2xl border border-white/10 bg-[#2b2b2e] p-4 text-neutral-100 shadow-2xl">
                <div className="flex items-center">
                  <p className="text-[15px] font-semibold">Appearance</p>
                  <div className="flex-1" />
                  <button onClick={() => setReadingOpen(false)} className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" aria-label="Close reading settings"><X className="h-5 w-5" /></button>
                </div>

                <p className="mt-4 text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-400">Theme</p>
                <div className="mt-2 flex gap-2.5">
                  {([
                    { key: 'auto' as ReadingTheme, label: 'Auto' },
                    ...(['light', 'sepia', 'dark', 'black'] as const).map((k) => ({ key: k as ReadingTheme, label: READING_THEMES[k].label })),
                  ]).map((o) => (
                    <button
                      key={o.key}
                      onClick={() => setReadingTheme(o.key)}
                      title={o.label}
                      aria-label={`${o.label} theme`}
                      aria-pressed={readingTheme === o.key}
                      className={`flex h-11 w-11 items-center justify-center rounded-full font-serif text-sm shadow-inner transition-transform hover:scale-105 ${
                        readingTheme === o.key
                          ? 'ring-2 ring-[#6cb2f5] ring-offset-2 ring-offset-[#2b2b2e]'
                          : 'ring-1 ring-white/20'
                      }`}
                      style={
                        o.key === 'auto'
                          ? { background: 'conic-gradient(from 225deg, #f5f5f4 0deg 180deg, #171717 180deg 360deg)', color: '#fff', mixBlendMode: 'normal' }
                          : { background: READING_THEMES[o.key as Exclude<ReadingTheme, 'auto'>].pageBg, color: READING_THEMES[o.key as Exclude<ReadingTheme, 'auto'>].fg }
                      }
                    >
                      <span style={o.key === 'auto' ? { mixBlendMode: 'difference' } : undefined}>Aa</span>
                    </button>
                  ))}
                </div>

                <p className="mt-5 text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-400">Font</p>
                <div className="mt-2 flex gap-1 rounded-xl bg-white/[0.06] p-1">
                  {([
                    { v: 'publisher' as FontKind, l: 'Publisher' },
                    { v: 'serif' as FontKind, l: 'Serif' },
                    { v: 'sans' as FontKind, l: 'Sans' },
                    { v: 'mono' as FontKind, l: 'Mono' },
                  ]).map((o) => (
                    <button
                      key={o.v}
                      onClick={() => setFontKind(o.v)}
                      aria-pressed={fontKind === o.v}
                      className={`flex-1 rounded-lg py-1.5 text-[13px] ${fontKind === o.v ? 'bg-black font-semibold text-white shadow' : 'text-neutral-400 hover:text-neutral-200'}`}
                    >{o.l}</button>
                  ))}
                </div>

                {!isFixed && (
                  <>
                    <p className="mt-5 text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-400">Layout</p>
                    <div className="mt-2 flex gap-1 rounded-xl bg-white/[0.06] p-1">
                      <button onClick={() => setFlow('paginated')} aria-pressed={flow === 'paginated'} className={`flex-1 rounded-lg py-1.5 text-[13px] ${flow === 'paginated' ? 'bg-black font-semibold text-white shadow' : 'text-neutral-400 hover:text-neutral-200'}`}>Paginated</button>
                      <button onClick={() => setFlow('scrolled')} aria-pressed={flow === 'scrolled'} className={`flex-1 rounded-lg py-1.5 text-[13px] ${flow === 'scrolled' ? 'bg-black font-semibold text-white shadow' : 'text-neutral-400 hover:text-neutral-200'}`}>Scrolled</button>
                    </div>
                    <p className="mt-4 text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-400">Pages per view</p>
                    <div className="mt-2 flex gap-1 rounded-xl bg-white/[0.06] p-1">
                      <button onClick={() => setSpread('single')} disabled={flow === 'scrolled'} aria-pressed={spread === 'single'} className={`flex-1 rounded-lg py-1.5 text-[13px] disabled:opacity-40 ${spread === 'single' ? 'bg-black font-semibold text-white shadow' : 'text-neutral-400 hover:text-neutral-200'}`}>Single page</button>
                      <button onClick={() => setSpread('two')} disabled={flow === 'scrolled'} aria-pressed={spread === 'two'} className={`flex-1 rounded-lg py-1.5 text-[13px] disabled:opacity-40 ${spread === 'two' ? 'bg-black font-semibold text-white shadow' : 'text-neutral-400 hover:text-neutral-200'}`}>Two pages</button>
                    </div>
                  </>
                )}

                <AppearanceSlider
                  label="Font size"
                  valueLabel={`${Math.round((fontSize / 17) * 100)}%`}
                  min={70} max={160} step={1}
                  value={Math.round((fontSize / 17) * 100)}
                  onChange={(pct) => setFontSize(Math.max(12, Math.min(30, Math.round((17 * pct) / 100))))}
                />
                <AppearanceSlider
                  label="Line height"
                  valueLabel={String(Math.round(lineSpacing * 100) / 100)}
                  min={1.2} max={2} step={0.05}
                  value={lineSpacing}
                  onChange={(v) => setLineSpacing(Math.round(v * 100) / 100)}
                />
                <AppearanceSlider
                  label="Margins"
                  valueLabel={`${marginPct}%`}
                  min={2} max={12} step={1}
                  value={marginPct}
                  onChange={(v) => setMarginPct(Math.round(v))}
                />
                <AppearanceSlider
                  label="Line width"
                  valueLabel={String(lineWidth)}
                  min={480} max={980} step={20}
                  value={lineWidth}
                  onChange={(v) => setLineWidth(Math.round(v))}
                />

                <div className="mt-3 divide-y divide-white/[0.06]">
                  <AppearanceToggle label="Justify" checked={justify} onChange={setJustify} />
                  <AppearanceToggle label="Hyphenation" checked={hyphenate} onChange={setHyphenate} />
                  <AppearanceToggle label="Page turn animation" checked={animatePages} onChange={setAnimatePages} />
                  <AppearanceToggle label="Keep publisher styles" checked={keepPublisher} onChange={setKeepPublisher} />
                </div>
              </div>
            </>
          )}

          {searchOpen && (
            <div className="absolute bottom-0 right-0 top-0 z-30 flex w-[330px] max-w-[85%] flex-col border-l border-white/10 bg-[#1b1c20] shadow-2xl">
              <div className="flex items-center gap-2 px-3 pb-2 pt-3">
                <p className="text-sm font-semibold">Search</p>
                <div className="flex-1" />
                <button onClick={closeSearch} className={toolbarBtn} title="Close search" aria-label="Close search"><X className="h-4 w-4" /></button>
              </div>
              <form className="flex items-center gap-1.5 px-3" onSubmit={(e) => { e.preventDefault(); void runSearch(); }}>
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
                  <input
                    ref={searchInputRef} value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search in book…"
                    className="w-full rounded-lg border border-white/15 bg-transparent py-1.5 pl-7 pr-2 text-[13px] outline-none focus:border-accent"
                  />
                </div>
                <button type="submit" disabled={!searchQuery.trim() || searchBusy} className="rounded-lg bg-accent px-2.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40">{searchBusy ? '…' : 'Find'}</button>
                {searchQuery && (
                  <button type="button" onClick={clearSearch} className={toolbarBtn} title="Clear search" aria-label="Clear search"><X className="h-4 w-4" /></button>
                )}
              </form>
              <p className="px-3 pb-1 pt-2 text-xs text-neutral-500">
                {searchBusy ? 'Searching…' : hits.length > 0 ? `${hits.length} match${hits.length === 1 ? '' : 'es'} · ${activeHit + 1} of ${hits.length}` : 'Results will appear here.'}
              </p>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                <ul className="space-y-0.5">
                  {hits.map((hit, i) => (
                    <li key={i}>
                      <button
                        onClick={() => jumpToHit(i)}
                        className={`block w-full rounded-md px-2 py-1.5 text-left text-xs leading-snug text-neutral-300 hover:bg-white/[0.07] ${i === activeHit ? 'bg-accent/20 font-medium text-white' : ''}`}
                      >
                        {hit.sectionLabel && <span className="block font-medium text-neutral-400">{hit.sectionLabel}</span>}
                        <span className="line-clamp-3">{hit.excerpt}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex items-center gap-1 border-t border-white/[0.08] px-3 py-2">
                <button onClick={() => jumpToHit(Math.max(0, activeHit - 1))} disabled={hits.length === 0} className={toolbarBtn} title="Previous match" aria-label="Previous match"><ChevronLeft className="h-4 w-4" /></button>
                <button onClick={() => jumpToHit(Math.min(hits.length - 1, activeHit + 1))} disabled={hits.length === 0} className={toolbarBtn} title="Next match" aria-label="Next match"><ChevronRight className="h-4 w-4" /></button>
                <div className="flex-1" />
                <span className="text-[11px] tabular-nums text-neutral-500">{hits.length ? `${activeHit + 1}/${hits.length}` : ''}</span>
              </div>
            </div>
          )}

          {selection && !loading && !browser && (
            <div
              className={`absolute z-40 ${selPos ? '' : 'bottom-4 left-1/2 -translate-x-1/2'}`}
              style={selPos ? { left: selPos.left, top: selPos.top, transform: selPos.above ? 'translateY(-100%)' : undefined } : undefined}
            >
              {lookupTab ? (
                <LookupPanel
                  text={selection.text}
                  initialTab={lookupTab}
                  onBack={() => setLookupTab(null)}
                  onOpenInBrowser={(url) => { setLookupTab(null); openBrowser(url); }}
                />
              ) : selNoteOpen ? (
                <div className="w-[360px] max-w-[92vw] rounded-2xl border border-white/10 bg-[#2b2b2e]/95 p-3 text-neutral-100 shadow-2xl backdrop-blur">
                  <p className="line-clamp-2 text-[13px] italic leading-snug text-neutral-300">“{selection.text}”</p>
                  <textarea
                    value={selNoteText}
                    onChange={(e) => setSelNoteText(e.target.value)}
                    placeholder="Add a note…"
                    rows={2}
                    autoFocus
                    className="mt-2 w-full rounded-lg border border-white/15 bg-transparent px-2 py-1.5 text-[13px] outline-none focus:border-accent"
                  />
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <button onClick={() => void createAnnotation('highlight', selNoteText, selColor)} className="flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"><Highlighter className="h-3.5 w-3.5" />Save note</button>
                    <button onClick={() => setSelNoteOpen(false)} className="rounded-lg px-2.5 py-1.5 text-xs text-neutral-300 hover:bg-white/10">Back</button>
                  </div>
                </div>
              ) : (
                <div className="w-[360px] max-w-[92vw] rounded-2xl border border-white/10 bg-[#2b2b2e]/95 px-3 py-2.5 text-neutral-100 shadow-2xl backdrop-blur">
                  <div className="flex items-center justify-center gap-2.5">
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button
                        key={c}
                        onClick={() => void applyHighlightColor(c)}
                        aria-label="Highlight selection"
                        title={existingForSelection ? 'Change highlight colour' : 'Highlight'}
                        className={`h-8 w-8 rounded-full shadow transition-transform hover:scale-110 ${existingForSelection?.type === 'highlight' && existingForSelection.color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#2b2b2e]' : ''}`}
                        style={{ background: c }}
                      />
                    ))}
                    <button
                      onClick={() => void applyUnderline()}
                      aria-label="Underline selection"
                      title="Underline"
                      className={`flex h-8 w-8 items-center justify-center rounded-full border font-serif text-[15px] leading-none ${existingForSelection?.type === 'underline' ? 'border-white bg-white/15 text-white' : 'border-white/25 text-neutral-300 hover:bg-white/10'}`}
                    >
                      <span className="border-b-[3px] border-[#6cb2f5] pb-px">A</span>
                    </button>
                    {existingForSelection && (
                      <button
                        onClick={() => { void deleteAnnotationRecord(existingForSelection); clearSelectionBar(false); }}
                        className="ml-1 rounded-full p-1.5 text-red-400 hover:bg-white/10"
                        aria-label="Remove highlight"
                        title="Remove highlight"
                      ><Trash2 className="h-4 w-4" /></button>
                    )}
                  </div>
                  <div className="my-2 h-px bg-white/10" />
                  <div className="flex items-start justify-between px-0.5">
                    <button onClick={() => setSelNoteOpen(true)} className={selActionBtn} title="Add a note"><NotebookPen className="h-[18px] w-[18px]" />Add note</button>
                    <button
                      onClick={() => { void navigator.clipboard?.writeText(selection.text).catch(() => undefined); clearSelectionBar(false); }}
                      className={selActionBtn} title="Copy selection"
                    ><Copy className="h-[18px] w-[18px]" />Copy</button>
                    <button onClick={() => setLookupTab('dictionary')} className={selActionBtn} title="Look up the definition"><BookOpen className="h-[18px] w-[18px]" />Define</button>
                    <button onClick={() => setLookupTab('translation')} className={selActionBtn} title="Translate selection"><Languages className="h-[18px] w-[18px]" />Translate</button>
                    <button onClick={readFromHere} className={selActionBtn} title="Read aloud from here"><Volume2 className="h-[18px] w-[18px]" />Read from here</button>
                    <button onClick={() => { setWebQuery(selection.text); setWebSearchOpen(true); }} className={selActionBtn} title="Search the web for this text"><Globe className="h-[18px] w-[18px]" />Search</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeAnnotation && !loading && (
            <div className="absolute bottom-4 right-4 z-30 w-[min(340px,calc(100%-2rem))] rounded-2xl border border-white/10 bg-[#23252b]/95 p-3 text-neutral-100 shadow-2xl backdrop-blur">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: activeAnnotation.color || '#facc15' }} />
                <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                  {activeAnnotation.type === 'underline' ? 'Underline' : 'Highlight'}
                </p>
                <div className="flex-1" />
                <button onClick={() => setActiveAnnotation(null)} className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" aria-label="Close annotation"><X className="h-4 w-4" /></button>
              </div>
              <p className="mt-2 line-clamp-4 text-[13px] italic leading-snug text-neutral-200">{activeAnnotation.text}</p>
              <textarea
                value={annNoteDraft}
                onChange={(e) => setAnnNoteDraft(e.target.value)}
                placeholder="Add a note…"
                rows={2}
                className="mt-2 w-full rounded-lg border border-white/15 bg-transparent px-2 py-1.5 text-[13px] outline-none focus:border-accent"
              />
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  onClick={() => void saveActiveNote()}
                  disabled={annNoteDraft === (activeAnnotation.note ?? '')}
                  className="rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-40"
                >Save note</button>
                <button
                  onClick={() => { if (activeAnnotation.cfi) void viewRef.current?.goTo?.(activeAnnotation.cfi)?.catch?.(() => undefined); }}
                  className="rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium hover:bg-white/15"
                >Go to</button>
                <div className="flex-1" />
                <button
                  onClick={() => void deleteAnnotationRecord(activeAnnotation)}
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/15"
                ><Trash2 className="h-3.5 w-3.5" />Delete</button>
              </div>
            </div>
          )}

          {webSearchOpen && (
            <>
              <div className="fixed inset-0 z-[35]" onClick={() => setWebSearchOpen(false)} />
              <div className="absolute right-3 top-3 z-40">
                <WebSearchPopover
                  initialQuery={webQuery}
                  engineLabel={searchEngineLabel(settings.searchEngine)}
                  targetLabel={settings.searchOpenTarget === 'internal' ? 'Internal browser' : 'External browser'}
                  onSearch={(q) => submitWebSearch(q)}
                  onDefine={(q) => submitWebSearch(q, true)}
                  onClose={() => setWebSearchOpen(false)}
                />
              </div>
            </>
          )}

          {(browser || browserWarm) && (
            <div className={browser ? `absolute bottom-0 right-0 top-0 z-40 border-l border-white/10 shadow-2xl ${browserExpanded ? 'left-0' : 'w-[min(580px,58%)]'}` : 'hidden'}>
              <BrowserPanel
                initialUrl={browser?.url ?? engineHome(settings.searchEngine)}
                openRequest={browser}
                searchEngine={settings.searchEngine}
                expanded={browserExpanded}
                onToggleExpand={() => setBrowserExpanded((v) => !v)}
                onClose={() => { setBrowser(null); setBrowserExpanded(false); }}
              />
            </div>
          )}
        </div>

        <footer className="z-20 flex h-11 shrink-0 items-center gap-2 border-t border-white/[0.08] bg-[#1b1c20] px-3">
          <button onClick={() => void viewRef.current?.goLeft?.()} className={toolbarBtn} title="Previous page" aria-label="Previous page"><ChevronLeft className="h-[18px] w-[18px]" /></button>
          <input
            type="range" min={0} max={1000} step={1}
            value={Math.round(currentFrac * 1000)}
            disabled={loading || !!loadError}
            onChange={(e) => {
              const frac = Number(e.target.value) / 1000;
              setCurrentFrac(frac);
              void viewRef.current?.goToFraction?.(frac)?.catch?.(() => undefined);
            }}
            className="min-w-0 flex-1 accent-accent"
            aria-label="Reading progress"
          />
          <button onClick={() => void viewRef.current?.goRight?.()} className={toolbarBtn} title="Next page" aria-label="Next page"><ChevronRight className="h-[18px] w-[18px]" /></button>
          <span className="min-w-[110px] text-right text-xs tabular-nums text-neutral-400">
            {locText ? `${locText} · ` : ''}{currentPct}%
          </span>
        </footer>
      </main>

    </div>
  );
}

function AppearanceSlider({
  label, valueLabel, min, max, step, value, onChange,
}: {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  const bump = (dir: 1 | -1) => onChange(Math.max(min, Math.min(max, value + dir * step)));
  return (
    <div className="mt-4">
      <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-neutral-400">{label}</p>
      <div className="mt-1.5 flex items-center gap-1">
        <button onClick={() => bump(-1)} className="px-1.5 text-lg leading-none text-neutral-300 hover:text-white" aria-label={`Decrease ${label}`}>−</button>
        <input
          type="range" min={min} max={max} step={step} value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-w-0 flex-1 accent-[#6cb2f5]" aria-label={label}
        />
        <button onClick={() => bump(1)} className="px-1.5 text-lg leading-none text-neutral-300 hover:text-white" aria-label={`Increase ${label}`}>+</button>
        <span className="w-11 shrink-0 text-right text-[13px] tabular-nums text-neutral-300">{valueLabel}</span>
      </div>
    </div>
  );
}

function AppearanceToggle({
  label, checked, onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <span className="text-[14px]">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
        style={{ background: checked ? '#6cb2f5' : 'rgba(255,255,255,0.16)' }}
      >
        <span
          className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
          style={{ left: checked ? '22px' : '2px' }}
        />
      </button>
    </div>
  );
}

function BookOpenFallback() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-6 w-6 text-neutral-500" aria-hidden="true">
      <path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
      <path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
    </svg>
  );
}
