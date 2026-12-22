import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
/** Draw every page of the PDF (stacked top to bottom, like one long email) into one canvas that is `width` px wide (1200 = sharp on phones at 600px). */
export async function renderPdf(data: ArrayBuffer, width = 1200): Promise<HTMLCanvasElement> {
  const doc = await pdfjs.getDocument({ data }).promise; const pages: HTMLCanvasElement[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i); const base = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: width / base.width });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height); const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise; pages.push(c);
  }
  const out = document.createElement('canvas'); out.width = width; out.height = pages.reduce((s, c) => s + c.height, 0);
  if (out.height > 16000) throw new Error('This design is too tall for an email (over 16,000 px). Export a shorter frame from Figma.');
  const ctx = out.getContext('2d')!; let y = 0; for (const c of pages) { ctx.drawImage(c, 0, y); y += c.height; }
  return out;
}
