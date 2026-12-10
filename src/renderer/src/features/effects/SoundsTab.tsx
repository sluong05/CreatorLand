import { Pause, Play, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SOUNDS } from '@core/audio/synth'
import { createClipForMedia } from '@core/model/factories'
import { addClip, findOrCreateTrackFor } from '@core/timeline/operations'
import type { PackInfo } from '@shared/ipc'
import { matchesQuery, sfxSearchText, type SfxCatalog } from '@shared/sfx'
import { api } from '../../platform/api'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { CategoryChips, ChipEmpty, FavoriteStar, SearchBox, isLibraryChip, useCategory, useChipItems } from './LibraryGrid'
import { openContextMenu } from '../../ui/ContextMenu'
import { libraryMenu } from './libraryMenu'
import { markUsed } from '../../state/userLibrary'
import { PackManager, usePacks } from './packs'
import { SOUND_DRAG_TYPE, encodeSoundRef, mediaForPath, soundFilePath, soundRefName, type SoundRef } from './soundDrag'

// ---------------------------------------------------------------- preview --

let audioEl: HTMLAudioElement | null = null
let playingKey: string | null = null
const listeners = new Set<(k: string | null) => void>()

function setPlaying(k: string | null) {
  playingKey = k
  for (const l of listeners) l(k)
}

export function stopPreview() {
  audioEl?.pause()
  audioEl = null
  setPlaying(null)
}

async function previewPath(ref: SoundRef): Promise<string> {
  if (ref.kind === 'sfx') {
    const r = await api.library.sfxPath(ref.id, 'preview')
    if (!r.ok) throw new Error(r.error)
    return r.value
  }
  return soundFilePath(ref)
}

async function startPreview(key: string, ref: SoundRef, quiet = false) {
  stopPreview()
  setPlaying(key)
  try {
    const path = await previewPath(ref)
    if (playingKey !== key) return // moved on while resolving
    const el = new Audio(api.media.urlFor(path))
    audioEl = el
    el.onended = () => {
      if (audioEl === el) setPlaying(null)
    }
    await el.play()
  } catch (e) {
    if (playingKey === key) setPlaying(null)
    if (!quiet) toast(e instanceof Error ? e.message : String(e), 'error')
  }
}

function usePlayingKey(): string | null {
  const [k, setK] = useState(playingKey)
  useEffect(() => {
    listeners.add(setK)
    return () => void listeners.delete(setK)
  }, [])
  return k
}

const HOVER_KEY = 'creatorland.sounds.hoverPreview'
function readHoverPref(): boolean {
  try {
    return localStorage.getItem(HOVER_KEY) !== '0'
  } catch {
    return true
  }
}

// ------------------------------------------------------------------ adding --

export async function addSoundRef(ref: SoundRef, name?: string): Promise<string | null> {
  try {
    const media = await mediaForPath(await soundFilePath(ref))
    if (!media) return null
    const st = editorStore.getState()
    const r = st.apply(`Add sound ${name ?? soundRefName(ref)}`, (p) => {
      const probe = createClipForMedia(media, { trackId: '', start: st.playhead })
      const track = findOrCreateTrackFor(p, 'audio', probe.start, probe.duration)
      return addClip(p, { ...probe, trackId: track.id }).id
    })
    if (!r.ok) {
      toast(r.error, 'error')
      return null
    }
    st.select([r.value])
    return r.value
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error')
    return null
  }
}

export const addSoundFile = (path: string, name: string) => addSoundRef({ kind: 'file', path }, name)
export const addBuiltinSound = (id: string) => addSoundRef({ kind: 'synth', id })

// ----------------------------------------------------------------- catalog --

let catalogPromise: Promise<SfxCatalog> | null = null
function useSfxCatalog(): SfxCatalog | null {
  const [c, setC] = useState<SfxCatalog | null>(null)
  useEffect(() => {
    let live = true
    catalogPromise ??= api.library.sfxCatalog().catch(() => ({ version: 0, license: '', categories: [], sources: {}, sounds: [] }))
    void catalogPromise.then((v) => live && setC(v))
    return () => {
      live = false
    }
  }, [])
  return c
}

