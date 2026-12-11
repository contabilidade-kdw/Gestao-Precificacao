import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCnpjCardRows } from '../src/cnpjCardParser.js';

const row = (y, ...values) => ({
  y,
  items: values.map(([x, text]) => ({ x, text })),
});

test('finds the CNPJ after the central heading row in the Receita PDF', () => {
  const parsed = parseCnpjCardRows([
    row(714.9, [43.9, 'NÚMERO DE INSCRIÇÃO'], [398.7, 'DATA DE INSCRIÇÃO NO CNPJ']),
    row(710.4, [157.8, 'COMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO']),
    row(705.9, [43.9, '05.206.937/0001-31'], [398.7, '26/07/2002']),
    row(676.7, [43.9, 'NOME EMPRESARIAL'], [398.7, 'DATA DE CONSTITUIÇÃO']),
    row(671.2, [43.9, 'DW ADMINISTRADORA LTDA'], [398.7, '26/07/2002']),
    row(650, [43.9, 'TÍTULO DO ESTABELECIMENTO (NOME DE FANTASIA)'], [450, 'PORTE']),
    row(645, [43.9, '********'], [450, 'DEMAIS']),
  ]);

  assert.equal(parsed.cnpj, '05.206.937/0001-31');
  assert.equal(parsed.razao_social, 'DW ADMINISTRADORA LTDA');
  assert.equal(parsed.nome_fantasia, '');
});
