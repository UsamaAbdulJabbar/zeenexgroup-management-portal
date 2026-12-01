// Supabase Edge Function: daily-tasks (Deno). The "store care" day for the person who lists products and runs social media.
//   mode 'morning' (default): audit both stores' products -> save issues -> build today's checklist -> email it.
//   mode 'evening'          : if tasks are still not done, email a reminder.   mode 'audit': only re-check the stores.
// Runs from pg_cron (x-cron-secret -> signs in as the Sync Bot) or from the portal as a Settings editor.
// Read-only on the stores: it never edits a product, it only reads them and tells the person what to fix.
// Secrets used: CRON_SECRET, SYNC_BOT_EMAIL, SYNC_BOT_PASSWORD, WOOCOMMERCE_API_CONFIGURATION, SHOPIFY_CONFIGURATION,
//               SMTP_USER + SMTP_PASSWORD (Gmail) or RESEND_API_KEY + EMAIL_FROM, optional APP_URL (your Vercel address).
// Deploy:  npx supabase functions deploy daily-tasks --use-api --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { auditProduct, buildTasks, findingSummary, type Finding, type OpenFinding, type Product } from './audit.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
// deno-lint-ignore no-explicit-any
type Any = any;

async function sendMail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  const su = Deno.env.get('SMTP_USER'); const sp = Deno.env.get('SMTP_PASSWORD'); const name = Deno.env.get('EMAIL_FROM_NAME') ?? 'Zeenex Group';
  try {
    if (su && sp) {
      const { SMTPClient } = await import('https://deno.land/x/denomailer@1.6.0/mod.ts');
      const c = new SMTPClient({ connection: { hostname: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com', port: Number(Deno.env.get('SMTP_PORT') ?? 465), tls: true, auth: { username: su, password: sp.replace(/\s+/g, '') } } });
      await c.send({ from: `${name} <${su}>`, to, subject, content: 'Please open this email in an HTML-capable mail app.', html }); await c.close(); return { ok: true };
    }
    if (!Deno.env.get('RESEND_API_KEY') || !Deno.env.get('EMAIL_FROM')) return { ok: false, error: 'Email is not set up (SMTP_USER + SMTP_PASSWORD secrets)' };
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: Deno.env.get('EMAIL_FROM'), to: [to], subject, html }) });
    return r.ok ? { ok: true } : { ok: false, error: (await r.text()).slice(0, 300) };
  } catch (e) { return { ok: false, error: String((e as Error).message ?? e).slice(0, 300) }; }
}

// ---------- store readers (read-only) ----------
async function readWoo(): Promise<{ products: Product[]; error?: string; skipped?: boolean }> {
  const raw = Deno.env.get('WOOCOMMERCE_API_CONFIGURATION'); if (!raw) return { products: [], skipped: true };
  let cfg: { site_url: string; consumer_key: string; consumer_secret: string }; try { cfg = JSON.parse(raw); } catch { return { products: [], error: 'WOOCOMMERCE_API_CONFIGURATION is not valid JSON' }; }
  const base = cfg.site_url.replace(/\/+$/, ''); const basic = 'Basic ' + btoa(`${cfg.consumer_key}:${cfg.consumer_secret}`); const all: Any[] = [];
  for (let page = 1; page <= 8; page++) {
    const r = await fetch(`${base}/wp-json/wc/v3/products?per_page=100&page=${page}&status=publish`, { headers: { Authorization: basic } });
    if (!r.ok) return { products: [], error: `WooCommerce answered HTTP ${r.status}. Check the API key allows reading products.` };
    const rows = await r.json(); all.push(...rows); if (rows.length < 100) break;
  }
  const metaVal = (p: Any, keys: string[]) => { for (const k of keys) { const m = (p.meta_data ?? []).find((x: Any) => x.key === k); if (m && typeof m.value === 'string') return m.value as string; } return null; };
  const seoReadable = all.some((p) => p.yoast_head_json || (p.meta_data ?? []).some((m: Any) => /^(rank_math_|_?yoast_wpseo_|_aioseo_)/.test(String(m.key))));
  const products = all.map((p): Product => {
    const yo = p.yoast_head_json as Any | undefined;
    return {
      ref: String(p.id), name: String(p.name ?? ''), url: p.permalink, descriptionHtml: String(p.description ?? ''), shortDescription: String(p.short_description ?? ''), seoReadable,
      metaTitle: metaVal(p, ['rank_math_title', '_yoast_wpseo_title', '_aioseo_title']) ?? (yo?.title ?? null),
      metaDescription: metaVal(p, ['rank_math_description', '_yoast_wpseo_metadesc', '_aioseo_description']) ?? (yo?.description ?? null),
      tags: (p.tags ?? []).map((t: Any) => t.name), imageCount: (p.images ?? []).length, imagesMissingAlt: (p.images ?? []).filter((i: Any) => !String(i.alt ?? '').trim()).length,
      price: p.price !== '' && p.price != null ? Number(p.price) : (p.regular_price ? Number(p.regular_price) : null),
      category: (p.categories ?? [])[0]?.name ?? '',
    };
  });
  return { products };
}

