// Pure product-quality rules used by the daily-tasks function (and unit tests). No network, no Deno APIs.
export interface Product {
  ref: string; name: string; url?: string; descriptionHtml: string; shortDescription?: string;
  metaTitle: string | null; metaDescription: string | null; seoReadable: boolean;
  tags: string[]; imageCount: number; imagesMissingAlt: number; price: number | null; category?: string;
}
export interface Finding { product_ref: string; product_name: string; product_url?: string; field: 'title' | 'description' | 'meta_title' | 'meta_description' | 'tags' | 'images' | 'price' | 'category' | 'store'; issue: string; severity: 'high' | 'medium' | 'low' }

const TYPOS: Record<string, string> = { teh: 'the', recieve: 'receive', definately: 'definitely', adress: 'address', quailty: 'quality', qualitiy: 'quality', wich: 'which', becuase: 'because', seperate: 'separate', acessories: 'accessories', accesories: 'accessories', acessory: 'accessory', comfortble: 'comfortable', confortable: 'comfortable', waterproff: 'waterproof', adjustble: 'adjustable', durabel: 'durable', matterial: 'material', materail: 'material', shiping: 'shipping', freindly: 'friendly', pefect: 'perfect', perfet: 'perfect', lenght: 'length', widht: 'width', hieght: 'height', beautifull: 'beautiful', premuim: 'premium', gaurantee: 'guarantee', occassion: 'occasion' };

export const stripHtml = (h: string) => String(h ?? '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const words = (s: string) => (s.match(/[\p{L}\p{N}']+/gu) ?? []);

