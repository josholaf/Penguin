/// <reference types="vite/client" />

declare module '*.js' {
  const value: any;
  export default value;
  export const makeBook: (file: File | Blob | string) => Promise<any>;
  export class View extends HTMLElement {}
  export const EPUB: any;
  export const MOBI: any;
  export const isMOBI: any;
  export const makeFB2: any;
  export const TOCProgress: any;
  export const SectionProgress: any;
  export const Overlayer: any;
  export const textWalker: any;
  export const searchMatcher: any;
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

