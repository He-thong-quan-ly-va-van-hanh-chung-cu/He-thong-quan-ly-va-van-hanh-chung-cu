// =========================================================================
// RAG WAVE 1/4 — SAFE PDF TEXT EXTRACTOR (unpdf / Mozilla pdf.js bundle)
//   - Validates %PDF- magic bytes
//   - Enforces max bytes (10 MB), max pages (100), and extraction timeout (15s)
//   - Extracts page-ordered UTF-8 NFC Vietnamese text (no OCR in Wave 1)
//   - Classifies encrypted/malformed PDFs and flags low-text scans as NEEDS_MANUAL_REVIEW
// =========================================================================

import crypto from 'crypto';
import {
  MAX_EXTRACTED_TEXT_LENGTH,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  MIN_CHARS_PER_PAGE_TEXT,
  PDF_EXTRACT_TIMEOUT_MS,
  PdfExtractionResult,
  PdfPageText,
} from './ingestion.types';
import { normalizeUtf8Nfc } from './markdown.parser';

export interface PdfExtractOptions {
  maxBytes?: number;
  maxPages?: number;
  timeoutMs?: number;
  minCharsPerPage?: number;
}

const PDF_MAGIC_HEADER = Buffer.from('%PDF-', 'ascii');

interface UnpdfModuleLike {
  getDocumentProxy: (
    data: Uint8Array,
    options?: Record<string, unknown>
  ) => Promise<{
    numPages: number;
    getPage: (pageNumber: number) => Promise<{
      getTextContent: (params?: Record<string, unknown>) => Promise<{
        items: Array<{ str?: string; hasEOL?: boolean }>;
      }>;
      cleanup?: () => void;
    }>;
    destroy?: () => Promise<void> | void;
  }>;
}

// Dynamic ESM import safe under CommonJS tsconfig ("module": "CommonJS")
const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<UnpdfModuleLike>;

function hasPdfMagicBytes(buffer: Buffer): boolean {
  if (buffer.length < PDF_MAGIC_HEADER.length) return false;
  return buffer.subarray(0, PDF_MAGIC_HEADER.length).equals(PDF_MAGIC_HEADER);
}

function classifyPdfError(err: unknown): {
  errorCode: NonNullable<PdfExtractionResult['errorCode']>;
  errorMessage: string;
} {
  const name = String((err as any)?.name || '');
  const message = String((err as any)?.message || err || '').toLowerCase();

  if (name === 'PasswordException' || message.includes('password') || message.includes('encrypted')) {
    return {
      errorCode: 'ENCRYPTED_PDF',
      errorMessage: 'Tệp PDF được mã hóa hoặc yêu cầu mật khẩu; không thể trích xuất tự động.',
    };
  }
  if (
    name === 'InvalidPDFException' ||
    name === 'FormatError' ||
    message.includes('invalid pdf') ||
    message.includes('bad xref') ||
    message.includes('malformed') ||
    message.includes('no pdf header')
  ) {
    return {
      errorCode: 'MALFORMED_PDF',
      errorMessage: 'Cấu trúc tệp PDF không hợp lệ hoặc bị hỏng.',
    };
  }
  if (message.includes('extraction_timeout')) {
    return {
      errorCode: 'EXTRACTION_TIMEOUT',
      errorMessage: 'Quá thời gian cho phép khi trích xuất nội dung PDF.',
    };
  }
  return {
    errorCode: 'EXTRACTION_ERROR',
    errorMessage: 'Không thể trích xuất văn bản từ tệp PDF.',
  };
}

function assemblePageText(items: Array<{ str?: string; hasEOL?: boolean }>): string {
  const parts: string[] = [];
  for (const item of items) {
    if (typeof item.str === 'string') {
      parts.push(item.str);
      parts.push(item.hasEOL ? '\n' : ' ');
    }
  }
  const joined = parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ');
  return normalizeUtf8Nfc(joined);
}

