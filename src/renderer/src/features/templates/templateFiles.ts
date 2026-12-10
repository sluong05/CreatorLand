/**
 * Share templates and presets as files (TP-023): edit templates as
 * `.cltemplatepack` (template + copies of its media, main/templates/templatePack.ts),
 * and text templates, text/caption styles, colour presets and export presets
 * as one `.clpresets` JSON file (core/templates/presetsFile.ts).
 */
import { createId } from '@core/model/ids'
import type { EditTemplate } from '@core/templates/editTemplates'
import { buildPresetsFile, freshId, parsePresetsFile, type PresetsSection } from '@core/templates/presetsFile'
import { api } from '../../platform/api'
import { toast } from '../../state/ui'
import { useExportPresets } from '../export/presetStore'
import { useTextStyles } from '../text/textStyles'
import { useUserTemplates } from '../text/userTemplates'
import { useEditTemplates } from './editTemplatesState'

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export async function exportEditTemplate(tpl: EditTemplate): Promise<void> {
  const r = await api.editTemplates.exportPack(tpl.id)
  if (!r.ok) return void toast(r.error, 'error')
  if (!r.value) return
  toast(`Exported “${tpl.name}” with ${plural(r.value.files, 'media file')}${r.value.missing ? ` (${r.value.missing} missing file${r.value.missing === 1 ? ' was' : 's were'} left out)` : ''}`, 'success')
}

export async function importEditTemplates(): Promise<void> {
  const r = await api.editTemplates.importPacks()
  if (!r.ok) return void toast(r.error, 'error')
  if (!r.value) return
  const { imported, failed } = r.value
  if (imported.length) {
    await useEditTemplates.getState().load(true)
    toast(`Imported ${plural(imported.length, 'template')}`, 'success')
  }
  if (failed.length) toast(`Could not import ${failed.join(', ')}`, 'error')
}

/** Write the chosen kinds of presets (default: all) to a .clpresets file. */
export async function exportPresets(sections: PresetsSection[] = ['textTemplates', 'textStyles', 'colorPresets', 'exportPresets'], name = 'CreatorLand presets'): Promise<void> {
  await Promise.all([useUserTemplates.getState().load(), useTextStyles.getState().load()])
  const want = new Set(sections)
  const json = buildPresetsFile({
    textTemplates: want.has('textTemplates') ? useUserTemplates.getState().templates : [],
    textStyles: want.has('textStyles') ? useTextStyles.getState().styles : [],
    colorPresets: want.has('colorPresets') ? await api.colorPresets.list().catch(() => []) : [],
    exportPresets: want.has('exportPresets') ? useExportPresets.getState().user : []
  })
  const r = await api.presetsFile.save(json, name)
  if (!r.ok) return void toast(r.error, 'error')
  if (r.value) toast(`Exported presets to ${r.value.split(/[\\/]/).pop()}`, 'success')
}

/** Read a .clpresets file and add everything in it (items whose id is taken get a new id). */
export async function importPresets(): Promise<void> {
  const r = await api.presetsFile.open()
  if (!r.ok) return void toast(r.error, 'error')
  if (!r.value) return
  let data: ReturnType<typeof parsePresetsFile>
  try {
    data = parsePresetsFile(r.value.text)
  } catch (e) {
    return void toast(e instanceof Error ? e.message : String(e), 'error')
  }
  await Promise.all([useUserTemplates.getState().load(), useTextStyles.getState().load()])
  let added = 0
  let failed = data.skipped
  const tplIds = new Set(useUserTemplates.getState().templates.map((t) => t.id))
  for (const t of data.textTemplates) {
    const res = await useUserTemplates.getState().save({ ...t, id: freshId(t.id, tplIds, () => createId('tpl')) })
    if (res.ok) added++
    else failed++
  }
  const styleIds = new Set(useTextStyles.getState().styles.map((s) => s.id))
  for (const s of data.textStyles) {
    const res = await useTextStyles.getState().save({ ...s, id: freshId(s.id, styleIds, () => createId('tst')) })
    if (res.ok) added++
    else failed++
  }
  const colorIds = new Set((await api.colorPresets.list().catch(() => [])).map((p) => p.id))
  for (const p of data.colorPresets) {
    const res = await api.colorPresets.save({ ...p, id: freshId(p.id, colorIds, () => createId('cpr')) })
    if (res.ok) added++
    else failed++
  }
  added += useExportPresets.getState().addMany(data.exportPresets)
  toast(`Imported ${plural(added, 'preset')} from ${r.value.name}${failed ? ` (${failed} skipped)` : ''}`, added ? 'success' : 'info')
}