function textProblems(text: string, label: string): string[] {
  const out: string[] = []; const t = text ?? '';
  if (/  +/.test(t.trim())) out.push(`${label} has double spaces`);
  if (/(^\s|\s$)/.test(t) && label === 'Title') out.push('Title has a space at the start or end');
  const w = words(t.toLowerCase());
  for (let i = 1; i < w.length; i++) if (w[i] === w[i - 1] && w[i].length > 2 && !/^\d+$/.test(w[i])) { out.push(`${label} repeats the word "${w[i]}"`); break; }
  const typos = [...new Set(w.filter((x) => TYPOS[x]))]; if (typos.length) out.push(`${label} spelling: ${typos.slice(0, 4).map((x) => `"${x}" → "${TYPOS[x]}"`).join(', ')}`);
  if (/[一-鿿]/.test(t)) out.push(`${label} contains Chinese text (supplier copy left in)`);
  if (/lorem ipsum|undefined|\bnull\b|\[object/i.test(t)) out.push(`${label} contains placeholder text`);
  if (/cjdropshipping|aliexpress|alibaba|\bcj\b/i.test(t)) out.push(`${label} mentions the supplier name (remove it)`);
  const letters = t.replace(/[^A-Za-z]/g, ''); if (letters.length > 12 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7) out.push(`${label} is ALL CAPS`);
  return out;
}

/** Every small thing that is wrong with one product. `seoReadable` = the store exposes meta title/description (otherwise we do not guess). */
export function auditProduct(p: Product): Finding[] {
  const f: Finding[] = []; const base = { product_ref: p.ref, product_name: p.name, product_url: p.url };
  const add = (field: Finding['field'], issue: string, severity: Finding['severity']) => f.push({ ...base, field, issue, severity });
  const name = (p.name ?? '');
  if (!name.trim()) add('title', 'Product has no title', 'high');
  else {
    if (name.trim().length < 25) add('title', `Title is very short (${name.trim().length} characters). Add the product type, key feature and who it is for`, 'medium');
    if (name.length > 70) add('title', `Title is too long for Google (${name.length} characters, aim for under 70)`, 'low');
    for (const i of textProblems(name, 'Title')) add('title', i, 'medium');
    if (/[|]{2,}|[!]{2,}|[-–]{3,}|[★✔✅🔥]/.test(name)) add('title', 'Title has spammy symbols or repeated punctuation', 'low');
  }
  const desc = stripHtml(p.descriptionHtml); const wc = words(desc).length;
  if (!desc) add('description', 'Description is empty', 'high');
  else {
    if (wc < 40) add('description', `Description is thin (${wc} words). Aim for 80+ words with benefits, size/material and care`, 'medium');
    for (const i of textProblems(desc, 'Description')) add('description', i, /Chinese|placeholder|supplier/.test(i) ? 'high' : 'low');
  }
  if (p.seoReadable) {
    const mt = (p.metaTitle ?? '').trim(); const md = (p.metaDescription ?? '').trim();
    if (!mt) add('meta_title', 'Meta title is missing (Google will guess one)', 'medium');
    else { if (mt.length > 60) add('meta_title', `Meta title is ${mt.length} characters, Google cuts it at about 60`, 'low'); if (mt.length < 30) add('meta_title', `Meta title is short (${mt.length} characters)`, 'low'); for (const i of textProblems(mt, 'Meta title')) add('meta_title', i, 'low'); }
    if (!md) add('meta_description', 'Meta description is missing', 'medium');
    else { if (md.length > 160) add('meta_description', `Meta description is ${md.length} characters, Google cuts it at about 160`, 'low'); if (md.length < 70) add('meta_description', `Meta description is short (${md.length} characters, aim for 120 to 160)`, 'low'); for (const i of textProblems(md, 'Meta description')) add('meta_description', i, 'low'); }
  }
  if (!p.tags.length) add('tags', 'No product tags', 'medium');
  if (p.imageCount === 0) add('images', 'Product has no image', 'high');
  else if (p.imagesMissingAlt > 0) add('images', `${p.imagesMissingAlt} of ${p.imageCount} images have no alt text`, 'low');
  if (p.price == null || !(p.price > 0)) add('price', 'Price is missing or zero', 'high');
  if (p.category !== undefined && (!p.category || /^uncategori[sz]ed$/i.test(p.category))) add('category', 'Product is not in a proper category', 'low');
  return f;
}

export interface TaskIdea { category: string; title: string; details: string; dedupe_key: string; entity_id?: string; link?: string }

/** UK seasonal hooks by month/day, so "seasonal product" tasks always name what to push now. */
export function seasonalFocus(d: Date): { event: string; pets: string; mart: string } {
  const m = d.getUTCMonth() + 1; const day = d.getUTCDate();
  if (m === 12 || (m === 11 && day >= 20)) return { event: 'Christmas and Boxing Day sales', pets: 'Christmas pet outfits, advent calendars for pets, cosy beds, warm coats', mart: 'gift sets, stocking fillers, home decor, winter essentials' };
  if (m === 1) return { event: 'New Year / January sales', pets: 'winter coats, cosy beds, training treats, dog walking gear', mart: 'organisers, fitness and home essentials' };
  if (m === 2) return { event: "Valentine's Day", pets: 'heart-themed pet accessories, matching owner and pet gifts', mart: 'gifts for her and him, cosy home items' };
  if (m === 3) return { event: "Mother's Day (UK) and Spring", pets: 'spring harnesses, grooming kits, flea and tick care', mart: "Mother's Day gifts, spring cleaning and garden items" };
  if (m === 4) return { event: 'Easter and Spring', pets: 'Easter pet gifts, raincoats, grooming', mart: 'Easter gifts, garden and outdoor items' };
  if (m === 5) return { event: 'Late spring and bank holiday weekends', pets: 'cooling mats, travel and car accessories', mart: 'BBQ, garden and travel items' };
  if (m === 6 || m === 7 || m === 8) return { event: 'Summer', pets: 'cooling mats, travel bowls, paddling pools, sun protection', mart: 'garden, picnic, travel and fan items' };
  if (m === 9) return { event: 'Back to school and Autumn', pets: 'raincoats, autumn walking gear, cosy blankets', mart: 'back-to-school, storage and home items' };
  if (m === 10) return { event: 'Halloween and Autumn', pets: 'Halloween costumes, reflective walking gear', mart: 'Halloween decor, autumn home items' };
  return { event: 'Black Friday and the run up to Christmas', pets: 'bundles, best-selling beds and coats on offer, early gifts', mart: 'bundles, gift ideas, best sellers on offer' };
}

const fieldLabel: Record<string, string> = { title: 'titles', description: 'descriptions', meta_title: 'meta titles', meta_description: 'meta descriptions', tags: 'tags', images: 'images', price: 'prices', category: 'categories', store: 'store setup' };
export interface OpenFinding { entity_id: string; product_name: string; field: string; issue: string; severity: string }

/** Build the day's checklist. `entities` are the stores, `findings` the currently open product issues. */
export function buildTasks(args: { date: Date; entities: { id: string; name: string; platform: string }[]; findings: OpenFinding[]; instagram: boolean; igUsernames: string[] }): TaskIdea[] {
  const day = args.date.toISOString().slice(0, 10); const s = seasonalFocus(args.date); const out: TaskIdea[] = [];
  const isPets = (n: string) => /pet/i.test(n);
  for (const e of args.entities) {
    const mine = args.findings.filter((x) => x.entity_id === e.id);
    const groups: [string, string[], string][] = [
      ['fix', ['title', 'description'], 'Fix product titles and descriptions'],
      ['seo', ['meta_title', 'meta_description', 'tags'], 'Update meta titles, meta descriptions and tags'],
      ['other', ['images', 'price', 'category'], 'Fix product images, prices and categories'],
    ];
    for (const [cat, fields, label] of groups) {
      const list = mine.filter((x) => fields.includes(x.field)); if (!list.length) continue;
      const names = [...new Set(list.map((x) => x.product_name))]; const high = list.filter((x) => x.severity === 'high').length;
      const sample = list.slice(0, 8).map((x) => `• ${x.product_name}: ${x.issue}`).join('\n');
      out.push({ category: cat, entity_id: e.id, dedupe_key: `${cat}:${e.id}:${day}`, title: `${e.name}: ${label} (${names.length} product${names.length === 1 ? '' : 's'}, ${list.length} issue${list.length === 1 ? '' : 's'}${high ? `, ${high} urgent` : ''})`, details: `${sample}${list.length > 8 ? `\n…and ${list.length - 8} more in Store issues.` : ''}`, link: '/tasks?tab=issues' });
    }
    out.push({ category: 'listing', entity_id: e.id, dedupe_key: `listing:${e.id}:${day}`, title: `${e.name}: list 1 or 2 new products`, details: 'Pick products from the Product Hunter report (AI Team) or supplier, write a clear title, 80+ word description, meta title (under 60), meta description (120 to 160), tags, 4+ good images.' });
    out.push({ category: 'seasonal', entity_id: e.id, dedupe_key: `seasonal:${e.id}:${day}`, title: `${e.name}: seasonal products for ${s.event}`, details: `Check the store has these ready and prominent: ${isPets(e.name) ? s.pets : s.mart}. Add a banner or collection and update titles/tags to match.` });
  }
  out.push({ category: 'demand', dedupe_key: `demand:${day}`, title: 'Find demanding / trending products', details: 'Read today\'s Product Hunter report (AI Team), check TikTok/Instagram/Google Trends and shortlist 3 products with the supplier price. Note the best one.', link: '/ai-team' });
  if (args.instagram) {
    out.push({ category: 'social', dedupe_key: `ig-post:${day}`, title: 'Post on Instagram (today\'s plan)', details: 'Use the Marketing Manager plan and the caption from Content Studio (AI Team). Real product photos only. Add hashtags and tag the product.', link: '/ai-team' });
    out.push({ category: 'social', dedupe_key: `ig-reel:${day}`, title: 'Publish one Reel (or story) of a real product', details: 'Short clip with voice-over or text. Hook in the first 2 seconds. Add trending audio.', link: '/ai-team' });
    out.push({ category: 'social', dedupe_key: `ig-reply:${day}`, title: 'Reply to Instagram comments and DMs', details: 'Answer every comment and message within the day. Note any product questions that come up often.' });
    if (args.date.getUTCDay() === 1) out.push({ category: 'social', dedupe_key: `ig-review:${day}`, title: 'Weekly Instagram review', details: 'Open Instagram analysis here, note the best and worst post, and plan this week\'s content around what worked.', link: '/tasks?tab=instagram' });
  }
  return out;
}
export const findingSummary = (f: OpenFinding[]) => {
  const by = new Map<string, number>(); for (const x of f) by.set(x.field, (by.get(x.field) ?? 0) + 1);
  return [...by.entries()].map(([k, n]) => `${n} ${fieldLabel[k] ?? k}`).join(', ');
};
