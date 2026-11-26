import { D, Dec, MoneyInput, allocateProportionally, dec, pct, round, safePercent, sum, STORAGE_DP } from './money';

/**
 * ORDER FINANCIAL ENGINE  (see docs/FINANCIAL_CALCULATIONS.md)
 *
 * Everything is computed in the SELLING/REPORTING currency (GBP) except the supplier "src" fields,
 * which stay in the supplier currency (USD) and are converted with the exchange rate supplied here.
 * The caller passes in the entity's settings AS THEY ARE AT SAVE TIME; the order stores that snapshot,
 * so later settings changes never recalculate historical orders.
 */
export type MdrBase =
  | 'product_subtotal'      // sum(qty x unit price), before discounts
  | 'discounted_subtotal'   // product subtotal - discounts
  | 'shipping_charges'      // customer shipping charge only
  | 'tax_inclusive_total'   // everything the customer paid (incl. VAT)
  | 'tax_exclusive_total';  // everything the customer paid, minus VAT
export type TaxTreatment = 'inclusive' | 'exclusive';
export type SupplierShippingMethod = 'per_order' | 'per_item';

export interface OrderItemInput {
  quantity: number;
  unitPrice: MoneyInput;            // selling price per item (selling currency)
  lineDiscount?: MoneyInput;        // discount applied to this line only
  unitSupplierCost: MoneyInput;     // supplier currency
  supplierShippingPerItem?: MoneyInput; // supplier currency; used only when method = per_item
}

export interface OrderInput {
  items: OrderItemInput[];
  orderDiscount?: MoneyInput;       // order-level discount, allocated across items proportionally
  customerShipping?: MoneyInput;    // shipping charged to the customer
  supplierShippingMethod?: SupplierShippingMethod;
  supplierShippingCost?: MoneyInput; // supplier currency; used when method = per_order (the actual charge)
  exchangeRate: MoneyInput;         // supplier currency -> selling currency (e.g. USD->GBP 0.75)
  vatRate: MoneyInput;              // percent, e.g. 20
  taxTreatment: TaxTreatment;
  mdrPercentage: MoneyInput;        // percent, e.g. 3
  mdrBase: MdrBase;
  fixedFee: MoneyInput;             // already in the selling currency
  otherPaymentFees?: MoneyInput;
  otherOrderCosts?: MoneyInput;
  refundAmount?: MoneyInput;        // gross amount returned to the customer (selling currency)
}

export interface OrderItemResult {
  lineSubtotal: Dec;        // qty x unit price
  lineDiscount: Dec;        // line discount + allocated share of the order discount
  lineNet: Dec;             // lineSubtotal - lineDiscount
  supplierCostSrc: Dec;     // supplier currency
  supplierCost: Dec;        // converted
}

export interface OrderResult {
  items: OrderItemResult[];
  productSubtotal: Dec;
  discountTotal: Dec;
  discountedSubtotal: Dec;
  customerShipping: Dec;
  grossSales: Dec;          // total paid by the customer, incl. VAT
  vatCollected: Dec;        // NOT revenue
  refundAmount: Dec;
  refundedVat: Dec;
  netSalesRevenue: Dec;     // ex-VAT, after refunds
  supplierProductCostSrc: Dec;
  supplierShippingCostSrc: Dec;
  supplierProductCost: Dec; // converted
  supplierShippingCost: Dec;
  totalSupplierCost: Dec;
  mdrBaseAmount: Dec;
  mdrAmount: Dec;
  fixedFee: Dec;
  otherPaymentFees: Dec;
  totalPaymentFees: Dec;
  otherOrderCosts: Dec;
  orderProfit: Dec;
  profitMargin: Dec;        // percent of net sales revenue; 0 when revenue <= 0
  lossAmount: Dec;          // positive number when profit < 0, else 0
  warnings: string[];
}

export class OrderValidationError extends Error {}

const r = (v: MoneyInput) => round(v, STORAGE_DP);

