import { useMemo, useState } from 'react'
import { EMOJI, EMOJI_CATEGORIES, EMOJI_LOOP, STICKERS, STICKER_CATEGORIES, emojiDef, stickerDef, type EmojiCategory, type StickerCategory } from '@core/library/stickers'
import { createClipForMedia } from '@core/model/factories'
import { addClip } from '@core/timeline/operations'
import { setLoopAnimation } from '@core/effects/operations'
import { stickerTrackForDrop } from '@core/timeline/assetDrop'
import type { AnimationPreset, MediaAsset } from '@core/model/types'
import type { PackInfo } from '@shared/ipc'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { importPaths } from '../library/importMedia'
import { CategoryChips, Card, ChipEmpty, SearchBox, useCategory, useChipItems } from './LibraryGrid'
import { openContextMenu } from '../../ui/ContextMenu'
import { libraryMenu } from './libraryMenu'
import { markUsed } from '../../state/userLibrary'
import { BrandLogosSection } from '../brand/BrandKit'
import { PackManager, usePacks } from './packs'
import { useMotion } from '../settings/appPrefs'
import { assetDragProps, type DropPlace } from './assetDrag'

// Shipped with the app next to the artwork (the hint below references it so the build keeps it).
import emojiLicenseUrl from '../../assets/emoji/LICENSE.txt?url'

