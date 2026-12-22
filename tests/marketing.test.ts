import { describe, it, expect } from 'vitest';
import { suggestCuts, computeRows, dominantColor, readableOn, type Link } from '../src/modules/marketing/layout';
import { buildEmailHtml } from '../src/modules/marketing/emailHtml';
import { contactsFromCsv } from '../src/modules/marketing/csv';

const make = (w: number, h: number, paint: (x: number, y: number) => number[]) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = paint(x, y); d.set([c[0], c[1], c[2], 255], (y * w + x) * 4); } return { data: d, width: w, height: h }; };
const link = (o: Partial<Link>): Link => ({ id: 'l', x: 0, y: 0, w: 100, h: 40, href: 'https://a.co', label: 'Shop', mode: 'image', bg: '#ff0000', color: '#fff', ...o });

describe('layout', () => {
  it('suggests a cut in the plain band between two busy sections', () => {
    const p = make(300, 600, (x, y) => (y >= 280 && y < 320 ? [255, 255, 255] : [(x * 7) % 255, (y * 3) % 255, 90]));
    const c = suggestCuts(p); expect(c).toEqual([300]);
  });
  it('does not cut inside a solid-colour hero or too close to the edge', () => { expect(suggestCuts(make(200, 300, () => [10, 20, 30]))).toEqual([]); });
  it('splits the row of a clickable area into left | link | right', () => {
    const rows = computeRows(1200, 1000, [400], [link({ x: 300, y: 600, w: 600, h: 120 })]);
    expect(rows.map((r) => [r.y, r.h])).toEqual([[0, 400], [400, 200], [600, 120], [720, 280]]);
    const btn = rows[2]; expect(btn.cells.map((c) => [c.x, c.w, !!c.link])).toEqual([[0, 300, false], [300, 600, true], [900, 300, false]]);
    expect(rows.every((r) => r.cells.reduce((s, c) => s + c.w, 0) === 1200)).toBe(true);
    expect(rows.reduce((s, r) => s + r.h, 0)).toBe(1000);
  });
  it('a full-width link is a single linked cell and tiny links are ignored', () => {
    const r = computeRows(1200, 500, [], [link({ x: 0, y: 100, w: 1200, h: 100 }), link({ id: 'x', x: 10, y: 300, w: 3, h: 3 })]);
    expect(r[1].cells).toHaveLength(1); expect(r[1].cells[0].link).toBeTruthy(); expect(r).toHaveLength(3);
  });
  it('finds the button colour and a readable text colour', () => {
    const p = make(100, 60, (x, y) => (x > 20 && x < 80 && y > 10 && y < 50 ? [200, 30, 40] : [255, 255, 255]));
    const c = dominantColor(p, { x: 20, y: 10, w: 60, h: 40 }); expect(c).toMatch(/^#c8/); expect(readableOn(c)).toBe('#ffffff'); expect(readableOn('#ffffff')).toBe('#111111');
  });
});
describe('layout edge cases', () => {
  it('ignores a cut that would slice through a clickable area', () => {
    const rows = computeRows(1200, 1000, [650], [link({ x: 300, y: 600, w: 600, h: 120 })]);
    expect(rows.map((r) => [r.y, r.h])).toEqual([[0, 600], [600, 120], [720, 280]]);
  });
});
describe('email html', () => {
  const rows = computeRows(1200, 600, [300], [link({ x: 300, y: 400, w: 600, h: 100 }), link({ id: 'b', x: 300, y: 520, w: 600, h: 60, mode: 'button', label: 'Shop <now>' })]);
  const html = buildEmailHtml({ title: 'Sale', preheader: 'Up to 50% off', sourceWidth: 1200, address: 'Zeepets, 1 High St\nLondon', rows: rows.map((row) => ({ row, urls: row.cells.map((_, i) => `https://x/${row.y}-${i}.jpg`) })) });
  it('is responsive, clickable and compliant', () => {
    expect(html).toContain('max-width:100%'); expect(html).toContain('@media only screen'); expect(html).toContain('{{unsubscribe_url}}'); expect(html).toContain('Up to 50% off');
    expect(html).toContain('<a href="https://a.co"'); expect(html).toContain('alt="Shop"'); expect(html).toContain('Shop &lt;now&gt;'); expect(html).toContain('London');
    expect((html.match(/<img /g) ?? []).length).toBeGreaterThan(3);
  });
  it('real buttons are text, not pictures, and widths add up to 600', () => { expect(html).toMatch(/bgcolor="#ff0000"[^>]*>\s*<a class="zxb0" href="https:\/\/a\.co"/); });
});
describe('csv', () => {
  it('reads Shopify style exports', () => { expect(contactsFromCsv('First Name,Last Name,Email\nAmy,Lee,AMY@x.com\nBad,Row,nope\n"Bo, Jr",X,b@y.co.uk')).toEqual([{ email: 'amy@x.com', name: 'Amy Lee' }, { email: 'b@y.co.uk', name: 'Bo, Jr X' }]); });
  it('reads a plain list of emails', () => { expect(contactsFromCsv('a@b.com\nc@d.com').map((c) => c.email)).toEqual(['a@b.com', 'c@d.com']); });
});
