import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ExternalLink, Loader2 } from 'lucide-react';

type LookupTab = 'dictionary' | 'wikipedia' | 'translation';

interface DictSense {
  pos: string;
  definitions: string[];
}

const TARGET_LANGUAGES: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'ru', label: 'Русский' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh', label: '中文' },
  { code: 'ar', label: 'العربية' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'pl', label: 'Polski' },
  { code: 'sv', label: 'Svenska' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'uk', label: 'Українська' },
];

/** Parse Google Translate's dt=bd bilingual-dictionary payload into senses. */
function parseGoogleBd(data: unknown): DictSense[] {
  const bd = (data as { 1?: unknown })?.[1];
  if (!Array.isArray(bd)) return [];
  const out: DictSense[] = [];
  for (const entry of bd) {
    if (!Array.isArray(entry)) continue;
    const pos = typeof entry[0] === 'string' ? entry[0] : '';
    const lines: string[] = [];
    const translations = Array.isArray(entry[1]) ? entry[1].filter((x): x is string => typeof x === 'string') : [];
    if (translations.length) lines.push(translations.join(', '));
    const groups = Array.isArray(entry[2]) ? entry[2] : [];
    for (const g of groups) {
      if (!Array.isArray(g) || typeof g[0] !== 'string') continue;
      const syns = Array.isArray(g[1]) ? g[1].filter((x): x is string => typeof x === 'string') : [];
      lines.push(syns.length ? `${g[0]} — ${syns.join(', ')}` : g[0]);
    }
    if (lines.length) out.push({ pos, definitions: lines.slice(0, 7) });
  }
  return out;
}

/** Parse Google Translate's dt=t payload (segment list) into plain text. */
function parseGoogleTranslation(data: unknown): string {
  const segments = (data as { 0?: unknown })?.[0];
  if (!Array.isArray(segments)) return '';
  return segments
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('')
    .trim();
}

function stripHtml(html: string): string {
  const div = document.createElement('div');
  div.innerHTML = html;
  return (div.textContent || '').replace(/\s+/g, ' ').trim();
}

function firstWordOf(text: string): string {
  const token = text.trim().split(/\s+/)[0] ?? '';
  return token.replace(/^[^A-Za-zÀ-ÿ']+|[^A-Za-zÀ-ÿ']+$/g, '');
}

/**
 * Dictionary / Wikipedia / Translation lookup card for a text selection,
 * styled after the reference reader: tab header with back chevron, source
 * attribution footer, and an "Open in browser" action into Penguin's
 * internal browser.
 */