export function calculateOrder(input: OrderInput): OrderResult {
  const warnings: string[] = [];
  if (!input.items.length) throw new OrderValidationError('An order needs at least one item');
  const rate = dec(input.exchangeRate);
  if (rate.lessThanOrEqualTo(0)) throw new OrderValidationError('Exchange rate must be greater than zero');
  const vatRate = dec(input.vatRate);
  const mdrPct = dec(input.mdrPercentage);
  if (vatRate.lessThan(0) || vatRate.greaterThan(100)) throw new OrderValidationError('VAT must be between 0 and 100');
  if (mdrPct.lessThan(0) || mdrPct.greaterThan(100)) throw new OrderValidationError('MDR must be between 0 and 100');

  const method = input.supplierShippingMethod ?? 'per_order';

  // ---- Item level -----------------------------------------------------------
  const lineSubtotals = input.items.map((it) => {
    if (!Number.isInteger(it.quantity) || it.quantity <= 0) throw new OrderValidationError('Quantity must be a positive whole number');
    if (dec(it.unitPrice).lessThan(0) || dec(it.unitSupplierCost).lessThan(0)) throw new OrderValidationError('Prices and costs cannot be negative');
    return dec(it.unitPrice).times(it.quantity);
  });
  const lineDiscounts = input.items.map((it, i) => {
    const d = dec(it.lineDiscount);
    if (d.lessThan(0) || d.greaterThan(lineSubtotals[i])) throw new OrderValidationError('Line discount must be between 0 and the line subtotal');
    return d;
  });
  const afterLine = lineSubtotals.map((s, i) => s.minus(lineDiscounts[i]));
  const orderDiscount = dec(input.orderDiscount);
  if (orderDiscount.lessThan(0)) throw new OrderValidationError('Discount cannot be negative');
  if (orderDiscount.greaterThan(sum(afterLine))) throw new OrderValidationError('Order discount exceeds the order subtotal');
  const allocated = allocateProportionally(orderDiscount, afterLine, STORAGE_DP);

  const items: OrderItemResult[] = input.items.map((it, i) => {
    const supplierCostSrc = dec(it.unitSupplierCost).times(it.quantity);
    return {
      lineSubtotal: r(lineSubtotals[i]),
      lineDiscount: r(lineDiscounts[i].plus(allocated[i])),
      lineNet: r(afterLine[i].minus(allocated[i])),
      supplierCostSrc: r(supplierCostSrc),
      supplierCost: r(supplierCostSrc.times(rate)),
    };
  });

  const productSubtotal = sum(lineSubtotals);
  const discountTotal = sum(lineDiscounts).plus(orderDiscount);
  const discountedSubtotal = productSubtotal.minus(discountTotal);
  const customerShipping = dec(input.customerShipping);
  if (customerShipping.lessThan(0)) throw new OrderValidationError('Customer shipping cannot be negative');

  // ---- Customer-facing totals & VAT ------------------------------------------
  // VAT applies to the discounted subtotal + customer shipping (UK standard treatment).
  const taxable = discountedSubtotal.plus(customerShipping);
  let grossSales: Dec;
  let vat: Dec;
  if (input.taxTreatment === 'inclusive') {
    grossSales = taxable;                                   // listed prices already contain VAT
    vat = grossSales.times(vatRate).div(new D(100).plus(vatRate));
  } else {
    vat = taxable.times(vatRate).div(100);                  // VAT added on top
    grossSales = taxable.plus(vat);
  }
  vat = r(vat);
  grossSales = r(grossSales);

  // ---- Refund (gross amount returned; VAT portion refunded proportionally) -------
  const refundAmount = dec(input.refundAmount);
  if (refundAmount.lessThan(0)) throw new OrderValidationError('Refund cannot be negative');
  if (refundAmount.greaterThan(grossSales)) throw new OrderValidationError('Refund exceeds the amount paid by the customer');
  const refundedVat = grossSales.isZero() ? new D(0) : r(vat.times(refundAmount).div(grossSales));
  // Net revenue excludes VAT and is reduced only by the ex-VAT part of the refund (no double deduction).
  const netSalesRevenue = r(grossSales.minus(vat).minus(refundAmount.minus(refundedVat)));

  // ---- Supplier costs ----------------------------------------------------------------
  const productCostSrc = sum(items.map((i) => i.supplierCostSrc));
  const shippingSrc =
    method === 'per_item'
      ? sum(input.items.map((it) => dec(it.supplierShippingPerItem).times(it.quantity)))
      : dec(input.supplierShippingCost);
  if (shippingSrc.lessThan(0)) throw new OrderValidationError('Supplier shipping cannot be negative');
  const supplierProductCost = r(productCostSrc.times(rate));
  const supplierShippingCost = r(shippingSrc.times(rate));
  const totalSupplierCost = r(supplierProductCost.plus(supplierShippingCost));

  // ---- Payment fees (MDR is kept separately identifiable) ----------------------------
  const base: Record<MdrBase, Dec> = {
    product_subtotal: productSubtotal,
    discounted_subtotal: discountedSubtotal,
    shipping_charges: customerShipping,
    tax_inclusive_total: grossSales,
    tax_exclusive_total: grossSales.minus(vat),
  };
  const mdrBaseAmount = r(base[input.mdrBase]);
  const mdrAmount = r(pct(mdrBaseAmount, mdrPct));
  const fixedFee = r(dec(input.fixedFee));
  const otherPaymentFees = r(dec(input.otherPaymentFees));
  const totalPaymentFees = r(mdrAmount.plus(fixedFee).plus(otherPaymentFees));
  const otherOrderCosts = r(dec(input.otherOrderCosts));

  // ---- Profit ---------------------------------------------------------------------------
  const orderProfit = r(netSalesRevenue.minus(totalSupplierCost).minus(totalPaymentFees).minus(otherOrderCosts));
  const profitMargin = netSalesRevenue.greaterThan(0) ? safePercent(orderProfit, netSalesRevenue) : new D(0);
  const lossAmount = orderProfit.lessThan(0) ? orderProfit.abs() : new D(0);

  if (netSalesRevenue.lessThanOrEqualTo(0) && !refundAmount.isZero()) warnings.push('Order is fully refunded: supplier cost and fees remain as a loss unless recovered.');
  if (orderProfit.lessThan(0)) warnings.push('This order is loss-making.');

  return {
    items,
    productSubtotal: r(productSubtotal),
    discountTotal: r(discountTotal),
    discountedSubtotal: r(discountedSubtotal),
    customerShipping: r(customerShipping),
    grossSales,
    vatCollected: vat,
    refundAmount: r(refundAmount),
    refundedVat,
    netSalesRevenue,
    supplierProductCostSrc: r(productCostSrc),
    supplierShippingCostSrc: r(shippingSrc),
    supplierProductCost,
    supplierShippingCost,
    totalSupplierCost,
    mdrBaseAmount,
    mdrAmount,
    fixedFee,
    otherPaymentFees,
    totalPaymentFees,
    otherOrderCosts,
    orderProfit,
    profitMargin,
    lossAmount,
    warnings,
  };
}
