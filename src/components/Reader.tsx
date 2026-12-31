import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BookOpen, Bookmark, BookmarkPlus, Check, Copy, Globe, Headphones, Languages, Loader2,
  Palette, Pause, Play, Power, SkipBack,
  SkipForward, Square, Trash2, Volume2, X,
} from 'lucide-react';
import type {
  Bookmark as BookmarkRecord, TtsVoiceInfo,
} from '@shared/types';
import { useLibraryStore } from '../store';
import { audioCacheUrl, displayTitle, viewerBaseUrl, viewerPdfUrl } from '../lib/pdf';
import { MenuSelect } from './MenuSelect';
import { ReflowReader } from './ReflowReader';
import { EbookReader } from './EbookReader';
import { isFoliateFormat } from '../lib/foliateBook';
import { BrowserPanel, WebSearchPopover, type BrowserOpenRequest } from './BrowserPanel';
import { LookupPanel } from './LookupPanel';
import { engineHome, isExternalProtocolUrl, isSafeWebUrl, searchEngineLabel, searchUrlFor } from '../lib/searchEngines';

interface OutlineEntry { title: string; page: number | null; depth: number }

/**
 * Firefox-style reader: Mozilla's official PDF.js viewer (web/viewer.html)
 * embedded same-origin, bridged via postMessage (see scripts/penguin-bridge.js).
 * Highlights/notes are Mozilla's native annotation editors (toolbar Highlight
 * and Free Text tools); Penguin only persists their serialized form, relays
 * page changes/outline/page text, and adds bookmarks + Piper narration.
 */
