/**
 * Brand kit (TP-015): colours (shown as swatches by every colour field),
 * fonts (pinned at the top of the font list) and logos (added like stickers).
 * Managed on the Brand kit page of Settings; stored with the user's library in
 * the app data folder, so they are there in every project.
 */
import { useState } from 'react'
import { ImagePlus, Plus, Trash2, X } from 'lucide-react'
import {
  addBrandColor,
  addBrandFont,
  addBrandLogo,
  normalizeHex,
  removeBrandColor,
  removeBrandFont,
  removeBrandLogo,
  setDefaultTextStyle
} from '@core/library/userLibrary'
import { createId } from '@core/model/ids'
import { api } from '../../platform/api'
import { toast } from '../../state/ui'
import { useUserLibrary } from '../../state/userLibrary'
import { useFonts } from '../text/fonts'
import { Card } from '../effects/LibraryGrid'
import { addStickerFile } from '../effects/StickersTab'
import { openContextMenu } from '../../ui/ContextMenu'

const update = (fn: Parameters<ReturnType<typeof useUserLibrary.getState>['update']>[0]) => useUserLibrary.getState().update(fn)

export async function addLogosFromDialog(): Promise<void> {
  const paths = await api.userLibrary.pickLogos()
  for (const path of paths) addLogoPath(path)
}

export function addLogoPath(path: string, name?: string): boolean {
  const n = name ?? path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'Logo'
  const ok = update((l) => addBrandLogo(l, { id: createId('logo'), name: n, path }))
  if (ok) toast(`Added “${n}” to the brand kit`, 'success')
  return ok
}

function BrandColors() {
  const colors = useUserLibrary((s) => s.lib.brand.colors)
  const [text, setText] = useState('#')
  const add = (c: string) => {
    const hex = normalizeHex(c)
    if (!hex) return toast('Enter a colour like #FFCC00', 'error')
    if (update((l) => addBrandColor(l, hex))) setText('#')
  }
  return (
    <div className="brand-kit__group">
      <div className="brand-kit__swatches" data-testid="brand-colors">
        {colors.map((c) => (
          <span key={c} className="brand-kit__swatch" style={{ background: c }} title={c.toUpperCase()} data-testid={`brand-color-${c.slice(1)}`}>
            <button type="button" aria-label={`Remove ${c.toUpperCase()}`} onClick={() => update((l) => removeBrandColor(l, c))}>
              <X size={10} />
            </button>
          </span>
        ))}
        {!colors.length && <span className="settings-row__hint">No brand colours yet.</span>}
      </div>
      <div className="brand-kit__add">
        <input type="color" value={normalizeHex(text) ?? '#ffcc00'} aria-label="Pick a brand colour" onChange={(e) => setText(e.target.value)} />
        <input type="text" value={text} maxLength={9} aria-label="Brand colour hex" data-testid="brand-color-input" placeholder="#FFCC00" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add(text)} />
        <button type="button" className="btn" data-testid="brand-color-add" onClick={() => add(text)}>
          <Plus size={12} /> Add colour
        </button>
      </div>
    </div>
  )
}

