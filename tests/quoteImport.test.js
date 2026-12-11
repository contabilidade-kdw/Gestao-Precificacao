import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuoteText } from '../src/quoteTextParser.js';

test('parse Panvel quote details and multiple product rows', () => {
  const quote = parseQuoteText([
    '02/09/2026 ORÇAMENTO 2716',
    'PANVEL FILIAL 466 VALIDADE DA PROPOSTA:',
    '92.665.611/0272-96',
    '10 DIAS',
    'QUANTIDADE PRODUTO VALOR UNITÁRIO IPI TOTAL',
    '1 ADESIVO 1.652,00 0,00 0,00 1.652,00',
    'Troca de adesivo de parede + troca de régua',
    '1 OUTROS 490,00 0,00 0,00 490,00',
    'Deslocamento e instalação',
    'Valor líquido 2.142,00',
    'Observação:',
    'Imagem do Projeto:',
  ].join('\n'));

  assert.equal(quote.customer, 'PANVEL FILIAL 466');
  assert.equal(quote.validityDays, 10);
  assert.equal(quote.sourceDocumentNumber, '2716');
  assert.equal(quote.sourceDocumentDate, '02/09/2026');
  assert.deepEqual(quote.items, [
    { productName: 'ADESIVO', description: 'Troca de adesivo de parede + troca de régua', quantity: 1, unitPrice: 1652 },
    { productName: 'OUTROS', description: 'Deslocamento e instalação', quantity: 1, unitPrice: 490 },
  ]);
});

test('reject a PDF text that has no recognizable quote item rows', () => {
  assert.throws(
    () => parseQuoteText('PANVEL FILIAL 466\nVALIDADE DA PROPOSTA: 10 DIAS'),
    /Não encontrei itens de orçamento/,
  );
});
