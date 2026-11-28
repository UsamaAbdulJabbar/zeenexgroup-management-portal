// Supabase Edge Function: ai-team (Deno). Runs one "AI employee" and saves its report + proposals.
// Agents: finance | operations | product_hunter | marketing | designer | digest (digest emails today's reports to the admins)
// Brain: Google Gemini free tier (secret GEMINI_API_KEY from aistudio.google.com). No salary / CNIC / customer details are ever sent: only business totals and product names.
// Callers: pg_cron (header x-cron-secret -> signs in as the Sync Bot) or the signed-in Admin from the AI Team page (needs Settings:edit).
// Body: { agent, date? }.   Deploy: npx supabase functions deploy ai-team --use-api --no-verify-jwt
// Secrets: GEMINI_API_KEY (+ optional GEMINI_MODEL), CRON_SECRET, SYNC_BOT_EMAIL, SYNC_BOT_PASSWORD, and for the digest SMTP_USER + SMTP_PASSWORD (or RESEND_*).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const AGENTS = ['finance', 'operations', 'product_hunter', 'marketing', 'designer'] as const;
type Agent = typeof AGENTS[number];
const TITLES: Record<Agent, string> = { finance: 'Finance Manager', operations: 'Operations Manager', product_hunter: 'Product Hunter', marketing: 'Marketing Manager', designer: 'Designer & Reel Maker' };

