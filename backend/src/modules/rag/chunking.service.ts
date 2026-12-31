// =========================================================================
// RAG WAVE 2/4 — STRUCTURED DOCUMENT CHUNKING SERVICE
// Reuses H1–H3 markdown.parser.ts, preserves Markdown tables (splitting at
// row boundaries with repeated headers if oversized), tracks <!-- page:N -->
// markers, line numbers, deterministic SHA-256 hashes, and enforces the
// model input token limit against the COMPLETE passage embedding input
// (`passage: <heading>\n<content>`).
//
// Token count semantics:
//   - EXACT_MODEL_TOKENIZER: exact count from the configured model tokenizer
//     (includes special tokens).
//   - ESTIMATED_HEURISTIC: conservative heuristic fallback used when the
//     model tokenizer is unavailable (e.g., CI MockEmbeddingProvider). Never
//     claimed as an exact model token count.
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
  RAG_MODEL_MAX_INPUT_TOKENS,
} from './rag.config';

export type TokenCountMode = 'EXACT_MODEL_TOKENIZER' | 'ESTIMATED_HEURISTIC';

export interface TokenCounter {
  readonly mode: TokenCountMode;
  readonly modelName?: string;
  countTokens(text: string): number;
}

export interface ChunkOptions {
  maxTokens?: number;
  modelMaxInputTokens?: number;
  overlapTokens?: number;
  minChars?: number;
  tokenCounter?: TokenCounter;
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
  /** Token count of the COMPLETE passage embedding input (`passage: <heading>\n<content>`). */
  tokenCount: number;
  /** Token count of raw chunk content alone (without `passage: ` prefix or heading). */
  contentTokenCount: number;
  tokenCountMode: TokenCountMode;
}

export interface DocumentChunkingResult {
  normalizedText: string;
  documentHash: string;
  tokenCountMode: TokenCountMode;
  chunks: DocumentChunkDraft[];
}

const PAGE_MARKER_REGEX = /^<!--\s*page:(\d+)\s*-->$/i;
const TABLE_SEPARATOR_REGEX = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/;

/**
 * Formats the chunk payload passed into EmbeddingProvider.embedPassages()
 * (before the provider prepends `'passage: '`).
 */
export function formatChunkForPassageEmbedding(
  headingPath: string[],
  content: string
): string {
  const cleanedContent = String(content ?? '').normalize('NFC').trim();
  const heading = Array.isArray(headingPath)
    ? headingPath.map((h) => String(h).trim()).filter(Boolean).join(' > ')
    : '';
  return heading ? `${heading}\n${cleanedContent}` : cleanedContent;
}

/**
 * Builds the COMPLETE string encoded by the embedding model (including `passage: ` prefix
 * and heading context).
 */
export function buildFullPassageInput(headingPath: string[], content: string): string {
  return `passage: ${formatChunkForPassageEmbedding(headingPath, content)}`;
}

/**
 * Conservative heuristic token estimate calibrated for mixed Vietnamese/English
 * text and unbroken strings (URLs, IDs, hex). NOT an exact model tokenizer count.
 */
export function estimateTokenCount(text: string): number {
  const cleaned = String(text ?? '').trim();
  if (!cleaned) return 0;
  const words = cleaned.split(/\s+/).filter(Boolean).length;
  // +2 margin accounts for BOS/EOS special tokens in SentencePiece/BERT encoders.
  const wordEstimate = Math.ceil(words * 1.5) + 2;
  const charEstimate = Math.ceil(cleaned.length / 2.2) + 2;
  return Math.max(1, wordEstimate, charEstimate);
}

export function createEstimatedTokenCounter(): TokenCounter {
  return {
    mode: 'ESTIMATED_HEURISTIC',
    countTokens: (text: string) => estimateTokenCount(text),
  };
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
  const approxWords = Math.max(1, Math.floor(overlapTokens / 1.5));
  if (words.length <= approxWords) {
    return words.join(' ');
  }
  return words.slice(words.length - approxWords).join(' ');
}

/**
 * Splits a single unbroken string (URL, hash, base-free identifier, etc.) along
 * Unicode codepoint boundaries so the predicate `fitsBudget(piece)` is always satisfied.
 */
