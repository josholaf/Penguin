export interface PdfDocumentRecord {
  id: string;
  libraryId: number;
  path: string;
  filename: string;
  /** Lowercase extension without dot: 'pdf' | 'epub' | 'mobi' | 'azw3' | 'docx' | 'doc' | 'pptx' | 'txt' | 'html' | 'fb2' */
  format: string;
  title: string | null;
  author: string | null;
  subject: string | null;
  pages: number | null;
  fileSize: number;
  mtimeMs: number;
  creationDate: string | null;
  addedAt: number;
  lastOpenedAt: number | null;
  lastPage: number;
  progress: number; // 0..1
  favorite: boolean;
  removed: boolean;
  missing: boolean;
  thumbnail: string | null; // data URL (jpeg)
  metadataExtracted: boolean;
  error: string | null;
  collectionIds: number[];
}

export interface Collection {
  id: number;
  name: string;
  color: string;
  /** Lucide icon key chosen by the user (see COLLECTION_ICONS in the renderer). */
  icon: string;
  createdAt: number;
  documentCount: number;
}

export interface Bookmark {
  id: number;
  documentId: string;
  page: number;
  label: string;
  /** foliate CFI anchor for ebook bookmarks (null for PDF page bookmarks). */
  cfi: string | null;
  createdAt: number;
}

export type AnnotationType = 'highlight' | 'underline' | 'note';

export interface AnnotationRect {
  x: number; // fraction of page width 0..1
  y: number;
  w: number;
  h: number;
}

export interface Annotation {
  id: number;
  documentId: string;
  page: number;
  type: AnnotationType;
  text: string;
  color: string;
  rects: AnnotationRect[];
  /** foliate CFI range anchor for ebook annotations (null for PDF annotations). */
  cfi: string | null;
  note: string;
  createdAt: number;
}

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentColor = 'red' | 'blue' | 'green' | 'violet';
export type ReaderLayout = 'single' | 'continuous' | 'two-page';
export type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

export interface TtsVoiceInfo {
  id: string;
  name: string;
  language: string;
  quality: string;
  sizeLabel: string;
  installed: boolean;
  bundled: boolean;
}

export type TtsEngine = 'piper' | 'system';

/** Web search engine used for selected-text search from books. */
export type SearchEngineId = 'google' | 'duckduckgo' | 'bing' | 'brave';

/** Where selected-text web searches open. */
export type SearchOpenTarget = 'internal' | 'external';

export interface AppSettings {
  theme: ThemeMode;
  accent: AccentColor;
  ttsEngine: TtsEngine;
  ttsPiperVoice: string;
  defaultLayout: ReaderLayout;
  defaultZoomMode: ZoomMode;
  defaultZoomScale: number; // used when zoomMode = custom, 1 = 100%
  showThumbnails: boolean;
  /** Folder Discover downloads save into ('' = first library folder). */
  currentLibraryPath: string;
  /** Default engine for selected-text web search. */
  searchEngine: SearchEngineId;
  /** Open selected-text searches in Penguin's internal browser or the system browser. */
  searchOpenTarget: SearchOpenTarget;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  accent: 'red',
  ttsEngine: 'piper',
  ttsPiperVoice: 'en_US-lessac-medium',
  defaultLayout: 'continuous',
  defaultZoomMode: 'fit-width',
  defaultZoomScale: 1,
  showThumbnails: true,
  currentLibraryPath: '',
  searchEngine: 'google',
  searchOpenTarget: 'internal',
};

/** One Discover download tracked by the main process. */
export interface DownloadRecord {
  id: string;
  filename: string;
  path: string;
  url: string;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  receivedBytes: number;
  totalBytes: number;
  startedAt: number;
}

export interface LibraryState {
  libraries: string[];
  documents: PdfDocumentRecord[];
  collections: Collection[];
  settings: AppSettings;
  excludedCount: number;
  stats: { documentCount: number; totalSize: number; readingCount: number; completedCount: number };
}

