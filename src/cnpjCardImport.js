import { extractPdfRows } from './quoteImport.js';
import { parseCnpjCardRows } from './cnpjCardParser.js';

export async function parseCnpjCardPdf(file) {
  return parseCnpjCardRows(await extractPdfRows(file));
}

export { parseCnpjCardRows };
