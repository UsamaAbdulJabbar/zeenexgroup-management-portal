-- OPTIONAL starter configuration for the three current businesses.
-- This is DATA, not code: edit or delete these rows freely from the Business Entities screen.
-- Run once after the migrations. Zeehomes is left in 'pending_setup' because its details are not yet known.
do $$
declare v_mart uuid; v_pets uuid; v_homes uuid;
begin
  insert into public.business_entities (name, domain, country, platform, supplier_name, supplier_country, selling_currency, supplier_currency, reporting_currency, status)
  values ('Zeenex Mart','https://zeenexmart.com','United Kingdom','woocommerce','CJ Dropshipping','China','GBP','USD','GBP','active')
  returning id into v_mart;
  insert into public.entity_payment_settings (entity_id, mdr_percentage, fixed_fee, fee_currency) values (v_mart, 2, 0, 'GBP');
  insert into public.entity_tax_settings (entity_id, vat_percentage, tax_treatment) values (v_mart, 0, 'inclusive');

  insert into public.business_entities (name, domain, country, platform, supplier_name, supplier_country, selling_currency, supplier_currency, reporting_currency, status)
  values ('Zeepets','https://zeepets.shop','United Kingdom','shopify','CJ Dropshipping','China','GBP','USD','GBP','active')
  returning id into v_pets;
  insert into public.entity_payment_settings (entity_id, mdr_percentage, fixed_fee, fee_currency) values (v_pets, 3, 1, 'GBP');
  insert into public.entity_tax_settings (entity_id, vat_percentage, tax_treatment) values (v_pets, 0, 'inclusive');

  insert into public.business_entities (name, reporting_currency, status) values ('Zeehomes','GBP','pending_setup')
  returning id into v_homes;
  insert into public.entity_payment_settings (entity_id, mdr_percentage, fixed_fee, fee_currency) values (v_homes, 0, 0, 'GBP');
  insert into public.entity_tax_settings (entity_id, vat_percentage, tax_treatment) values (v_homes, 0, 'inclusive');
end $$;
-- NOTE: VAT is set to 0% and fixed fee for Zeenex Mart to 0 as placeholders (spec says "to be configured").
-- Set the real values in Business Entities -> Edit.
