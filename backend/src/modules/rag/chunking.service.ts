// =========================================================================
// RAG WAVE 2/4 — STRUCTURED DOCUMENT CHUNKING SERVICE
// Reuses H1–H3 markdown.parser.ts, preserves Markdown tables (splitting at
// row boundaries with repeated headers if oversized), tracks <!-- page:N -->
// markers, line numbers, deterministic SHA-256 hashes, and token caps.
// =========================================================================

import crypto from 'crypto';
import {
  normalizeUtf8Nfc,
  parseMarkdownDocument,
} from '../documents/ingestion/markdown.parser';
import {
  RAG_CHUNKING_VERSION,
  RAG_CHUNK_OVERLAP_TOKENS,
  RAG_MAX_CHUNK_TOKENS,
  RAG_MIN_CHUNK_CHARS,
} from './rag.config';

export interface ChunkOptions {
  maxTokens?: number;
  overlapTokens?: number;
  minChars?: number;
}

export interface DocumentChunkDraft {
  chunkIndex: number;
  sectionId: string;
  headingPath: string[];
  pageNumber: number | null;
  startLine: number;
  endLine: number;
  content: string;
  contentHash: string;
  tokenCount: number;
}

export interface DocumentChunkingResult {
  normalizedText: string;
  documentHash: string;
  chunks: DocumentChunkDraft[];
}

const PAGE_MARKER_REGEX = /^<!--\s*page:(\d+)\s*-->$/i;
const TABLE_SEPARATOR_REGEX = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/;

/**
 * Deterministic token estimate calibrated for mixed Vietnamese/English text.
 * Keeps chunks comfortably below the 512-token limit of multilingual-e5-small.
 */
export function estimateTokenCount(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const words = cleaned.split(/\s+/).filter(Boolean).length;
  const charEstimate = Math.ceil(cleaned.length / 3.2);
  return Math.max(1, Math.max(Math.ceil(words * 1.4), charEstimate));
}

export function computeContentSha256(text: string): string {
  return crypto.createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex');
}

export function computeDocumentChunkingHash(normalizedText: string): string {
  return crypto
    .createHash('sha256')
    .update(`${RAG_CHUNKING_VERSION}:${normalizedText.normalize('NFC')}`, 'utf8')
    .digest('hex');
}

function buildLinePageMap(normalizedLines: string[]): Array<number | null> {
  const map: Array<number | null> = new Array(normalizedLines.length + 1).fill(null);
  let activePage: number | null = null;
  for (let i = 0; i < normalizedLines.length; i++) {
    const match = PAGE_MARKER_REGEX.exec(normalizedLines[i].trim());
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed >= 1) {
        activePage = parsed;
      }
    }
    map[i + 1] = activePage;
  }
  return map;
}

interface ContentBlock {
  kind: 'table' | 'prose';
  lines: Array<{ text: string; lineNo: number; pageNumber: number | null }>;
}

function isTableStart(
  lines: Array<{ text: string; lineNo: number; pageNumber: number | null }>,
  index: number
): boolean {
  if (index + 1 >= lines.length) return false;
  return (
    lines[index].text.includes('|') &&
    TABLE_SEPARATOR_REGEX.test(lines[index + 1].text.trim())
  );
}