function splitUnbrokenStringToFit(
  token: string,
  fitsBudget: (candidate: string) => boolean
): string[] {
  const chars = Array.from(token);
  if (chars.length === 0) return [];
  if (fitsBudget(token)) return [token];

  const pieces: string[] = [];
  let start = 0;

  while (start < chars.length) {
    let low = 1;
    let high = chars.length - start;
    let best = 1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      const candidate = chars.slice(start, start + mid).join('');
      if (fitsBudget(candidate)) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const piece = chars.slice(start, start + best).join('').trim();
    if (piece) {
      pieces.push(piece);
    }
    start += best;
  }

  return pieces;
}

/**
 * Splits prose into ordered pieces that each satisfy `fitsBudget(piece)` strictly,
 * using binary search over words and falling back to codepoint splitting for
 * unbroken strings.
 */
function splitLongTextToFit(
  text: string,
  fitsBudget: (candidate: string) => boolean,
  overlapTokens: number
): string[] {
  const rawWords = text.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  // Pre-split any single word that alone exceeds the budget.
  const words: string[] = [];
  for (const w of rawWords) {
    if (fitsBudget(w)) {
      words.push(w);
    } else {
      words.push(...splitUnbrokenStringToFit(w, fitsBudget));
    }
  }

  const pieces: string[] = [];
  let start = 0;

  while (start < words.length) {
    let low = 1;
    let high = words.length - start;
    let best = 1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      const candidate = words.slice(start, start + mid).join(' ');
      if (fitsBudget(candidate)) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const piece = words.slice(start, start + best).join(' ').trim();
    if (piece) {
      pieces.push(piece);
    }

    if (start + best >= words.length) break;

    const approxOverlapWords = Math.min(
      Math.max(0, Math.floor(overlapTokens / 1.5)),
      Math.max(0, best - 1)
    );
    start = Math.max(start + 1, start + best - approxOverlapWords);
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
  const tokenCounter = options?.tokenCounter ?? createEstimatedTokenCounter();
  const modelMaxInputTokens = Math.max(
    64,
    Math.floor(options?.modelMaxInputTokens ?? RAG_MODEL_MAX_INPUT_TOKENS)
  );
  const requestedMaxTokens = Math.max(
    64,
    Math.floor(options?.maxTokens ?? RAG_MAX_CHUNK_TOKENS)
  );
  const effectiveMaxTokens = Math.min(requestedMaxTokens, modelMaxInputTokens);
  const overlapTokens = Math.max(
    0,
    Math.min(
      Math.floor(effectiveMaxTokens * 0.35),
      Math.floor(options?.overlapTokens ?? RAG_CHUNK_OVERLAP_TOKENS)
    )
  );
  const minChars = Math.max(1, Math.floor(options?.minChars ?? RAG_MIN_CHUNK_CHARS));

  const normalizedText = normalizeUtf8Nfc(rawText);
  const documentHash = computeDocumentChunkingHash(normalizedText);

  if (!normalizedText) {
    return {
      normalizedText: '',
      documentHash,
      tokenCountMode: tokenCounter.mode,
      chunks: [],
    };
  }

  const parsed = parseMarkdownDocument(normalizedText);
  const allLines = normalizedText.split('\n');
  const linePageMap = buildLinePageMap(allLines);
  const chunks: DocumentChunkDraft[] = [];

  const countFullInput = (headingPath: string[], content: string): number =>
    tokenCounter.countTokens(buildFullPassageInput(headingPath, content));

  const fitsFullInput = (headingPath: string[], content: string): boolean =>
    countFullInput(headingPath, content) <= effectiveMaxTokens;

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
      tokenCount: countFullInput(draft.headingPath, cleaned),
      contentTokenCount: tokenCounter.countTokens(cleaned),
      tokenCountMode: tokenCounter.mode,
    });
  };

  for (const section of parsed.sections) {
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

    const headingFitsEmpty = fitsFullInput(section.headingPath, '');
    const effectiveHeadingPath = headingFitsEmpty ? section.headingPath : section.headingPath.slice(-1);
    const sectionFits = (candidate: string) => fitsFullInput(effectiveHeadingPath, candidate);

    let pendingProse = '';
    let pendingStart = sliceStart;
    let pendingEnd = sliceStart;
    let pendingPage: number | null = null;

    const flushPendingProse = (force = false) => {
      if (!pendingProse.trim()) return;
      pushChunk({
        sectionId: section.sectionId,
        headingPath: effectiveHeadingPath,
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

        if (sectionFits(fullTableText) || bodyRows.length === 0) {
          if (sectionFits(fullTableText)) {
            pushChunk({
              sectionId: section.sectionId,
              headingPath: effectiveHeadingPath,
              pageNumber: tablePage,
              startLine: tableStart,
              endLine: tableEnd,
              content: fullTableText,
              force: true,
            });
          } else {
            const parts = splitLongTextToFit(fullTableText, sectionFits, 0);
            for (const part of parts) {
              pushChunk({
                sectionId: section.sectionId,
                headingPath: effectiveHeadingPath,
                pageNumber: tablePage,
                startLine: tableStart,
                endLine: tableEnd,
                content: part,
                force: true,
              });
            }
          }
        } else {
          // Oversized table: split at row boundaries and repeat header + separator in every chunk
          const headerText = headerLines.map((l) => l.text).join('\n');
          let currentRows: typeof bodyRows = [];

          const flushTableChunk = () => {
            if (currentRows.length === 0) return;
            const content = [headerText, ...currentRows.map((r) => r.text)].join('\n').trim();
            pushChunk({
              sectionId: section.sectionId,
              headingPath: effectiveHeadingPath,
              pageNumber: firstNonNullPage(currentRows) ?? tablePage,
              startLine: currentRows[0].lineNo,
              endLine: currentRows[currentRows.length - 1].lineNo,
              content,
              force: true,
            });
            currentRows = [];
          };

          for (const row of bodyRows) {
            const singleWithHeader = `${headerText}\n${row.text}`;
            if (!sectionFits(singleWithHeader)) {
              // Single row exceeds budget even by itself: flush pending rows, then split this row safely
              flushTableChunk();
              const headerFitsForRow = sectionFits(`${headerText}\n`);
              const rowParts = splitLongTextToFit(
                row.text,
                (candidate) =>
                  headerFitsForRow
                    ? sectionFits(`${headerText}\n${candidate}`)
                    : sectionFits(candidate),
                0
              );
              for (const part of rowParts) {
                pushChunk({
                  sectionId: section.sectionId,
                  headingPath: effectiveHeadingPath,
                  pageNumber: row.pageNumber ?? tablePage,
                  startLine: row.lineNo,
                  endLine: row.lineNo,
                  content: headerFitsForRow ? `${headerText}\n${part}` : part,
                  force: true,
                });
              }
              continue;
            }

            const candidate = [headerText, ...currentRows.map((r) => r.text), row.text].join('\n');
            if (currentRows.length > 0 && !sectionFits(candidate)) {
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
        if (!sectionFits(para.text)) {
          flushPendingProse(false);
          const pieces = splitLongTextToFit(para.text, sectionFits, overlapTokens);
          for (const piece of pieces) {
            pushChunk({
              sectionId: section.sectionId,
              headingPath: effectiveHeadingPath,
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
          if (sectionFits(combined)) {
            pendingProse = combined;
            pendingEnd = Math.max(pendingEnd, para.endLine);
            if (pendingPage === null) pendingPage = para.pageNumber;
          } else {
            const prevText = pendingProse;
            flushPendingProse(false);
            const overlap = takeTailOverlap(prevText, overlapTokens);
            if (overlap && sectionFits(`${overlap}\n\n${para.text}`)) {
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
      const fallbackHeading = ['Giới thiệu'];
      const parts = splitLongTextToFit(
        stripped,
        (candidate) => fitsFullInput(fallbackHeading, candidate),
        overlapTokens
      );
      for (const part of parts) {
        pushChunk({
          sectionId: 'sec-001-body',
          headingPath: fallbackHeading,
          pageNumber: linePageMap.find((p) => p !== null) ?? null,
          startLine: 1,
          endLine: Math.max(1, allLines.length),
          content: part,
          force: true,
        });
      }
    }
  }

  return {
    normalizedText,
    documentHash,
    tokenCountMode: tokenCounter.mode,
    chunks,
  };
}
