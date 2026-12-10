import { useMemo, useState } from 'react'
import { STICKERS, STICKER_CATEGORIES, stickerDef, type StickerCategory } from '@core/library/stickers'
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

export async function addBuiltinSticker(id: string, place?: DropPlace): Promise<string | null> {
  const def = stickerDef(id)
  if (!def) return null
  try {
    let path = await api.library.stickerPath(id)
    if (!path) {
      const r = await api.library.storeSticker(id, await rasterize(def.svg))
      if (!r.ok) throw new Error(r.error)
      path = r.value
    }
    const clip = await addStickerFile(path, def.name, def.loop, place)
    if (clip) markUsed('sticker', id)
    return clip
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
    return null
  }
}

export function StickersTab() {
  // PR-019: animated stickers stay still with reduced motion until clicked.
  const reducedMotion = useMotion((s) => s.reduced)
  const [cat, setCat] = useCategory<StickerCategory>()
  const [q, setQ] = useState('')
  const packs = usePacks('stickers')
  const items = useChipItems(STICKERS, cat, 'sticker', (s) => s.id, (s) => cat === 'all' || s.category === cat, (s) => !q || s.name.toLowerCase().includes(q.toLowerCase()))
  const urls = useMemo(() => new Map(STICKERS.map((s) => [s.id, svgUrl(s.svg)])), [])
  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder="Search stickers" />
      <CategoryChips items={STICKER_CATEGORIES} value={cat} onChange={setCat} library="sticker" />
      <ChipEmpty chip={cat} count={items.length} />
      <div className="fx-grid fx-grid--stickers">
        {items.map((s) => (
          <Card
            key={s.id}
            title={s.name}
            thumb={urls.get(s.id)}
            onClick={() => void addBuiltinSticker(s.id)}
            testId={`sticker-${s.id}`}
            drag={assetDragProps({ kind: 'sticker', id: s.id })}
            fav={{ kind: 'sticker', id: s.id }}
            onContextMenu={(e) => openContextMenu(e, libraryMenu({ kind: 'sticker', id: s.id, name: s.name, addToTimeline: { run: () => void addBuiltinSticker(s.id) } }))}
          />
        ))}
      </div>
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
