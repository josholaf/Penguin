import { create } from 'zustand';
import type { AppSettings, Collection, DownloadRecord, LibraryState, PdfDocumentRecord } from '@shared/types';
import { DEFAULT_SETTINGS } from '@shared/types';
import { extractMetadataAndThumbnail, pdfUrlForPath } from './lib/pdf';

export type NavView =
  | 'all' | 'reading' | 'recent-added' | 'recent-opened' | 'completed' | 'favorites' | 'discover' | 'downloads'
  | `collection:${number}`;

export type SortKey = 'title' | 'author' | 'added' | 'opened' | 'pages' | 'size';
export type StatusFilter = 'all' | 'unread' | 'reading' | 'completed' | 'favorites';

interface LibraryStore {
  isElectron: boolean;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  libraries: string[];
  documents: PdfDocumentRecord[];
  collections: Collection[];
  settings: AppSettings;
  excludedCount: number;
  downloads: DownloadRecord[];
  stats: LibraryState['stats'];

  view: NavView;
  search: string;
  sort: SortKey;
  statusFilter: StatusFilter;
  displayMode: 'grid' | 'list';
  openDocumentId: string | null;

  setView: (v: NavView) => void;
  setSearch: (s: string) => void;
  setSort: (s: SortKey) => void;
  setStatusFilter: (s: StatusFilter) => void;
  setDisplayMode: (m: 'grid' | 'list') => void;
  openDocument: (id: string | null) => void;

  applyState: (s: LibraryState) => void;
  setDownloads: (downloads: DownloadRecord[]) => void;
  load: () => Promise<void>;
  selectFolder: () => Promise<void>;
  rescan: () => Promise<void>;
  removeLibrary: (path: string) => Promise<void>;
  restoreExcluded: () => Promise<void>;
  patchDocument: (id: string, patch: Partial<PdfDocumentRecord>) => void;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
}

let extractionRunning = false;

function emptyState(partial: Partial<LibraryState>): LibraryState {
  return {
    libraries: [], documents: [], collections: [], settings: DEFAULT_SETTINGS,
    excludedCount: 0,
    stats: { documentCount: 0, totalSize: 0, readingCount: 0, completedCount: 0 },
    ...partial,
  };
}

export const useLibraryStore = create<LibraryStore>((set, get) => ({
  isElectron: typeof window !== 'undefined' && !!window.api,
  loaded: false,
  loading: false,
  error: null,
  libraries: [],
  documents: [],
  collections: [],
  settings: DEFAULT_SETTINGS,
  excludedCount: 0,
  downloads: [],
  stats: { documentCount: 0, totalSize: 0, readingCount: 0, completedCount: 0 },

  view: 'all',
  search: '',
  sort: 'title',
  statusFilter: 'all',
  displayMode: 'grid',
  openDocumentId: null,

  setView: (view) => set({ view }),
  setSearch: (search) => set({ search }),
  setSort: (sort) => set({ sort }),
  setStatusFilter: (statusFilter) => set({ statusFilter }),
  setDisplayMode: (displayMode) => set({ displayMode }),
  openDocument: (openDocumentId) => set({ openDocumentId }),

  setDownloads: (downloads) => set({ downloads }),

  applyState: (s) => {
    set({
      libraries: s.libraries, documents: s.documents, collections: s.collections,
      settings: s.settings, excludedCount: s.excludedCount, stats: s.stats,
      loaded: true, error: null,
    });
    void pumpExtraction(get, set);
  },

  load: async () => {
    const api = window.api;
    if (!api) {
      set({ loaded: true, error: 'This preview is running in a browser without the desktop bridge. Launch the Electron app to manage your library.' });
      return;
    }
    set({ loading: true });
    try {
      const state = await api.getState();
      get().applyState(state);
      api.onLibraryChanged((s) => get().applyState(s));
      void api.listDownloads().then((d) => set({ downloads: d })).catch(() => undefined);
      api.onDownloadsChanged((d) => set({ downloads: d }));
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Failed to load library.' });
    } finally {
      set({ loading: false, loaded: true });
    }
  },

  selectFolder: async () => {
    const api = window.api;
    if (!api) return;
    set({ loading: true, error: null });
    try {
      const state = await api.selectFolder();
      if (state) get().applyState(state);
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Could not open that folder.' });
    } finally {
      set({ loading: false });
    }
  },

  rescan: async () => {
    const api = window.api;
    if (!api) return;
    set({ loading: true, error: null });
    try {
      const state = await api.rescan();
      get().applyState(state);
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'Rescan failed.' });
    } finally {
      set({ loading: false });
    }
  },

  removeLibrary: async (path) => {
    const api = window.api;
    if (!api) return;
    const state = await api.removeLibrary(path);
    get().applyState(state);
  },

  restoreExcluded: async () => {
    const api = window.api;
    if (!api) return;
    const state = await api.restoreExcluded();
    get().applyState(state);
  },

  patchDocument: (id, patch) => set((s) => ({
    documents: s.documents.map((d) => (d.id === id ? { ...d, ...patch } : d)),
  })),

  updateSettings: async (patch) => {
    const api = window.api;
    if (!api) { set({ settings: { ...get().settings, ...patch } }); return; }
    const settings = await api.updateSettings(patch);
    set({ settings });
  },
}));

