// =========================================================================
// RAG WAVE 1/4 — INGESTION FOUNDATION TYPES & GUARDRAILS
// No embeddings, no DocumentChunk, no vector store, no LLM calls.
// =========================================================================

export const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_PAGES = 100;
export const PDF_EXTRACT_TIMEOUT_MS = 15_000;
export const MIN_CHARS_PER_PAGE_TEXT = 25;
export const MAX_INGESTION_ERROR_LENGTH = 500;
export const MAX_EXTRACTED_TEXT_LENGTH = 200_000;

export type IngestionStatusValue =
  | 'NOT_PROCESSED'
  | 'EXTRACTED'
  | 'NEEDS_MANUAL_REVIEW'
  | 'FAILED';

export interface ParsedSection {
  sectionId: string;
  level: 1 | 2 | 3;
  heading: string;
  headingPath: string[];
  content: string;
  hasTable: boolean;
  startLine: number;
  endLine: number;
}

export interface MarkdownParseResult {
  normalizedText: string;
  contentSha256: string;
  sections: ParsedSection[];
  sectionCount: number;
  tableCount: number;
}

export interface PdfPageText {
  pageNumber: number;
  text: string;
  charCount: number;
}

export interface PdfExtractionResult {
  status: 'EXTRACTED' | 'NEEDS_MANUAL_REVIEW' | 'FAILED';
  pageCount: number;
  pages: PdfPageText[];
  extractedText: string | null;
  contentSha256: string | null;
  errorCode?:
    | 'INVALID_MAGIC_BYTES'
    | 'PDF_TOO_LARGE'
    | 'TOO_MANY_PAGES'
    | 'ENCRYPTED_PDF'
    | 'MALFORMED_PDF'
    | 'EXTRACTION_TIMEOUT'
    | 'SCANNED_OR_LOW_TEXT'
    | 'EXTRACTION_ERROR';
  errorMessage?: string;
}

export interface DocumentIngestionOutcome {
  status: IngestionStatusValue;
  extractedText: string | null;
  contentSha256: string | null;
  sections: ParsedSection[];
  pageCount?: number;
  errorCode?: string;
  errorMessage?: string | null;
}