function FirefoxReader({ documentId }: { documentId: string }) {
  const doc = useLibraryStore((s) => s.documents.find((d) => d.id === documentId));
  const openDocument = useLibraryStore((s) => s.openDocument);
  const patchDocument = useLibraryStore((s) => s.patchDocument);
  const settings = useLibraryStore((s) => s.settings);
  const updateSettings = useLibraryStore((s) => s.updateSettings);
  const api = window.api;

  const [frameReady, setFrameReady] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [pdfSelection, setPdfSelection] = useState<{ text: string; rect: { x: number; y: number; w: number; h: number } | null } | null>(null);
  const [lookupTab, setLookupTab] = useState<'dictionary' | 'wikipedia' | 'translation' | null>(null);
  const [tintOpen, setTintOpen] = useState(false);
  const [pdfTint, setPdfTint] = useState<'none' | 'sepia' | 'dark' | 'black'>(() => {
    try {
      const v = localStorage.getItem('penguin-pdf-tint');
      return v === 'sepia' || v === 'dark' || v === 'black' ? v : 'none';
    } catch { return 'none'; }
  });
  const viewerBoxRef = useRef<HTMLDivElement>(null);
  const [webSearchOpen, setWebSearchOpen] = useState(false);
  const [webQuery, setWebQuery] = useState('');
  const [browser, setBrowser] = useState<BrowserOpenRequest | null>(null);
  const [browserExpanded, setBrowserExpanded] = useState(false);
  const [browserWarm, setBrowserWarm] = useState(false);
  const browserNonceRef = useRef(0);


  // ---- listen (read-aloud) state --------------------------------------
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
  const [listenError, setListenError] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const currentPageRef = useRef(1);
  const numPagesRef = useRef(0);
  const nativeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textRequestsRef = useRef(new Map<string, (texts: Record<string, string>) => void>());
  const textReqSeqRef = useRef(0);
  const listenTokenRef = useRef(0);
  const listenSentencesRef = useRef<{ text: string; page: number }[]>([]);
  const listenIndexRef = useRef(0);
  const listenRateRef = useRef(1);
  const listenVoiceRef = useRef('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsEngineRef = useRef(settings.ttsEngine);
  const ttsPiperVoiceRef = useRef(settings.ttsPiperVoice);
  const initialPageRef = useRef(doc?.lastPage ?? 1);


  useEffect(() => { ttsEngineRef.current = settings.ttsEngine; }, [settings.ttsEngine]);
  useEffect(() => { ttsPiperVoiceRef.current = settings.ttsPiperVoice; }, [settings.ttsPiperVoice]);
  useEffect(() => { listenRateRef.current = listenRate; try { localStorage.setItem('pdf-lib-listen-rate', String(listenRate)); } catch { /* private mode */ } }, [listenRate]);
  useEffect(() => { listenVoiceRef.current = listenVoiceName; try { localStorage.setItem('pdf-lib-listen-voice', listenVoiceName); } catch { /* private mode */ } }, [listenVoiceName]);
  useEffect(() => { listenSentencesRef.current = listenSentences; }, [listenSentences]);
  useEffect(() => { listenIndexRef.current = listenIndex; }, [listenIndex]);
  useEffect(() => { void window.api?.listTtsVoices().then(setPiperVoices).catch(() => undefined); }, []);

  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const load = () => { try { setSystemVoices(window.speechSynthesis.getVoices()); } catch { /* no voices */ } };
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);

  const pdfAppUrl = doc ? viewerPdfUrl(doc.path) : '';
  const initialZoom = settings.defaultZoomMode === 'fit-page'
    ? 'page-fit'
    : settings.defaultZoomMode === 'custom'
      ? String(Math.round(settings.defaultZoomScale * 100))
      : 'page-width';
  const iframeSrc = doc
    ? `${viewerBaseUrl()}?file=${encodeURIComponent(pdfAppUrl)}#page=${Math.max(1, initialPageRef.current)}&zoom=${initialZoom}`
    : '';

  const sendToFrame = useCallback((msg: Record<string, unknown>) => {
    try { iframeRef.current?.contentWindow?.postMessage(msg, '*'); } catch { /* frame gone */ }
  }, []);

  const openBrowser = useCallback((url: string) => {
    if (!isSafeWebUrl(url)) return;
    setBrowserExpanded(false);
    browserNonceRef.current += 1;
    setBrowser({ url, nonce: browserNonceRef.current });
  }, []);

  // Warm the browser process (hidden panel on the engine home page) on the
  // first text selection, so search/link opens are instant.
  useEffect(() => {
    if (pdfSelection) setBrowserWarm(true);
  }, [pdfSelection]);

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

  const gotoPage = useCallback((page: number) => {
    currentPageRef.current = page;
    setCurrentPage(page);
    sendToFrame({ type: 'penguin:gotoPage', page });
  }, [sendToFrame]);

  const saveProgressForPage = useCallback((page: number) => {
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    progressTimerRef.current = setTimeout(() => {
      const total = numPagesRef.current;
      const progress = total ? Math.min(1, page / total) : 0;
      patchDocument(documentId, { lastPage: page, progress, lastOpenedAt: Date.now() });
      void api?.setProgress(documentId, page, progress).catch(() => undefined);
    }, 450);
  }, [api, documentId, patchDocument]);

  // ---- bridge messages --------------------------------------------------
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const d = event.data as Record<string, unknown> | null;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'penguin:ready') {
        const n = typeof d.numPages === 'number' ? d.numPages : 0;
        numPagesRef.current = n;
        setNumPages(n);
        setFrameReady(true);
        const start = Math.min(Math.max(1, initialPageRef.current), n || 1);
        currentPageRef.current = start;
        setCurrentPage(start);
        // (Re)restore native editor annotations for every fresh viewer load.
        if (api) {
          void api.getNativeAnnotations(documentId).then((rows) => {
            if (rows.length === 0) return;
            const editors = rows
              .map((r) => { try { return JSON.parse(r) as unknown; } catch { return null; } })
              .filter((e) => e !== null);
            if (editors.length > 0) sendToFrame({ type: 'penguin:restoreNative', editors });
          }).catch(() => undefined);
        }
      } else if (d.type === 'penguin:page') {
        const page = d.page as number;
        currentPageRef.current = page;
        setCurrentPage(page);
        saveProgressForPage(page);
      } else if (d.type === 'penguin:outline') {
        setOutline((d.items as OutlineEntry[]) ?? []);
      } else if (d.type === 'penguin:nativeEditors') {
        const serialized = ((d.editors as unknown[]) ?? []).map((e) => JSON.stringify(e));
        if (nativeSaveTimerRef.current) clearTimeout(nativeSaveTimerRef.current);
        nativeSaveTimerRef.current = setTimeout(() => {
          void api?.saveNativeAnnotations(documentId, serialized).catch(() => undefined);
        }, 400);
      } else if (d.type === 'penguin:selection') {
        const text = typeof d.text === 'string' ? d.text.trim() : '';
        const rawRect = d.rect as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null;
        const rect = rawRect && typeof rawRect.x === 'number' && typeof rawRect.y === 'number'
          && typeof rawRect.w === 'number' && typeof rawRect.h === 'number'
          ? { x: rawRect.x, y: rawRect.y, w: rawRect.w, h: rawRect.h }
          : null;
        setPdfSelection(text.length >= 2 ? { text: text.slice(0, 4000), rect } : null);
        if (text.length < 2) setLookupTab(null);
      } else if (d.type === 'penguin:openLink') {
        const href = typeof d.href === 'string' ? d.href : '';
        if (isSafeWebUrl(href)) openBrowser(href);
        else if (isExternalProtocolUrl(href)) void api?.openExternal(href).catch(() => undefined);
      } else if (d.type === 'penguin:textResult') {
        const pending = textRequestsRef.current.get(d.requestId as string);
        if (pending) {
          textRequestsRef.current.delete(d.requestId as string);
          pending((d.texts as Record<string, string>) ?? {});
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [saveProgressForPage]);

  // Initial data + touched-open timestamp.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!api) return;
      try { await api.touchOpened(documentId); } catch { /* non-fatal */ }
      try {
        const b = await api.listBookmarks(documentId);
        if (!cancelled) setBookmarks(b);
      } catch { /* bookmarks load lazily again on demand */ }
    })();
    return () => { cancelled = true; };
  }, [api, documentId]);


  useEffect(() => {
    if (frameReady) sendToFrame({ type: 'penguin:setLayout', layout: settings.defaultLayout });
  }, [settings.defaultLayout, frameReady, sendToFrame]);

  useEffect(() => {
    try { localStorage.setItem('penguin-pdf-tint', pdfTint); } catch { /* private mode */ }
    if (frameReady) sendToFrame({ type: 'penguin:setTint', tint: pdfTint });
  }, [frameReady, pdfTint, sendToFrame]);

  // ---- bookmarks ---------------------------------------------------------
  const isBookmarked = bookmarks.some((b) => b.page === currentPage);
  const toggleBookmark = useCallback(async () => {
    if (!api) return;
    const page = currentPageRef.current;
    const existing = bookmarks.find((b) => b.page === page);
    if (existing) {
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      await api.deleteBookmark(existing.id).catch(() => undefined);
    } else {
      const created = await api.addBookmark(documentId, page, `Page ${page}`).catch(() => null);
      if (created) setBookmarks((prev) => [...prev, created].sort((x, y) => x.page - y.page));
    }
  }, [api, bookmarks, documentId]);

  // ---- listen (read-aloud) ----------------------------------------------
  const getPageText = useCallback((page: number): Promise<string> => {
    const requestId = `t${++textReqSeqRef.current}`;
    return new Promise((resolve) => {
      textRequestsRef.current.set(requestId, (texts) => resolve(texts[String(page)] ?? ''));
      sendToFrame({ type: 'penguin:getText', requestId, pages: [page] });
      setTimeout(() => {
        if (textRequestsRef.current.delete(requestId)) resolve('');
      }, 20000);
    });
  }, [sendToFrame]);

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

  const speakSentenceRef = useRef<(index: number) => void>(() => undefined);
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
    if (sentence.page !== currentPageRef.current) gotoPage(sentence.page);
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
        audio.src = audioCacheUrl(fileName);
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
  }, [api, gotoPage, speakSystemSentence]);
  useEffect(() => { speakSentenceRef.current = speakSentence; }, [speakSentence]);

  const stopListening = useCallback(() => {
    listenTokenRef.current++;
    const audio = audioRef.current;
    if (audio) {
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* noop */ }
    }
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    setListening(false);
  }, []);

  useEffect(() => () => {
    listenTokenRef.current++;
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
    const audio = audioRef.current;
    if (audio) { try { audio.pause(); } catch { /* noop */ } }
    if (progressTimerRef.current) clearTimeout(progressTimerRef.current);
    const total = numPagesRef.current;
    const page = currentPageRef.current;
    void api?.setProgress(documentId, page, total ? Math.min(1, page / total) : 0).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startListening = useCallback(async (fromPage: number, toPage: number, label: string) => {
    if (numPagesRef.current === 0) return;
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
      const text = await getPageText(p);
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const parts = clean.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [clean];
      for (const part of parts) {
        const t = part.trim();
        if (t.length > 1) all.push({ text: t, page: p });
      }
    }
    if (all.length === 0) {
      setListenError('No readable text was found in this chapter (it may be scanned images without a text layer).');
      setListenOpen(true);
      setListenChapter(label);
      setListenSentences([]);
      listenSentencesRef.current = [];
      return;
    }
    listenSentencesRef.current = all;
    setListenSentences(all);
    setListenChapter(label);
    setListenOpen(true);
    setTimeout(() => speakSentence(0), 60);
  }, [api, getPageText, speakSentence, stopListening]);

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

  // Escape closes the browser/search/bookmark panels (selection is handled
  // natively by Mozilla's viewer; Penguin only relays it for web search).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (webSearchOpen) { setWebSearchOpen(false); return; }
      if (lookupTab) { setLookupTab(null); return; }
      if (tintOpen) { setTintOpen(false); return; }
      if (browser) { setBrowser(null); setBrowserExpanded(false); return; }
      setBookmarksOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [browser, lookupTab, tintOpen, webSearchOpen]);

  if (!doc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-sm text-neutral-500">This document is no longer in the library.</p>
        <button onClick={() => openDocument(null)} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Back to library</button>
      </div>
    );
  }

  const toolbarBtn = 'rounded-lg p-2 text-neutral-300 hover:bg-white/10 hover:text-white disabled:opacity-35';
  const selActionBtn = 'flex flex-col items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] text-neutral-300 hover:bg-white/10 hover:text-white';

  // Floating selection toolbar anchor (iframe rect + selection rect).
  const viewerBoxRect = viewerBoxRef.current?.getBoundingClientRect();
  const frameRect = iframeRef.current?.getBoundingClientRect();
  let pdfSelPos: { left: number; top: number; above: boolean } | null = null;
  if (pdfSelection?.rect && viewerBoxRect && frameRect) {
    const ax = frameRect.left + pdfSelection.rect.x - viewerBoxRect.left + pdfSelection.rect.w / 2;
    const ay = frameRect.top + pdfSelection.rect.y - viewerBoxRect.top;
    const ab = ay + pdfSelection.rect.h;
    const cardW = lookupTab ? 380 : 340;
    const estH = lookupTab ? 440 : 86;
    const above = ay - estH - 12 > 8 || ab + estH + 12 > viewerBoxRect.height;
    if (ab > -40 && ay < viewerBoxRect.height + 40) {
      pdfSelPos = {
        left: Math.max(8, Math.min(Math.max(8, viewerBoxRect.width - cardW - 8), ax - cardW / 2)),
        top: above ? ay - 12 : ab + 12,
        above,
      };
    }
  }

  return (
    <div className="relative flex h-full flex-col bg-[#525659]">
      {/* Slim Penguin bar above the Mozilla viewer toolbar */}
      <div className="relative z-30 flex h-11 shrink-0 items-center gap-1 bg-[#232428] px-2 text-neutral-200">
        <button onClick={() => openDocument(null)} className={toolbarBtn} title="Back to library" aria-label="Back to library">
          <ArrowLeft className="h-[18px] w-[18px]" />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <span className="block truncate text-[13px] font-medium leading-tight">{displayTitle(doc)}</span>
        </div>
        {doc.author && <span className="hidden max-w-[240px] truncate text-xs text-neutral-400 lg:block">{doc.author}</span>}
        <button onClick={() => openBrowser(engineHome(settings.searchEngine))} className={toolbarBtn} title="Open web browser" aria-label="Open web browser">
          <Globe className="h-[18px] w-[18px]" />
        </button>
        <button onClick={() => void toggleBookmark()} className={toolbarBtn} title={isBookmarked ? 'Remove bookmark for this page' : 'Bookmark this page'} aria-label="Toggle bookmark">
          {isBookmarked ? <Bookmark className="h-[18px] w-[18px] fill-accent text-accent" /> : <BookmarkPlus className="h-[18px] w-[18px]" />}
        </button>
        <button onClick={() => setBookmarksOpen((v) => !v)} className={toolbarBtn} title="My bookmarks" aria-label="Bookmarks panel" aria-expanded={bookmarksOpen}>
          <Bookmark className={`h-[18px] w-[18px] ${bookmarksOpen ? 'fill-current' : ''}`} />
        </button>
        <button
          onClick={() => { if (listenOpen) { stopListening(); setListenOpen(false); } else listenFromCurrentChapter(); }}
          className={listenOpen ? 'rounded-lg bg-accent p-2 text-white shadow-sm hover:bg-accent-hover' : toolbarBtn}
          title={listenOpen ? 'Turn off voice' : 'Listen to this chapter'} aria-label={listenOpen ? 'Turn off voice' : 'Listen to this chapter'}
        >
          {listenOpen ? <Power className="h-[18px] w-[18px]" /> : <Headphones className="h-[18px] w-[18px]" />}
        </button>
        <button
          onClick={() => setTintOpen((v) => !v)}
          className={tintOpen ? 'rounded-lg bg-accent p-2 text-white shadow-sm hover:bg-accent-hover' : toolbarBtn}
          title="Reading tint" aria-label="Reading tint" aria-expanded={tintOpen}
        >
          <Palette className="h-[18px] w-[18px]" />
        </button>
        {tintOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setTintOpen(false)} />
            <div className="absolute right-2 top-12 z-40 w-52 rounded-2xl border border-black/10 bg-white p-1.5 text-neutral-800 shadow-2xl dark:bg-[#23252b] dark:text-neutral-100" onMouseDown={(e) => e.stopPropagation()}>
              <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">Reading tint</p>
              {([
                { v: 'none' as const, label: 'None', bg: '#ffffff', border: true },
                { v: 'sepia' as const, label: 'Sepia', bg: '#f4ecd8', border: false },
                { v: 'dark' as const, label: 'Dark', bg: '#232529', border: false },
                { v: 'black' as const, label: 'Black', bg: '#000000', border: false },
              ]).map((o) => (
                <button
                  key={o.v}
                  onClick={() => { setPdfTint(o.v); setTintOpen(false); }}
                  aria-pressed={pdfTint === o.v}
                  className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <span className={`h-5 w-5 shrink-0 rounded-full ${o.border ? 'border border-black/25 dark:border-white/30' : ''}`} style={{ background: o.bg }} />
                  <span className="flex-1">{o.label}</span>
                  {pdfTint === o.v && <Check className="h-4 w-4 text-accent" />}
                </button>
              ))}
            </div>
          </>
        )}
        {bookmarksOpen && (
          <div className="absolute right-2 top-12 z-40 w-72 rounded-2xl border border-black/10 bg-white p-1.5 text-neutral-800 shadow-2xl dark:bg-[#23252b] dark:text-neutral-100" onMouseDown={(e) => e.stopPropagation()}>
            <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">My bookmarks</p>
            {bookmarks.length === 0 ? (
              <p className="px-2 py-2 text-[13px] text-neutral-400">No bookmarks yet. Use the bookmark button to mark this page.</p>
            ) : (
              <ul className="max-h-64 space-y-0.5 overflow-y-auto">
                {bookmarks.map((b) => (
                  <li key={b.id} className="group flex items-center">
                    <button onClick={() => { gotoPage(b.page); setBookmarksOpen(false); }} className="flex flex-1 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[13px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]">
                      <Bookmark className="h-3.5 w-3.5 shrink-0 fill-accent text-accent" />
                      <span className="flex-1 truncate">{b.label}</span>
                      <span className="text-[11px] text-neutral-400">p. {b.page}</span>
                    </button>
                    <button
                      onClick={async () => { setBookmarks((p) => p.filter((x) => x.id !== b.id)); await api?.deleteBookmark(b.id).catch(() => undefined); }}
                      className="rounded-md p-1 text-neutral-400 opacity-0 hover:text-red-600 group-hover:opacity-100" aria-label="Delete bookmark"
                    ><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Mozilla PDF.js viewer (Firefox-style) */}
      <div ref={viewerBoxRef} className="relative min-h-0 flex-1">
        <iframe
          ref={iframeRef}
          key={documentId}
          src={iframeSrc}
          title="PDF viewer"
          className="absolute inset-0 h-full w-full border-0 bg-[#525659]"
        />
        {!frameReady && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#525659]">
            <Loader2 className="h-8 w-8 animate-spin text-accent" />
            <p className="text-sm text-white/80">Opening document…</p>
          </div>
        )}

        {/* Listen player — compact mini card */}
        {listenOpen && (
          <div className="animate-pop-in absolute bottom-3 right-3 z-30 w-[min(400px,calc(100%-1.5rem))] rounded-2xl border border-black/10 bg-[#1b1c20]/95 px-3 pb-2.5 pt-2 text-white shadow-2xl backdrop-blur dark:border-white/10">
            <div className="flex items-center gap-2">
              <button
                onClick={toggleListenPlayback}
                disabled={listenSentences.length === 0}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow hover:bg-accent-hover disabled:opacity-40"
                title={listening ? 'Pause' : 'Play'} aria-label={listening ? 'Pause narration' : 'Play narration'}
              >
                {listening ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />}
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5">
                  <span className="min-w-0 truncate text-xs font-semibold">{listenChapter || 'Listening'}</span>
                  {listenSentences.length > 0 && (
                    <span className="shrink-0 text-[10px] tabular-nums text-white/50">
                      {Math.min(listenIndex + 1, listenSentences.length)}/{listenSentences.length}
                    </span>
                  )}
                </div>
                {listenError ? (
                  <p className="truncate text-[11px] text-amber-200" title={listenError}>{listenError}</p>
                ) : (
                  <p className="truncate text-[11px] leading-snug text-white/65">
                    {listenSentences.length > 0 ? (listenSentences[listenIndex]?.text ?? '') : 'Preparing narration…'}
                  </p>
                )}
              </div>
              <button onClick={() => { stopListening(); setListenOpen(false); }} className="shrink-0 rounded-lg p-1.5 text-white/75 hover:bg-white/10 hover:text-white" title="Turn off voice" aria-label="Turn off voice"><Power className="h-3.5 w-3.5" /></button>
            </div>
            <div className="mt-1.5 flex items-center gap-1">
              <button
                onClick={() => { listenTokenRef.current++; try { window.speechSynthesis?.cancel(); } catch { /* noop */ } speakSentence(Math.max(0, listenIndexRef.current - 1)); }}
                disabled={listenSentences.length === 0} className="rounded-md p-1.5 text-white/75 hover:bg-white/10 disabled:opacity-35" title="Previous sentence" aria-label="Previous sentence"
              ><SkipBack className="h-3.5 w-3.5" /></button>
              <button
                onClick={() => { listenTokenRef.current++; try { window.speechSynthesis?.cancel(); } catch { /* noop */ } speakSentence(listenIndexRef.current + 1); }}
                disabled={listenSentences.length === 0} className="rounded-md p-1.5 text-white/75 hover:bg-white/10 disabled:opacity-35" title="Next sentence" aria-label="Next sentence"
              ><SkipForward className="h-3.5 w-3.5" /></button>
              <button onClick={stopListening} disabled={!listening && listenSentences.length === 0} className="rounded-md p-1.5 text-white/75 hover:bg-white/10 disabled:opacity-35" title="Stop" aria-label="Stop narration"><Square className="h-3 w-3 fill-current" /></button>
              <div className="flex-1" />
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
                direction="up" align="right"
                triggerClassName="rounded-md bg-white/10 px-1.5 py-1 text-[11px] tabular-nums text-white"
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
                direction="up" align="right"
                triggerClassName="rounded-md bg-white/10 px-1.5 py-1 text-[11px] text-white"
                options={[
                  { value: 'piper', label: 'Piper' },
                  { value: 'system', label: 'System' },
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
                  direction="up" align="right"
                  wrapperClassName="relative min-w-0 max-w-[150px] flex-1"
                  triggerClassName="w-full rounded-md bg-white/10 px-1.5 py-1 text-[11px] text-white"
                  options={piperVoices.length > 0
                    ? piperVoices.map((v) => ({ value: v.id, label: v.installed ? v.name : `${v.name} — download in Settings`, disabled: !v.installed }))
                    : [{ value: settings.ttsPiperVoice, label: settings.ttsPiperVoice }]}
                />
              ) : (
                <MenuSelect
                  value={listenVoiceName}
                  onChange={(v) => { setListenVoiceName(v); listenVoiceRef.current = v; if (listening) speakSentence(listenIndexRef.current); }}
                  ariaLabel="Narration voice"
                  direction="up" align="right"
                  wrapperClassName="relative min-w-0 max-w-[150px] flex-1"
                  triggerClassName="w-full rounded-md bg-white/10 px-1.5 py-1 text-[11px] text-white"
                  options={[
                    { value: '', label: 'System default' },
                    ...systemVoices.map((v) => ({ value: v.name, label: `${v.name} (${v.lang})` })),
                  ]}
                />
              )}
            </div>
            {listenSentences.length > 0 && (
              <div className="mt-2 h-0.5 overflow-hidden rounded-full bg-white/15">
                <div className="h-full bg-accent transition-all" style={{ width: `${Math.round(((listenIndex + 1) / listenSentences.length) * 100)}%` }} />
              </div>
            )}
          </div>
        )}

        {/* Floating selection toolbar (selection lives in the viewer and is
            kept intact while searching/defining; no highlight here — the
            Mozilla Highlight editor is hidden by the bridge). */}
        {pdfSelection && !browser && (
          <div
            className={`absolute z-40 ${pdfSelPos ? '' : 'bottom-4 left-1/2 -translate-x-1/2'}`}
            style={pdfSelPos ? { left: pdfSelPos.left, top: pdfSelPos.top, transform: pdfSelPos.above ? 'translateY(-100%)' : undefined } : undefined}
          >
            {lookupTab ? (
              <LookupPanel
                text={pdfSelection.text}
                initialTab={lookupTab}
                onBack={() => setLookupTab(null)}
                onOpenInBrowser={(url) => { setLookupTab(null); openBrowser(url); }}
              />
            ) : (
              <div className="w-[340px] max-w-[92vw] rounded-2xl border border-black/10 bg-[#1b1c20]/95 px-3 py-2 text-white shadow-2xl backdrop-blur">
                <div className="flex items-center justify-center gap-2.5 pb-1.5">
                  {['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#c084fc'].map((c) => (
                    <button
                      key={c}
                      onClick={() => { sendToFrame({ type: 'penguin:addHighlight', color: c }); setPdfSelection(null); setLookupTab(null); }}
                      aria-label="Highlight selection"
                      title="Highlight"
                      className="h-7 w-7 rounded-full shadow transition-transform hover:scale-110"
                      style={{ background: c }}
                    />
                  ))}
                </div>
                <div className="mb-1 h-px bg-white/10" />
                <div className="flex items-start justify-between">
                <button onClick={() => setLookupTab('dictionary')} className={selActionBtn} title="Look up the definition"><BookOpen className="h-[18px] w-[18px]" />Define</button>
                <button onClick={() => setLookupTab('translation')} className={selActionBtn} title="Translate selection"><Languages className="h-[18px] w-[18px]" />Translate</button>
                <button
                  onClick={() => { setWebQuery(pdfSelection.text); setWebSearchOpen(true); }}
                  className={selActionBtn}
                  title="Search the web for this text"
                ><Globe className="h-[18px] w-[18px]" />Search</button>
                <button
                  onClick={() => { void navigator.clipboard?.writeText(pdfSelection.text).catch(() => undefined); setPdfSelection(null); setLookupTab(null); sendToFrame({ type: 'penguin:clearSelection' }); }}
                  className={selActionBtn}
                  title="Copy selection"
                ><Copy className="h-[18px] w-[18px]" />Copy</button>
                <button
                  onClick={() => { setPdfSelection(null); setLookupTab(null); sendToFrame({ type: 'penguin:clearSelection' }); listenFromCurrentChapter(); }}
                  className={selActionBtn}
                  title="Read aloud from here"
                ><Volume2 className="h-[18px] w-[18px]" />Read from here</button>
                </div>
              </div>
            )}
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
          <div className={browser ? `absolute bottom-0 right-0 top-0 z-40 border-l border-black/20 shadow-2xl ${browserExpanded ? 'left-0' : 'w-[min(580px,58%)]'}` : 'hidden'}>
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

    </div>
  );
}

/** Routes PDF to the Mozilla viewer, ebook formats to foliate-js, and documents to the document reader. */
export function Reader({ documentId }: { documentId: string }) {
  const format = useLibraryStore((s) => s.documents.find((d) => d.id === documentId)?.format || 'pdf');
  if (isFoliateFormat(format)) {
    return <EbookReader documentId={documentId} />;
  }
  if ((format || 'pdf') !== 'pdf') {
    return <ReflowReader documentId={documentId} />;
  }
  return <FirefoxReader documentId={documentId} />;
}