async function readShopify(): Promise<{ products: Product[]; error?: string; skipped?: boolean }> {
  const raw = Deno.env.get('SHOPIFY_CONFIGURATION'); if (!raw) return { products: [], skipped: true };
  let cfg: { shop_domain: string; client_id: string; client_secret: string }; try { cfg = JSON.parse(raw); } catch { return { products: [], error: 'SHOPIFY_CONFIGURATION is not valid JSON' }; }
  const shop = cfg.shop_domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const tr = await fetch(`https://${shop}/admin/oauth/access_token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: cfg.client_id, client_secret: cfg.client_secret, grant_type: 'client_credentials' }) });
  const token = (await tr.json().catch(() => null))?.access_token; if (!token) return { products: [], error: 'Shopify login failed (check client id/secret)' };
  const query = `query($after:String){products(first:100,after:$after,query:"status:active"){nodes{id title handle onlineStoreUrl descriptionHtml tags productType seo{title description} media(first:10){nodes{alt}} priceRangeV2{minVariantPrice{amount}}} pageInfo{hasNextPage endCursor}}}`;
  const products: Product[] = []; let after: string | null = null;
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`https://${shop}/admin/api/2025-10/graphql.json`, { method: 'POST', headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables: { after } }) });
    const j = await r.json().catch(() => null);
    if (!r.ok || j?.errors) return { products: [], error: `Shopify said: ${JSON.stringify(j?.errors ?? r.status).slice(0, 220)}. The Shopify app needs the read_products permission.` };
    for (const n of j.data.products.nodes as Any[]) {
      const media = n.media?.nodes ?? [];
      products.push({ ref: String(n.id).split('/').pop()!, name: n.title, url: n.onlineStoreUrl ?? `https://${shop}/products/${n.handle}`, descriptionHtml: n.descriptionHtml ?? '', seoReadable: true,
        metaTitle: n.seo?.title ?? null, metaDescription: n.seo?.description ?? null, tags: n.tags ?? [], imageCount: media.length, imagesMissingAlt: media.filter((m: Any) => !String(m.alt ?? '').trim()).length,
        price: n.priceRangeV2?.minVariantPrice?.amount != null ? Number(n.priceRangeV2.minVariantPrice.amount) : null, category: n.productType ?? '' });
    }
    if (!j.data.products.pageInfo.hasNextPage) break; after = j.data.products.pageInfo.endCursor;
  }
  return { products };
}