// ---- Gemini ---------------------------------------------------------------------------------------------------------
const API = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
async function listFlashModels(key: string): Promise<string[]> {
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } }); if (!r.ok) return [];
  const j = await r.json(); const ms = (j.models ?? []) as { name: string; supportedGenerationMethods?: string[] }[];
  return ms.filter((m) => /flash/i.test(m.name) && !/tts|live|image|audio|embed/i.test(m.name) && (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => m.name.replace('models/', '')).sort().reverse();
}
async function gemini(system: string, prompt: string, search: boolean): Promise<{ text: string; model: string }> {
  const key = Deno.env.get('GEMINI_API_KEY'); if (!key) throw new Error('GEMINI_API_KEY secret is not set (get a free key at aistudio.google.com)');
  let models = Deno.env.get('GEMINI_MODEL') ? [Deno.env.get('GEMINI_MODEL')!] : [...DEFAULT_MODELS]; let listed = false; let lastErr = '';
  for (let i = 0; i < models.length; i++) {
    for (const useSearch of search ? [true, false] : [false]) {
      const body: Record<string, unknown> = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 4096, ...(useSearch ? {} : { responseMimeType: 'application/json' }) } };
      if (useSearch) body.tools = [{ google_search: {} }];
      const r = await fetch(`${API}/models/${models[i]}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(110_000) });
      if (r.ok) {
        const j = await r.json(); const text = ((j.candidates?.[0]?.content?.parts ?? []) as { text?: string }[]).map((p) => p.text ?? '').join('').trim();
        if (text) return { text, model: models[i] }; lastErr = 'Gemini returned an empty answer'; continue;
      }
      lastErr = `Gemini ${r.status}: ${(await r.text()).slice(0, 220)}`;
      if (r.status === 429) throw new Error('Gemini free-tier limit reached for now. Try again in a few minutes. ' + lastErr);
      if (r.status === 401 || r.status === 403) { if (!useSearch) throw new Error('Gemini key rejected. ' + lastErr); }
    }
    if (i === models.length - 1 && !listed) { listed = true; const found = await listFlashModels(key); if (found.length) { models = [...models, ...found.filter((m) => !models.includes(m)).slice(0, 4)]; } }
  }
  throw new Error(lastErr || 'No Gemini model answered');
}
function parseJson(text: string): Record<string, unknown> {
  const t = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim(); const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('The AI did not return a report. Try again.');
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new Error('The AI answer was cut off or malformed. Try again.'); }
}

// ---- Roles ----------------------------------------------------------------------------------------------------------
const SHAPE = `Reply with ONE JSON object only, no prose outside it, exactly:
{"title": "short report title", "summary": "2-3 plain sentences for the business owner", "report_md": "markdown: short headings (##) and bullet points, at most 350 words",
 "proposals": [{"kind": "...", "title": "short action", "detail": "why, with the numbers", "payload": {}}], "content": [], "data": {}}`;
const BASE = `You are an AI employee of Zeenex Group, a small UK-based ecommerce group (dropshipping through CJ, stores on WooCommerce and Shopify). All money is GBP. The owners are non-technical: write simple English, short sentences, concrete numbers. Never invent numbers; use only the data given. If data is thin, say so honestly. You can only advise: a human approves every action. ${SHAPE}`;
const ROLE: Record<Agent, string> = {
  finance: `${BASE}\nROLE: Finance Manager. Review sales, order profit, fees, expenses and upcoming bills. Spot trends (this month vs last month, by business), unusual costs, and cash risks. Proposal kinds: "cost_alert", "expense_review", "cash_risk". At most 4 proposals.`,
  operations: `${BASE}\nROLE: Operations Manager. Review store health: orders stuck unfulfilled, orders still waiting for supplier cost, loss-making orders, refund rate, and whether the Woo/Shopify syncs look healthy. Proposal kinds: "ops_issue", "fix_sync", "fulfilment_delay". At most 4 proposals.`,
  product_hunter: `${BASE}\nROLE: Product Hunter. From the product performance data decide which products to keep, promote or remove (a product that loses money across at least 2 orders is a removal candidate; say clearly that profit per product is an estimate). Then suggest 3 seasonal or trending products to ADD for the UK market for the coming weeks, per business (Zeenex Mart = general store, Zeepets = pet products), using web search when available. Proposal kinds: "remove_product", "promote_product", "add_product". For add_product put {"business": "...", "why": "...", "price_idea_gbp": "..."} in payload and be honest that CJ cost is unknown until checked. At most 7 proposals.`,
  marketing: `${BASE}\nROLE: Marketing Manager. Make today's marketing plan for each business using best sellers, the season/upcoming UK events (check the date), and the team notes. report_md = the daily plan (what to push, offers to consider, posting schedule). Put in "data" an object {"briefs": [{"business": "...", "platform": "instagram|tiktok|facebook", "format": "post|reel", "product": "...", "angle": "...", "goal": "..."}]} with 3 to 5 briefs for the Designer. Proposal kinds: "campaign", "offer". At most 3 proposals (things the owner must approve, like discounts).`,
  designer: `${BASE}\nROLE: Designer and Reel Maker. Turn today's Marketing briefs into ready-to-use content. Put each piece in "content": {"business", "platform", "topic", "caption" (ready to post, with a call to action), "hashtags", "image_prompt" (a detailed prompt the owner can paste into ChatGPT image generation: subject, style, lighting, background, aspect ratio 4:5), "video_prompt" (a prompt for Google Flow/Veo, written as 3 to 4 scenes of about 8 seconds each, with camera and mood), "script" (voice-over or on-screen text for a 20-30 second reel)}. Keep claims honest: no fake reviews, no medical claims. "proposals" must be []. 3 to 5 content pieces.`,
};

// ---- Data gathering (read-only RPCs, run as the calling user) --------------------------------------------------------
// deno-lint-ignore no-explicit-any
type Sb = any;
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
async function rpc(sb: Sb, fn: string, args: Record<string, unknown>) { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(`${fn}: ${error.message}`); return data; }
async function gather(sb: Sb, agent: Agent, day: string): Promise<Record<string, unknown>> {
  const d30 = addDays(day, -30), d60 = addDays(day, -60), monthStart = `${day.slice(0, 8)}01`;
  const lastMonthEnd = addDays(monthStart, -1), lastMonthStart = `${lastMonthEnd.slice(0, 8)}01`;
  const { data: notes } = await sb.from('ai_reports').select('agent, title, summary').gte('report_date', addDays(day, -1)).order('created_at', { ascending: false }).limit(6);
  const base: Record<string, unknown> = { today: day, weekday: new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }), team_notes_from_colleagues: notes ?? [] };
  if (agent === 'finance') return { ...base,
    weekly_trend_last_30_days: await rpc(sb, 'get_trend_series', { p_from: d30, p_to: day, p_entity: null, p_grain: 'week' }),
    by_business_this_month: await rpc(sb, 'get_entity_trend_series', { p_from: monthStart, p_to: day, p_grain: 'month', p_entity: null }),
    by_business_last_month: await rpc(sb, 'get_entity_trend_series', { p_from: lastMonthStart, p_to: lastMonthEnd, p_grain: 'month', p_entity: null }),
    expenses_this_month_by_category: await rpc(sb, 'get_expense_breakdown', { p_from: monthStart, p_to: day, p_entity: null }),
    upcoming_expenses_30_days: await rpc(sb, 'get_upcoming_expenses', { p_days: 30, p_entity: null }) };
  if (agent === 'operations') return { ...base, snapshot: await rpc(sb, 'ai_ops_snapshot', {}), worst_loss_making_orders_30_days: await rpc(sb, 'get_loss_making_orders', { p_from: d30, p_to: day, p_entity: null, p_limit: 8 }) };
  if (agent === 'product_hunter') return { ...base, products_last_30_days: await rpc(sb, 'ai_product_performance', { p_from: d30, p_to: day }), products_previous_30_days: await rpc(sb, 'ai_product_performance', { p_from: d60, p_to: addDays(day, -31) }) };
  if (agent === 'marketing') return { ...base, best_sellers_last_30_days: (await rpc(sb, 'ai_product_performance', { p_from: d30, p_to: day }) as unknown[]).slice(0, 15), sales_by_business_this_month: await rpc(sb, 'get_entity_trend_series', { p_from: monthStart, p_to: day, p_grain: 'month', p_entity: null }) };
  const { data: m } = await sb.from('ai_reports').select('summary, body_md, data').eq('agent', 'marketing').order('report_date', { ascending: false }).limit(1).maybeSingle();
  return { ...base, marketing_plan: m?.body_md ?? '(no plan yet)', briefs: (m?.data as { briefs?: unknown })?.briefs ?? [] };
}

