/**
 * TX-006 missing fonts. Text that uses a font this Mac doesn't have is drawn
 * with a fallback. When a project opens, a toast names the missing families;
 * the text properties of a clip that uses one show a notice to replace the
 * font everywhere in the project (one undo step) or import the font file.
 * Non-blocking on purpose: the project stays fully editable.
 */
import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { replaceFontInProject } from '@core/text/fontUsage'
import type { TextClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { useFonts } from './fonts'
import { importFonts, missingProjectFonts } from './userFonts'
import { create } from 'zustand'

const useMissing = create<{ fonts: string[]; set(f: string[]): void }>()((set) => ({ fonts: [], set: (fonts) => set({ fonts }) }))
const EMPTY: string[] = []

async function recheck(announce: boolean): Promise<void> {
  const list = await missingProjectFonts(editorStore.getState().project)
  useMissing.getState().set(list)
  if (announce && list.length) toast(`Missing font${list.length > 1 ? 's' : ''}: ${list.join(', ')}. Text uses a fallback until you replace ${list.length > 1 ? 'them' : 'it'} (Text properties).`, 'info')
}

/** Mounted once in the editor: checks each project when it opens. */
export function MissingFontsWatcher() {
  const projectId = useEditor((s) => s.project.id)
  useEffect(() => void recheck(true), [projectId])
  return null
}

/** Notice in the text properties when the clip uses a missing font. */
export function MissingFontNotice({ clip }: { clip: TextClip }) {
  const missing = useMissing((s) => (s.fonts.length ? s.fonts : EMPTY))
  const fonts = useFonts()
  const [choice, setChoice] = useState('')
  const used = [clip.text.fontFamily, ...(clip.text.runs ?? []).map((r) => r.fontFamily ?? '')].filter((f, i, a) => f && a.indexOf(f) === i)
  const here = used.filter((f) => missing.includes(f))
  if (!here.length) return null
  const from = here[0]
  const to = choice || fonts[0] || ''
  const replace = () => {
    if (!to) return
    const r = editorStore.getState().apply(`Replace font “${from}”`, (p) => void replaceFontInProject(p, from, to))
    if (!r.ok) return toast(r.error, 'error')
    useMissing.getState().set(missing.filter((f) => f !== from))
    toast(`Replaced “${from}” with “${to}”`, 'success')
  }
  const importFile = async () => {
    const r = await importFonts()
    if (!r) return
    if (!r.ok) return toast(r.error, 'error')
    toast(`Imported ${r.families.join(', ')}`, 'success')
    await recheck(false)
  }
  return (
    <div className="missing-fonts" data-testid="missing-font-notice" data-family={from}>
      <div className="missing-fonts__title">
        <AlertTriangle size={14} /> “{from}” isn't installed; a fallback font is drawn.
      </div>
      <div className="missing-fonts__row">
        <select aria-label={`Replacement for ${from}`} data-testid="missing-font-choice" value={to} onChange={(e) => setChoice(e.target.value)}>
          {fonts.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn--small" data-testid="missing-font-replace" onClick={replace}>
          Replace everywhere
        </button>
        <button type="button" className="btn btn--small" data-testid="missing-font-import" onClick={() => void importFile()}>
          Import font…
        </button>
      </div>
    </div>
  )
}
