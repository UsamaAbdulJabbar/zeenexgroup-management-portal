import * as React from 'react';
import { ArrowLeft, Download, FileUp, Monitor, MousePointerClick, Scissors, Smartphone, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { errorMessage, supabase } from '@/services/supabase/client';
import { type MailStatus, type Template, publicUrl } from './api';
import { buildEmailHtml, type BuiltRow } from './emailHtml';
import { computeRows, dominantColor, readableOn, suggestCuts, type Link } from './layout';
import { renderPdf } from './pdf';

type Mode = 'select' | 'cut' | 'link';
const WIDTH = 1200;
const withDefaults = (html: string) => html.replace(/\{\{\s*unsubscribe_url\s*\}\}/g, '#').replace(/\{\{\s*(first_name|name)\s*\}\}/g, 'Alex');
const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not cut the picture'))), 'image/jpeg', 0.92));
function crop(src: HTMLCanvasElement, x: number, y: number, w: number, h: number): HTMLCanvasElement { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d')!.drawImage(src, x, y, w, h, 0, 0, w, h); return c; }

export default function TemplateEditor({ entityId, entityName, template, account, onClose, onSaved }: { entityId: string; entityName: string; template: Template | null; account?: MailStatus; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = React.useState<'pdf' | 'html'>(template?.design.mode ?? 'pdf');
  const [name, setName] = React.useState(template?.name ?? ''); const [subject, setSubject] = React.useState(template?.subject ?? ''); const [preheader, setPreheader] = React.useState(template?.preheader ?? '');
  const [address, setAddress] = React.useState(template?.design.address ?? account?.address_footer ?? '');
  const [src, setSrc] = React.useState<HTMLCanvasElement | null>(null); const [pdfFile, setPdfFile] = React.useState<File | null>(null);
  const [cuts, setCuts] = React.useState<number[]>(template?.design.cuts ?? []); const [links, setLinks] = React.useState<Link[]>(template?.design.links ?? []);
  const [mode, setMode] = React.useState<Mode>('select'); const [draft, setDraft] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null); const [sel, setSel] = React.useState<string | null>(null);
  const [rawHtml, setRawHtml] = React.useState(template?.design.mode === 'html' ? template.html : '');
  const [view, setView] = React.useState<'design' | 'preview'>('design'); const [device, setDevice] = React.useState<'desktop' | 'mobile'>('desktop');
  const [previewHtml, setPreviewHtml] = React.useState(''); const [busy, setBusy] = React.useState(false); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const display = React.useRef<HTMLCanvasElement>(null); const overlay = React.useRef<HTMLDivElement>(null); const start = React.useRef<{ x: number; y: number } | null>(null);

  const load = async (buf: ArrayBuffer) => { setBusy(true); setMsg(null); try { setSrc(await renderPdf(buf, WIDTH)); } catch (e) { setMsg({ ok: false, text: `Could not read this PDF: ${errorMessage(e)}` }); } finally { setBusy(false); } };
  React.useEffect(() => { // re-open a saved template: fetch its original PDF again
    const p = template?.design.pdf_path; if (!p || kind !== 'pdf') return; let dead = false;
    void fetch(publicUrl(p)).then((r) => r.arrayBuffer()).then((b) => { if (!dead) return load(b); }).catch(() => setMsg({ ok: false, text: 'The saved PDF could not be opened. Upload it again.' }));
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => { const c = display.current; if (!c || !src) return; c.width = src.width; c.height = src.height; c.getContext('2d')!.drawImage(src, 0, 0); }, [src, view]);

  const pos = (e: React.PointerEvent) => { const r = overlay.current!.getBoundingClientRect(); return { x: Math.max(0, Math.min(WIDTH, ((e.clientX - r.left) / r.width) * WIDTH)), y: Math.max(0, Math.min(src!.height, ((e.clientY - r.top) / r.height) * src!.height)) }; };
  const down = (e: React.PointerEvent) => {
    if (!src) return; const p = pos(e);
    if (mode === 'cut') { setCuts((c) => [...c, Math.round(p.y)].sort((a, b) => a - b)); return; }
    if (mode === 'link') { start.current = p; setDraft({ x: p.x, y: p.y, w: 0, h: 0 }); (e.target as Element).setPointerCapture?.(e.pointerId); }
  };
  const move = (e: React.PointerEvent) => { if (!start.current || !src) return; const p = pos(e), s = start.current; setDraft({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }); };
  const up = () => {
    const d = draft; start.current = null; setDraft(null); if (!d || !src || d.w < 24 || d.h < 24) return;
    const bg = dominantColor(src.getContext('2d')!.getImageData(0, 0, src.width, src.height), d);
    const l: Link = { id: crypto.randomUUID(), x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.w), h: Math.round(d.h), href: '', label: 'Shop now', mode: 'image', bg, color: readableOn(bg) };
    setLinks((a) => [...a, l]); setSel(l.id); setMode('select');
  };
  const patch = (id: string, p: Partial<Link>) => setLinks((a) => a.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const auto = () => { if (!src) return; setCuts(suggestCuts(src.getContext('2d')!.getImageData(0, 0, src.width, src.height))); };

  /** Cut the picture into the rows and produce an address for every cell: data URLs for the preview, uploaded public URLs for saving. */
  const cells = async (upload: null | { prefix: string }): Promise<{ rows: BuiltRow[] }> => {
    const rows = computeRows(src!.width, src!.height, cuts, links.filter((l) => l.href.trim() || l.mode === 'image')); const built: BuiltRow[] = [];
    for (let r = 0; r < rows.length; r++) {
      const urls: string[] = [];
      for (let i = 0; i < rows[r].cells.length; i++) {
        const c = rows[r].cells[i]; if (c.link?.mode === 'button') { urls.push(''); continue; }
        const cv = crop(src!, Math.round(c.x), Math.round(rows[r].y), Math.round(c.w), Math.round(rows[r].h));
        if (!upload) urls.push(cv.toDataURL('image/jpeg', 0.85));
        else { const path = `${upload.prefix}/r${r}-${i}.jpg`; const { error } = await supabase.storage.from('email-assets').upload(path, await toBlob(cv), { upsert: true, contentType: 'image/jpeg', cacheControl: '31536000' }); if (error) throw new Error(`Picture upload failed: ${error.message}`); urls.push(`${publicUrl(path)}?v=${Date.now()}`); }
      }
      built.push({ row: rows[r], urls });
    }
    return { rows: built };
  };
  const opts = (rows: BuiltRow[]) => ({ title: name || 'Email', preheader, rows, sourceWidth: src!.width, address });
  const problems = () => {
    if (!name.trim()) return 'Give the template a name.'; if (!subject.trim()) return 'Enter a subject line.';
    if (kind === 'html') return rawHtml.trim().length < 20 ? 'Paste your HTML.' : null;
    if (!src) return 'Upload the PDF first.'; const bad = links.find((l) => !l.href.trim()); if (bad) return 'Every clickable area needs a link address (select it on the right).'; return null;
  };
  const preview = async () => {
    const p = problems(); if (p && !/subject|name/i.test(p)) return setMsg({ ok: false, text: p }); setBusy(true); setMsg(null);
    try { setPreviewHtml(withDefaults(kind === 'html' ? rawHtml : buildEmailHtml(opts((await cells(null)).rows)))); setView('preview'); } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); } finally { setBusy(false); }
  };
  const save = async () => {
    const p = problems(); if (p) return setMsg({ ok: false, text: p }); setBusy(true); setMsg(null);
    try {
      const id = template?.id ?? crypto.randomUUID(); const prefix = `${entityId}/${id}`; let html = rawHtml; let design: Template['design'] = { mode: 'html' };
      if (kind === 'pdf') {
        const out = await cells({ prefix }); html = buildEmailHtml(opts(out.rows));
        let pdf_path = template?.design.pdf_path; let pdf_name = template?.design.pdf_name;
        if (pdfFile) { pdf_path = `${prefix}/source.pdf`; pdf_name = pdfFile.name; const { error } = await supabase.storage.from('email-assets').upload(pdf_path, pdfFile, { upsert: true, contentType: 'application/pdf' }); if (error) throw new Error(`PDF upload failed: ${error.message}`); }
        design = { mode: 'pdf', pdf_path, pdf_name, width: src!.width, cuts, links, address };
      }
      const { error } = await supabase.from('email_templates').upsert({ id, entity_id: entityId, name: name.trim(), subject: subject.trim(), preheader: preheader.trim(), html, design, updated_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
      setMsg({ ok: true, text: 'Template saved.' }); onSaved();
    } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); } finally { setBusy(false); }
  };
  const download = () => { const html = template?.html; if (!html) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = `${(template?.name ?? 'email').replace(/\W+/g, '-')}.html`; a.click(); };

  const pct = (v: number, t: number) => `${(v / t) * 100}%`; const H = src?.height ?? 1; const selected = links.find((l) => l.id === sel);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3"><Button variant="ghost" onClick={onClose}><ArrowLeft className="h-4 w-4" />Templates</Button><h2 className="text-lg font-semibold">{template ? 'Edit template' : 'New template'} <span className="text-sm font-normal text-muted-foreground">for {entityName}</span></h2>
        <div className="ml-auto flex gap-2">{template && <Button variant="outline" onClick={download}><Download className="h-4 w-4" />Download HTML</Button>}<Button variant="outline" onClick={() => void preview()} disabled={busy}>Preview</Button><Button onClick={() => void save()} loading={busy}>Save template</Button></div></div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.text}</p>}
      <Card className="grid gap-3 p-4 md:grid-cols-2">
        <Field label="Template name" htmlFor="t-n"><Input id="t-n" value={name} onChange={(e) => setName(e.target.value)} placeholder="Winter sale" /></Field>
        <Field label="Subject line" htmlFor="t-s" hint="You can use {{first_name}}."><Input id="t-s" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="{{first_name}}, our winter sale starts now" /></Field>
        <Field label="Preview text" htmlFor="t-p" hint="The grey text shown after the subject in the inbox."><Input id="t-p" value={preheader} onChange={(e) => setPreheader(e.target.value)} /></Field>
        <Field label="Footer address" htmlFor="t-a" hint="Shown in the footer with the unsubscribe link."><Input id="t-a" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Zeepets, 12 High Street, London" /></Field>
      </Card>
      {!template && <div className="inline-flex rounded-full bg-muted p-1 text-sm">{([['pdf', 'From Figma PDF'], ['html', 'Paste my own HTML']] as const).map(([k, l]) => <button key={k} onClick={() => setKind(k)} className={`rounded-full px-4 py-1.5 font-medium ${kind === k ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}>{l}</button>)}</div>}

      {kind === 'html' ? (
        <div className="grid gap-4 lg:grid-cols-2"><textarea aria-label="Email HTML" className="min-h-[420px] w-full rounded-2xl border bg-background p-3 font-mono text-xs" value={rawHtml} onChange={(e) => setRawHtml(e.target.value)} placeholder="Paste the full HTML. Use {{first_name}} and {{unsubscribe_url}}." />
          <iframe title="Preview" className="h-[420px] w-full rounded-2xl border bg-white" sandbox="" srcDoc={withDefaults(rawHtml)} /></div>
      ) : view === 'preview' ? (
        <div className="space-y-3"><div className="flex items-center gap-2"><Button variant="outline" onClick={() => setView('design')}><ArrowLeft className="h-4 w-4" />Back to design</Button>
          <div className="ml-auto inline-flex rounded-full bg-muted p-1">{([['desktop', Monitor], ['mobile', Smartphone]] as const).map(([k, I]) => <button key={k} aria-label={k} onClick={() => setDevice(k)} className={`rounded-full px-3 py-1.5 ${device === k ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}><I className="h-4 w-4" /></button>)}</div></div>
          <div className="flex justify-center rounded-2xl bg-muted/50 p-4"><iframe title="Email preview" sandbox="" srcDoc={previewHtml} className="h-[720px] rounded-xl border bg-white shadow" style={{ width: device === 'mobile' ? 375 : 680, maxWidth: '100%' }} /></div></div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="space-y-3">
            <Card className="flex flex-wrap items-center gap-2 p-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium hover:bg-muted"><FileUp className="h-4 w-4" />{src ? 'Replace PDF' : 'Upload PDF from Figma'}
                <input type="file" accept="application/pdf" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setPdfFile(f); setCuts([]); setLinks([]); await load(await f.arrayBuffer()); e.target.value = ''; }} /></label>
              {src && (<>
                <Button variant={mode === 'cut' ? 'primary' : 'outline'} size="sm" onClick={() => setMode(mode === 'cut' ? 'select' : 'cut')}><Scissors className="h-4 w-4" />Add cut line</Button>
                <Button variant={mode === 'link' ? 'primary' : 'outline'} size="sm" onClick={() => setMode(mode === 'link' ? 'select' : 'link')}><MousePointerClick className="h-4 w-4" />Mark clickable area</Button>
                <Button variant="outline" size="sm" onClick={auto}><Wand2 className="h-4 w-4" />Suggest cuts</Button></>)}
              <span className="text-xs text-muted-foreground">{mode === 'cut' ? 'Click where a new section starts.' : mode === 'link' ? 'Drag a box around a button or picture.' : src ? 'Cut lines make the email load in sections. Click a line to remove it.' : 'Export your Figma frame as PDF, then upload it here.'}</span>
            </Card>
            {busy && !src && <p className="text-sm text-muted-foreground">Reading the PDF…</p>}
            {src && (
              <div className="rounded-2xl border bg-muted/30 p-3"><div className="relative mx-auto" style={{ maxWidth: 640 }}>
                <canvas ref={display} className="block w-full select-none bg-white shadow" />
                <div ref={overlay} className={`absolute inset-0 ${mode === 'select' ? '' : 'cursor-crosshair'}`} style={{ touchAction: mode === 'link' ? 'none' : undefined }} onPointerDown={down} onPointerMove={move} onPointerUp={up}>
                  {cuts.map((y, i) => <button key={`${y}-${i}`} type="button" aria-label="Remove cut line" title="Click to remove" onPointerDown={(e) => e.stopPropagation()} onClick={() => setCuts(cuts.filter((_, j) => j !== i))} className="absolute inset-x-0 h-[7px] -translate-y-1/2 cursor-pointer border-y-2 border-dashed border-sky-500 bg-sky-400/20" style={{ top: pct(y, H) }} />)}
                  {links.map((l) => <button key={l.id} type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSel(l.id)} className={`absolute rounded border-2 ${sel === l.id ? 'border-orange-500 bg-orange-400/30' : 'border-emerald-500 bg-emerald-400/25'}`} style={{ left: pct(l.x, WIDTH), top: pct(l.y, H), width: pct(l.w, WIDTH), height: pct(l.h, H) }}><span className="absolute -top-5 left-0 rounded bg-black/70 px-1 text-[10px] text-white">{l.mode === 'button' ? 'HTML button' : 'Picture link'}</span></button>)}
                  {draft && <div className="absolute rounded border-2 border-dashed border-orange-500 bg-orange-400/20" style={{ left: pct(draft.x, WIDTH), top: pct(draft.y, H), width: pct(draft.w, WIDTH), height: pct(draft.h, H) }} />}
                </div></div></div>)}
          </div>
          <div className="space-y-3">
            <Card className="space-y-3 p-4"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Clickable areas</h3><Badge tone="neutral">{links.length}</Badge></div>
              {!links.length && <p className="text-xs text-muted-foreground">Mark each button or picture that should open a link (shop, product, social page).</p>}
              <div className="flex flex-wrap gap-1.5">{links.map((l, i) => <button key={l.id} onClick={() => setSel(l.id)} className={`rounded-full border px-3 py-1 text-xs ${sel === l.id ? 'border-primary bg-primary/10' : ''}`}>{i + 1}. {l.label || 'Link'}</button>)}</div>
              {selected && (<div className="space-y-3 border-t pt-3">
                <Field label="Opens this address" htmlFor="l-h"><Input id="l-h" value={selected.href} onChange={(e) => patch(selected.id, { href: e.target.value })} placeholder="https://www.zeepets.shop/collections/sale" /></Field>
                <Field label="Name (for screen readers)" htmlFor="l-l"><Input id="l-l" value={selected.label} onChange={(e) => patch(selected.id, { label: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-2 text-sm">{([['image', 'Keep as picture'], ['button', 'Real HTML button']] as const).map(([k, l]) => <button key={k} onClick={() => patch(selected.id, { mode: k })} className={`rounded-xl border px-2 py-2 text-xs font-medium ${selected.mode === k ? 'border-primary bg-primary/10' : ''}`}>{l}</button>)}</div>
                {selected.mode === 'button' ? <div className="flex items-center gap-3 text-xs"><label className="flex items-center gap-1.5">Button <input type="color" value={selected.bg} onChange={(e) => patch(selected.id, { bg: e.target.value })} /></label><label className="flex items-center gap-1.5">Text <input type="color" value={selected.color} onChange={(e) => patch(selected.id, { color: e.target.value })} /></label><span className="text-muted-foreground">The button text is the name above.</span></div>
                  : <p className="text-xs text-muted-foreground">The picture of the button is kept exactly as designed and the whole area is clickable.</p>}
                <Button variant="outline" size="sm" onClick={() => { setLinks(links.filter((l) => l.id !== selected.id)); setSel(null); }}><Trash2 className="h-4 w-4" />Remove area</Button></div>)}
            </Card>
            <Card className="p-4 text-xs leading-relaxed text-muted-foreground"><p className="mb-1 flex items-center gap-1.5 font-semibold text-foreground"><Sparkles className="h-4 w-4" />How it works</p>The design is cut into sections that scale to any screen (600px wide on desktop, full width on phones). Marked areas become clickable. "Real HTML button" is live text with your colour, which stays sharp and works even when pictures are blocked. Press Preview to check desktop and mobile.</Card>
          </div>
        </div>)}
    </div>
  );
}