// ---- Mail (digest) ----------------------------------------------------------------------------------------------------
async function sendMail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  const su = Deno.env.get('SMTP_USER'); const sp = Deno.env.get('SMTP_PASSWORD'); const name = Deno.env.get('EMAIL_FROM_NAME') ?? 'Zeenex Group';
  try {
    if (su && sp) {
      const { SMTPClient } = await import('https://deno.land/x/denomailer@1.6.0/mod.ts');
      const c = new SMTPClient({ connection: { hostname: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com', port: Number(Deno.env.get('SMTP_PORT') ?? 465), tls: true, auth: { username: su, password: sp.replace(/\s+/g, '') } } });
      await c.send({ from: `${name} <${su}>`, to, subject, content: 'Please open this email in an HTML-capable mail app.', html }); await c.close(); return { ok: true };
    }
    if (!Deno.env.get('RESEND_API_KEY')) return { ok: false, error: 'Email is not set up' };
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: Deno.env.get('EMAIL_FROM'), to: [to], subject, html }) });
    return r.ok ? { ok: true } : { ok: false, error: (await r.text()).slice(0, 300) };
  } catch (e) { return { ok: false, error: String((e as Error).message ?? e).slice(0, 300) }; }
}
async function digest(sb: Sb, day: string, manual: boolean) {
  const { data: st } = await sb.from('system_settings').select('value').eq('key', 'email_settings').maybeSingle();
  const to = String((st?.value as { daily_report_recipients?: string })?.daily_report_recipients ?? '').split(/[,;\s]+/).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  if (!to.length) return { ok: false, error: 'No recipient email. Add one in Settings -> Email.' };
  const { data: reps } = await sb.from('ai_reports').select('id, agent, title, summary').eq('report_date', day);
  const { count: pending } = await sb.from('ai_proposals').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  if (!reps?.length) return { ok: false, error: 'No AI reports for today yet' };
  const rows = AGENTS.map((a) => (reps as { agent: string; title: string; summary: string }[]).find((r) => r.agent === a)).filter(Boolean) as { agent: Agent; title: string; summary: string }[];
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:620px;margin:auto;padding:24px;color:#111"><p style="margin:0;color:#6b7280;font-size:13px">Zeenex Group · AI Team</p><h2 style="margin:4px 0 16px">Your team's reports for ${esc(day)}</h2>
    ${rows.map((r) => `<div style="margin-bottom:12px;padding:14px;border-radius:14px;background:#f5f5f7"><div style="font-size:12px;color:#6b7280">${esc(TITLES[r.agent])}</div><div style="font-weight:700;margin:2px 0">${esc(r.title)}</div><div style="font-size:14px;line-height:1.5">${esc(r.summary)}</div></div>`).join('')}
    <p style="padding:12px;border-radius:12px;background:#fff7e6;color:#92400e;font-size:14px">${pending ?? 0} proposal(s) are waiting for your approval in the portal (AI Team, then Approvals).</p></div>`;
  const subject = `AI Team report ${day}: ${pending ?? 0} item(s) need your approval`; const sent: string[] = []; const failed: string[] = [];
  for (const t of to) { const r = await sendMail(t, subject, html); if (r.ok) sent.push(t); else failed.push(`${t}: ${r.error}`); await sb.rpc('log_email', { p_kind: 'ai_digest', p_to: t, p_subject: subject, p_status: r.ok ? 'sent' : 'failed', p_error: r.error ?? null, p_related: manual ? null : day }); }
  return { ok: failed.length === 0, sent, failed };
}

// ---- Handler ----------------------------------------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const url = Deno.env.get('SUPABASE_URL')!; const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const body = await req.json().catch(() => ({})) as { agent?: string; date?: string };
    let sb: Sb; let manual = false; const cron = Deno.env.get('CRON_SECRET');
    if (cron && req.headers.get('x-cron-secret') === cron) {
      const { data, error } = await createClient(url, anon).auth.signInWithPassword({ email: Deno.env.get('SYNC_BOT_EMAIL') ?? '', password: Deno.env.get('SYNC_BOT_PASSWORD') ?? '' });
      if (error || !data.session) return json({ ok: false, error: `Bot login failed: ${error?.message ?? 'no session'}` });
      sb = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
    } else {
      sb = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
      const { data: u } = await sb.auth.getUser(); if (!u.user) return json({ ok: false, error: 'Forbidden' }, 403);
      const { data: can } = await sb.rpc('has_permission', { p_module: 'settings', p_action: 'edit' }); if (!can) return json({ ok: false, error: 'You need Settings edit permission' }, 403);
      manual = true;
    }
    const { data: tzRow } = await sb.from('system_settings').select('value').eq('key', 'reporting_timezone').maybeSingle();
    const tz = String(tzRow?.value ?? 'Europe/London'); const day = body.date ?? new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    if (body.agent === 'digest') return json(await digest(sb, day, manual));
    const agent = body.agent as Agent; if (!AGENTS.includes(agent)) return json({ ok: false, error: `Unknown agent. Use one of: ${AGENTS.join(', ')}, digest` });

    const data = await gather(sb, agent, day);
    const prompt = `Here is today's data for you, as JSON. Do your job now.\n\n${JSON.stringify(data).slice(0, 30000)}`;
    const { text, model } = await gemini(ROLE[agent], prompt, agent === 'product_hunter');
    const out = parseJson(text);
    const arr = (v: unknown) => (Array.isArray(v) ? v : []);
    const id = await rpc(sb, 'ai_save_report', { p_agent: agent, p_date: day, p_title: String(out.title ?? TITLES[agent]), p_summary: String(out.summary ?? ''), p_body: String(out.report_md ?? ''), p_data: typeof out.data === 'object' && out.data ? out.data : {}, p_proposals: arr(out.proposals).slice(0, 8), p_content: arr(out.content).slice(0, 6), p_model: model });
    return json({ ok: true, agent, report_id: id, model, proposals: arr(out.proposals).length, content: arr(out.content).length });
  } catch (e) { const m = String((e as Error).message ?? e); return json({ ok: false, error: /abort|timed out|timeout/i.test(m) ? 'Gemini took too long to answer. Try again in a minute.' : m }); }
});