function BrandFonts() {
  const fonts = useUserLibrary((s) => s.lib.brand.fonts)
  const installed = useFonts()
  const [pick, setPick] = useState('')
  return (
    <div className="brand-kit__group">
      <ul className="brand-kit__list" data-testid="brand-fonts">
        {fonts.map((f) => (
          <li key={f}>
            <span style={{ fontFamily: `"${f}"` }}>{f}</span>
            {!installed.includes(f) && <span className="settings-row__hint"> (not installed)</span>}
            <button type="button" className="icon-btn" aria-label={`Remove ${f}`} onClick={() => update((l) => removeBrandFont(l, f))}>
              <Trash2 size={12} />
            </button>
          </li>
        ))}
        {!fonts.length && <li className="settings-row__hint">No brand fonts yet.</li>}
      </ul>
      <div className="brand-kit__add">
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Font to add" data-testid="brand-font-select">
          <option value="">Choose a font…</option>
          {installed.filter((f) => !fonts.includes(f)).map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <button type="button" className="btn" disabled={!pick} data-testid="brand-font-add" onClick={() => pick && update((l) => addBrandFont(l, pick)) && setPick('')}>
          <Plus size={12} /> Add font
        </button>
      </div>
    </div>
  )
}

function BrandLogosManager() {
  const logos = useUserLibrary((s) => s.lib.brand.logos)
  return (
    <div className="brand-kit__group">
      <ul className="brand-kit__list" data-testid="brand-logos">
        {logos.map((l) => (
          <li key={l.id}>
            <img src={api.media.urlFor(l.path)} alt="" className="brand-kit__logo" />
            <span>{l.name}</span>
            <button type="button" className="icon-btn" aria-label={`Remove ${l.name}`} onClick={() => update((x) => removeBrandLogo(x, l.id))}>
              <Trash2 size={12} />
            </button>
          </li>
        ))}
        {!logos.length && <li className="settings-row__hint">No logos yet. You can also right-click an image in the media library and choose Add to brand kit.</li>}
      </ul>
      <button type="button" className="btn" data-testid="brand-logo-add" onClick={() => void addLogosFromDialog()}>
        <ImagePlus size={12} /> Add logos…
      </button>
    </div>
  )
}

export function BrandKitPage() {
  return (
    <>
      <h3>Brand kit</h3>
      <p className="settings-row__hint">Your brand colours appear in every colour field (click the arrow next to a colour), brand fonts are listed first in the font menu, and logos are in the Stickers tab.</p>
      <h4>Colours</h4>
      <BrandColors />
      <h4>Fonts</h4>
      <BrandFonts />
      <h4>Logos</h4>
      <BrandLogosManager />
    </>
  )
}

/** Stickers tab: the brand logos, click to add at the playhead (or drag). */
export function BrandLogosSection() {
  const logos = useUserLibrary((s) => s.lib.brand.logos)
  return (
    <section className="fx-brand" data-testid="brand-logos-section">
      <div className="fx-brand__head">
        <span>Brand logos</span>
        <button type="button" className="btn btn--small" onClick={() => void addLogosFromDialog()}>
          <ImagePlus size={12} /> Add
        </button>
      </div>
      {logos.length ? (
        <div className="fx-grid fx-grid--stickers">
          {logos.map((l) => (
            <Card
              key={l.id}
              title={l.name}
              thumb={api.media.urlFor(l.path)}
              testId={`brand-logo-${l.id}`}
              onClick={() => void addStickerFile(l.path, l.name)}
              onContextMenu={(e) =>
                openContextMenu(e, [
                  { label: 'Add to timeline at playhead', onSelect: () => void addStickerFile(l.path, l.name) },
                  'separator',
                  { label: 'Remove from brand kit', danger: true, onSelect: () => update((x) => removeBrandLogo(x, l.id)) }
                ])
              }
            />
          ))}
        </div>
      ) : (
        <p className="fx-hint">Add your logo files here to drop them onto any project.</p>
      )}
    </section>
  )
}

/** Settings > Editing: the saved default text style, with a reset. */
export function DefaultTextStyleRow() {
  const style = useUserLibrary((s) => s.lib.defaultTextStyle)
  if (!style) return <span className="settings-row__hint" data-testid="default-text-style">Built-in</span>
  return (
    <span className="brand-kit__add" data-testid="default-text-style">
      <span style={{ fontFamily: style.fontFamily ? `"${style.fontFamily}"` : undefined, color: style.color, fontWeight: style.fontWeight }}>{style.fontFamily ?? 'Custom style'}</span>
      <button type="button" className="btn btn--small" data-testid="default-text-style-reset" onClick={() => update((l) => setDefaultTextStyle(l, null))}>
        Use built-in
      </button>
    </span>
  )
}
