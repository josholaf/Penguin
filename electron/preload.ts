import { contextBridge, ipcRenderer } from 'electron';

const api = {
  getState: () => ipcRenderer.invoke('library:getState'),
  selectFolder: () => ipcRenderer.invoke('library:selectFolder'),
  rescan: () => ipcRenderer.invoke('library:rescan'),
  removeLibrary: (path: string) => ipcRenderer.invoke('library:remove', path),
  revealFolder: (path: string) => ipcRenderer.invoke('library:revealFolder', path),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  restoreExcluded: () => ipcRenderer.invoke('library:restoreExcluded'),
  updateMetadata: (id: string, meta: unknown, thumbnail: string | null, error: string | null) =>
    ipcRenderer.invoke('docs:updateMetadata', id, meta, thumbnail, error),
  setProgress: (id: string, page: number, progress: number) =>
    ipcRenderer.invoke('docs:setProgress', id, page, progress),
  touchOpened: (id: string) => ipcRenderer.invoke('docs:touchOpened', id),
  setFavorite: (id: string, favorite: boolean) => ipcRenderer.invoke('docs:setFavorite', id, favorite),
  renameFile: (id: string, newFilename: string) => ipcRenderer.invoke('docs:renameFile', id, newFilename),
  removeFromLibrary: (id: string) => ipcRenderer.invoke('docs:removeFromLibrary', id),
  deleteFile: (id: string) => ipcRenderer.invoke('docs:deleteFile', id),
  reveal: (id: string) => ipcRenderer.invoke('docs:reveal', id),
  exportCopy: (id: string) => ipcRenderer.invoke('docs:exportCopy', id),
  createCollection: (name: string, color: string, icon?: string) => ipcRenderer.invoke('collections:create', name, color, icon),
  renameCollection: (id: number, name: string, color: string, icon?: string) => ipcRenderer.invoke('collections:rename', id, name, color, icon),
  deleteCollection: (id: number) => ipcRenderer.invoke('collections:delete', id),
  setCollectionMembership: (documentId: string, collectionId: number, assigned: boolean) =>
    ipcRenderer.invoke('collections:setMembership', documentId, collectionId, assigned),
  listBookmarks: (documentId: string) => ipcRenderer.invoke('bookmarks:list', documentId),
  addBookmark: (documentId: string, page: number, label: string, cfi?: string | null) =>
    ipcRenderer.invoke('bookmarks:add', documentId, page, label, cfi ?? null),
  deleteBookmark: (id: number) => ipcRenderer.invoke('bookmarks:delete', id),
  listAnnotations: (documentId: string) => ipcRenderer.invoke('annotations:list', documentId),
  addAnnotation: (input: unknown) => ipcRenderer.invoke('annotations:add', input),
  updateAnnotationNote: (id: number, note: string) => ipcRenderer.invoke('annotations:updateNote', id, note),
  deleteAnnotation: (id: number) => ipcRenderer.invoke('annotations:delete', id),
  getNativeAnnotations: (documentId: string) => ipcRenderer.invoke('annotations:getNative', documentId),
  saveNativeAnnotations: (documentId: string, editors: string[]) => ipcRenderer.invoke('annotations:saveNative', documentId, editors),
  updateSettings: (settings: unknown) => ipcRenderer.invoke('settings:update', settings),
  listTtsVoices: () => ipcRenderer.invoke('tts:listVoices'),
  synthesizeSpeech: (text: string, voiceId: string) => ipcRenderer.invoke('tts:synthesize', text, voiceId),
  downloadTtsVoice: (voiceId: string) => ipcRenderer.invoke('tts:downloadVoice', voiceId),
  deleteTtsVoice: (voiceId: string) => ipcRenderer.invoke('tts:deleteVoice', voiceId),
  onTtsDownloadProgress: (cb: (info: any) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, info: any) => cb(info);
    ipcRenderer.on('tts:download-progress', listener);
    return () => ipcRenderer.removeListener('tts:download-progress', listener);
  },
  onLibraryChanged: (cb: (state: any) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: any) => cb(state);
    ipcRenderer.on('library:changed', listener);
    return () => ipcRenderer.removeListener('library:changed', listener);
  },
  listDownloads: () => ipcRenderer.invoke('downloads:list'),
  cancelDownload: (id: string) => ipcRenderer.invoke('downloads:cancel', id),
  revealDownload: (id: string) => ipcRenderer.invoke('downloads:reveal', id),
  openDownload: (id: string) => ipcRenderer.invoke('downloads:open', id),
  clearFinishedDownloads: () => ipcRenderer.invoke('downloads:clearFinished'),
  onDownloadsChanged: (cb: (downloads: any) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, downloads: any) => cb(downloads);
    ipcRenderer.on('downloads:changed', listener);
    return () => ipcRenderer.removeListener('downloads:changed', listener);
  },
  platform: process.platform,
  isElectron: true,
};

contextBridge.exposeInMainWorld('api', api);
