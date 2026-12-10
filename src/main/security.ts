/** Hardening applied to every window / web contents. */
import { app, session, shell, type WebContents } from 'electron'

const DEV_URL = process.env['ELECTRON_RENDERER_URL']

function isAppUrl(url: string): boolean {
  if (DEV_URL && url.startsWith(DEV_URL)) return true
  return url.startsWith('file://')
}

export function hardenWebContents(contents: WebContents): void {
  // No new windows; open http(s) links in the user's browser instead.
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Never navigate away from the app (e.g. a dropped file must not replace the UI).
  contents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) e.preventDefault()
  })
  contents.on('will-attach-webview', (e) => e.preventDefault())
}

export function installSessionPolicies(): void {
  // Only the microphone (voice-over recording), the camera and screen capture
  // (MI-023/024 recorder) and HTML fullscreen (the preview's fullscreen button)
  // may be requested; everything else is denied.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => {
    if (permission === 'fullscreen') return cb(true)
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? []
    cb((permission === 'media' && mediaTypes.every((t) => t === 'audio' || t === 'video')) || permission === 'display-capture')
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media')
  app.on('web-contents-created', (_e, contents) => hardenWebContents(contents))
}
