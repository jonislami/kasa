import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Package, Store } from 'lucide-react'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { VAT_RATES, type VatCode } from '@/lib/vat'
import { UNITS, type UnitCode } from '@/lib/units'
import { ATK_UNITS, unitCode } from '@/lib/atk/catalog'
import { fetchItems } from './inventory'
import { fetchKasaProducts } from './daily'

/** A product of the catalog: the company's inventory items and (for a linked company) the products of its till. */
export interface CatalogItem {
  key: string
  source: 'items' | 'kasa'
  name: string
  code: string | null
  barcode: string | null
  /** unit name of the ATK list, as the invoice lines use it */
  unit: string
  vat_code: VatCode
  /** with VAT */
  sale_price: number
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

/** "copë", "kg", a till code ("cope", "liter") → the unit name of the ATK list. */
function atkUnitName(u: string | null | undefined): string {
  if (!u) return ATK_UNITS[0]?.name ?? 'Copë'
  const code = UNITS[u as UnitCode]?.atk ?? unitCode(u)
  return ATK_UNITS.find((x) => x.code === code)?.name ?? u
}

/** The catalog of a company for the sales invoice (both lists; nothing when a list is not available). */
export function useCatalog(clientId: string, enabled: boolean): CatalogItem[] {
  const items = useQuery({ queryKey: ['client', clientId, 'items'], queryFn: () => fetchItems(clientId), enabled, retry: false })
  const kasa = useQuery({ queryKey: ['client', clientId, 'kasa-products'], queryFn: () => fetchKasaProducts(clientId), enabled, retry: false })
  return useMemo(() => {
    const out: CatalogItem[] = []
    for (const p of kasa.data ?? [])
      out.push({ key: 'k:' + p.id, source: 'kasa', name: p.name, code: null, barcode: p.barcode, unit: atkUnitName(p.unit), vat_code: p.vat_code, sale_price: p.sale_price })
    for (const i of items.data ?? [])
      if (i.active) out.push({ key: 'i:' + i.id, source: 'items', name: i.name, code: i.sku, barcode: i.barcode, unit: atkUnitName(i.unit), vat_code: i.vat_code, sale_price: i.sale_price })
    return out
  }, [items.data, kasa.data])
}

/** Net price (without VAT) of a catalog item; outside VAT the price is the price. */
export const netPrice = (c: CatalogItem, noVat: boolean) => (noVat ? c.sale_price : Math.round((c.sale_price / (1 + VAT_RATES[c.vat_code])) * 10000) / 10000)

/**
 * The description of an invoice line with a search in the catalog by name, code or barcode: choosing an item (or a
 * barcode scanned / typed + Enter) fills the description, unit, price and rate.
 */
export function ItemPicker({
  value,
  catalog,
  onText,
  onPick,
}: {
  value: string
  catalog: CatalogItem[]
  onText: (v: string) => void
  onPick: (c: CatalogItem) => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const blurTimer = useRef<ReturnType<typeof setTimeout>>()
  const q = fold(value.trim())
  const hits = useMemo(() => {
    if (!q || !catalog.length) return []
    const words = q.split(/\s+/)
    return catalog
      .map((c) => {
        const name = fold(c.name)
        const exactCode = (c.barcode && fold(c.barcode) === q) || (c.code && fold(c.code) === q)
        const ok = exactCode || words.every((w) => name.includes(w) || (c.code && fold(c.code).includes(w)) || (c.barcode && c.barcode.includes(w)))
        return ok ? { c, rank: exactCode ? 0 : name.startsWith(q) ? 1 : 2 } : null
      })
      .filter((x): x is { c: CatalogItem; rank: number } => Boolean(x))
      .sort((a, b) => a.rank - b.rank || a.c.name.localeCompare(b.c.name))
      .slice(0, 8)
      .map((x) => x.c)
  }, [q, catalog])
  const show = open && hits.length > 0 && !(hits.length === 1 && fold(hits[0].name) === q)

  const pick = (c: CatalogItem) => {
    onPick(c)
    setOpen(false)
  }
  return (
    <div className="relative">
      <input
        className="h-10 w-full rounded-lg border border-field px-2.5"
        value={value}
        placeholder={catalog.length ? 'Kërko artikullin: emri, kodi ose barkodi' : 'Produkti ose shërbimi'}
        onChange={(e) => {
          onText(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => (blurTimer.current = setTimeout(() => setOpen(false), 150))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            // a scanned barcode ends with Enter: take the item with exactly that code
            const exact = catalog.find((c) => (c.barcode && c.barcode === value.trim()) || (c.code && fold(c.code) === q))
            if (exact || show) {
              e.preventDefault()
              pick(exact ?? hits[active])
            }
          } else if (show && e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((a) => Math.min(hits.length - 1, a + 1))
          } else if (show && e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => Math.max(0, a - 1))
          } else if (e.key === 'Escape') setOpen(false)
        }}
        role="combobox"
        aria-expanded={show}
        aria-autocomplete="list"
      />
      {show && (
        <ul role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-ctl border border-line bg-white py-1 shadow-lg">
          {hits.map((c, i) => (
            <li key={c.key} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  clearTimeout(blurTimer.current)
                  pick(c)
                }}
                className={cn('flex w-full items-center gap-2 px-3 py-2 text-left', i === active ? 'bg-brand-100' : 'hover:bg-bg')}
              >
                {c.source === 'kasa' ? <Store className="h-4 w-4 shrink-0 text-muted" /> : <Package className="h-4 w-4 shrink-0 text-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.name}</span>
                  <span className="block truncate text-xs text-muted">{[c.code, c.barcode, c.unit].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0 tabular-nums text-sm">{formatEUR(c.sale_price)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
