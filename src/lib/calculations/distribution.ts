import { Dec, MoneyInput, PAYOUT_DP, allocateProportionally, dec, sum } from './money';

/**
 * MONTHLY PROFIT DISTRIBUTION  (spec part 12)
 *   Net Distributable Profit = Order Profit - Operating Expenses - Other Adjustments
 * Expenses are deducted exactly once; the reserve is an ALLOCATION of profit, not an expense.
 * If the result is zero or negative no payouts are produced (never negative payouts).
 */
export interface AllocationRule {
  key: string;                       // 'reserve' or a shareholder id
  type: 'reserve' | 'shareholder';
  label: string;
  percentage: MoneyInput;            // e.g. 50, 25, 25 - must total exactly 100
}

export interface DistributionResult {
  totalOrderProfit: Dec;
  operatingExpenses: Dec;
  adjustments: Dec;
  netDistributableProfit: Dec;       // may be negative (reported as-is)
  distributable: boolean;
  lines: { key: string; type: AllocationRule['type']; label: string; percentage: Dec; amount: Dec }[];
}

export class AllocationRuleError extends Error {}

export function validateAllocationRules(rules: AllocationRule[]): void {
  if (!rules.length) throw new AllocationRuleError('At least one allocation rule is required');
  if (rules.some((r) => dec(r.percentage).lessThan(0))) throw new AllocationRuleError('Allocation percentages cannot be negative');
  const total = sum(rules.map((r) => r.percentage));
  if (!total.equals(100)) throw new AllocationRuleError(`Allocation percentages must total 100% (currently ${total.toString()}%)`);
}

export function distributeProfit(params: {
  totalOrderProfit: MoneyInput;
  operatingExpenses: MoneyInput;
  otherAdjustments?: MoneyInput;     // positive reduces distributable profit, negative increases it
  rules: AllocationRule[];
}): DistributionResult {
  validateAllocationRules(params.rules);
  const totalOrderProfit = dec(params.totalOrderProfit);
  const operatingExpenses = dec(params.operatingExpenses);
  const adjustments = dec(params.otherAdjustments);
  const net = totalOrderProfit.minus(operatingExpenses).minus(adjustments);
  const distributable = net.greaterThan(0);

  const amounts = distributable
    ? allocateProportionally(net, params.rules.map((r) => r.percentage), PAYOUT_DP)
    : params.rules.map(() => dec(0));

  return {
    totalOrderProfit,
    operatingExpenses,
    adjustments,
    netDistributableProfit: net,
    distributable,
    lines: params.rules.map((r, i) => ({
      key: r.key, type: r.type, label: r.label, percentage: dec(r.percentage), amount: amounts[i],
    })),
  };
}
