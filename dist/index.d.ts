import type { ForwardRefExoticComponent, RefAttributes } from 'react';

export type DocumentSource = Uint8Array | ArrayBuffer | 'blank';
export type MeasurementUnit = 'inch' | 'cm';

export interface DocxEditorRef {
  load: (document: DocumentSource) => Promise<void>;
  save: () => Promise<ArrayBuffer | null>;
  getDocumentHandle: () => unknown;
  getEditor: () => unknown;
  focus: () => void;
  exec: (command: string, options?: unknown) => unknown;
  snapshot: (options?: unknown) => unknown;
}

export interface DocxEditorProps {
  document?: DocumentSource;
  i18n?: Record<string, unknown>;
  locale?: string;
  measurementUnit?: MeasurementUnit;
  colorMode?: 'light' | 'dark' | 'system';
  mode?: 'edit' | 'view' | 'suggesting';
  title?: string;
  onTitleChange?: (title: string) => void;
  onSave?: () => void;
  onChange?: (change: unknown) => void;
  menu?: boolean | Record<string, unknown>;
  chrome?: boolean;
  rulers?: boolean;
  outline?: boolean;
  className?: string;
}

export declare const DocxEditor: ForwardRefExoticComponent<DocxEditorProps & RefAttributes<DocxEditorRef>>;
export declare const ru: Record<string, unknown>;
export declare const ruMerged: Record<string, unknown>;
export declare const en: Record<string, unknown>;
export declare function createT(strings: Record<string, unknown>, lang?: string): (key: string, vars?: Record<string, string | number>) => string;
export declare function deepMerge(base: Record<string, unknown>, override?: Record<string, unknown>): Record<string, unknown>;
export declare function blankDocumentBytes(options?: Record<string, unknown>): Uint8Array;
export declare function defaultMeasurementUnit(locale?: string): MeasurementUnit;
export declare function availableFontFamilies(configuration: unknown, documentFonts: readonly string[]): string[];
