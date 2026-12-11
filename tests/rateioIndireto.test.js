import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateProductUnitCost,
  calculateRateioIndireto,
  removeIndirectExpenseFromList,
  suggestedSellingPrice,
  upsertIndirectExpense,
} from '../src/rateioIndireto.js';

test('updates the visible indirect expense list from saved rows', () => {
  const expenses = [{ id: 'existing', amount: 10 }, { id: 'other', amount: 20 }];
  const updated = { id: 'existing', amount: 15 };
  const created = { id: 'new', amount: 30 };

  assert.deepEqual(upsertIndirectExpense(expenses, updated), [updated, expenses[1]]);
  assert.deepEqual(upsertIndirectExpense(expenses, created), [created, ...expenses]);
  assert.deepEqual(removeIndirectExpenseFromList(expenses, 'existing'), [expenses[1]]);
});

test('calculates the hourly and fixed expense rates from included sources only', () => {
  const rateio = calculateRateioIndireto({
    expenses: [
      { amount: 1000, includedInAllocation: true },
      { amount: 500, includedInAllocation: false },
    ],
    activeDreReport: {
      accounts: [
        { type: 'indirect', includedInAllocation: true, monthlyAverage: 500 },
        { type: 'direct', includedInAllocation: true, monthlyAverage: 300 },
      ],
    },
    parameters: { productiveHours: 400, monthlyRevenue: 50000, method: 'hour' },
  });

  assert.equal(rateio.totalMonthlyExpenses, 1500);
  assert.equal(rateio.custo_hora, 3.75);
  assert.equal(rateio.percentual_despesa_fixa, 3);
  assert.equal(rateio.dataOrigin, 'Ambos');
});

test('uses the fixed expense percentage as a markup divisor and rejects a zero divisor', () => {
  const suggested = suggestedSellingPrice(100, 30, {
    metodo_rateio_padrao: 'percentage',
    percentual_despesa_fixa: 10,
  });
  assert.ok(Math.abs(suggested - 144.44444444444444) < 1e-10);
  assert.equal(
    suggestedSellingPrice(100, 30, { metodo_rateio_padrao: 'percentage', percentual_despesa_fixa: 100 }),
    null,
  );
});

test('adds the hourly overhead to enabled products and keeps percentage mode out of unit cost', () => {
  const product = { rateioEnabled: true, productionHoursPerUnit: 1.5 };
  assert.equal(calculateProductUnitCost(product, 100, {
    metodo_rateio_padrao: 'hour',
    custo_hora: 20,
  }), 130);
  assert.equal(calculateProductUnitCost(product, 100, {
    metodo_rateio_padrao: 'percentage',
    percentual_despesa_fixa: 10,
  }), 100);
});
