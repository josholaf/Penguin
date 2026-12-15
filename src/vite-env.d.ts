/// <reference types="vite/client" />

declare module '*.mjs?url' {
  const src: string;
  export default src;
}

declare module 'word-extractor' {
  interface ExtractedDocument {
    getBody(): string;
    getHeaders(): string[];
    getFooters(): string[];
    getComments(): string[];
    [key: string]: unknown;
  }
  export default class WordExtractor {
    extract(input: Uint8Array | ArrayBuffer): Promise<ExtractedDocument>;
  }
}

