function parseAmount(value) {
  if (value === '' || value === null || value === undefined) return 0;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    throw new Error('valor numérico inválido');
  }
  let normalized = String(value).trim().replace(/[\s\u00a0]/g, '').replace(/[R$]/g, '');
  const commaIndex = normalized.lastIndexOf(',');
  const dotIndex = normalized.lastIndexOf('.');
  if (commaIndex > dotIndex) normalized = normalized.replace(/\./g, '').replace(',', '.');
  else if (dotIndex >= 0) normalized = normalized.replace(/,/g, '');
  const amount = Number(normalized);
  if (!Number.isFinite(amount)) throw new Error('valor numérico inválido');
  return amount;
}

function normalizeDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? '').trim());
  if (!match) return '';
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCDate() !== Number(day) || date.getUTCMonth() !== Number(month) - 1) return '';
  return `${year}-${month}-${day}`;
}

function normalizeInvoiceNumber(value) {
  const invoice = String(value ?? '').trim();
  return invoice.replace(/\.0+$/, '');
}

function rowIsEmpty(row) {
  return row.every((cell) => cell === null || cell === undefined || String(cell).trim() === '');
}

function movementKey(movement) {
  return JSON.stringify([
    movement.productCode,
    movement.date,
    movement.document,
    movement.purpose,
    movement.entryQuantity,
    movement.exitQuantity,
  ]);
}

function addWarning(warnings, rowNumber, message) {
  warnings.push({ rowNumber, message });
}

