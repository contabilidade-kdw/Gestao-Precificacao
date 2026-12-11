import { useMemo } from 'react';

export const DEFAULT_RATEIO_PARAMETERS = Object.freeze({
  productiveHours: 352,
  monthlyRevenue: 60000,
  method: 'hour',
});

export function upsertIndirectExpense(expenses, savedExpense) {
  return expenses.some((expense) => expense.id === savedExpense.id)
    ? expenses.map((expense) => expense.id === savedExpense.id ? savedExpense : expense)
    : [savedExpense, ...expenses];
}

export function removeIndirectExpenseFromList(expenses, expenseId) {
  return expenses.filter((expense) => expense.id !== expenseId);
}

export function calculateRateioIndireto({ expenses = [], activeDreReport = null, parameters = {} }) {
  const manualExpenses = expenses.filter((expense) => expense.includedInAllocation);
  const includedDreAccounts = (activeDreReport?.accounts || [])
    .filter((account) => account.type === 'indirect' && account.includedInAllocation);
  const manualTotal = manualExpenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
  const dreTotal = includedDreAccounts.reduce((sum, account) => sum + (Number(account.monthlyAverage) || 0), 0);
  const totalMonthlyExpenses = manualTotal + dreTotal;
  const productiveHours = Number(parameters.productiveHours) || 0;
  const monthlyRevenue = Number(parameters.monthlyRevenue) || 0;
  const hasManual = manualExpenses.length > 0;
  const hasDre = includedDreAccounts.length > 0;

  return {
    expenses,
    totalMonthlyExpenses,
    custo_hora: productiveHours > 0 ? totalMonthlyExpenses / productiveHours : 0,
    percentual_despesa_fixa: monthlyRevenue > 0 ? (totalMonthlyExpenses / monthlyRevenue) * 100 : 0,
    metodo_rateio_padrao: parameters.method || DEFAULT_RATEIO_PARAMETERS.method,
    dataOrigin: hasManual && hasDre ? 'Ambos'
      : hasManual ? 'Lista Manual'
        : hasDre ? 'DRE Importado' : 'Sem origem ativa',
    includedDreAccounts,
  };
}

export function suggestedSellingPrice(cost, markupPercent, rateio = {}) {
  const basePrice = Number(cost) * (1 + (Number(markupPercent) || 0) / 100);
  if (rateio.metodo_rateio_padrao !== 'percentage') return basePrice;
  const divisor = 1 - (Number(rateio.percentual_despesa_fixa) || 0) / 100;
  return divisor > 0 ? basePrice / divisor : null;
}

export function calculateProductUnitCost(product, baseCost, rateio = {}) {
  if (product.status === 'inactive' || product.status === 'draft' || !product.rateioEnabled) return baseCost;
  if (rateio.metodo_rateio_padrao !== 'hour') return baseCost;
  const productionHours = Math.max(0, Number(product.productionHoursPerUnit) || 0);
  return baseCost + (Number(rateio.custo_hora) || 0) * productionHours;
}

export function useRateioIndireto({ expenses, activeDreReport, parameters }) {
  return useMemo(
    () => calculateRateioIndireto({ expenses, activeDreReport, parameters }),
    [expenses, activeDreReport, parameters],
  );
}
