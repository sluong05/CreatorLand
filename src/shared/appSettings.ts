/**
 * App settings that the main process owns (they matter before the renderer
 * exists, or decide which folders the renderer may read): hardware video
 * decoding (a Chromium switch, applied at launch), the proxy folder, and the
 * native theme. The renderer edits them in Settings through these channels.
 */
export const APP_SETTINGS_IPC = {
  get: 'appSettings:get',
  setHardwareDecoding: 'appSettings:setHardwareDecoding',
  chooseProxyFolder: 'appSettings:chooseProxyFolder',
  resetProxyFolder: 'appSettings:resetProxyFolder',
  setTheme: 'appSettings:setTheme',
  relaunch: 'appSettings:relaunch',
  reset: 'appSettings:reset'
} as const

export type NativeThemeSource = 'dark' | 'light' | 'system'

export interface AppSettingsState {
  /** Saved choice: decode video with the GPU / media engine. */
  hardwareDecoding: boolean
  /** What this launch actually uses (the switch is read at start-up). */
  hardwareDecodingActive: boolean
  /** Folder new proxies are written to. */
  proxyFolder: string
  /** True when the user chose the proxy folder (false = the app cache). */
  proxyFolderCustom: boolean
  /** The chosen proxy folder is missing (drive ejected?): the cache is used until it is back. */
  proxyFolderUnavailable: boolean
}

export interface AppSettingsApi {
  get(): Promise<AppSettingsState>
  setHardwareDecoding(on: boolean): Promise<AppSettingsState>
  /** Folder dialog; null = cancelled. */
  chooseProxyFolder(): Promise<AppSettingsState | null>
  resetProxyFolder(): Promise<AppSettingsState>
  setTheme(source: NativeThemeSource): Promise<void>
  /** Quit and start again (hardware decoding takes effect). */
  relaunch(): Promise<void>
  /** Back to defaults (PR-014). */
  reset(): Promise<AppSettingsState>
}

/** Proxy short side in px; anything else falls back to 540. */
export function proxyHeight(v: unknown): 540 | 720 | 1080 {
  return v === 720 || v === 1080 ? v : 540
}
