import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, BookOpen, Check, Copy, ExternalLink, Globe, Home,
  Loader2, Maximize2, Minimize2, Plus, RotateCw, Search, X,
} from 'lucide-react';
import type { SearchEngineId } from '@shared/types';
import { engineHome, isSafeWebUrl, resolveWebInput } from '../lib/searchEngines';

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface BrowserOpenRequest {
  url: string;
  nonce: number;
}

interface BrowserTab {
  id: number;
  /** URL the webview was created with (never changes, so React does not reload it). */
  initialUrl: string;
  /** Current page URL, kept in sync by navigation events. */
  url: string;
  title: string;
}

function tabTitleFor(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '') || 'New Tab';
  } catch {
    return 'New Tab';
  }
}

const btnCls = 'rounded-lg p-1.5 text-neutral-400 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-35';

/**
 * Tabbed internal browser panel (split view beside the book, or expanded to
 * full reading width). Electron embeds one <webview> per tab on the shared
 * `persist:discover` partition (downloads are tracked by the main process);
 * Tauri overlays its single native child webview over the frame. Book links
 * and selected-text searches open here instead of the system browser.
 */
export function BrowserPanel({
  initialUrl,
  openRequest,
  searchEngine,
  expanded,
  onToggleExpand,
  onClose,
}: {
  initialUrl: string;
  openRequest?: BrowserOpenRequest | null;
  searchEngine: SearchEngineId;
  expanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
}) {
  const api = window.api;
  const nextIdRef = useRef(2);
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [
    { id: 1, initialUrl, url: initialUrl, title: tabTitleFor(initialUrl) },
  ]);
  const [activeId, setActiveId] = useState(1);
  const [addressText, setAddressText] = useState(initialUrl);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [navState, setNavState] = useState<Record<number, { back: boolean; fwd: boolean }>>({});
  const webviewRefs = useRef(new Map<number, any>());
  const frameRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef(activeId);
  const tabsRef = useRef(tabs);
  const lastNonceRef = useRef(openRequest?.nonce ?? 0);

  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  useEffect(() => { tabsRef.current = tabs; }, [tabs]);

  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const activeNav = navState[activeTab?.id ?? 1] ?? { back: false, fwd: false };

  const updateTab = useCallback((id: number, patch: Partial<BrowserTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const addTab = useCallback((url: string) => {
    const id = nextIdRef.current++;
    setTabs((prev) => [...prev, { id, initialUrl: url, url, title: tabTitleFor(url) }]);
    setActiveId(id);
    setAddressText(url);
    setLoading(true);
  }, []);

  // Subsequent open requests (book links / new searches) arrive as new tabs.
  useEffect(() => {
    if (!openRequest) return;
    if (openRequest.nonce === lastNonceRef.current) return;
    lastNonceRef.current = openRequest.nonce;
    if (isSafeWebUrl(openRequest.url)) addTab(openRequest.url);
  }, [openRequest, addTab]);

  const activateTab = (id: number) => {
    setActiveId(id);
    const tab = tabsRef.current.find((t) => t.id === id);
    if (tab) setAddressText(tab.url);
    if (IS_TAURI && tab) void api?.discoverNavigate?.(tab.url).catch(() => undefined);
  };

  const closeTab = (id: number) => {
    const list = tabsRef.current;
    if (list.length <= 1) {
      onClose();
      return;
    }
    const idx = list.findIndex((t) => t.id === id);
    const remaining = list.filter((t) => t.id !== id);
    setTabs(remaining);
    if (activeIdRef.current === id) {
      const next = remaining[Math.max(0, idx - 1)] ?? remaining[0];
      setActiveId(next.id);
      setAddressText(next.url);
      if (IS_TAURI) void api?.discoverNavigate?.(next.url).catch(() => undefined);
    }
  };

  const navigateTo = useCallback((raw: string) => {
    const url = resolveWebInput(raw, searchEngine);
    if (!isSafeWebUrl(url)) return;
    const id = activeIdRef.current;
    updateTab(id, { url });
    setAddressText(url);
    setLoading(true);
    if (IS_TAURI) {
      void api?.discoverNavigate?.(url).catch(() => undefined);
    } else {
      try { webviewRefs.current.get(id)?.loadURL(url); } catch { /* webview not ready */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchEngine, updateTab]);

  const goBack = useCallback(() => {
    if (IS_TAURI) { void api?.discoverBack?.().catch(() => undefined); return; }
    try { webviewRefs.current.get(activeIdRef.current)?.goBack(); } catch { /* noop */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goFwd = useCallback(() => {
    if (IS_TAURI) { void api?.discoverForward?.().catch(() => undefined); return; }
    try { webviewRefs.current.get(activeIdRef.current)?.goForward(); } catch { /* noop */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reload = useCallback(() => {
    if (IS_TAURI) { void api?.discoverReload?.().catch(() => undefined); return; }
    try { webviewRefs.current.get(activeIdRef.current)?.reload(); } catch { /* noop */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Electron <webview> navigation events, one listener set per tab.
  useEffect(() => {
    if (IS_TAURI) return;
    const cleanups: Array<() => void> = [];
    const syncNav = (id: number, wv: any) => {
      try {
        setNavState((prev) => ({
          ...prev,
          [id]: { back: wv.canGoBack(), fwd: wv.canGoForward() },
        }));
      } catch { /* webview not ready */ }
    };
    for (const tab of tabs) {
      const wv = webviewRefs.current.get(tab.id);
      if (!wv) continue;
      const onNav = (e: any) => {
        const u = typeof e?.url === 'string' ? e.url : '';
        if (u && isSafeWebUrl(u)) {
          updateTab(tab.id, { url: u });
          if (tab.id === activeIdRef.current) setAddressText(u);
        }
        syncNav(tab.id, wv);
      };
      const onTitle = (e: any) => {
        if (typeof e?.title === 'string' && e.title) updateTab(tab.id, { title: e.title });
      };
      const onStart = () => { if (tab.id === activeIdRef.current) setLoading(true); };
      const onStop = () => {
        if (tab.id === activeIdRef.current) setLoading(false);
        syncNav(tab.id, wv);
      };
      // Dismiss the spinner when the main frame finishes; heavy pages hold
      // subresource connections open long past that point.
      const onFinish = () => { if (tab.id === activeIdRef.current) setLoading(false); };
      wv.addEventListener('did-navigate', onNav);
      wv.addEventListener('did-navigate-in-page', onNav);
      wv.addEventListener('page-title-updated', onTitle);
      wv.addEventListener('did-start-loading', onStart);
      wv.addEventListener('did-stop-loading', onStop);
      wv.addEventListener('did-finish-load', onFinish);
      cleanups.push(() => {
        try {
          wv.removeEventListener('did-navigate', onNav);
          wv.removeEventListener('did-navigate-in-page', onNav);
          wv.removeEventListener('page-title-updated', onTitle);
          wv.removeEventListener('did-start-loading', onStart);
          wv.removeEventListener('did-stop-loading', onStop);
          wv.removeEventListener('did-finish-load', onFinish);
        } catch { /* tearing down */ }
      });
    }
    return () => cleanups.forEach((fn) => fn());
  }, [tabs, updateTab]);

  // Tauri: position the native child webview over the frame.
  useEffect(() => {
    if (!IS_TAURI || !api?.discoverShow) return;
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
      const id = activeIdRef.current;
      if (e.url && isSafeWebUrl(e.url)) {
        updateTab(id, { url: e.url });
        setAddressText(e.url);
      }
      setLoading(e.loading);
      setNavState((prev) => ({ ...prev, [id]: { back: true, fwd: true } }));
    });
    return () => {
      clearTimeout(t);
      ro.disconnect();
      window.removeEventListener('resize', sync);
      unsub?.();
      void api.discoverHide?.().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copyLink = () => {
    const url = activeTab?.url ?? addressText;
    void navigator.clipboard?.writeText(url).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#1b1c20] text-neutral-100">
      <div className="flex items-center gap-1 px-2 pt-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`group flex max-w-[180px] shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs ${
                tab.id === activeId ? 'bg-white/[0.12] font-medium text-white' : 'text-neutral-400 hover:bg-white/[0.06] hover:text-neutral-200'
              }`}
            >
              <button onClick={() => activateTab(tab.id)} className="min-w-0 flex-1 truncate text-left" title={tab.url}>
                {tab.title || tabTitleFor(tab.url)}
              </button>
              <button
                onClick={() => closeTab(tab.id)}
                className="shrink-0 rounded p-0.5 text-neutral-500 opacity-0 hover:text-white group-hover:opacity-100"
                aria-label={`Close tab ${tab.title}`}
              ><X className="h-3 w-3" /></button>
            </div>
          ))}
          <button onClick={() => addTab(engineHome(searchEngine))} className={btnCls} title="New tab" aria-label="New tab">
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <button
          onClick={onToggleExpand}
          className={btnCls}
          title={expanded ? 'Back to split view' : 'Expand browser'}
          aria-label={expanded ? 'Back to split view' : 'Expand browser'}
        >{expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
        <button onClick={onClose} className={btnCls} title="Close browser" aria-label="Close browser"><X className="h-4 w-4" /></button>
      </div>

      <div className="flex items-center gap-0.5 px-2 pb-1.5 pt-1.5">
        <button className={btnCls} disabled={!activeNav.back} onClick={goBack} title="Back" aria-label="Back"><ArrowLeft className="h-4 w-4" /></button>
        <button className={btnCls} disabled={!activeNav.fwd} onClick={goFwd} title="Forward" aria-label="Forward"><ArrowRight className="h-4 w-4" /></button>
        <button className={btnCls} onClick={reload} title="Reload" aria-label="Reload">
          <RotateCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
        <button className={btnCls} onClick={() => navigateTo(engineHome(searchEngine))} title="Home" aria-label="Home"><Home className="h-4 w-4" /></button>
        <form className="relative min-w-0 flex-1 px-1" onSubmit={(e) => { e.preventDefault(); navigateTo(addressText); }}>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
          <input
            value={addressText}
            onChange={(e) => setAddressText(e.target.value)}
            aria-label="Browser address bar"
            placeholder="Search the web or enter a web address"
            className="w-full rounded-lg border border-white/10 bg-white/[0.06] py-1.5 pl-8 pr-2 text-[13px] outline-none placeholder:text-neutral-500 focus:border-accent"
          />
        </form>
        <button
          className={btnCls}
          onClick={copyLink}
          title={copied ? 'Copied!' : 'Copy link'}
          aria-label="Copy link"
        >{copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}</button>
        <button
          className={btnCls}
          onClick={() => { if (activeTab?.url && isSafeWebUrl(activeTab.url)) void api?.openExternal(activeTab.url).catch(() => undefined); }}
          title="Open in external browser"
          aria-label="Open in external browser"
        ><ExternalLink className="h-4 w-4" /></button>
      </div>

      <div ref={frameRef} className="relative min-h-0 flex-1 overflow-hidden bg-white">
        {IS_TAURI ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[#141518]">
            <span className="flex items-center gap-2 text-[13px] font-medium text-neutral-400">
              <Loader2 className="h-4 w-4 animate-spin text-accent" /> Loading…
            </span>
          </div>
        ) : (
          tabs.map((tab) => createElement('webview', {
            key: tab.id,
            ref: (el: any) => {
              if (el) webviewRefs.current.set(tab.id, el);
              else webviewRefs.current.delete(tab.id);
            },
            src: tab.initialUrl,
            partition: 'persist:discover',
            className: tab.id === activeId ? 'absolute inset-0 h-full w-full' : 'hidden',
            allowpopups: 'true',
          }))
        )}
        {loading && !IS_TAURI && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-black/40">
            <span className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[13px] font-medium shadow-lift dark:bg-[#23252b]">
              <Loader2 className="h-4 w-4 animate-spin text-accent" /> Loading…
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Editable selected-text web search popover. The book selection stays intact
 * underneath; submitting hands the query to the parent, which opens the
 * configured engine in the internal browser (default) or the system browser.
 */
export function WebSearchPopover({
  initialQuery,
  engineLabel,
  targetLabel,
  onSearch,
  onDefine,
  onClose,
}: {
  initialQuery: string;
  engineLabel: string;
  targetLabel: string;
  onSearch: (query: string) => void;
  onDefine: (query: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (query.trim()) onSearch(query.trim()); }}
      className="w-[340px] rounded-2xl border border-white/10 bg-[#23252b] p-3 text-neutral-100 shadow-2xl"
    >
      <div className="flex items-center gap-2">
        <Globe className="h-4 w-4 text-neutral-400" />
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400">Search the web</p>
        <span className="text-[11px] text-neutral-500">· {engineLabel}</span>
        <div className="flex-1" />
        <button type="button" onClick={onClose} className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" aria-label="Close web search"><X className="h-4 w-4" /></button>
      </div>
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Web search query"
        className="mt-2 w-full rounded-lg border border-white/15 bg-transparent px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
      />
      <div className="mt-2 flex items-center gap-1.5">
        <button type="submit" disabled={!query.trim()} className="flex items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-40">
          <Search className="h-3.5 w-3.5" />Search
        </button>
        <button
          type="button"
          disabled={!query.trim()}
          onClick={() => onDefine(query.trim())}
          className="flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium hover:bg-white/15 disabled:opacity-40"
          title="Look up the definition"
        ><BookOpen className="h-3.5 w-3.5" />Define</button>
        <span className="ml-auto text-[11px] text-neutral-500">{targetLabel}</span>
      </div>
    </form>
  );
}
