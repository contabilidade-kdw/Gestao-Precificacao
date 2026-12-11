import { isSaleInvoiceCancelled } from './invoiceAccessKey.js';

export const dashboardPeriodOptions = [
  { value: 'month', label: 'Este Mês' },
  { value: '30days', label: 'Últimos 30 dias' },
  { value: '6months', label: 'Últimos 6 meses' },
  { value: 'year', label: 'Este Ano' },
];

export function dashboardDate(value) {
  const date = value && typeof value.toDate === 'function'
    ? value.toDate()
    : value instanceof Date ? value : value == null ? null : new Date(value);
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function shiftMonths(date, amount) {
  const shifted = new Date(date);
  const targetMonth = shifted.getMonth() + amount;
  const target = new Date(shifted.getFullYear(), targetMonth, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(shifted.getDate(), lastDay));
  target.setHours(shifted.getHours(), shifted.getMinutes(), shifted.getSeconds(), shifted.getMilliseconds());
  return target;
}

export function dashboardPeriodRange(period, referenceDate = new Date()) {
  const end = dashboardDate(referenceDate) || new Date();
  let start;
  let previousStart;
  let previousEnd;

  if (period === 'month') {
    start = new Date(end.getFullYear(), end.getMonth(), 1);
    previousStart = new Date(end.getFullYear(), end.getMonth() - 1, 1);
    previousEnd = shiftMonths(end, -1);
  } else if (period === '30days') {
    start = startOfDay(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 29));
    previousEnd = new Date(start.getTime() - 1);
    previousStart = startOfDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() - 30));
  } else if (period === '6months') {
    start = shiftMonths(end, -6);
    previousEnd = new Date(start.getTime() - 1);
    previousStart = shiftMonths(start, -6);
  } else {
    start = new Date(end.getFullYear(), 0, 1);
    previousStart = new Date(end.getFullYear() - 1, 0, 1);
    previousEnd = shiftMonths(end, -12);
  }

  return { start, end, previousStart, previousEnd };
}

function isInRange(value, start, end) {
  const date = dashboardDate(value);
  return Boolean(date && date >= start && date <= end);
}

function saleRevenue(sale) {
  const total = Number(sale.total);
  if (Number.isFinite(total)) return total;
  return (Number(sale.unitPrice) || 0) * (Number(sale.quantity) || 0);
}

function saleCostBreakdown(sale, product, rateio, productBaseCost) {
  const quantity = Math.max(0, Number(sale.quantity) || 0);
  const revenue = saleRevenue(sale);
  const recordedCost = Math.max(0, Number(sale.unitCost) || 0) * quantity;
  const allocationRate = Math.max(0, Number(rateio.percentual_despesa_fixa) || 0) / 100;
  const indirectCost = rateio.metodo_rateio_padrao === 'percentage'
    ? revenue * allocationRate
    : product
      ? Math.min(recordedCost, Math.max(0, (Number(sale.unitCost) - productBaseCost(product)) * quantity))
      : 0;
  const directCost = Math.max(0, recordedCost - indirectCost);
  const taxes = Math.max(0, Number(
    sale.taxAmount ?? sale.taxesAmount ?? sale.ipiAmount ?? sale.taxTotal,
  ) || 0);
  const contribution = revenue - directCost - indirectCost - taxes;
  const targetMarkup = Number(sale.targetMargin ?? sale.margin);

  return {
    revenue,
    directCost,
    indirectCost,
    taxes,
    contribution,
    marginPercent: revenue > 0 ? (contribution / revenue) * 100 : 0,
    targetMarginPercent: Number.isFinite(targetMarkup) && targetMarkup >= 0
      ? (targetMarkup / (100 + targetMarkup)) * 100
        * (rateio.metodo_rateio_padrao === 'percentage' ? Math.max(0, 1 - allocationRate) : 1)
      : null,
  };
}

function isCancelled(sale, quoteById) {
  const quote = quoteById.get(sale.quoteId);
  return isSaleInvoiceCancelled(sale)
    || Boolean(sale.quoteOutOfTermCancelled || sale.quoteExceptionallyCancelled)
    || Boolean(quote?.outOfTermCancelled || quote?.exceptionalCancelled
      || quote?.status === 'exceptionally_cancelled');
}