const dayIn = (tz: string, d = new Date()) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); } catch { return d.toISOString().slice(0, 10); } };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const body = (await req.json().catch(() => ({}))) as { mode?: string; test?: boolean };
    let sb: Any; const cron = req.headers.get('x-cron-secret');
    if (cron) {
      if (!Deno.env.get('CRON_SECRET') || cron !== Deno.env.get('CRON_SECRET')) return json({ ok: false, error: 'Forbidden' }, 403);
      const email = Deno.env.get('SYNC_BOT_EMAIL'); const password = Deno.env.get('SYNC_BOT_PASSWORD'); if (!email || !password) return json({ ok: false, error: 'SYNC_BOT_EMAIL / SYNC_BOT_PASSWORD are not set' });
      const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email, password }); if (error || !data.session) return json({ ok: false, error: `Bot login failed: ${error?.message}` });
      sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
    } else {
      const auth = req.headers.get('Authorization'); if (!auth) return json({ ok: false, error: 'Not signed in' }, 401);
      sb = createClient(url, anon, { global: { headers: { Authorization: auth } } });
      const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Not signed in' }, 401);
    }
    const mode = body.mode === 'evening' || body.mode === 'audit' ? body.mode : 'morning';
    const { data: st } = await sb.from('system_settings').select('key,value').in('key', ['task_settings', 'email_settings']);
    const cfg = (st?.find((r: Any) => r.key === 'task_settings')?.value ?? {}) as { enabled?: boolean; assignee_id?: string | null; email?: string; morning_email?: boolean; evening_reminder?: boolean; timezone?: string };
    if (cfg.enabled === false && !body.test) return json({ ok: true, skipped: 'Daily tasks are switched off' });
    const tz = cfg.timezone || 'Asia/Karachi'; const today = dayIn(tz); const date = new Date(`${today}T12:00:00Z`);
    const test = !!body.test; const related = test ? null : today;

    const { data: prof } = cfg.assignee_id ? await sb.from('profiles').select('id,full_name,email').eq('id', cfg.assignee_id).maybeSingle() : { data: null };
    const to = (cfg.email || prof?.email || '').trim(); const first = String(prof?.full_name ?? 'there').split(' ')[0];
    const app = (Deno.env.get('APP_URL') ?? '').replace(/\/+$/, ''); const openBtn = app ? `<p style="margin:18px 0 0"><a href="${esc(app)}/tasks" style="background:#FF6A00;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:600">Open my tasks</a></p>` : '';
    const shell = (title: string, inner: string) => `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:600px;margin:auto;padding:24px;color:#111"><p style="margin:0;color:#6b7280;font-size:13px">Zeenex Group · Daily tasks</p><h2 style="margin:4px 0 14px">${esc(title)}</h2>${inner}${openBtn}</div>`;
    const list = (rows: Any[]) => rows.map((t) => `<div style="margin-bottom:8px;padding:12px 14px;border-radius:12px;background:#f5f5f7"><b>${esc(t.title)}</b>${t.task_date < today ? ' <span style="color:#b45309;font-size:12px">(from earlier)</span>' : ''}${t.details ? `<div style="font-size:12.5px;color:#6b7280;margin-top:4px;white-space:pre-line">${esc(String(t.details).slice(0, 400))}</div>` : ''}</div>`).join('');

    // ---------- evening reminder ----------
    if (mode === 'evening') {
      if (!cfg.assignee_id) return json({ ok: false, error: 'Choose who receives the tasks (Tasks page → Setup).' });
      const since = new Date(date.getTime() - 7 * 864e5).toISOString().slice(0, 10);
      const { data: open_ } = await sb.from('staff_tasks').select('title,details,task_date,status').eq('assignee_id', cfg.assignee_id).eq('status', 'todo').gte('task_date', since).lte('task_date', today).order('task_date', { ascending: false });
      if (!open_?.length) return json({ ok: true, mode, pending: 0, note: 'Everything is done, no reminder needed.' });
      if (cfg.evening_reminder === false && !test) return json({ ok: true, skipped: 'Evening reminder is off', pending: open_.length });
      if (!to) return json({ ok: false, error: 'No email address for the task owner' });
      const subject = `Reminder: ${open_.length} task${open_.length === 1 ? '' : 's'} not done yet`;
      const r = await sendMail(to, subject, shell(`${first}, ${open_.length} task${open_.length === 1 ? ' is' : 's are'} still open`, `<p style="color:#374151">The day is nearly over. Please finish these or mark them done in the portal:</p>${list(open_.slice(0, 15))}${open_.length > 15 ? `<p style="color:#6b7280">…and ${open_.length - 15} more.</p>` : ''}`));
      await sb.rpc('log_email', { p_kind: 'task_evening', p_to: to, p_subject: subject, p_status: r.ok ? 'sent' : 'failed', p_error: r.error ?? null, p_related: related });
      return json({ ok: r.ok, mode, pending: open_.length, email: r.ok ? 'sent' : r.error });
    }

    // ---------- audit both stores ----------
    const { data: ents } = await sb.from('business_entities_current').select('id,name,platform');
    const results: Record<string, unknown> = {};
    for (const [platform, reader] of [['woocommerce', readWoo], ['shopify', readShopify]] as const) {
      const entity = (ents ?? []).find((e: Any) => e.platform === platform); if (!entity) continue;
      try {
        const r = await reader();
        if (r.skipped) { results[entity.name] = 'Store is not connected (secret missing)'; continue; }
        if (r.error) { results[entity.name] = { error: r.error }; continue; } // never mark issues "fixed" because a fetch failed
        const found: Finding[] = r.products.flatMap(auditProduct);
        if (platform === 'woocommerce' && r.products.length && !r.products[0].seoReadable) found.push({ product_ref: 'store', product_name: 'Whole store', field: 'store', issue: 'Meta title / description are not visible to the portal (install or enable Yoast SEO or Rank Math, then they are checked automatically)', severity: 'low' });
        const { data: applied, error } = await sb.rpc('store_findings_apply', { p_entity: entity.id, p_platform: platform, p_findings: found });
        results[entity.name] = error ? { error: error.message } : { products: r.products.length, issues: found.length, ...applied };
      } catch (e) { results[entity.name] = { error: String((e as Error).message ?? e) }; }
    }
    if (mode === 'audit') return json({ ok: true, mode, audit: results });

    // ---------- today's checklist + morning email ----------
    if (!cfg.assignee_id) return json({ ok: true, mode, audit: results, note: 'Issues were checked. Choose who receives the tasks (Tasks page → Setup) to create the daily checklist.' });
    const { data: open } = await sb.from('store_findings').select('entity_id,product_name,field,issue,severity').eq('status', 'open').order('severity');
    const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
    const ideas = buildTasks({ date, entities: ents ?? [], findings: ((open ?? []) as OpenFinding[]).sort((a, b) => rank[a.severity] - rank[b.severity]), instagram: true, igUsernames: [] });
    const { error: te } = await sb.rpc('staff_tasks_upsert', { p_assignee: cfg.assignee_id, p_date: today, p_tasks: ideas }); if (te) return json({ ok: false, error: te.message, audit: results });
    const { data: mine } = await sb.from('staff_tasks').select('title,details,task_date,status').eq('assignee_id', cfg.assignee_id).eq('status', 'todo').lte('task_date', today).order('task_date', { ascending: false }).limit(40);
    let emailed: string = 'off';
    if ((cfg.morning_email !== false || test) && to) {
      const subject = `Your tasks for ${today}: ${mine?.length ?? 0} to do`;
      const html = shell(`Good morning ${first}!`, `<p style="color:#374151">Here is today's list${open?.length ? `. The stores have <b>${open.length}</b> open product issues (${esc(findingSummary(open as OpenFinding[]))}).` : '.'}</p>${list(mine ?? [])}`);
      const r = await sendMail(to, subject, html); emailed = r.ok ? 'sent' : `failed: ${r.error}`;
      await sb.rpc('log_email', { p_kind: 'task_morning', p_to: to, p_subject: subject, p_status: r.ok ? 'sent' : 'failed', p_error: r.error ?? null, p_related: related });
    } else if (!to) emailed = 'no email address';
    return json({ ok: true, mode, date: today, tasks: ideas.length, open_issues: open?.length ?? 0, email: emailed, audit: results });
  } catch (e) { return json({ ok: false, error: String((e as Error).message ?? e) }); }
});