export function LookupPanel({
  text,
  initialTab = 'dictionary',
  onBack,
  onOpenInBrowser,
}: {
  text: string;
  initialTab?: LookupTab;
  onBack: () => void;
  onOpenInBrowser: (url: string) => void;
}) {
  const [tab, setTab] = useState<LookupTab>(initialTab);
  const word = firstWordOf(text);
  const wikiTitle = text.trim().replace(/\s+/g, ' ').slice(0, 80);

  const [dict, setDict] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ok'; senses: DictSense[]; source: string }
  >({ status: 'loading' });
  const [wiki, setWiki] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ok'; title: string; extract: string; url: string }
  >({ status: 'loading' });
  const [target, setTarget] = useState<string>(() => {
    const ui = (navigator.language || 'en').slice(0, 2).toLowerCase();
    return ui !== 'en' && TARGET_LANGUAGES.some((l) => l.code === ui) ? ui : 'es';
  });
  const [translation, setTranslation] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ok'; text: string }
  >({ status: 'loading' });
  const wikiStartedRef = useRef(false);
  const transKeyRef = useRef('');

  // Dictionary: Google Translate's bilingual dictionary (dt=bd) first,
  // then dictionaryapi.dev, then Wiktionary. All are CORS-enabled APIs.
  useEffect(() => {
    let cancelled = false;
    if (!word) {
      setDict({ status: 'error', message: 'No word to look up.' });
      return;
    }
    setDict({ status: 'loading' });
    const uiLang = (navigator.language || 'en').slice(0, 2).toLowerCase();
    const googleTl = uiLang !== 'en' && TARGET_LANGUAGES.some((l) => l.code === uiLang) ? uiLang : 'en';
    (async () => {
      // 1) Google Translate bilingual dictionary.
      try {
        const res = await fetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(googleTl)}&dt=t&dt=bd&q=${encodeURIComponent(word)}`,
        );
        if (res.ok) {
          const data = await res.json() as unknown;
          if (cancelled) return;
          const senses = parseGoogleBd(data);
          if (senses.length) {
            setDict({ status: 'ok', senses, source: 'Google Translate' });
            return;
          }
        }
      } catch { /* fall through */ }
      if (cancelled) return;

      const lower = word.toLowerCase();
      const singulars = [
        lower.endsWith('ies') && lower.length > 3 ? `${lower.slice(0, -3)}y` : null,
        lower.endsWith('es') && lower.length > 3 ? lower.slice(0, -2) : null,
        lower.endsWith('s') && lower.length > 2 ? lower.slice(0, -1) : null,
      ].filter(Boolean) as string[];
      const candidates = [...new Set([
        word,
        lower,
        word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
        ...singulars,
      ])];

      // 2) dictionaryapi.dev (English definitions).
      for (const candidate of candidates) {
        try {
          const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(candidate)}`);
          if (!res.ok) continue;
          const data = (await res.json()) as Array<{
            meanings?: Array<{ partOfSpeech?: string; definitions?: Array<{ definition?: string }> }>;
          }>;
          if (cancelled) return;
          const senses: DictSense[] = (Array.isArray(data) ? data : [])
            .flatMap((entry) => entry.meanings ?? [])
            .map((m) => ({
              pos: m.partOfSpeech || '',
              definitions: (m.definitions ?? []).map((d) => d.definition || '').filter(Boolean).slice(0, 6),
            }))
            .filter((s) => s.definitions.length > 0);
          if (senses.length) {
            setDict({ status: 'ok', senses, source: 'dictionaryapi.dev' });
            return;
          }
        } catch { /* try next candidate */ }
      }
      if (cancelled) return;

      // 3) Wiktionary (case-sensitive titles — hence the candidate list).
      for (const candidate of candidates) {
        try {
          const res = await fetch(
            `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(candidate)}`,
            { headers: { Accept: 'application/json' } },
          );
          if (!res.ok) continue;
          const data = (await res.json()) as Array<{
            partOfSpeech?: string;
            definitions?: Array<{ definition?: string }>;
          }>;
          if (cancelled) return;
          const senses: DictSense[] = (Array.isArray(data) ? data : [])
            .map((entry) => ({
              pos: entry.partOfSpeech || '',
              definitions: (entry.definitions ?? [])
                .map((d) => stripHtml(d.definition || ''))
                .filter(Boolean)
                .slice(0, 6),
            }))
            .filter((s) => s.definitions.length > 0);
          if (senses.length) {
            setDict({ status: 'ok', senses, source: 'Wiktionary' });
            return;
          }
        } catch { /* try next candidate */ }
      }
      if (!cancelled) setDict({ status: 'error', message: `No definition found for “${word}”.` });
    })();
    return () => { cancelled = true; };
  }, [word]);

  // Wikipedia summary (REST page/summary, CORS-enabled), loaded lazily.
  useEffect(() => {
    if (tab !== 'wikipedia' || wikiStartedRef.current) return;
    wikiStartedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`,
          { headers: { Accept: 'application/json' } },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          title?: string;
          extract?: string;
          content_urls?: { desktop?: { page?: string } };
        };
        if (cancelled) return;
        const url = data.content_urls?.desktop?.page
          || `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle.replace(/ /g, '_'))}`;
        if (!data.extract) throw new Error('empty');
        setWiki({ status: 'ok', title: data.title || wikiTitle, extract: data.extract, url });
      } catch {
        if (!cancelled) setWiki({ status: 'error', message: `No Wikipedia article found for “${wikiTitle}”.` });
      }
    })();
    return () => { cancelled = true; };
  }, [tab, wikiTitle]);

  // Translation (MyMemory, CORS-enabled), refetched per target language.
  useEffect(() => {
    if (tab !== 'translation') return;
    const key = `${target}:${text}`;
    if (transKeyRef.current === key) return;
    transKeyRef.current = key;
    let cancelled = false;
    const trimmed = text.trim();
    if (trimmed.length > 500) {
      setTranslation({ status: 'error', message: 'Selection is too long for instant translation — open it in Google Translate.' });
      return;
    }
    setTranslation({ status: 'loading' });
    (async () => {
      // Google Translate first, MyMemory as fallback.
      try {
        const gRes = await fetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(trimmed)}`,
        );
        if (gRes.ok) {
          const gData = await gRes.json() as unknown;
          if (cancelled) return;
          const gText = parseGoogleTranslation(gData);
          if (gText) {
            setTranslation({ status: 'ok', text: gText });
            return;
          }
        }
      } catch { /* fall through to MyMemory */ }
      if (cancelled) return;
      try {
        const res = await fetch(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed)}&langpair=auto|${encodeURIComponent(target)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { responseData?: { translatedText?: string } };
        if (cancelled) return;
        const translated = data.responseData?.translatedText?.trim();
        if (!translated) throw new Error('empty');
        setTranslation({ status: 'ok', text: translated });
      } catch {
        if (!cancelled) setTranslation({ status: 'error', message: 'Instant translation unavailable — open it in Google Translate.' });
      }
    })();
    return () => { cancelled = true; };
  }, [tab, target, text]);

  const googleTranslateUrl = `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(target)}&text=${encodeURIComponent(text.trim().slice(0, 2000))}`;

  const tabBtn = (t: LookupTab, label: string) => (
    <button
      type="button"
      onClick={() => setTab(t)}
      aria-pressed={tab === t}
      className={`relative px-1 py-2 text-sm ${tab === t ? 'font-medium text-[#6cb2f5]' : 'text-neutral-400 hover:text-neutral-200'}`}
    >
      {label}
      {tab === t && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#6cb2f5]" />}
    </button>
  );

  const footer = (source: string, actionLabel: string, action: () => void) => (
    <div className="flex items-center border-t border-white/[0.08] px-4 py-2.5">
      <span className="text-xs text-neutral-400">{source}</span>
      <div className="flex-1" />
      <button type="button" onClick={action} className="flex items-center gap-1 text-[13px] text-[#6cb2f5] hover:underline">
        {actionLabel}<ExternalLink className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  const spinner = (
    <div className="flex items-center justify-center py-10">
      <Loader2 className="h-6 w-6 animate-spin text-neutral-400" />
    </div>
  );

  return (
    <div className="flex max-h-[440px] w-[380px] max-w-[92vw] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#2b2b2e] text-neutral-100 shadow-2xl">
      <div className="flex items-center gap-2 border-b border-white/[0.08] px-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded p-1 text-neutral-300 hover:bg-white/10"
          aria-label="Back to selection options"
        ><ChevronLeft className="h-5 w-5" /></button>
        {tabBtn('dictionary', 'Dictionary')}
        {tabBtn('wikipedia', 'Wikipedia')}
        {tabBtn('translation', 'Translation')}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'dictionary' && (
          <>
            <div className="px-4 py-3">
              <h3 className="text-2xl font-semibold">{word || text.trim().slice(0, 40)}</h3>
              {dict.status === 'loading' && spinner}
              {dict.status === 'error' && <p className="py-6 text-sm text-neutral-400">{dict.message}</p>}
              {dict.status === 'ok' && dict.senses.map((sense, i) => (
                <div key={i} className="mt-3">
                  {sense.pos && (
                    <p className="text-sm italic text-neutral-400">{sense.pos.charAt(0).toUpperCase() + sense.pos.slice(1)}</p>
                  )}
                  <ol className="mt-1 list-decimal space-y-1 pl-5 text-[15px] leading-snug text-neutral-100">
                    {sense.definitions.map((def, j) => <li key={j}>{def}</li>)}
                  </ol>
                </div>
              ))}
            </div>
            {footer(dict.status === 'ok' ? dict.source : 'Google Translate', 'Open in browser', () =>
              onOpenInBrowser(`https://www.google.com/search?q=${encodeURIComponent(`define ${word}`)}`))}
          </>
        )}

        {tab === 'wikipedia' && (
          <>
            <div className="px-4 py-3">
              <h3 className="text-xl font-semibold leading-snug">{wiki.status === 'ok' ? wiki.title : wikiTitle}</h3>
              {wiki.status === 'loading' && spinner}
              {wiki.status === 'error' && <p className="py-6 text-sm text-neutral-400">{wiki.message}</p>}
              {wiki.status === 'ok' && (
                <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-neutral-200">{wiki.extract}</p>
              )}
            </div>
            {footer('Wikipedia', 'Open in browser', () =>
              onOpenInBrowser(wiki.status === 'ok' ? wiki.url : `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle.replace(/ /g, '_'))}`))}
          </>
        )}

        {tab === 'translation' && (
          <>
            <div className="px-4 py-3">
              <p className="line-clamp-4 text-xl font-semibold leading-snug">{text.trim()}</p>
              {translation.status === 'loading' && spinner}
              {translation.status === 'error' && <p className="py-4 text-sm text-neutral-400">{translation.message}</p>}
              {translation.status === 'ok' && (
                <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-neutral-100">{translation.text}</p>
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-white/[0.08] px-4 py-2.5">
              <label htmlFor="lookup-target-language" className="text-[13px] text-neutral-400">Target language:</label>
              <select
                id="lookup-target-language"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="rounded-lg bg-white/10 px-2 py-1.5 text-[13px] text-neutral-100 outline-none focus:ring-1 focus:ring-accent"
              >
                {TARGET_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="bg-[#23252b]">{l.label}</option>
                ))}
              </select>
              <div className="flex-1" />
              <button type="button" onClick={() => onOpenInBrowser(googleTranslateUrl)} className="flex items-center gap-1 text-[13px] text-[#6cb2f5] hover:underline">
                Google Translate<ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