function getTargetMarkup(sale, quoteById, productById) {
  const quote = quoteById.get(sale.quoteId);
  const itemIndex = Number(sale.quoteItemIndex);
  const quoteItem = Number.isInteger(itemIndex) && itemIndex >= 0
    ? quote?.items?.[itemIndex]
    : null;
  const target = quoteItem?.margin ?? quote?.margin ?? productById.get(sale.productId)?.margin;
  const value = Number(target);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function createSaleSnapshot(sale, quoteById, productById, rateio, productBaseCost) {
  const product = productById.get(sale.productId);
  const breakdown = saleCostBreakdown(sale, product, rateio, productBaseCost);
  const targetMarkup = getTargetMarkup(sale, quoteById, productById);
  const targetMarginPercent = targetMarkup == null
    ? null
    : (targetMarkup / (100 + targetMarkup)) * 100
      * (rateio.metodo_rateio_padrao === 'percentage'
        ? Math.max(0, 1 - Math.max(0, Number(rateio.percentual_despesa_fixa) || 0) / 100)
        : 1);

  return {
    ...sale,
    ...breakdown,
    targetMarginPercent,
    date: dashboardDate(sale.createdAt || sale.soldAt),
    healthy: targetMarginPercent == null
      ? breakdown.marginPercent >= 0
      : breakdown.marginPercent >= targetMarginPercent,
  };
}

function aggregateSales(sales) {
  return sales.reduce((total, sale) => ({
    revenue: total.revenue + sale.revenue,
    directCost: total.directCost + sale.directCost,
    indirectCost: total.indirectCost + sale.indirectCost,
    taxes: total.taxes + sale.taxes,
    contribution: total.contribution + sale.contribution,
    units: total.units + Math.max(0, Number(sale.quantity) || 0),
  }), {
    revenue: 0, directCost: 0, indirectCost: 0, taxes: 0, contribution: 0, units: 0,
  });
}

function monthlyTrend(sales, now) {
  return Array.from({ length: 6 }, (_, index) => {
    const month = new Date(now.getFullYear(), now.getMonth() - 5 + index, 1);
    const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
    const monthlySales = sales.filter((sale) => sale.date
      && sale.date.getFullYear() === month.getFullYear()
      && sale.date.getMonth() === month.getMonth());
    const totals = aggregateSales(monthlySales);
    return {
      key,
      month: new Intl.DateTimeFormat('pt-BR', { month: 'short' }).format(month)
        .replace('.', ''),
      revenue: totals.revenue,
      cost: totals.directCost + totals.indirectCost,
      profit: totals.contribution,
    };
  });
}

export function buildDashboardAnalytics({
  sales = [],
  quotes = [],
  products = [],
  rateio = {},
  period = 'month',
  now = new Date(),
  productBaseCost = () => 0,
}) {
  const referenceDate = dashboardDate(now) || new Date();
  const range = dashboardPeriodRange(period, referenceDate);
  const quoteById = new Map(quotes.map((quote) => [quote.id, quote]));
  const productById = new Map(products.map((product) => [product.id, product]));
  const validSales = sales
    .filter((sale) => !isCancelled(sale, quoteById))
    .map((sale) => createSaleSnapshot(sale, quoteById, productById, rateio, productBaseCost))
    .filter((sale) => sale.date);
  const periodSales = validSales.filter((sale) => sale.date >= range.start && sale.date <= range.end);
  const previousSales = validSales.filter((sale) => (
    sale.date >= range.previousStart && sale.date <= range.previousEnd
  ));
  const totals = aggregateSales(periodSales);
  const previousTotals = aggregateSales(previousSales);
  const periodQuotes = quotes.filter((quote) => isInRange(quote.createdAt, range.start, range.end));
  const effectiveQuotes = periodQuotes.filter((quote) => quote.status === 'effective').length;
  const openQuotes = periodQuotes.filter((quote) => ['pending', 'approved'].includes(quote.status)).length;
  const targetSales = periodSales.filter((sale) => sale.targetMarginPercent != null);
  const targetRevenue = targetSales.reduce((sum, sale) => sum + sale.revenue, 0);
  const targetMarginPercent = targetRevenue > 0
    ? targetSales.reduce((sum, sale) => sum + sale.targetMarginPercent * sale.revenue, 0) / targetRevenue
    : 0;
  const productsByProfit = new Map();
  periodSales.forEach((sale) => {
    const productId = sale.productId || sale.productName || sale.id;
    const current = productsByProfit.get(productId) || {
      id: productId,
      name: sale.productName || productById.get(sale.productId)?.name || 'Produto',
      revenue: 0,
      profit: 0,
    };
    current.revenue += sale.revenue;
    current.profit += sale.contribution;
    productsByProfit.set(productId, current);
  });
  const composition = [
    { key: 'directCost', name: 'Matéria-prima direta', value: totals.directCost, color: '#3B82F6' },
    { key: 'indirectCost', name: 'Despesas indiretas (rateio)', value: totals.indirectCost, color: '#F59E0B' },
    { key: 'taxes', name: 'Impostos/Taxas', value: totals.taxes, color: '#94A3B8' },
    { key: 'contribution', name: 'Margem líquida', value: Math.max(0, totals.contribution), color: '#10B981' },
  ];

  return {
    periodSales,
    current: totals,
    previous: previousTotals,
    revenueChangePercent: previousTotals.revenue > 0
      ? ((totals.revenue - previousTotals.revenue) / previousTotals.revenue) * 100
      : null,
    averageMarginPercent: totals.revenue > 0 ? (totals.contribution / totals.revenue) * 100 : 0,
    targetMarginPercent,
    hasMarginTarget: targetRevenue > 0,
    conversionRate: periodQuotes.length ? (effectiveQuotes / periodQuotes.length) * 100 : 0,
    conversion: {
      total: periodQuotes.length,
      effective: effectiveQuotes,
      open: openQuotes,
    },
    composition,
    monthlyTrend: monthlyTrend(validSales, referenceDate),
    topProducts: Array.from(productsByProfit.values())
      .map((product) => ({
        ...product,
        marginPercent: product.revenue > 0 ? (product.profit / product.revenue) * 100 : 0,
      }))
      .sort((left, right) => right.profit - left.profit)
      .slice(0, 5),
  };
}
