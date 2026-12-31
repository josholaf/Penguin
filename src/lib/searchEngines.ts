import type { SearchEngineId } from '@shared/types';

/** Web search engines offered for selected-text search (Settings → General). */
export const SEARCH_ENGINES: Record<SearchEngineId, {
  label: string;
  home: string;
  searchUrl: (query: string) => string;
}> = {
  google: {
    label: 'Google',
    home: 'https://www.google.com/',
    searchUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  },
  duckduckgo: {
    label: 'DuckDuckGo',
    home: 'https://duckduckgo.com/',
    searchUrl: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  },
  bing: {
    label: 'Bing',
    home: 'https://www.bing.com/',
    searchUrl: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  },
  brave: {
    label: 'Brave Search',
    home: 'https://search.brave.com/',
    searchUrl: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
  },
};

export function searchEngineLabel(engine: SearchEngineId): string {
  return (SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.google).label;
}

export function engineHome(engine: SearchEngineId): string {
  return (SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.google).home;
}

export function searchUrlFor(engine: SearchEngineId, query: string): string {
  return (SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.google).searchUrl(query);
}

/** Only http(s) pages may load in the internal browser (no javascript:/data:/file:). */
export function isSafeWebUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** mailto:/tel: style links belong to the operating system, not the internal browser. */
export function isExternalProtocolUrl(raw: string): boolean {
  return /^(mailto|tel):/i.test(raw);
}

/** Address-bar resolution: full URLs pass through, domain-like input gets https://, anything else is a search. */
export function resolveWebInput(raw: string, engine: SearchEngineId): string {
  const text = raw.trim();
  if (!text) return engineHome(engine);
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[^\s]+\.[^\s]+$/.test(text)) return `https://${text}`;
  return searchUrlFor(engine, text);
}