export interface ExtractedMetadata {
  title: string | null;
  author: string | null;
  subject: string | null;
  pages: number | null;
  creationDate: string | null;
}

export interface PdfApi {
  getState: () => Promise<LibraryState>;
  selectFolder: () => Promise<LibraryState | null>;
  rescan: () => Promise<LibraryState>;
  removeLibrary: (path: string) => Promise<LibraryState>;
  revealFolder: (path: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  /** Tauri-only Discover browser controls (Electron embeds a <webview> instead). */
  discoverShow?: (rect: { x: number; y: number; width: number; height: number }) => Promise<void>;
  discoverHide?: () => Promise<void>;
  discoverNavigate?: (url: string) => Promise<void>;
  discoverBack?: () => Promise<void>;
  discoverForward?: () => Promise<void>;
  discoverReload?: () => Promise<void>;
  onDiscoverState?: (cb: (e: { url: string; loading: boolean }) => void) => () => void;
  updateMetadata: (id: string, meta: ExtractedMetadata, thumbnail: string | null, error: string | null) => Promise<void>;
  setProgress: (id: string, page: number, progress: number) => Promise<void>;
  touchOpened: (id: string) => Promise<PdfDocumentRecord | null>;
  setFavorite: (id: string, favorite: boolean) => Promise<void>;
  renameFile: (id: string, newFilename: string) => Promise<LibraryState>;
  removeFromLibrary: (id: string) => Promise<LibraryState>;
  deleteFile: (id: string) => Promise<LibraryState>;
  reveal: (id: string) => Promise<void>;
  exportCopy: (id: string) => Promise<boolean>;
  createCollection: (name: string, color: string, icon?: string) => Promise<Collection>;
  renameCollection: (id: number, name: string, color: string, icon?: string) => Promise<void>;
  deleteCollection: (id: number) => Promise<LibraryState>;
  setCollectionMembership: (documentId: string, collectionId: number, assigned: boolean) => Promise<void>;
  listBookmarks: (documentId: string) => Promise<Bookmark[]>;
  addBookmark: (documentId: string, page: number, label: string, cfi?: string | null) => Promise<Bookmark>;
  deleteBookmark: (id: number) => Promise<void>;
  listAnnotations: (documentId: string) => Promise<Annotation[]>;
  addAnnotation: (input: {
    documentId: string; page: number; type: AnnotationType; text: string; color: string;
    rects: AnnotationRect[]; note: string; cfi?: string | null;
  }) => Promise<Annotation>;
  updateAnnotationNote: (id: number, note: string) => Promise<void>;
  deleteAnnotation: (id: number) => Promise<void>;
  /** Serialized Mozilla editor annotations (JSON strings) for a document. */
  getNativeAnnotations: (documentId: string) => Promise<string[]>;
  saveNativeAnnotations: (documentId: string, editors: string[]) => Promise<void>;
  updateSettings: (settings: Partial<AppSettings>) => Promise<AppSettings>;
  listTtsVoices: () => Promise<TtsVoiceInfo[]>;
  synthesizeSpeech: (text: string, voiceId: string) => Promise<string>;
  downloadTtsVoice: (voiceId: string) => Promise<TtsVoiceInfo[]>;
  deleteTtsVoice: (voiceId: string) => Promise<TtsVoiceInfo[]>;
  onTtsDownloadProgress: (cb: (info: { voiceId: string; received: number; total: number }) => void) => () => void;
  restoreExcluded: () => Promise<LibraryState>;
  onLibraryChanged: (cb: (state: LibraryState) => void) => () => void;
  listDownloads: () => Promise<DownloadRecord[]>;
  cancelDownload: (id: string) => Promise<void>;
  revealDownload: (id: string) => Promise<void>;
  openDownload: (id: string) => Promise<void>;
  clearFinishedDownloads: () => Promise<DownloadRecord[]>;
  onDownloadsChanged: (cb: (downloads: DownloadRecord[]) => void) => () => void;
  platform: string;
  isElectron: boolean;
}

declare global {
  interface Window {
    api?: PdfApi;
  }
}
