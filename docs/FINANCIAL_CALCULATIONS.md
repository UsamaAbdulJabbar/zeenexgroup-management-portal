# Financial calculations (`src/lib/calculations`)

All money uses decimal arithmetic. Stored precision 4 dp, shareholder payouts 2 dp. Largest-remainder allocation guarantees parts sum exactly to the total.

## Order (`calculateOrder`)
1. Product cost (supplier ccy) = unit cost × qty per item; supplier shipping = per order **or** per item (user-selected method).
2. Supplier cost GBP = (product + shipping) × exchange rate. Example: ($10 + $5) × 0.75 = £11.25.
3. Discounts: line discount + order discount allocated proportionally across items.
4. VAT: `inclusive` → VAT = gross × r/(100+r); `exclusive` → VAT added on top. VAT is **never** revenue.
5. Net Sales Revenue = (discounted subtotal + customer shipping) − VAT − ex-VAT part of refunds.
6. MDR = MDR% × configured base (product subtotal / discounted subtotal / shipping / tax-inclusive total / tax-exclusive total).
7. Payment fees = MDR + fixed fee + other fees (MDR kept separate).
8. Order Profit = Net Revenue − supplier cost − payment fees − other order costs.
9. Margin = profit / net revenue × 100 (0 when revenue ≤ 0).

## Profit distribution (`distributeProfit`)
Net Distributable = Order Profit − Operating Expenses − Adjustments (expenses deducted once; reserve is an allocation, not an expense).
Rules must total exactly 100%. If net ≤ 0 → no payouts (never negative). Example: 2000 − 400 = 1600 → 800 / 400 / 400.

## Assumptions to confirm (not specified in the requirements)
- Customer shipping charges are treated as revenue (VAT applies to them).
- On a refund, supplier cost and fees stay as costs (the goods are normally not recovered).
- Cancelled orders are excluded from revenue **and** costs in aggregate KPIs.
- UK VAT rate / treatment per business is configured in Business Entities (seed uses 0% placeholder).
