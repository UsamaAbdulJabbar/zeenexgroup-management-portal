import { z } from 'zod';

export const PLATFORMS = [
  { value: 'shopify', label: 'Shopify' },
  { value: 'woocommerce', label: 'WooCommerce' },
  { value: 'custom_website', label: 'Custom Website' },
  { value: 'other', label: 'Other' },
] as const;

export const MDR_BASES = [
  { value: 'tax_inclusive_total', label: 'Tax-inclusive transaction amount' },
  { value: 'tax_exclusive_total', label: 'Tax-exclusive transaction amount' },
  { value: 'product_subtotal', label: 'Product subtotal' },
  { value: 'discounted_subtotal', label: 'Discounted product subtotal' },
  { value: 'shipping_charges', label: 'Shipping charges' },
] as const;

export const ENTITY_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'pending_setup', label: 'Pending setup' },
] as const;

const decimal = (label: string, max?: number) =>
  z.string().trim().min(1, `${label} is required`)
    .regex(/^\d+(\.\d{1,4})?$/, `${label} must be a number with up to 4 decimals`)
    .refine((v) => max === undefined || Number(v) <= max, `${label} cannot exceed ${max}`);

const currency = z.string().trim().regex(/^[A-Z]{3}$/, 'Choose a currency');
const optionalCurrency = z.string().trim().refine((v) => v === '' || /^[A-Z]{3}$/.test(v), 'Choose a currency');

export const entityFormSchema = z.object({
  name: z.string().trim().min(2, 'Business name is required').max(120, 'Name is too long'),
  logo_url: z.string().trim().refine((v) => v === '' || /^https?:\/\/\S+$/.test(v), 'Enter a valid http(s) URL'),
  domain: z.string().trim().refine((v) => v === '' || /^https?:\/\/[^\s.]+\.\S+$/.test(v), 'Enter a full URL, e.g. https://example.com'),
  country: z.string().trim().max(80),
  description: z.string().trim().max(1000, 'Keep the description under 1000 characters'),
  platform: z.enum(['shopify', 'woocommerce', 'custom_website', 'other']),
  supplier_name: z.string().trim().max(120),
  supplier_country: z.string().trim().max(80),
  selling_currency: optionalCurrency,
  supplier_currency: optionalCurrency,
  reporting_currency: currency,
  status: z.enum(['active', 'inactive', 'pending_setup']),
  // Financial settings (versioned in the database)
  vat_percentage: decimal('VAT', 100),
  tax_treatment: z.enum(['inclusive', 'exclusive']),
  mdr_percentage: decimal('MDR', 100),
  mdr_base: z.enum(['product_subtotal', 'discounted_subtotal', 'shipping_charges', 'tax_inclusive_total', 'tax_exclusive_total']),
  fixed_fee: decimal('Fixed fee'),
  fee_currency: currency,
  payment_provider: z.string().trim().max(120),
}).superRefine((v, ctx) => {
  if (v.status === 'active' && (!v.selling_currency || !v.supplier_currency)) {
    ctx.addIssue({ code: 'custom', path: ['selling_currency'], message: 'An active business needs selling and supplier currencies' });
  }
});

export type EntityFormValues = z.infer<typeof entityFormSchema>;
export type EntityFormErrors = Partial<Record<keyof EntityFormValues, string>>;

export const emptyEntityForm = (): EntityFormValues => ({
  name: '', logo_url: '', domain: '', country: '', description: '', platform: 'other',
  supplier_name: '', supplier_country: '', selling_currency: 'GBP', supplier_currency: 'USD', reporting_currency: 'GBP',
  status: 'pending_setup', vat_percentage: '0', tax_treatment: 'inclusive', mdr_percentage: '0', mdr_base: 'tax_inclusive_total',
  fixed_fee: '0', fee_currency: 'GBP', payment_provider: '',
});

export function validateEntityForm(values: unknown):
  | { ok: true; data: EntityFormValues }
  | { ok: false; errors: EntityFormErrors } {
  const r = entityFormSchema.safeParse(values);
  if (r.success) return { ok: true, data: r.data };
  const errors: EntityFormErrors = {};
  for (const issue of r.error.issues) {
    const key = issue.path[0] as keyof EntityFormValues;
    if (key && !errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}