export async function parseStockMovementReport(file) {
  if (!file) throw new Error('Selecione um relatório do ERP para importar.');
  if (!/\.(xls|xlsx)$/i.test(file.name)) {
    throw new Error('O relatório deve estar no formato XLS ou XLSX.');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('O relatório deve ter no máximo 20 MB.');
  }

  const XLSX = await import('@e965/xlsx');
  let workbook;
  try {
    workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  } catch (issue) {
    throw new Error(`Não foi possível ler o relatório: ${issue.message}`);
  }

  const sheet = workbook.Sheets['Relatório'] || workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('O arquivo não contém uma planilha para leitura.');
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
  const sheetStart = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']).s : { r: 0, c: 0 };
  const productsByCode = new Map();
  const movementsByKey = new Map();
  const warnings = [];
  let currentProduct = null;
  let duplicateMovementCount = 0;
  let movementRowsRead = 0;

  matrix.forEach((row, index) => {
    const rowNumber = index + 1;
    if (!Array.isArray(row) || rowIsEmpty(row)) return;

    const firstCell = String(row[0] ?? '').trim();
    const totalLabel = String(row[11] ?? '').trim();
    if (firstCell === 'Produto....:') {
      const codeCell = sheet[XLSX.utils.encode_cell({ r: sheetStart.r + index, c: sheetStart.c + 1 })];
      let rawCode = row[1];
      if (typeof rawCode === 'number' && Number.isFinite(rawCode)) {
        const displayedCode = String(codeCell?.w ?? '').trim();
        const zeroFormat = /^0+$/.test(String(codeCell?.z ?? ''));
        rawCode = displayedCode || (zeroFormat ? String(rawCode).padStart(String(codeCell.z).length, '0') : rawCode);
      }
      const code = String(rawCode ?? '').trim();
      if (!code) {
        currentProduct = null;
        addWarning(warnings, rowNumber, 'Cabeçalho de produto sem código; movimentações seguintes não serão associadas.');
        return;
      }

      let product = productsByCode.get(code);
      if (!product) {
        let initialBalance = 0;
        try {
          initialBalance = parseAmount(row[23]);
        } catch {
          addWarning(warnings, rowNumber, 'Saldo inicial inválido; foi considerado zero.');
        }
        product = {
          code,
          description: String(row[3] ?? '').trim(),
          initialBalance,
          finalBalance: initialBalance,
          lastInvoice: '',
          lastEntryDate: '',
          lastUnitCost: null,
          totalEntryQuantity: 0,
          totalEntryValue: 0,
          totalExitQuantity: 0,
          totalExitValue: 0,
          movementCount: 0,
          hasTotal: false,
          lastCostDate: '',
          firstRowNumber: rowNumber,
        };
        productsByCode.set(code, product);
      } else {
        product.description = String(row[3] ?? '').trim() || product.description;
      }
      currentProduct = product;
      return;
    }

    if (totalLabel === 'Total do Produto....:') {
      if (!currentProduct) {
        addWarning(warnings, rowNumber, 'Total do produto encontrado sem um cabeçalho de produto anterior.');
        return;
      }
      currentProduct.lastInvoice = normalizeInvoiceNumber(row[6]);
      currentProduct.lastEntryDate = normalizeDate(row[9]);
      const totalFields = [
        ['totalEntryQuantity', 15],
        ['totalEntryValue', 17],
        ['totalExitQuantity', 19],
        ['totalExitValue', 21],
        ['finalBalance', 24],
      ];
      totalFields.forEach(([field, column]) => {
        try {
          currentProduct[field] = parseAmount(row[column]);
        } catch {
          addWarning(warnings, rowNumber, `Campo ${field} inválido no total do produto; foi mantido o valor calculado.`);
        }
      });
      currentProduct.hasTotal = true;
      return;
    }

    const date = normalizeDate(row[0]);
    if (!date) return;
    if (!currentProduct) {
      addWarning(warnings, rowNumber, 'Movimentação sem produto ativo; linha ignorada.');
      return;
    }

    const movement = {
      productCode: currentProduct.code,
      date,
      origin: String(row[1] ?? '').trim(),
      purpose: String(row[7] ?? '').trim(),
      document: String(row[12] ?? '').trim().replace(/\.0+$/, ''),
      entryQuantity: 0,
      entryValue: 0,
      exitQuantity: 0,
      exitValue: 0,
      balanceQuantity: 0,
      unitCost: null,
      sourceRow: rowNumber,
    };
    const numericFields = [
      ['entryQuantity', 15],
      ['entryValue', 17],
      ['exitQuantity', 19],
      ['exitValue', 21],
      ['balanceQuantity', 24],
    ];
    let invalidField = '';
    for (const [field, column] of numericFields) {
      try {
        movement[field] = parseAmount(row[column]);
      } catch {
        invalidField = field;
        break;
      }
    }
    if (invalidField) {
      addWarning(warnings, rowNumber, `Movimentação com ${invalidField} inválida; linha ignorada.`);
      return;
    }
    movementRowsRead += 1;
    if (movement.entryQuantity > 0 && movement.entryValue > 0) {
      movement.unitCost = movement.entryValue / movement.entryQuantity;
      if (!currentProduct.lastCostDate || date >= currentProduct.lastCostDate) {
        currentProduct.lastCostDate = date;
        currentProduct.lastUnitCost = movement.unitCost;
      }
    }

    const key = movementKey(movement);
    if (movementsByKey.has(key)) {
      duplicateMovementCount += 1;
      return;
    }
    movementsByKey.set(key, movement);
    currentProduct.movementCount += 1;
    currentProduct.totalEntryQuantity += movement.entryQuantity;
    currentProduct.totalEntryValue += movement.entryValue;
    currentProduct.totalExitQuantity += movement.exitQuantity;
    currentProduct.totalExitValue += movement.exitValue;
    currentProduct.finalBalance = movement.balanceQuantity;
  });

  if (!productsByCode.size) throw new Error('Nenhum cabeçalho de produto foi identificado no relatório.');
  for (const product of productsByCode.values()) {
    if (!product.hasTotal) {
      addWarning(warnings, product.firstRowNumber, `Produto ${product.code} sem total no relatório; totais calculados pelas movimentações.`);
    }
    if (!product.lastEntryDate) product.lastEntryDate = product.lastCostDate;
    delete product.hasTotal;
    delete product.lastCostDate;
    delete product.firstRowNumber;
  }

  return {
    products: Array.from(productsByCode.values()),
    movements: Array.from(movementsByKey.values()),
    warnings,
    duplicateMovementCount,
    movementRowsRead,
  };
}