/** Built-in synthesized music loops ("CreatorLand originals"), listed under Music. */
const SYNTH_CAT: Record<(typeof SOUNDS)[number]['category'], string> = { music: 'music' }

interface Entry {
  key: string
  ref: SoundRef
  name: string
  cat: string
  meta: string
  title: string
  text: string
}

const PAGE = 150

function fmtDur(d: number): string {
  return d >= 10 ? `${Math.round(d)}s` : `${d.toFixed(1)}s`
}

// --------------------------------------------------------------------- UI --

function Row({ e, hover }: { e: Entry; hover: boolean }) {
  const playing = usePlayingKey() === e.key
  const timer = useRef<number | null>(null)
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  return (
    <div
      className={`fx-sound${playing ? ' is-playing' : ''}`}
      data-testid={`sound-${e.key}`}
      title={e.title}
      draggable
      onDragStart={(ev) => {
        clear()
        ev.dataTransfer.setData(SOUND_DRAG_TYPE, encodeSoundRef(e.ref))
        ev.dataTransfer.setData('text/plain', e.name)
        ev.dataTransfer.effectAllowed = 'copy'
      }}
      onMouseEnter={() => {
        if (!hover) return
        clear()
        timer.current = window.setTimeout(() => void startPreview(e.key, e.ref, true), 180)
      }}
      onMouseLeave={() => {
        clear()
        if (hover && playingKey === e.key) stopPreview()
      }}
      onContextMenu={(ev) =>
        openContextMenu(
          ev,
          libraryMenu({
            kind: 'sound',
            id: e.key,
            name: e.name,
            addToTimeline: { run: () => void addSoundRef(e.ref, e.name).then((id) => id && markUsed('sound', e.key)) },
            preview: { label: playing ? 'Stop preview' : 'Play preview', run: () => (playing ? stopPreview() : void startPreview(e.key, e.ref)) }
          })
        )
      }
    >
      <button
        type="button"
        className="fx-sound__play"
        aria-label={playing ? `Stop ${e.name}` : `Play ${e.name}`}
        onClick={() => (playing ? stopPreview() : void startPreview(e.key, e.ref))}
      >
        {playing ? <Pause size={14} /> : <Play size={14} />}
      </button>
      <span className="fx-sound__name">{e.name}</span>
      <span className="fx-sound__meta">{e.meta}</span>
      <FavoriteStar kind="sound" id={e.key} name={e.name} />
      <button type="button" className="fx-sound__add" aria-label={`Add ${e.name}`} onClick={() => void addSoundRef(e.ref, e.name).then((id) => id && markUsed('sound', e.key))} data-testid={`add-sound-${e.key}`}>
        <Plus size={14} />
      </button>
    </div>
  )
}

