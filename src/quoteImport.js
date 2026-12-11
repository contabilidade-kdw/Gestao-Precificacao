import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { parseQuoteText } from './quoteTextParser.js';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
export { parseQuoteText };

function groupPdfRows(items) {
  const lines = [];
  for (const item of items) {
    const text = String(item.str ?? '').trim();
    if (!text) continue;
    const x = Number(item.transform?.[4]) || 0;
    const y = Number(item.transform?.[5]) || 0;
    let line = lines.find((candidate) => Math.abs(candidate.y - y) <= 1.5);
    if (!line) {
      line = { y, items: [] };
      lines.push(line);
    }
    line.items.push({ x, text });
  }
  return lines.sort((left, right) => right.y - left.y)
    .map((line) => ({ ...line, items: line.items.sort((left, right) => left.x - right.x) }));
}

function validatePdfFile(file) {
  if (!file) throw new Error('Selecione um arquivo PDF.');
  if (file.size > MAX_FILE_SIZE) throw new Error('O arquivo deve ter no máximo 10 MB.');
  if (!/\.pdf$/i.test(file.name || '') && file.type !== 'application/pdf') {
    throw new Error('Formato não suportado. Selecione um arquivo PDF.');
  }
}

export async function extractPdfRows(file) {
  validatePdfFile(file);
  const pdfjs = await import('pdfjs-dist/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  const document = await pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  const lines = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      lines.push(...groupPdfRows(content.items));
      page.cleanup();
    }
  } finally {
    await document.destroy();
  }
  return lines;
}

export async function extractPdfText(file) {
  const rows = await extractPdfRows(file);
  return rows.map((line) => line.items.map((item) => item.text).join(' ')).join('\n');
}

export async function parseQuotePdf(file) {
  return parseQuoteText(await extractPdfText(file));
}
