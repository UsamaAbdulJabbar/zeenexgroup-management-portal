// Pure maths for turning a flat email design (one tall picture) into a responsive email layout. No DOM, so it can be unit-tested.
export interface Pixels { data: Uint8ClampedArray | number[]; width: number; height: number }
export interface Link { id: string; x: number; y: number; w: number; h: number; href: string; label: string; mode: 'image' | 'button'; bg: string; color: string }
export interface Cell { x: number; w: number; link?: Link }
export interface Row { y: number; h: number; cells: Cell[] }

const px = (p: Pixels, x: number, y: number) => { const i = (y * p.width + x) * 4; return [p.data[i], p.data[i + 1], p.data[i + 2]] as const; };

/** Suggest cut lines at plain background bands between sections (a band = rows that are one flat colour). */
export function suggestCuts(p: Pixels, opts: { tol?: number; minBand?: number; minSlice?: number } = {}): number[] {
  const tol = opts.tol ?? 10, minBand = opts.minBand ?? 14, minSlice = opts.minSlice ?? 90; const flat: boolean[] = [];
  for (let y = 0; y < p.height; y++) {
    const [r, g, b] = px(p, 0, y); let ok = true;
    for (let x = 0; x < p.width && ok; x += 3) { const [r2, g2, b2] = px(p, x, y); if (Math.abs(r - r2) > tol || Math.abs(g - g2) > tol || Math.abs(b - b2) > tol) ok = false; }
    flat.push(ok);
  }
  const cuts: number[] = []; let y = 0; let last = 0;
  while (y < p.height) {
    if (!flat[y]) { y++; continue; }
    let e = y; while (e < p.height && flat[e]) e++;
    const mid = Math.round((y + e) / 2);
    if (e - y >= minBand && y > 0 && e < p.height && mid - last >= minSlice && p.height - mid >= minSlice) { cuts.push(mid); last = mid; }
    y = e;
  }
  return cuts;
}

/** Most common (rounded) colour inside a rectangle, as #rrggbb. Used to colour real HTML buttons like the design. */
export function dominantColor(p: Pixels, r: { x: number; y: number; w: number; h: number }): string {
  const counts = new Map<string, number>(); const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y)), x1 = Math.min(p.width, Math.ceil(r.x + r.w)), y1 = Math.min(p.height, Math.ceil(r.y + r.h));
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const [a, b, c] = px(p, x, y); const k = [a, b, c].map((v) => Math.round(v / 8) * 8).join(','); counts.set(k, (counts.get(k) ?? 0) + 1); }
  let best = '255,255,255', n = -1; for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return '#' + best.split(',').map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0')).join('');
}
export const readableOn = (hex: string) => { const n = parseInt(hex.slice(1), 16); const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return l > 0.6 ? '#111111' : '#ffffff'; };

/** Rows of cells: horizontal cuts and the top/bottom edge of every clickable area split the picture; a row holding a clickable area is split into left | link | right. */
export function computeRows(width: number, height: number, cuts: number[], links: Link[]): Row[] {
  const clean = links.map((l) => ({ ...l, x: Math.max(0, Math.round(l.x)), y: Math.max(0, Math.round(l.y)), w: Math.round(l.w), h: Math.round(l.h) }))
    .map((l) => ({ ...l, w: Math.min(l.w, width - l.x), h: Math.min(l.h, height - l.y) })).filter((l) => l.w >= 8 && l.h >= 8);
  const linkEdges = clean.flatMap((l) => [l.y, l.y + l.h]);
  const keep = cuts.map(Math.round).filter((c) => !clean.some((l) => c > l.y && c < l.y + l.h)); // a cut through a clickable area would split the button
  const all = [0, height, ...keep, ...linkEdges].filter((v) => v >= 0 && v <= height).sort((a, b) => a - b);
  const edges: number[] = []; // drop edges closer than 6px to the previous one (a link edge wins over a cut)
  for (const v of all) { if (!edges.length || v - edges[edges.length - 1] >= 6 || v === height) { if (edges.length && v === height && v - edges[edges.length - 1] < 6) edges[edges.length - 1] = height; else edges.push(v); } }
  const rows: Row[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const y = edges[i], h = edges[i + 1] - y; if (h <= 0) continue; const mid = y + h / 2;
    const here = clean.filter((l) => l.y <= mid && l.y + l.h >= mid).sort((a, b) => a.x - b.x); const cells: Cell[] = []; let x = 0;
    for (const l of here) { if (l.x < x) continue; if (l.x - x >= 4) cells.push({ x, w: l.x - x }); cells.push({ x: l.x, w: l.w, link: l }); x = l.x + l.w; }
    if (width - x >= 1) cells.push({ x, w: width - x }); else if (cells.length) cells[cells.length - 1].w += width - x;
    if (!cells.length) cells.push({ x: 0, w: width });
    rows.push({ y, h, cells });
  }
  return rows;
}
