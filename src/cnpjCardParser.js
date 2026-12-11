const labels = [
  'NÚMERO DE INSCRIÇÃO',
  'DATA DE INSCRIÇÃO NO CNPJ',
  'NOME EMPRESARIAL',
  'DATA DE CONSTITUIÇÃO',
  'TÍTULO DO ESTABELECIMENTO (NOME DE FANTASIA)',
  'PORTE',
  'LOGRADOURO',
  'NÚMERO',
  'COMPLEMENTO',
  'CEP',
  'BAIRRO/DISTRITO',
  'MUNICÍPIO',
  'UF',
  'ENDEREÇO ELETRÔNICO',
  'TELEFONE',
];

const normalize = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleUpperCase('pt-BR')
  .replace(/\s+/g, ' ')
  .trim();

function findLabelPosition(row, label) {
  const normalizedLabel = normalize(label);
  for (const item of row.items) {
    const normalizedText = normalize(item.text);
    if (label === 'NÚMERO' && /^NUMERO DE INSCRICAO\b/.test(normalizedText)) continue;
    const position = normalizedText.indexOf(normalizedLabel);
    if (position >= 0) return { x: item.x, position, item };
  }
  return null;
}

function readField(rows, label, valuePattern) {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const labelPosition = findLabelPosition(row, label);
    if (!labelPosition) continue;

    const nextLabelX = labels
      .filter((candidate) => candidate !== label)
      .map((candidate) => findLabelPosition(row, candidate)?.x)
      .filter((x) => Number.isFinite(x) && x > labelPosition.x)
      .sort((left, right) => left - right)[0];
    for (let valueRowIndex = rowIndex + 1; valueRowIndex < Math.min(rows.length, rowIndex + 6); valueRowIndex += 1) {
      const valueRow = rows[valueRowIndex];
      const valueItems = valueRow.items.filter((item) => (
        item.x >= labelPosition.x - 6 && (nextLabelX == null || item.x < nextLabelX - 2)
      ));
      const candidate = (valueItems.length ? valueItems : valueRow.items)
        .map((item) => item.text)
        .join(' ')
        .trim();
      if (!candidate) continue;
      if (valuePattern && !valuePattern.test(candidate.replace(/\s/g, ''))) continue;
      return candidate;
    }
    return '';
  }
  return '';
}

function firstMatch(value, pattern) {
  return String(value || '').match(pattern)?.[0] || '';
}

export function parseCnpjCardRows(rows) {
  const nomeFantasia = readField(rows, 'TÍTULO DO ESTABELECIMENTO (NOME DE FANTASIA)');
  const cnpjPattern = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/;
  const ufPattern = /\b(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/i;
  const values = {
    cnpj: firstMatch(readField(rows, 'NÚMERO DE INSCRIÇÃO', cnpjPattern).replace(/\s/g, ''), cnpjPattern),
    razao_social: readField(rows, 'NOME EMPRESARIAL').replace(/\s+\d{2}\/\d{2}\/\d{4}.*$/, '').trim(),
    nome_fantasia: nomeFantasia,
    logradouro: readField(rows, 'LOGRADOURO'),
    numero: readField(rows, 'NÚMERO'),
    complemento: readField(rows, 'COMPLEMENTO'),
    cep: firstMatch(readField(rows, 'CEP'), /\d{2}\.?\d{3}-?\d{3}/),
    bairro: readField(rows, 'BAIRRO/DISTRITO'),
    municipio: readField(rows, 'MUNICÍPIO'),
    uf: firstMatch(readField(rows, 'UF'), ufPattern).toUpperCase(),
    email: firstMatch(readField(rows, 'ENDEREÇO ELETRÔNICO'), /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i),
    telefone: firstMatch(readField(rows, 'TELEFONE'), /\(?\d{2}\)?\s*\d{4,5}[- ]?\d{4}/),
  };
  if (!values.cnpj) throw new Error('Não foi possível localizar um CNPJ válido no PDF. Confira se é um cartão CNPJ legível.');
  if (!values.razao_social) throw new Error('Não foi possível localizar a razão social no PDF do cartão CNPJ.');
  if (/^\*+/.test(values.nome_fantasia.trim())) values.nome_fantasia = '';
  return values;
}