export async function extractPdfTextSafe(
  input: Buffer | Uint8Array,
  options: PdfExtractOptions = {}
): Promise<PdfExtractionResult> {
  const maxBytes = options.maxBytes ?? MAX_PDF_BYTES;
  const maxPages = options.maxPages ?? MAX_PDF_PAGES;
  const timeoutMs = options.timeoutMs ?? PDF_EXTRACT_TIMEOUT_MS;
  const minCharsPerPage = options.minCharsPerPage ?? MIN_CHARS_PER_PAGE_TEXT;

  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);

  if (buffer.byteLength > maxBytes) {
    return {
      status: 'FAILED',
      pageCount: 0,
      pages: [],
      extractedText: null,
      contentSha256: null,
      errorCode: 'PDF_TOO_LARGE',
      errorMessage: `Tệp PDF vượt quá giới hạn ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }

  if (!hasPdfMagicBytes(buffer)) {
    return {
      status: 'FAILED',
      pageCount: 0,
      pages: [],
      extractedText: null,
      contentSha256: null,
      errorCode: 'INVALID_MAGIC_BYTES',
      errorMessage: 'Tệp không phải định dạng PDF hợp lệ (thiếu chữ ký %PDF-).',
    };
  }

  let pdfDoc: Awaited<ReturnType<UnpdfModuleLike['getDocumentProxy']>> | null = null;
  let timer: NodeJS.Timeout | undefined;
  let timedOut = false;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error('EXTRACTION_TIMEOUT'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  try {
    const workPromise = (async (): Promise<PdfExtractionResult> => {
      const unpdf = await dynamicImport('unpdf');
      const copy = new Uint8Array(buffer);
      pdfDoc = await unpdf.getDocumentProxy(copy, {
        useSystemFonts: true,
        isEvalSupported: false,
      });

      const pageCount = Number(pdfDoc.numPages || 0);
      if (pageCount <= 0) {
        return {
          status: 'FAILED',
          pageCount: 0,
          pages: [],
          extractedText: null,
          contentSha256: null,
          errorCode: 'MALFORMED_PDF',
          errorMessage: 'Tệp PDF không có trang nội dung hợp lệ.',
        };
      }

      if (pageCount > maxPages) {
        return {
          status: 'FAILED',
          pageCount,
          pages: [],
          extractedText: null,
          contentSha256: null,
          errorCode: 'TOO_MANY_PAGES',
          errorMessage: `Tệp PDF có ${pageCount} trang, vượt quá giới hạn ${maxPages} trang.`,
        };
      }

      const pages: PdfPageText[] = [];
      let totalChars = 0;

      for (let p = 1; p <= pageCount; p++) {
        if (timedOut) {
          throw new Error('EXTRACTION_TIMEOUT');
        }
        const page = await pdfDoc.getPage(p);
        try {
          const content = await page.getTextContent({ disableCombineTextItems: false });
          const text = assemblePageText(content.items || []);
          const nonWsLen = text.replace(/\s+/g, '').length;
          totalChars += nonWsLen;
          pages.push({ pageNumber: p, text, charCount: nonWsLen });
        } finally {
          if (typeof page.cleanup === 'function') {
            page.cleanup();
          }
        }
      }

      const avgCharsPerPage = totalChars / pageCount;
      if (totalChars === 0 || avgCharsPerPage < minCharsPerPage) {
        return {
          status: 'NEEDS_MANUAL_REVIEW',
          pageCount,
          pages,
          extractedText: null,
          contentSha256: null,
          errorCode: 'SCANNED_OR_LOW_TEXT',
          errorMessage:
            'Tệp PDF có rất ít văn bản (có thể là bản scan/ảnh). Cần rà soát thủ công trước khi phát hành.',
        };
      }

      const combined = pages
        .map((pg) => `<!-- page:${pg.pageNumber} -->\n${pg.text}`)
        .join('\n\n')
        .normalize('NFC')
        .trim();

      if (combined.length > MAX_EXTRACTED_TEXT_LENGTH) {
        return {
          status: 'FAILED',
          pageCount,
          pages: [],
          extractedText: null,
          contentSha256: null,
          errorCode: 'PDF_TOO_LARGE',
          errorMessage: `Nội dung trích xuất vượt quá giới hạn ${MAX_EXTRACTED_TEXT_LENGTH} ký tự.`,
        };
      }

      const contentSha256 = crypto
        .createHash('sha256')
        .update(combined, 'utf8')
        .digest('hex');

      return {
        status: 'EXTRACTED',
        pageCount,
        pages,
        extractedText: combined,
        contentSha256,
      };
    })();

    return await Promise.race([workPromise, timeoutPromise]);
  } catch (err) {
    const classified = classifyPdfError(err);
    return {
      status: 'FAILED',
      pageCount: 0,
      pages: [],
      extractedText: null,
      contentSha256: null,
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (pdfDoc && typeof (pdfDoc as any).destroy === 'function') {
      try {
        await (pdfDoc as any).destroy();
      } catch {
        // Ignore cleanup errors on already-closed document proxy
      }
    }
  }
}
