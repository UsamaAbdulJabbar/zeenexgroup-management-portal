import * as React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { errorMessage } from '@/services/supabase/client';
import {
  ENTITY_STATUSES, MDR_BASES, PLATFORMS, emptyEntityForm, validateEntityForm,
  type EntityFormErrors, type EntityFormValues,
} from '@/lib/validation/entity';
import { entityToForm } from './api';
import { useCurrencies, useEntity, useSaveEntity } from './hooks';

const FINANCIAL_KEYS: (keyof EntityFormValues)[] = ['vat_percentage', 'tax_treatment', 'mdr_percentage', 'mdr_base', 'fixed_fee', 'fee_currency', 'payment_provider'];

export default function EntityFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const nav = useNavigate();
  const existing = useEntity(id);
  const currencies = useCurrencies();
  const save = useSaveEntity(id ?? null);
  const [values, setValues] = React.useState<EntityFormValues>(emptyEntityForm);
  const [initial, setInitial] = React.useState<EntityFormValues | null>(null);
  const [errors, setErrors] = React.useState<EntityFormErrors>({});
  const [serverError, setServerError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (existing.data) { const f = entityToForm(existing.data); setValues(f); setInitial(f); }
  }, [existing.data]);

  const set = <K extends keyof EntityFormValues>(k: K, v: EntityFormValues[K]) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const bind = (k: keyof EntityFormValues) => ({
    id: k, value: values[k], 'aria-invalid': !!errors[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(k, e.target.value as never),
  });

  const financialChanged = !!initial && FINANCIAL_KEYS.some((k) => initial[k] !== values[k]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const r = validateEntityForm(values);
    if (!r.ok) {
      setErrors(r.errors);
      document.getElementById(Object.keys(r.errors)[0]!)?.focus();
      return;
    }
    try {
      const savedId = await save.mutateAsync(r.data);
      nav(`/entities/${savedId}`, { replace: true });
    } catch (err) { setServerError(errorMessage(err)); }
  };

  if (editing && existing.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-64" /></div>;
  if (editing && (existing.error || !existing.data)) return <ErrorState message={existing.error ? errorMessage(existing.error) : 'Business not found, or you do not have access to it.'} />;

  const curOptions = (currencies.data ?? []).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>);

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <PageHeader title={editing ? `Edit ${initial?.name ?? 'business'}` : 'Add business'}
        description="Nothing here is hard-coded: new businesses appear in every filter, report and dashboard automatically." />
      {serverError && <ErrorState message={serverError} />}

      <Card>
        <CardHeader><CardTitle>Business details</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" htmlFor="name" required error={errors.name}><Input {...bind('name')} autoFocus /></Field>
          <Field label="Status" htmlFor="status" error={errors.status} hint="Only Active businesses can receive new orders."><Select {...bind('status')}>{ENTITY_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select></Field>
          <Field label="Domain" htmlFor="domain" error={errors.domain}><Input {...bind('domain')} placeholder="https://example.com" inputMode="url" /></Field>
          <Field label="Logo URL" htmlFor="logo_url" error={errors.logo_url} hint="Paste an image link. File upload arrives with the document-management phase."><Input {...bind('logo_url')} inputMode="url" /></Field>
          <Field label="Selling country" htmlFor="country" error={errors.country}><Input {...bind('country')} placeholder="United Kingdom" /></Field>
          <Field label="Ecommerce platform" htmlFor="platform" error={errors.platform}><Select {...bind('platform')}>{PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</Select></Field>
          <Field label="Description" htmlFor="description" error={errors.description} className="sm:col-span-2"><Textarea {...bind('description')} /></Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Supplier & currencies</CardTitle><CardDescription>Supplier costs are stored in the supplier currency and converted to the reporting currency using a saved exchange rate.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Supplier" htmlFor="supplier_name" error={errors.supplier_name}><Input {...bind('supplier_name')} placeholder="CJ Dropshipping" /></Field>
          <Field label="Supplier country" htmlFor="supplier_country" error={errors.supplier_country}><Input {...bind('supplier_country')} /></Field>
          <span className="hidden lg:block" />
          <Field label="Selling currency" htmlFor="selling_currency" error={errors.selling_currency}><Select {...bind('selling_currency')}><option value="">Not set</option>{curOptions}</Select></Field>
          <Field label="Supplier currency" htmlFor="supplier_currency" error={errors.supplier_currency}><Select {...bind('supplier_currency')}><option value="">Not set</option>{curOptions}</Select></Field>
          <Field label="Reporting currency" htmlFor="reporting_currency" required error={errors.reporting_currency}><Select {...bind('reporting_currency')}>{curOptions}</Select></Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>VAT, MDR & processing fees</CardTitle>
          <CardDescription>Each change is saved as a new dated version. Orders already recorded keep the rates they were saved with.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="VAT %" htmlFor="vat_percentage" required error={errors.vat_percentage}><Input {...bind('vat_percentage')} inputMode="decimal" /></Field>
          <Field label="Prices are" htmlFor="tax_treatment" hint="Whether listed selling prices already include VAT."><Select {...bind('tax_treatment')}><option value="inclusive">VAT-inclusive</option><option value="exclusive">VAT-exclusive</option></Select></Field>
          <span className="hidden lg:block" />
          <Field label="MDR %" htmlFor="mdr_percentage" required error={errors.mdr_percentage}><Input {...bind('mdr_percentage')} inputMode="decimal" /></Field>
          <Field label="MDR calculated on" htmlFor="mdr_base" error={errors.mdr_base}><Select {...bind('mdr_base')}>{MDR_BASES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</Select></Field>
          <Field label="Payment provider" htmlFor="payment_provider" error={errors.payment_provider}><Input {...bind('payment_provider')} placeholder="e.g. Stripe, PayPal" /></Field>
          <Field label="Fixed fee per order" htmlFor="fixed_fee" required error={errors.fixed_fee}><Input {...bind('fixed_fee')} inputMode="decimal" /></Field>
          <Field label="Fee currency" htmlFor="fee_currency" required error={errors.fee_currency}><Select {...bind('fee_currency')}>{curOptions}</Select></Field>
        </CardContent>
        {financialChanged && (
          <div role="status" className="border-t border-border bg-warning/10 px-5 py-3 text-sm">
            Saving will create a <strong>new version</strong> of these settings effective today. Existing orders are not recalculated.
          </div>
        )}
      </Card>

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => nav(editing ? `/entities/${id}` : '/entities')}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>{editing ? 'Save changes' : 'Create business'}</Button>
      </div>
    </form>
  );
}
