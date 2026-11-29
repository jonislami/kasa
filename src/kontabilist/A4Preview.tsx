import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Printer } from 'lucide-react'
import { Button, Dialog } from '@/components/ui'
import { PrintPortal } from './hrDocs'

/** Width of an A4 sheet in CSS pixels (210 mm at 96 dpi). */
const A4_PX = 794

/**
 * Preview of an A4 document exactly as it prints: the same children on a sheet with the print margins (12 mm),
 * scaled to the window; "Printo / Ruaj PDF" prints the same children (browser print → "Save as PDF").
 */
export function A4Preview({ open, title, subtitle, onClose, children, actions }: { open: boolean; title: string; subtitle?: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  const [printing, setPrinting] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(0.7)

  useLayoutEffect(() => {
    const el = box.current
    if (!open || !el) return
    const fit = () => setZoom(Math.min(1, Math.max(0.3, (el.clientWidth - 24) / A4_PX)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open])

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={title}
        subtitle={subtitle}
        width="md:max-w-[940px]"
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {actions}
            <Button onClick={() => setPrinting(true)}>
              <Printer className="h-4 w-4" /> Printo / Ruaj PDF
            </Button>
          </div>
        }
      >
        <div ref={box} className="rounded-xl bg-[#E4E7EC] p-3">
          <div
            style={{ zoom }}
            className="mx-auto min-h-[297mm] w-[210mm] bg-white p-[12mm] font-[Inter] text-[12px] leading-relaxed text-black shadow-[0_1px_4px_rgba(16,24,40,0.18)]"
          >
            {children}
          </div>
        </div>
      </Dialog>
      {printing && <PrintPortal onDone={() => setPrinting(false)}>{children}</PrintPortal>}
    </>
  )
}