/** Emoji SVGs: URLs for thumbnails, raw text (loaded on demand) for rasterizing. */
const emojiFile = (k: string) => k.slice(k.lastIndexOf('/') + 1, -4)
const emojiUrls = new Map(
  Object.entries(import.meta.glob('../../assets/emoji/*.svg', { query: '?url', import: 'default', eager: true }) as Record<string, string>).map(([k, v]) => [emojiFile(k), v])
)
const emojiRaw = new Map(Object.entries(import.meta.glob('../../assets/emoji/*.svg', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>).map(([k, v]) => [emojiFile(k), v]))

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/** Loop period that reads well for each preset. */
const PERIOD: Partial<Record<AnimationPreset, number>> = { spin: 4, float: 2.4, swing: 1.6, wiggle: 1.2, bounce: 0.9, pulse: 1.2, heartbeat: 1.1 }

async function rasterize(svg: string, size = 512): Promise<Uint8Array> {
  const img = new Image()
  img.decoding = 'async'
  img.src = svgUrl(svg)
  await img.decode()
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  c.getContext('2d')!.drawImage(img, 0, 0, size, size)
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'))
  if (!blob) throw new Error('Could not render sticker')
  return new Uint8Array(await blob.arrayBuffer())
}

async function mediaForPath(path: string): Promise<MediaAsset | null> {
  const find = () => Object.values(editorStore.getState().project.media).find((m) => m.path === path) ?? null
  const existing = find()
  if (existing) return existing
  await importPaths([path])
  return find()
}

/** Add an image/video file as an overlay clip at the playhead (or where it was dropped), sized like a sticker. */
export async function addStickerFile(path: string, name: string, loop: AnimationPreset = 'none', place?: DropPlace): Promise<string | null> {
  const media = await mediaForPath(path)
  if (!media) return null
  const st = editorStore.getState()
  const r = st.apply(`Add sticker ${name}`, (p) => {
    const probe = createClipForMedia(media, { trackId: '', start: place ? place.at : st.playhead })
    if (probe.type === 'audio') throw new Error('Not a visual file')
    const trackId = stickerTrackForDrop(p, probe.start, probe.duration, place?.trackId)
    const clip = addClip(p, { ...probe, trackId })
    if (clip.type !== 'audio') {
      clip.visual.transform.scaleX = 0.35
      clip.visual.transform.scaleY = 0.35
    }
    if (loop !== 'none') setLoopAnimation(p, clip.id, loop, Math.round((PERIOD[loop] ?? 1) * 1e6))
    return clip.id
  })
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  st.select([r.value])
  return r.value
}

/** Add a drawn sticker (`heart`, `tennis-ace`, ...) or an emoji (`emoji-1f3be`) at the playhead, or at a drop place. */
export async function addBuiltinSticker(id: string, place?: DropPlace): Promise<string | null> {
  const def = stickerDef(id)
  const emoji = def ? undefined : emojiDef(id)
  if (!def && !emoji) return null
  try {
    let path = await api.library.stickerPath(id)
    if (!path) {
      let svg = def?.svg
      if (!svg) {
        const load = emojiRaw.get(emoji!.id)
        if (!load) throw new Error(`Missing emoji artwork: ${emoji!.name}`)
        svg = await load()
      }
      const r = await api.library.storeSticker(id, await rasterize(svg))
      if (!r.ok) throw new Error(r.error)
      path = r.value
    }
    const clip = def ? await addStickerFile(path, def.name, def.loop, place) : await addStickerFile(path, emoji!.name, EMOJI_LOOP[emoji!.cat], place)
    if (clip) markUsed('sticker', id)
    return clip
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
    return null
  }
}

type StickerSet = 'drawn' | 'emoji'

export function StickersTab() {
  const [set, setSet] = useState<StickerSet>('drawn')
  // PR-019: animated stickers stay still with reduced motion until clicked.
  const reducedMotion = useMotion((s) => s.reduced)
  const [cat, setCat] = useCategory<StickerCategory>()
  const [ecat, setEcat] = useCategory<EmojiCategory>()
  const [q, setQ] = useState('')
  const packs = usePacks('stickers')
  const query = q.trim().toLowerCase()
  const items = useChipItems(STICKERS, cat, 'sticker', (s) => s.id, (s) => cat === 'all' || s.category === cat, (s) => !query || s.name.toLowerCase().includes(query))
  const emoji = useMemo(() => EMOJI.filter((e) => (ecat === 'all' || e.cat === ecat) && (!query || e.name.toLowerCase().includes(query))), [ecat, query])
  const urls = useMemo(() => new Map(STICKERS.map((s) => [s.id, svgUrl(s.svg)])), [])
  const stickerCard = (id: string, name: string, thumb: string | undefined, testId: string) => (
    <Card
      key={id}
      title={name}
      thumb={thumb}
      onClick={() => void addBuiltinSticker(id)}
      testId={testId}
      drag={assetDragProps({ kind: 'sticker', id })}
      fav={{ kind: 'sticker', id }}
      onContextMenu={(e) => openContextMenu(e, libraryMenu({ kind: 'sticker', id, name, addToTimeline: { run: () => void addBuiltinSticker(id) } }))}
    />
  )
  return (
    <div className="fx-tab">
      <div className="fx-chips fx-chips--sets" role="tablist" aria-label="Sticker set">
        <button type="button" role="tab" aria-selected={set === 'drawn'} className={`fx-chip${set === 'drawn' ? ' is-active' : ''}`} onClick={() => setSet('drawn')} data-testid="sticker-set-drawn">
          Stickers
        </button>
        <button type="button" role="tab" aria-selected={set === 'emoji'} className={`fx-chip${set === 'emoji' ? ' is-active' : ''}`} onClick={() => setSet('emoji')} data-testid="sticker-set-emoji">
          Emoji
        </button>
      </div>
      <SearchBox value={q} onChange={setQ} placeholder={set === 'emoji' ? 'Search emoji' : 'Search stickers'} />
      {set === 'drawn' ? (
        <>
          <CategoryChips items={STICKER_CATEGORIES} value={cat} onChange={setCat} library="sticker" />
          <ChipEmpty chip={cat} count={items.length} />
          <div className="fx-grid fx-grid--stickers">{items.map((s) => stickerCard(s.id, s.name, urls.get(s.id), `sticker-${s.id}`))}</div>
        </>
      ) : (
        <>
          <CategoryChips items={EMOJI_CATEGORIES} value={ecat} onChange={setEcat} />
          <div className="fx-grid fx-grid--stickers" data-testid="emoji-grid">
            {emoji.map((e) => stickerCard(`emoji-${e.id}`, e.name, emojiUrls.get(e.id), `sticker-emoji-${e.id}`))}
          </div>
          <p className="fx-hint" data-license={emojiLicenseUrl}>
            Emoji artwork: Noto Color Emoji by Google (Apache License 2.0).
          </p>
        </>
      )}
      <BrandLogosSection />
      <PackManager
        kind="stickers"
        title="My sticker packs"
        empty="Import a folder of PNG, WebP or GIF stickers, or transparent WebM/MOV for animated ones."
        packs={packs}
        render={(p: PackInfo) => (
          <div className="fx-grid fx-grid--stickers">
            {p.files.map((f) => {
              const isVideo = /\.(webm|mov)$/i.test(f.name)
              return (
                <Card key={f.path} title={f.name} thumb={isVideo ? undefined : api.media.urlFor(f.path)} onClick={() => void addStickerFile(f.path, f.name)} testId={`pack-sticker-${f.name}`} drag={assetDragProps({ kind: 'stickerFile', path: f.path, name: f.name })}>
                  {isVideo && <video src={api.media.urlFor(f.path)} muted loop autoPlay={!reducedMotion} playsInline onClick={(e) => reducedMotion && void e.currentTarget.play()} />}
                </Card>
              )
            })}
          </div>
        )}
      />
    </div>
  )
}