/** Background metadata + thumbnail extraction, two documents at a time. */
async function pumpExtraction(
  get: () => LibraryStore,
  set: (partial: Partial<LibraryStore>) => void,
): Promise<void> {
  if (extractionRunning) return;
  const api = window.api;
  if (!api) return;
  extractionRunning = true;
  try {
    // Retry previously failed extractions (e.g. transient fetch errors) once per launch.
    const pending = get().documents.filter((d) => !d.metadataExtracted || d.error != null);
    const queue = [...pending];
    const workers = Array.from({ length: 2 }, async () => {
      for (;;) {
        const doc = queue.shift();
        if (!doc) return;
        // The doc may have been removed/refreshed while queued.
        const current = get().documents.find((d) => d.id === doc.id);
        if (!current || (current.metadataExtracted && !current.error)) continue;
        try {
          const wantThumb = get().settings.showThumbnails;
          const url = pdfUrlForPath(current.path);
          let result;
          if ((current.format || 'pdf') === 'pdf') {
            result = await extractMetadataAndThumbnail(url, wantThumb);
          } else {
            const { isFoliateFormat } = await import('./lib/foliateBook');
            if (isFoliateFormat(current.format)) {
              const blob = await (await fetch(url)).blob();
              const file = new File([blob], current.filename, { type: blob.type });
              const { extractFoliateMetadata } = await import('./lib/foliateBook');
              const info = await extractFoliateMetadata(file);
              result = {
                meta: { title: info.title, author: info.author, subject: null, pages: null, creationDate: null },
                thumbnail: info.thumbnail,
              };
            } else {
              const buffer = await (await fetch(url)).arrayBuffer();
              const { extractNonPdfMetadata } = await import('./lib/formats');
              result = await extractNonPdfMetadata(buffer, current.format);
            }
          }
          const { meta, thumbnail } = result;
          await api.updateMetadata(current.id, meta, thumbnail, null);
          set({
            documents: get().documents.map((d) => (d.id === current.id ? {
              ...d, title: meta.title, author: meta.author, subject: meta.subject,
              pages: meta.pages, creationDate: meta.creationDate,
              thumbnail: thumbnail ?? d.thumbnail, metadataExtracted: true, error: null,
            } : d)),
          });
        } catch (e) {
          const message = e instanceof Error ? e.message : 'Could not read this PDF.';
          await api.updateMetadata(current.id, { title: null, author: null, subject: null, pages: null, creationDate: null }, null, message).catch(() => undefined);
          set({
            documents: get().documents.map((d) => (d.id === current.id ? { ...d, metadataExtracted: true, error: message } : d)),
          });
        }
      }
    });
    await Promise.all(workers);
  } finally {
    extractionRunning = false;
  }
}

export { emptyState };
