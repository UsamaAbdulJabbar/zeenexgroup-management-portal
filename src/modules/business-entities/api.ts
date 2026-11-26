import { supabase } from '@/services/supabase/client';
import type {
  BusinessEntity, Currency, EntityPerformance, EntityStatus, IntegrationRow, PaymentSettingsRow, TaxSettingsRow,
} from '@/types/database';
import type { EntityFormValues } from '@/lib/validation/entity';

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const entityKeys = {
  all: ['entities'] as const,
  detail: (id: string) => ['entities', id] as const,
  history: (id: string) => ['entities', id, 'history'] as const,
  integrations: (id: string) => ['entities', id, 'integrations'] as const,
  performance: (from: string, to: string) => ['entity-performance', from, to] as const,
  currencies: ['currencies'] as const,
};

export async function listEntities(): Promise<BusinessEntity[]> {
  return unwrap(await supabase.from('business_entities_current').select('*').order('name'));
}

export async function getEntity(id: string): Promise<BusinessEntity | null> {
  return unwrap(await supabase.from('business_entities_current').select('*').eq('id', id).maybeSingle());
}

export async function listCurrencies(): Promise<Currency[]> {
  return unwrap(await supabase.from('currencies').select('*').eq('is_active', true).order('code'));
}

export async function getSettingsHistory(id: string): Promise<{ payment: PaymentSettingsRow[]; tax: TaxSettingsRow[] }> {
  const [p, t] = await Promise.all([
    supabase.from('entity_payment_settings').select('*').eq('entity_id', id).order('effective_from', { ascending: false }).order('created_at', { ascending: false }),
    supabase.from('entity_tax_settings').select('*').eq('entity_id', id).order('effective_from', { ascending: false }).order('created_at', { ascending: false }),
  ]);
  return { payment: unwrap(p), tax: unwrap(t) };
}

export async function getIntegrations(id: string): Promise<IntegrationRow[]> {
  return unwrap(await supabase.from('entity_platform_integrations').select('*').eq('entity_id', id));
}

export async function getEntityPerformance(from: string, to: string): Promise<EntityPerformance[]> {
  return unwrap(await supabase.rpc('get_entity_performance', { p_from: from, p_to: to }));
}

/** Creates (id = null) or updates an entity and its VERSIONED payment/tax settings in one DB transaction. */
export async function saveEntity(id: string | null, v: EntityFormValues): Promise<string> {
  const { name, logo_url, domain, country, description, platform, supplier_name, supplier_country,
    selling_currency, supplier_currency, reporting_currency, status } = v;
  const res = await supabase.rpc('save_business_entity', {
    p_id: id,
    p_entity: { name, logo_url, domain, country, description, platform, supplier_name, supplier_country, selling_currency, supplier_currency, reporting_currency, status },
    p_payment: { mdr_percentage: v.mdr_percentage, fixed_fee: v.fixed_fee, fee_currency: v.fee_currency, calculation_base: v.mdr_base, payment_provider: v.payment_provider },
    p_tax: { vat_percentage: v.vat_percentage, tax_treatment: v.tax_treatment },
  });
  return unwrap(res) as string;
}

export async function setEntityStatus(id: string, status: EntityStatus): Promise<void> {
  const { error } = await supabase.rpc('set_entity_status', { p_id: id, p_status: status });
  if (error) throw new Error(error.message);
}

export function entityToForm(e: BusinessEntity): EntityFormValues {
  return {
    name: e.name, logo_url: e.logo_url ?? '', domain: e.domain ?? '', country: e.country ?? '', description: e.description ?? '',
    platform: e.platform, supplier_name: e.supplier_name ?? '', supplier_country: e.supplier_country ?? '',
    selling_currency: e.selling_currency ?? '', supplier_currency: e.supplier_currency ?? '', reporting_currency: e.reporting_currency,
    status: e.status,
    vat_percentage: String(e.vat_percentage ?? '0'), tax_treatment: e.tax_treatment ?? 'inclusive',
    mdr_percentage: String(e.mdr_percentage ?? '0'), mdr_base: (e.calculation_base as EntityFormValues['mdr_base']) ?? 'tax_inclusive_total',
    fixed_fee: String(e.fixed_fee ?? '0'), fee_currency: e.fee_currency ?? 'GBP', payment_provider: e.payment_provider ?? '',
  };
}
