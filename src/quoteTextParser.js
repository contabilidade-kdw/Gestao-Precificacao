const BRAZILIAN_MONEY = /-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}/g;

function parseBrazilianNumber(value) {
  return Number(String(value).replace(/\./g, '').replace(',', '.'));
}

function parseItemLine(line) {
  const amounts = Array.from(line.matchAll(BRAZILIAN_MONEY));
  if (amounts.length < 4) return null;
  const prefix = line.slice(0, amounts[0].index).trim();
  const match = /^(\d+)\s+(.+)$/.exec(prefix);
  if (!match) return null;
  const quantity = Number(match[1]);
  const productName = match[2].trim();
  const unitPrice = parseBrazilianNumber(amounts[0][0]);
  if (!quantity || !productName || !Number.isFinite(unitPrice)) return null;
  return { quantity, productName, unitPrice };
}

export function parseQuoteText(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const rows = [];
  lines.forEach((line, index) => {
    const item = parseItemLine(line);
    if (item) rows.push({ ...item, lineIndex: index });
  });
  if (!rows.length) {
    throw new Error('Não encontrei itens de orçamento no PDF. Confira se ele contém texto selecionável e linhas de produtos com preços.');
  }

  const items = rows.map((row, index) => {
    const nextRowIndex = rows[index + 1]?.lineIndex ?? lines.length;
    const description = lines
      .slice(row.lineIndex + 1, nextRowIndex)
      .filter((line) => !/-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}/.test(line))
      .filter((line) => !/^(?:valor|total|subtotal|desconto|ipi|frete|validade|condi[cç][aã]o|forma de pagamento|observa[cç][aã]o|imagem do projeto)\b/i.test(line))
      .join(' ')
      .trim();
    return {
      productName: row.productName,
      description,
      quantity: row.quantity,
      unitPrice: row.unitPrice,
    };
  });

  const joinedText = lines.join('\n');
  const customerLine = lines.find((line) => /\bPANVEL\b/i.test(line)) || '';
  const customer = customerLine.split(/\s+VALIDADE\s+DA\s+PROPOSTA\b/i)[0].trim();
  const validityMatch = joinedText.match(/VALIDADE\s+DA\s+PROPOSTA[\s\S]{0,120}?(\d+)\s*DIAS?/i)
    || joinedText.match(/\b(\d+)\s*DIAS?\s*(?:DE\s*)?VALIDADE\b/i);
  const quoteNumberMatch = joinedText.match(/\bOR[CÇ]AMENTO\s*(?:N[º°.]?\s*)?:?\s*(\d+)\b/i);
  const dateMatch = joinedText.match(/\b(\d{2}\/\d{2}\/\d{4})\b/);

  return {
    customer,
    validityDays: validityMatch ? Number(validityMatch[1]) : null,
    sourceDocumentNumber: quoteNumberMatch?.[1] || '',
    sourceDocumentDate: dateMatch?.[1] || '',
    items,
  };
}