export function SoundsTab() {
  const catalog = useSfxCatalog()
  const [cat, setCat] = useCategory<string>()
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [hover, setHover] = useState(readHoverPref)
  const packs = usePacks('sounds')
  useEffect(() => stopPreview, [])
  useEffect(() => setLimit(PAGE), [cat, q])

  const categories = useMemo(() => {
    const list = [...(catalog?.categories ?? [])]
    for (const c of Object.values(SYNTH_CAT)) {
      if (!list.some((x) => x.id === c)) list.push({ id: c, label: c === 'music' ? 'Music' : c[0].toUpperCase() + c.slice(1) })
    }
    return list
  }, [catalog])

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = SOUNDS.map((s) => {
      const c = SYNTH_CAT[s.category]
      return {
        key: s.id,
        ref: { kind: 'synth', id: s.id },
        name: s.name,
        cat: c,
        meta: s.bpm ? `${Math.round(s.duration)}s · ${s.bpm} BPM` : fmtDur(s.duration),
        title: `${s.name}\nCreatorLand original (generated by the app)`,
        text: `${s.name} ${s.category} ${c} original`.toLowerCase()
      }
    })
    for (const s of catalog?.sounds ?? []) {
      const src = catalog?.sources[s.src]
      out.push({
        key: `sfx-${s.id}`,
        ref: { kind: 'sfx', id: s.id },
        name: s.name,
        cat: s.cat,
        meta: fmtDur(s.dur),
        title: `${s.name}${s.desc ? `\n${s.desc}` : ''}\n${src ? `${s.by ? `${s.by} · ${src.title}` : `${src.title} by ${src.author}`} · ${src.license}` : ''}`,
        text: sfxSearchText(s, s.cat)
      })
    }
    return out
  }, [catalog, categories])

  const items = useChipItems(entries, cat, 'sound', (e) => e.key, (e) => cat === 'all' || e.cat === cat, (e) => !q.trim() || matchesQuery(e.text, q))

  const total = entries.length
  const sources = catalog ? Object.values(catalog.sources) : []
  const perSound = (catalog?.sounds ?? []).filter((s) => s.by)

  return (
    <div className="fx-tab">
      <SearchBox value={q} onChange={setQ} placeholder={`Search ${total.toLocaleString()} sounds`} />
      <CategoryChips items={categories} value={cat} onChange={setCat} library="sound" />
      {isLibraryChip(cat) && <ChipEmpty chip={cat} count={items.length} />}
      <div className="fx-sounds__bar">
        <span className="fx-hint" data-testid="sound-count">
          {items.length.toLocaleString()} {items.length === 1 ? 'sound' : 'sounds'}
        </span>
        <label className="fx-sounds__hover">
          <input
            type="checkbox"
            checked={hover}
            onChange={(ev) => {
              setHover(ev.target.checked)
              try {
                localStorage.setItem(HOVER_KEY, ev.target.checked ? '1' : '0')
              } catch {
                // preference just isn't remembered
              }
              if (!ev.target.checked) stopPreview()
            }}
          />
          Preview on hover
        </label>
      </div>
      {catalog && !catalog.sounds.length && (
        <p className="fx-hint" data-testid="sfx-empty">
          No sound effects in the library yet. Import your own with “My sound packs” below.
        </p>
      )}
      <div className="fx-sounds" data-testid="sound-list">
        {items.slice(0, limit).map((e) => (
          <Row key={e.key} e={e} hover={hover} />
        ))}
        {!items.length && q.trim() && <p className="fx-hint">No sounds match “{q}”.</p>}
        {items.length > limit && (
          <button type="button" className="btn fx-sounds__more" onClick={() => setLimit((l) => l + PAGE * 2)} data-testid="sounds-more">
            Show more ({(items.length - limit).toLocaleString()} left)
          </button>
        )}
      </div>
      <p className="fx-hint">Drag a sound onto the timeline, or press + to add it at the playhead. Built-in sounds work offline.</p>
      {sources.length > 0 && (
        <details className="fx-credits">
          <summary>Sound library credits</summary>
          <ul>
            {sources.map((s) => (
              <li key={s.url}>
                {s.title} by {s.author} ({s.license})
              </li>
            ))}
          </ul>
          {perSound.length > 0 && (
            <ul className="fx-credits__sounds" data-testid="sfx-credits-per-sound">
              {perSound.map((s) => (
                <li key={s.id}>
                  {s.name}: {s.by}
                  {s.url ? ` (${s.url.replace(/^https?:\/\//, '')})` : ''}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      <PackManager
        kind="sounds"
        title="My sound packs"
        empty="Import a folder of sound effects or music you own (MP3, WAV, M4A, FLAC...). They are copied into your CreatorLand library."
        packs={packs}
        render={(p: PackInfo) => (
          <div className="fx-sounds">
            {p.files.map((f) => (
              <Row
                key={f.path}
                hover={hover}
                e={{
                  key: f.path,
                  ref: { kind: 'file', path: f.path },
                  name: f.name.replace(/\.[^.]+$/, ''),
                  cat: 'pack',
                  meta: f.name.split('.').pop()?.toUpperCase() ?? '',
                  title: f.path,
                  text: ''
                }}
              />
            ))}
          </div>
        )}
      />
    </div>
  )
}
