/**
 * BriefReady — Zero-Dependency Attachment Text Extractor (Node built-ins only).
 *
 * Extracts readable text from:
 *  - Plain text & structured files: .txt, .md, .csv, .json, .log
 *  - Word documents (.docx): ZIP local-header scan + zlib inflateRaw of word/document.xml
 *  - PDFs (.pdf): uncompressed & FlateDecode stream inflation + Tj/TJ literal/hex parsing
 *
 * Honestly reports `needs_ocr: true` for images and scanned/image-only PDFs with
 * no embedded text layer (never fabricates content).
 */

import { inflateSync, inflateRawSync } from 'node:zlib';
import { extname } from 'node:path';
import { maskPII } from './pii.js';

const MAX_EXTRACTED_CHARS = 10_000;
const MAX_INFLATE_BYTES = 8 * 1024 * 1024; // 8 MB zip-bomb ceiling

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function cleanExtractedText(raw) {
  return String(raw || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Extract word/document.xml text from a .docx ZIP buffer without external packages. */
function extractDocxText(buffer) {
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break; // Local file header signature
    const flags = buffer.readUInt16LE(offset + 6);
    const method = buffer.readUInt16LE(offset + 8);
    let compSize = buffer.readUInt32LE(offset + 18);
    const nameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart > buffer.length) break;
    const entryName = buffer.subarray(nameStart, nameStart + nameLen).toString('utf8');

    // If data descriptor flag is set and compSize is 0, find next header or descriptor.
    if ((flags & 0x08) && compSize === 0) {
      const nextSig = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
      const nextCd = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart);
      const end = nextSig !== -1 ? nextSig : (nextCd !== -1 ? nextCd : buffer.length);
      compSize = Math.max(0, end - dataStart);
    }

    const dataEnd = Math.min(buffer.length, dataStart + compSize);
    if (entryName === 'word/document.xml') {
      const slice = buffer.subarray(dataStart, dataEnd);
      let xml = '';
      if (method === 0) {
        xml = slice.toString('utf8');
      } else if (method === 8) {
        try {
          xml = inflateRawSync(slice, { maxOutputLength: MAX_INFLATE_BYTES }).toString('utf8');
        } catch {
          return '';
        }
      }
      const withBreaks = xml
        .replace(/<\/w:p>/g, '\n')
        .replace(/<w:br\s*\/>/g, '\n')
        .replace(/<w:tab\s*\/>/g, '\t')
        .replace(/<[^>]+>/g, '');
      return cleanExtractedText(decodeXmlEntities(withBreaks));
    }
    offset = dataEnd;
  }
  return '';
}

