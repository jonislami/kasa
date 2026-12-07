// An A4 page of the app (e.g. InvoiceA4) as a PDF file, made in the browser: the element is drawn to an image
// (html-to-image, loaded only when needed) and every A4 slice becomes one JPEG page of a small PDF.

const A4_W = 595.28 // points
const A4_H = 841.89

/** PDF bytes from JPEG pages (all of the page width; the last one may be shorter). */
export function jpegPagesToPdf(pages: { jpeg: Uint8Array; width: number; height: number; ratio: number }[]): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let size = 0
  const push = (b: Uint8Array | string) => {
    const u = typeof b === 'string' ? enc.encode(b) : b
    chunks.push(u)
    size += u.length
  }
  const obj = (id: number, body: (string | Uint8Array)[]) => {
    offsets[id] = size
    push(`${id} 0 obj\n`)
    for (const b of body) push(b)
    push('\nendobj\n')
  }
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const pageIds = pages.map((_, i) => 3 + i * 3)
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  obj(2, [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`])
  pages.forEach((p, i) => {
    const pageId = pageIds[i]
    const contentId = pageId + 1
    const imgId = pageId + 2
    const h = (A4_H * p.ratio).toFixed(2)
    const y = (A4_H - A4_H * p.ratio).toFixed(2)
    const content = `q ${A4_W} 0 0 ${h} 0 ${y} cm /Im0 Do Q`
    obj(pageId, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`])
    obj(contentId, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`])
    obj(imgId, [
      `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
      p.jpeg,
      '\nendstream',
    ])
  })
  const count = 3 + pages.length * 3
  const xref = size
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`
  for (let id = 1; id < count; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`
  push(table)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

const dataUrlBytes = (url: string) => {
  const bin = atob(url.slice(url.indexOf(',') + 1))
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}

export function bytesToBase64(u: Uint8Array): string {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}

/**
 * The element (an A4 sheet: 210 mm wide, its own margins) as PDF bytes. Taller content is cut into A4 pages.
 */
export async function elementToPdf(el: HTMLElement): Promise<Uint8Array> {
  const { toCanvas } = await import('html-to-image')
  await document.fonts?.ready
  const canvas = await toCanvas(el, { pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: true })
  const pageH = Math.round((canvas.width * A4_H) / A4_W)
  const pages: { jpeg: Uint8Array; width: number; height: number; ratio: number }[] = []
  for (let top = 0; top < canvas.height; top += pageH) {
    const h = Math.min(pageH, canvas.height - top)
    // an almost empty tail (a few pixels of margin) is not a page of its own
    if (pages.length && h < 40) break
    const c = document.createElement('canvas')
    c.width = canvas.width
    c.height = h
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, c.width, h)
    ctx.drawImage(canvas, 0, top, canvas.width, h, 0, 0, canvas.width, h)
    pages.push({ jpeg: dataUrlBytes(c.toDataURL('image/jpeg', 0.9)), width: c.width, height: h, ratio: h / pageH })
  }
  return jpegPagesToPdf(pages)
}
