/**
 * Colour field used by every colour picker in the app (TP-015): the native
 * colour input plus a swatch button that opens the brand kit colours and the
 * recently used colours. Picking a colour anywhere records it as recent.
 * Extra props (aria-label, data-testid, disabled...) go to the native input,
 * so existing selectors keep working.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { addBrandColor, normalizeHex } from '@core/library/userLibrary'
import { markColorUsed, useUserLibrary } from '../state/userLibrary'

type NativeProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>

export function ColorInput({ value, onChange, ...rest }: NativeProps & { value: string; onChange(v: string): void }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const wrap = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const brand = useUserLibrary((s) => s.lib.brand.colors)
  const recent = useUserLibrary((s) => s.lib.recentColors)
  const hex = normalizeHex(value) ?? '#ffffff'

  // The native "change" event fires once the user settles on a colour: remember it.
  useEffect(() => {
    const el = input.current
    if (!el) return
    const done = () => markColorUsed(el.value)
    el.addEventListener('change', done)
    return () => el.removeEventListener('change', done)
  }, [])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  const pick = (c: string) => {
    onChange(c)
    markColorUsed(c)
    setOpen(false)
  }
  const label = rest['aria-label'] ?? 'colour'
  const swatch = (c: string, kind: string) => (
    <button key={`${kind}${c}`} type="button" className={`color-input__swatch${c === hex ? ' is-current' : ''}`} style={{ background: c }} title={c.toUpperCase()} aria-label={`${c.toUpperCase()}`} data-testid={`swatch-${kind}-${c.slice(1)}`} onClick={() => pick(c)} />
  )
  return (
    <span className="color-input" ref={wrap}>
      <input ref={input} type="color" value={hex} onChange={(e) => onChange(e.target.value)} {...rest} />
      <button type="button" className="color-input__more" aria-label={`Brand and recent colours for ${label}`} aria-expanded={open} disabled={rest.disabled} data-testid="color-swatches-toggle" onClick={() => {
          const r = wrap.current?.getBoundingClientRect()
          if (r) setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 120), left: Math.max(8, Math.min(r.right - 180, window.innerWidth - 188)) })
          setOpen((o) => !o)
        }}>
        <ChevronDown size={11} />
      </button>
      {open && (
        <span className="color-input__pop" role="dialog" style={pos ? { position: 'fixed', top: pos.top, left: pos.left, right: 'auto' } : undefined} aria-label="Colour swatches" data-testid="color-swatches">
          <span className="color-input__head">Brand kit</span>
          <span className="color-input__row">
            {brand.map((c) => swatch(c, 'brand'))}
            <button type="button" className="color-input__add" aria-label={`Add ${hex.toUpperCase()} to the brand kit`} title="Add the current colour to the brand kit" data-testid="swatch-add-brand" onClick={() => useUserLibrary.getState().update((l) => addBrandColor(l, hex))}>
              <Plus size={11} />
            </button>
          </span>
          {recent.length > 0 && (
            <>
              <span className="color-input__head">Recent</span>
              <span className="color-input__row">{recent.map((c) => swatch(c, 'recent'))}</span>
            </>
          )}
        </span>
      )}
    </span>
  )
}
