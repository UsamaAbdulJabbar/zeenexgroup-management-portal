// Builds the responsive, table-based HTML email from sliced pictures. Pure string code (testable).
import type { Link, Row } from './layout';

export interface BuiltRow { row: Row; urls: string[] }   // urls[i] = public picture address for row.cells[i] (ignored for real-button cells)
export interface BuildOptions { title: string; preheader: string; rows: BuiltRow[]; sourceWidth: number; background?: string; address?: string; maxWidth?: number; unsubscribeText?: string }
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const safeHref = (h: string) => (/^(https?:\/\/|mailto:|tel:|\{\{)/i.test(h.trim()) ? h.trim() : `https://${h.trim()}`);

function button(l: Link, w: number, h: number, scale: number, cls: string, css: string[]): string {
  const px = (n: number) => Math.max(1, Math.round(n * scale)); const fs = Math.max(12, Math.round(h * scale * 0.38));
  // on phones the pictures next to the button shrink with the screen, so the button text and height shrink too
  css.push(`.${cls}{font-size:${Math.max(11, Math.round(fs * 0.72))}px!important;line-height:${Math.round(px(h) * 0.68)}px!important}`);
  return `<td width="${w}" align="center" valign="middle" bgcolor="${esc(l.bg)}" style="background:${esc(l.bg)};border-radius:${Math.round(Math.min(h * scale / 2, 10))}px"><a class="${cls}" href="${esc(safeHref(l.href))}" target="_blank" style="display:block;font-family:Arial,Helvetica,sans-serif;font-size:${fs}px;line-height:${px(h)}px;font-weight:bold;color:${esc(l.color)};text-decoration:none;text-align:center">${esc(l.label || 'Shop now')}</a></td>`;
}
export function buildEmailHtml(o: BuildOptions): string {
  const max = o.maxWidth ?? 600, scale = max / o.sourceWidth, bg = o.background ?? '#f4f4f5'; const mobileCss: string[] = []; let nb = 0;
  const rows = o.rows.map(({ row, urls }) => {
    const h = Math.max(1, Math.round(row.h * scale));
    const tds = row.cells.map((c, i) => {
      const w = Math.max(1, Math.round(c.w * scale));
      if (c.link?.mode === 'button') return button(c.link, w, row.h, scale, `zxb${nb++}`, mobileCss);
      const img = `<img src="${esc(urls[i])}" width="${w}" height="${h}" alt="${esc(c.link ? c.link.label || 'Click here' : o.title)}" style="display:block;width:100%;height:auto;border:0;outline:none;text-decoration:none">`;
      return `<td width="${w}" valign="top" style="padding:0;line-height:0;font-size:0">${c.link ? `<a href="${esc(safeHref(c.link.href))}" target="_blank" style="display:block">${img}</a>` : img}</td>`;
    }).join('');
    return `<tr><td style="padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%"><tr>${tds}</tr></table></td></tr>`;
  }).join('\n');
  const foot = `<tr><td align="center" style="padding:20px 16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6b7280">${o.address ? `${esc(o.address).replace(/\n/g, '<br>')}<br>` : ''}${esc(o.unsubscribeText ?? 'You are receiving this email because you are a customer.')} <a href="{{unsubscribe_url}}" style="color:#6b7280;text-decoration:underline">Unsubscribe</a></td></tr>`;
  return `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light only"><title>${esc(o.title)}</title>
<style>body{margin:0;padding:0;background:${bg}}img{-ms-interpolation-mode:bicubic}table{border-collapse:collapse}@media only screen and (max-width:${max + 20}px){.wrap{width:100%!important}${mobileCss.join('')}}</style></head>
<body style="margin:0;padding:0;background:${bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${esc(o.preheader)}${'&nbsp;&zwnj;'.repeat(30)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}" style="background:${bg}"><tr><td align="center" style="padding:0">
<table role="presentation" class="wrap" width="${max}" cellpadding="0" cellspacing="0" border="0" style="width:${max}px;max-width:100%;background:#ffffff">
${rows}
${foot}
</table></td></tr></table></body></html>`;
}