/** Decode a PDF literal string (...) handling escapes & octal sequences. */
function decodePdfLiteral(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = s[++i];
    if (next === undefined) break;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (next >= '0' && next <= '7') {
      let oct = next;
      if (i + 1 < s.length && s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
      if (i + 1 < s.length && s[i + 1] >= '0' && s[i + 1] <= '7') oct += s[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next !== '\n' && next !== '\r') {
      out += next;
    }
  }
  return out;
}

/** Decode a PDF hex string <...> (UTF-16BE if BOM FEFF, otherwise Latin-1). */
function decodePdfHex(hex) {
  const clean = hex.replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? clean + '0' : clean;
  const bytes = Buffer.from(padded, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  }
  return bytes.toString('latin1');
}

function extractTextFromPdfOperators(streamStr) {
  const chunks = [];
  // Focus on text blocks BT ... ET if present; otherwise scan full decompressed stream.
  const btBlocks = streamStr.match(/BT[\s\S]*?ET/g) || [streamStr];
  for (const blk of btBlocks) {
    // 1. String arrays: [(Hello) -20 (World)] TJ
    const tjArrRe = /\[((?:\\.|[^\]])*?)\]\s*TJ/g;
    let m;
    while ((m = tjArrRe.exec(blk)) !== null) {
      const inner = m[1];
      let line = '';
      const tokRe = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
      let t;
      while ((t = tokRe.exec(inner)) !== null) {
        if (t[0].startsWith('(')) line += decodePdfLiteral(t[0].slice(1, -1));
        else if (t[1] !== undefined) line += decodePdfHex(t[1]);
        else if (t[2] !== undefined && Number(t[2]) < -180) line += ' ';
      }
      if (line.trim()) chunks.push(line);
    }
    // 2. Single literal strings: (Hello) Tj / ' / "
    const litRe = /\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")/g;
    while ((m = litRe.exec(blk)) !== null) {
      const txt = decodePdfLiteral(m[1]);
      if (txt.trim()) chunks.push(txt);
    }
    // 3. Single hex strings: <48656C6C6F> Tj
    const hexRe = /<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")/g;
    while ((m = hexRe.exec(blk)) !== null) {
      const txt = decodePdfHex(m[1]);
      if (txt.trim()) chunks.push(txt);
    }
  }
  return chunks
    .join('\n')
    .replace(/[^\x09\x0A\x20-\x7E\u00A0-\u00FF\u0900-\u097F\u0B80-\u0BFF\u20B9€£¥–—'""]/g, ' ');
}

function extractPdfText(buffer) {
  const parts = [];
  let cursor = 0;
  const STREAM_START = Buffer.from('stream');
  const STREAM_END = Buffer.from('endstream');

  while (cursor < buffer.length) {
    const sIdx = buffer.indexOf(STREAM_START, cursor);
    if (sIdx === -1) break;
    let dataStart = sIdx + STREAM_START.length;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a) dataStart += 1;
    else {
      cursor = dataStart;
      continue;
    }
    const eIdx = buffer.indexOf(STREAM_END, dataStart);
    if (eIdx === -1) break;

    const headerStart = Math.max(0, sIdx - 400);
    const dict = buffer.subarray(headerStart, sIdx).toString('latin1');
    const isImage = /\/Subtype\s*\/Image\b/.test(dict);
    if (!isImage) {
      const rawStream = buffer.subarray(dataStart, eIdx);
      let decoded = null;
      if (/\/FlateDecode\b/.test(dict)) {
        try {
          decoded = inflateSync(rawStream, { maxOutputLength: MAX_INFLATE_BYTES }).toString('latin1');
        } catch {
          // Retry after trimming trailing EOL bytes some PDF writers append before endstream.
          try {
            const trimmed = Buffer.from(rawStream.toString('latin1').replace(/\r?\n$/, ''), 'latin1');
            decoded = inflateSync(trimmed, { maxOutputLength: MAX_INFLATE_BYTES }).toString('latin1');
          } catch {
            decoded = null;
          }
        }
      } else {
        decoded = rawStream.toString('latin1');
      }
      if (decoded && (decoded.includes('BT') || decoded.includes('Tj') || decoded.includes('TJ'))) {
        const txt = extractTextFromPdfOperators(decoded);
        if (txt.trim().length >= 3) parts.push(txt);
      }
    }
    cursor = eIdx + STREAM_END.length;
  }

  return cleanExtractedText(parts.join('\n\n'));
}

/**
 * Extract & PII-mask text from an uploaded file buffer.
 * @returns {{ ok: boolean, text: string, raw_chars: number, masked_chars: number, pii_masked: boolean, truncated: boolean, needs_ocr: boolean, method: string, reason?: string }}
 */
function extractTextFromFile({ filename = '', mimeType = '', buffer }) {
  const ext = extname(String(filename || '')).toLowerCase().replace('.', '');
  const mime = String(mimeType || '').toLowerCase();
  const isImg = mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext);

  if (isImg) {
    return {
      ok: true,
      text: '',
      raw_chars: 0,
      masked_chars: 0,
      pii_masked: false,
      truncated: false,
      needs_ocr: true,
      method: 'image-preview-only',
      reason: 'Image OCR is not bundled on this server — paste the text from the screenshot or upload a text/PDF/DOCX brief.',
    };
  }

  if (!buffer || !buffer.length) {
    return {
      ok: true,
      text: '',
      raw_chars: 0,
      masked_chars: 0,
      pii_masked: false,
      truncated: false,
      needs_ocr: false,
      method: 'empty',
      reason: 'Uploaded file is empty.',
    };
  }

  let rawText = '';
  let method = 'utf8-text';

  try {
    if (ext === 'pdf' || mime === 'application/pdf') {
      method = 'pdf-text-stream';
      rawText = extractPdfText(buffer);
      if (!rawText) {
        return {
          ok: true,
          text: '',
          raw_chars: 0,
          masked_chars: 0,
          pii_masked: false,
          truncated: false,
          needs_ocr: true,
          method,
          reason: 'No embedded text layer found in this PDF (it may be scanned, image-only, or encrypted). Paste text or upload a text-selectable PDF/DOCX.',
        };
      }
    } else if (ext === 'docx' || mime.includes('wordprocessingml')) {
      method = 'docx-xml';
      rawText = extractDocxText(buffer);
      if (!rawText) {
        return {
          ok: true,
          text: '',
          raw_chars: 0,
          masked_chars: 0,
          pii_masked: false,
          truncated: false,
          needs_ocr: true,
          method,
          reason: 'Could not extract readable text from this DOCX file (corrupted, encrypted, or empty).',
        };
      }
    } else if (['txt', 'md', 'csv', 'json', 'log'].includes(ext) || mime.startsWith('text/') || mime === 'application/json') {
      method = 'utf8-text';
      rawText = cleanExtractedText(buffer.toString('utf8'));
    } else {
      return {
        ok: false,
        text: '',
        raw_chars: 0,
        masked_chars: 0,
        pii_masked: false,
        truncated: false,
        needs_ocr: true,
        method: 'unsupported',
        reason: `Unsupported binary format (.${ext || 'unknown'}). Upload PDF, DOCX, TXT, MD, CSV, or JSON.`,
      };
    }
  } catch {
    return {
      ok: true,
      text: '',
      raw_chars: 0,
      masked_chars: 0,
      pii_masked: false,
      truncated: false,
      needs_ocr: true,
      method,
      reason: 'Could not parse this file safely — please paste the brief text directly.',
    };
  }

  const truncated = rawText.length > MAX_EXTRACTED_CHARS;
  const clipped = truncated ? rawText.slice(0, MAX_EXTRACTED_CHARS) : rawText;
  const masked = maskPII(clipped);

  return {
    ok: true,
    text: masked,
    raw_chars: rawText.length,
    masked_chars: masked.length,
    pii_masked: masked !== clipped,
    truncated,
    needs_ocr: false,
    method,
  };
}

export { extractTextFromFile, extractPdfText, extractDocxText };
