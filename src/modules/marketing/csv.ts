// Tiny CSV reader for customer lists (Shopify / WooCommerce / Excel exports). Finds the email and name columns by header.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false; const t = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row); return rows;
}
export function contactsFromCsv(text: string): { email: string; name: string }[] {
  const rows = parseCsv(text); if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase()); const looksHeader = head.some((h) => /mail/.test(h));
  const ei = looksHeader ? head.findIndex((h) => /e-?mail/.test(h)) : rows[0].findIndex((c) => /@/.test(c));
  if (ei < 0) return [];
  const fi = looksHeader ? head.findIndex((h) => /^(first[ _-]?name|billing first name)$/.test(h)) : -1, li = looksHeader ? head.findIndex((h) => /^(last[ _-]?name|billing last name)$/.test(h)) : -1;
  const ni = looksHeader ? head.findIndex((h) => /^(full[ _-]?name|name|customer name)$/.test(h)) : -1;
  return rows.slice(looksHeader ? 1 : 0).map((r) => ({ email: (r[ei] ?? '').trim().toLowerCase(), name: (ni >= 0 ? r[ni] : [fi >= 0 ? r[fi] : '', li >= 0 ? r[li] : ''].join(' ')).trim() })).filter((c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email));
}