function splitSectionIntoBlocks(
  rawLines: Array<{ text: string; lineNo: number; pageNumber: number | null }>
): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let i = 0;
  let inFence = false;
  let proseBuf: Array<{ text: string; lineNo: number; pageNumber: number | null }> = [];

  const flushProse = () => {
    const meaningful = proseBuf.filter((l) => !PAGE_MARKER_REGEX.test(l.text.trim()));
    if (meaningful.some((l) => l.text.trim().length > 0)) {
      blocks.push({ kind: 'prose', lines: meaningful });
    }
    proseBuf = [];
  };

  while (i < rawLines.length) {
    const current = rawLines[i];
    const trimmed = current.text.trim();

    if (PAGE_MARKER_REGEX.test(trimmed)) {
      i++;
      continue;
    }

    if (/^```/.test(trimmed) || /^~~~/.test(trimmed)) {
      inFence = !inFence;
      proseBuf.push(current);
      i++;
      continue;
    }

    if (!inFence && isTableStart(rawLines, i)) {
      flushProse();
      const tableLines: Array<{ text: string; lineNo: number; pageNumber: number | null }> = [
        rawLines[i],
        rawLines[i + 1],
      ];
      i += 2;
      while (i < rawLines.length) {
        const nextTrim = rawLines[i].text.trim();
        if (PAGE_MARKER_REGEX.test(nextTrim)) {
          i++;
          continue;
        }
        if (!nextTrim || !nextTrim.includes('|')) {
          break;
        }
        tableLines.push(rawLines[i]);
        i++;
      }
      blocks.push({ kind: 'table', lines: tableLines });
      continue;
    }

    proseBuf.push(current);
    i++;
  }

  flushProse();
  return blocks;
}

function firstNonNullPage(
  lines: Array<{ pageNumber: number | null }>
): number | null {
  for (const l of lines) {
    if (typeof l.pageNumber === 'number' && l.pageNumber >= 1) {
      return l.pageNumber;
    }
  }
  return null;
}

function takeTailOverlap(text: string, overlapTokens: number): string {
  if (overlapTokens <= 0) return '';
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const approxWords = Math.max(1, Math.floor(overlapTokens / 1.4));
  if (words.length <= approxWords) {
    return words.join(' ');
  }
  return words.slice(words.length - approxWords).join(' ');
}

function splitLongTextByWords(text: string, maxTokens: number, overlapTokens: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const maxWords = Math.max(16, Math.floor(maxTokens / 1.45));
  const stepOverlap = Math.min(Math.max(0, Math.floor(overlapTokens / 1.45)), Math.floor(maxWords / 3));
  const pieces: string[] = [];
  let start = 0;

  while (start < words.length) {
    let end = Math.min(words.length, start + maxWords);
    let candidate = words.slice(start, end).join(' ');
    while (end > start + 8 && estimateTokenCount(candidate) > maxTokens) {
      end = Math.max(start + 8, end - Math.max(4, Math.floor((end - start) * 0.15)));
      candidate = words.slice(start, end).join(' ');
    }
    if (candidate.trim()) {
      pieces.push(candidate.trim());
    }
    if (end >= words.length) break;
    start = Math.max(start + 1, end - stepOverlap);
  }
  return pieces;
}

function splitProseIntoParagraphs(
  lines: Array<{ text: string; lineNo: number; pageNumber: number | null }>
): Array<{ text: string; startLine: number; endLine: number; pageNumber: number | null }> {
  const paras: Array<{ text: string; startLine: number; endLine: number; pageNumber: number | null }> = [];
  let buf: Array<{ text: string; lineNo: number; pageNumber: number | null }> = [];

  const flush = () => {
    while (buf.length > 0 && !buf[0].text.trim()) buf.shift();
    while (buf.length > 0 && !buf[buf.length - 1].text.trim()) buf.pop();
    if (buf.length === 0) return;
    const text = buf.map((l) => l.text).join('\n').trim();
    if (text) {
      paras.push({
        text,
        startLine: buf[0].lineNo,
        endLine: Math.max(buf[0].lineNo, buf[buf.length - 1].lineNo),
        pageNumber: firstNonNullPage(buf),
      });
    }
    buf = [];
  };

  for (const line of lines) {
    if (!line.text.trim()) {
      flush();
    } else {
      buf.push(line);
    }
  }
  flush();
  return paras;
}

export function chunkDocumentText(
  rawText: string,
  options?: ChunkOptions
): DocumentChunkingResult {
  const maxTokens = Math.max(80, Math.floor(options?.maxTokens ?? RAG_MAX_CHUNK_TOKENS));
  const overlapTokens = Math.max(
    0,
    Math.min(Math.floor(maxTokens * 0.35), Math.floor(options?.overlapTokens ?? RAG_CHUNK_OVERLAP_TOKENS))
  );
  const minChars = Math.max(1, Math.floor(options?.minChars ?? RAG_MIN_CHUNK_CHARS));

  const normalizedText = normalizeUtf8Nfc(rawText);
  const documentHash = computeDocumentChunkingHash(normalizedText);

  if (!normalizedText) {
    return { normalizedText: '', documentHash, chunks: [] };
  }

  const parsed = parseMarkdownDocument(normalizedText);
  const allLines = normalizedText.split('\n');
  const linePageMap = buildLinePageMap(allLines);
  const chunks: DocumentChunkDraft[] = [];

  const pushChunk = (draft: {
    sectionId: string;
    headingPath: string[];
    pageNumber: number | null;
    startLine: number;
    endLine: number;
    content: string;
    force?: boolean;
  }) => {
    const cleaned = draft.content.normalize('NFC').trim();
    if (!cleaned) return;
    if (!draft.force && cleaned.length < minChars) return;
    const startLine = Math.max(1, draft.startLine);
    const endLine = Math.max(startLine, draft.endLine);
    const pageNumber =
      typeof draft.pageNumber === 'number' && draft.pageNumber >= 1
        ? draft.pageNumber
        : null;
    chunks.push({
      chunkIndex: chunks.length,
      sectionId: draft.sectionId,
      headingPath: draft.headingPath,
      pageNumber,
      startLine,
      endLine,
      content: cleaned,
      contentHash: computeContentSha256(cleaned),
      tokenCount: estimateTokenCount(cleaned),
    });
  };

  for (const section of parsed.sections) {
    // Reconstruct raw line slice for this section (exclude pure heading line if body starts after it)
    const sliceStart = Math.max(1, section.startLine);
    const sliceEnd = Math.min(allLines.length, Math.max(sliceStart, section.endLine));
    const sectionLines: Array<{ text: string; lineNo: number; pageNumber: number | null }> = [];
    for (let ln = sliceStart; ln <= sliceEnd; ln++) {
      const text = allLines[ln - 1] ?? '';
      if (ln === sliceStart && /^#{1,3}\s+/.test(text.trim())) {
        continue;
      }
      sectionLines.push({
        text,
        lineNo: ln,
        pageNumber: linePageMap[ln] ?? null,
      });
    }

    const blocks = splitSectionIntoBlocks(sectionLines);
    if (blocks.length === 0) {
      continue;
    }

    let pendingProse = '';
    let pendingStart = sliceStart;
    let pendingEnd = sliceStart;
    let pendingPage: number | null = null;

    const flushPendingProse = (force = false) => {
      if (!pendingProse.trim()) return;
      pushChunk({
        sectionId: section.sectionId,
        headingPath: section.headingPath,
        pageNumber: pendingPage,
        startLine: pendingStart,
        endLine: pendingEnd,
        content: pendingProse,
        force,
      });
      pendingProse = '';
      pendingPage = null;
    };

    for (const block of blocks) {
      if (block.kind === 'table') {
        flushPendingProse(false);
        const headerLines = block.lines.slice(0, 2);
        const bodyRows = block.lines.slice(2);
        const fullTableText = block.lines.map((l) => l.text).join('\n').trim();
        const tableStart = block.lines[0].lineNo;
        const tableEnd = block.lines[block.lines.length - 1].lineNo;
        const tablePage = firstNonNullPage(block.lines);

        if (estimateTokenCount(fullTableText) <= maxTokens || bodyRows.length === 0) {
          pushChunk({
            sectionId: section.sectionId,
            headingPath: section.headingPath,
            pageNumber: tablePage,
            startLine: tableStart,
            endLine: tableEnd,
            content: fullTableText,
            force: true,
          });
        } else {
          // Oversized table: split at row boundaries and repeat header + separator in every chunk
          const headerText = headerLines.map((l) => l.text).join('\n');
          let currentRows: typeof bodyRows = [];

          const flushTableChunk = () => {
            if (currentRows.length === 0) return;
            const content = [headerText, ...currentRows.map((r) => r.text)].join('\n').trim();
            pushChunk({
              sectionId: section.sectionId,
              headingPath: section.headingPath,
              pageNumber: firstNonNullPage(currentRows) ?? tablePage,
              startLine: currentRows[0].lineNo,
              endLine: currentRows[currentRows.length - 1].lineNo,
              content,
              force: true,
            });
            currentRows = [];
          };

          for (const row of bodyRows) {
            const candidate = [headerText, ...currentRows.map((r) => r.text), row.text].join('\n');
            if (currentRows.length > 0 && estimateTokenCount(candidate) > maxTokens) {
              flushTableChunk();
            }
            currentRows.push(row);
          }
          flushTableChunk();
        }
        continue;
      }

      // Prose block
      const paragraphs = splitProseIntoParagraphs(block.lines);
      for (const para of paragraphs) {
        const paraTokens = estimateTokenCount(para.text);

        if (paraTokens > maxTokens) {
          flushPendingProse(false);
          const pieces = splitLongTextByWords(para.text, maxTokens, overlapTokens);
          for (const piece of pieces) {
            pushChunk({
              sectionId: section.sectionId,
              headingPath: section.headingPath,
              pageNumber: para.pageNumber,
              startLine: para.startLine,
              endLine: para.endLine,
              content: piece,
              force: pieces.length === 1,
            });
          }
          continue;
        }

        if (!pendingProse) {
          pendingProse = para.text;
          pendingStart = para.startLine;
          pendingEnd = para.endLine;
          pendingPage = para.pageNumber;
        } else {
          const combined = `${pendingProse}\n\n${para.text}`;
          if (estimateTokenCount(combined) <= maxTokens) {
            pendingProse = combined;
            pendingEnd = Math.max(pendingEnd, para.endLine);
            if (pendingPage === null) pendingPage = para.pageNumber;
          } else {
            const prevText = pendingProse;
            flushPendingProse(false);
            const overlap = takeTailOverlap(prevText, overlapTokens);
            if (overlap && estimateTokenCount(`${overlap}\n\n${para.text}`) <= maxTokens) {
              pendingProse = `${overlap}\n\n${para.text}`;
            } else {
              pendingProse = para.text;
            }
            pendingStart = para.startLine;
            pendingEnd = para.endLine;
            pendingPage = para.pageNumber;
          }
        }
      }
    }

    flushPendingProse(chunks.length === 0 || section.content.trim().length > 0);
  }

  // Fallback for documents where markdown headings had body shorter than minChars
  if (chunks.length === 0) {
    const stripped = allLines
      .filter((l) => !PAGE_MARKER_REGEX.test(l.trim()))
      .join('\n')
      .trim();
    if (stripped) {
      pushChunk({
        sectionId: 'sec-001-body',
        headingPath: ['Giới thiệu'],
        pageNumber: linePageMap.find((p) => p !== null) ?? null,
        startLine: 1,
        endLine: Math.max(1, allLines.length),
        content: stripped,
        force: true,
      });
    }
  }

  return { normalizedText, documentHash, chunks };
}
