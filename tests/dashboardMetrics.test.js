import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardAnalytics, dashboardPeriodRange } from '../src/dashboardMetrics.js';

test('builds period comparisons, conversion, margins, and six months of trend data', () => {
  const now = new Date(2026, 6, 15, 12);
  const analytics = buildDashboardAnalytics({
    now,
    period: 'month',
    products: [{ id: 'p1', name: 'Produto 1', margin: 50 }],
    quotes: [
      { id: 'q1', status: 'effective', createdAt: new Date(2026, 6, 10), items: [{ margin: 50 }] },
      { id: 'q2', status: 'pending', createdAt: new Date(2026, 6, 12) },
      { id: 'q3', status: 'exceptionally_cancelled', createdAt: new Date(2026, 5, 1) },
    ],
    sales: [
      {
        id: 's1', quoteId: 'q1', quoteItemIndex: 0, productId: 'p1', productName: 'Produto 1',
        quantity: 2, unitCost: 12, unitPrice: 20, total: 40, createdAt: new Date(2026, 6, 15),
      },
      {
        id: 's2', productId: 'p1', productName: 'Produto 1',
        quantity: 2, unitCost: 10, unitPrice: 10, total: 20, createdAt: new Date(2026, 5, 10),
      },
      {
        id: 's3', quoteId: 'q3', productId: 'p1', quantity: 1, unitCost: 10,
        unitPrice: 50, total: 50, createdAt: new Date(2026, 6, 14),
      },
    ],
    rateio: { metodo_rateio_padrao: 'hour', percentual_despesa_fixa: 0 },
    productBaseCost: () => 10,
  });

  assert.equal(analytics.current.revenue, 40);
  assert.equal(analytics.previous.revenue, 20);
  assert.equal(analytics.revenueChangePercent, 100);
  assert.equal(analytics.averageMarginPercent, 40);
  assert.ok(Math.abs(analytics.targetMarginPercent - 100 / 3) < 1e-10);
  assert.equal(analytics.conversion.effective, 1);
  assert.equal(analytics.conversion.open, 1);
  assert.equal(analytics.conversionRate, 50);
  assert.equal(analytics.topProducts[0].profit, 16);
  assert.equal(analytics.monthlyTrend.length, 6);
  assert.equal(analytics.monthlyTrend.at(-1).revenue, 40);
  assert.equal(analytics.monthlyTrend.at(-2).revenue, 20);
  assert.equal(analytics.monthlyTrend.slice(0, 4).every((month) => month.revenue === 0), true);
});

test('uses matching comparison windows and handles zero prior revenue', () => {
  const range = dashboardPeriodRange('30days', new Date(2026, 6, 15, 12));
  assert.equal(range.start.getDate(), 16);
  assert.equal(range.previousEnd.getTime() + 1, range.start.getTime());

  const analytics = buildDashboardAnalytics({
    now: new Date(2026, 6, 15),
    period: 'month',
    sales: [{ id: 's1', total: 30, unitCost: 20, quantity: 1, createdAt: new Date(2026, 6, 2) }],
  });
  assert.equal(analytics.revenueChangePercent, null);
});
