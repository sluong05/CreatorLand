/**
 * CO-011: the `assets` part of render-cache keys. Imported LUTs and fonts are
 * referenced by id / family name; their file contents are hashed here so a
 * LUT or font replaced under the same name never reuses stale cached frames.
 */
import type { Project } from '@core/model/types'
import { ensureLuts, lutIdentity } from '../effects/lutStore'
import { registerUserFonts, userFontIdentity } from '../text/userFonts'

/** Load the project's imported LUTs and fonts, then describe their content. '' when none are used. */
export async function assetIdentity(p: Project): Promise<string> {
  await Promise.all([ensureLuts(p), registerUserFonts()])
  const luts = lutIdentity(p)
  const fonts = userFontIdentity(p)
  if (!Object.keys(luts).length && !Object.keys(fonts).length) return ''
  return JSON.stringify({ luts, fonts })
}
