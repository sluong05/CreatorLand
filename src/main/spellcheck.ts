/**
 * TX-056: spell check in text fields. macOS uses the system spell checker
 * (offline, the user's languages); other platforms would download Hunspell
 * dictionaries from the network, so checking stays off there unless the user
 * already has them. Right-clicking a misspelt word offers the suggestions,
 * "Learn spelling", and the usual edit commands.
 */
import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from 'electron'

export interface SpellActions {
  replace(word: string): void
  learn(word: string): void
}

/** Context-menu template for an editable field (null = no menu: not editable). */
export function spellMenuTemplate(params: Pick<ContextMenuParams, 'isEditable' | 'misspelledWord' | 'dictionarySuggestions' | 'editFlags' | 'selectionText'>, actions: SpellActions): MenuItemConstructorOptions[] | null {
  if (!params.isEditable) return null
  const items: MenuItemConstructorOptions[] = []
  const word = params.misspelledWord
  if (word) {
    const sugg = (params.dictionarySuggestions ?? []).slice(0, 6)
    if (sugg.length) for (const s of sugg) items.push({ label: s, click: () => actions.replace(s) })
    else items.push({ label: 'No guesses found', enabled: false })
    items.push({ type: 'separator' }, { label: `Learn spelling “${word}”`, click: () => actions.learn(word) }, { type: 'separator' })
  }
  const f = params.editFlags
  items.push({ role: 'cut', enabled: f?.canCut ?? true }, { role: 'copy', enabled: f?.canCopy ?? true }, { role: 'paste', enabled: f?.canPaste ?? true }, { type: 'separator' }, { role: 'selectAll' })
  return items
}

export function installSpellcheck(win: BrowserWindow): void {
  const wc: WebContents = win.webContents
  const ses = wc.session
  if (process.platform === 'darwin') ses.setSpellCheckerEnabled(true)
  else {
    // No network: never fetch dictionaries. Checking works if Chromium already has one.
    ses.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/')
    ses.setSpellCheckerEnabled(true)
  }
  wc.on('context-menu', (_e, params) => {
    const template = spellMenuTemplate(params, {
      replace: (w) => wc.replaceMisspelling(w),
      learn: (w) => ses.addWordToSpellCheckerDictionary(w)
    })
    if (template) Menu.buildFromTemplate(template).popup({ window: win })
  })
}
