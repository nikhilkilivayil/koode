'use strict';

// Turns a reference file into plain text. Runs on this computer; nothing is uploaded.

const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_BYTES = 20 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'html', 'htm', 'log', 'rtf',
  'js', 'ts', 'jsx', 'tsx', 'py', 'java', 'kt', 'go', 'rs', 'rb', 'php', 'c', 'h', 'cpp', 'cs',
  'swift', 'sql', 'sh', 'css', 'scss', 'dart', 'ini', 'toml', 'env',
]);

const SUPPORTED = ['pdf', 'docx', 'pptx', ...TEXT_EXTENSIONS];

function decodeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

async function extractPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        text += item.str;
        text += item.hasEOL ? '\n' : ' ';
      }
      pages.push(text.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim());
    }
  } finally {
    await task.destroy();
  }
  return pages.filter(Boolean).join('\n\n');
}

async function extractDocx(buffer) {
  const mammoth = require('mammoth');
  const result = await mammoth.extractRawText({ buffer });
  return result.value;
}

async function extractPptx(buffer) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(buffer);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  const slides = [];
  for (const [index, name] of slideNames.entries()) {
    const xml = await zip.files[name].async('string');
    const paragraphs = [];
    for (const paragraph of xml.split(/<\/a:p>/)) {
      const runs = [...paragraph.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1]));
      const line = runs.join('').trim();
      if (line) paragraphs.push(line);
    }
    if (paragraphs.length) slides.push(`Slide ${index + 1}\n${paragraphs.join('\n')}`);
  }
  return slides.join('\n\n');
}

function extensionOf(filePath) {
  return path.extname(filePath).replace('.', '').toLowerCase();
}

// Returns { name, size, text }. Throws an Error with a message fit to show the user.
async function extractFile(filePath) {
  const name = path.basename(filePath);
  const ext = extensionOf(filePath);
  const stat = await fs.stat(filePath);
  if (stat.size > MAX_BYTES) throw new Error(`${name} is larger than 20 MB.`);
  const buffer = await fs.readFile(filePath);
  let text;
  try {
    if (ext === 'pdf') text = await extractPdf(buffer);
    else if (ext === 'docx') text = await extractDocx(buffer);
    else if (ext === 'pptx') text = await extractPptx(buffer);
    else if (TEXT_EXTENSIONS.has(ext) || ext === '') text = buffer.toString('utf8');
    else throw new Error(`${name}: this file type is not supported. Use PDF, Word (.docx), PowerPoint (.pptx), text, Markdown or code files.`);
  } catch (error) {
    if (/not supported/.test(error.message)) throw error;
    throw new Error(`${name} could not be read (${error.message}).`);
  }
  text = String(text || '').replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!text) {
    throw new Error(`${name} has no readable text. Scanned PDFs need to be converted to text first.`);
  }
  return { name, size: stat.size, text };
}

module.exports = { extractFile, extractPptx, extractDocx, extractPdf, SUPPORTED, MAX_BYTES };
