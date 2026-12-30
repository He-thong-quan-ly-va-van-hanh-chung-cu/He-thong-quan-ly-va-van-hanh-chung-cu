// =========================================================================
// RAG WAVE 1/4 — MARKDOWN / PLAIN TEXT UTF-8 NFC PARSER
// Preserves H1–H3 headings, paragraphs, Markdown tables & stable sectionIds.
// =========================================================================

import crypto from 'crypto';
import { MarkdownParseResult, ParsedSection } from './ingestion.types';

function slugifyHeading(text: string): string {
  const ascii = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii.slice(0, 48) || 'section';
}

function stableSectionId(index: number, headingPath: string[]): string {
  const rawKey = `${index}:${headingPath.join(' > ')}`;
  const hash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex').slice(0, 8);
  const tail = headingPath[headingPath.length - 1] || 'intro';
  return `sec-${String(index).padStart(3, '0')}-${slugifyHeading(tail)}-${hash}`;
}

export function normalizeUtf8Nfc(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .normalize('NFC')
    .trim();
}

function blockContainsMarkdownTable(lines: string[]): boolean {
  for (let i = 0; i < lines.length - 1; i++) {
    const header = lines[i].trim();
    const sep = lines[i + 1].trim();
    if (
      header.includes('|') &&
      /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(sep)
    ) {
      return true;
    }
  }
  return false;
}

function countMarkdownTables(lines: string[]): number {
  let count = 0;
  let inFence = false;
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^```/.test(trimmed) || /^~~~/.test(trimmed)) {
      inFence = !inFence;
      inTable = false;
      continue;
    }
    if (inFence) continue;
    const isTableSep =
      i > 0 &&
      lines[i - 1].trim().includes('|') &&
      /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(trimmed);
    if (isTableSep && !inTable) {
      count++;
      inTable = true;
    } else if (!trimmed.includes('|')) {
      inTable = false;
    }
  }
  return count;
}

export function parseMarkdownDocument(rawText: string): MarkdownParseResult {
  const normalizedText = normalizeUtf8Nfc(rawText);
  const contentSha256 = crypto
    .createHash('sha256')
    .update(normalizedText, 'utf8')
    .digest('hex');

  if (!normalizedText) {
    return {
      normalizedText: '',
      contentSha256,
      sections: [],
      sectionCount: 0,
      tableCount: 0,
    };
  }

  const lines = normalizedText.split('\n');
  const sections: ParsedSection[] = [];
  const headingStack: Array<{ level: 1 | 2 | 3; text: string }> = [];

  let activeHeading: { level: 1 | 2 | 3; text: string; path: string[]; startLine: number } | null = null;
  let buffer: string[] = [];
  let inFence = false;
  let sectionSeq = 0;

  const flush = (endLine: number) => {
    const content = buffer.join('\n').trim();
    if (!activeHeading) {
      if (content) {
        sectionSeq++;
        const path = ['Giới thiệu'];
        sections.push({
          sectionId: stableSectionId(sectionSeq, path),
          level: 1,
          heading: 'Giới thiệu',
          headingPath: path,
          content,
          hasTable: blockContainsMarkdownTable(buffer),
          startLine: Math.max(1, endLine - buffer.length + 1),
          endLine: Math.max(1, endLine),
        });
      }
    } else {
      sectionSeq++;
      sections.push({
        sectionId: stableSectionId(sectionSeq, activeHeading.path),
        level: activeHeading.level,
        heading: activeHeading.text,
        headingPath: activeHeading.path,
        content,
        hasTable: blockContainsMarkdownTable(buffer),
        startLine: activeHeading.startLine,
        endLine: Math.max(activeHeading.startLine, endLine),
      });
    }
    buffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimmed = line.trim();

    if (/^```/.test(trimmed) || /^~~~/.test(trimmed)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
      if (headingMatch) {
        flush(lineNo - 1);
        const level = headingMatch[1].length as 1 | 2 | 3;
        const text = headingMatch[2].normalize('NFC').trim();
        while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
          headingStack.pop();
        }
        headingStack.push({ level, text });
        activeHeading = {
          level,
          text,
          path: headingStack.map((h) => h.text),
          startLine: lineNo,
        };
        continue;
      }
    }

    buffer.push(line);
  }

  flush(lines.length);

  return {
    normalizedText,
    contentSha256,
    sections,
    sectionCount: sections.length,
    tableCount: countMarkdownTables(lines),
  };
}
