# CapCut feature parity audit

Started 2026-12-10 against main @ f0d40c8. Living document: statuses here are updated as batches land (see PROGRESS.md for what changed when, TESTING_REPORT.md for evidence).

## How this was made
- **Research:** six parallel research passes over CapCut desktop (Mac first, 2025–2026 builds) plus mobile/web features that make sense on desktop: official help centre (capcut.com/help, capcut.com/resource), release notes, shortcut references (defkey, editlogic), tutorials and community threads. Sources are cited per feature; "general knowledge" marks items that could not be confirmed from a written source.
- **Code audit:** every feature was traced through the code path (UI → editorStore op → resolver/compositor → export) and cross-checked with docs/CHECKLIST.md. A button existing was never enough to mark a feature FULL.
- **Status values:** FULL (works end to end), PARTIAL, DEFECTIVE, MISSING, ARCH (needs architectural work), EXTERNAL (needs a model or service; local open models named where they exist), INFEASIBLE (offline/legal constraints, e.g. CapCut's licensed stock libraries or cloud collaboration).
- **Parity %:** FULL = 1, PARTIAL = 0.5, DEFECTIVE = 0.25, everything else 0; INFEASIBLE features are excluded from the denominator.
- **Priority:** P0 daily core editing, P1 common, P2 nice to have, P3 niche. **Complexity:** S < 1 day, M 1–3 days, L > 3 days.

CapCut is referenced here only as the comparison target. Nothing from CapCut (code, assets, effects, music, templates, look) is copied into CreatorLand.

## Summary now (after the batches listed in PROGRESS.md): 92% parity

| Category | Total | FULL | PARTIAL | DEFECTIVE | MISSING | ARCH | EXTERNAL | INFEASIBLE | Parity |
|---|---|---|---|---|---|---|---|---|---|
| Timeline editing and navigation | 52 | 51 | 1 | 0 | 0 | 0 | 0 | 0 | 99% |
| Keyboard shortcuts and contextual menus | 54 | 53 | 1 | 0 | 0 | 0 | 0 | 0 | 99% |
| User interface and user experience | 29 | 26 | 3 | 0 | 0 | 0 | 0 | 0 | 95% |
| Accessibility and application preferences/settings | 22 | 20 | 0 | 0 | 1 | 0 | 0 | 1 | 95% |
| Video editing and manipulation | 45 | 44 | 1 | 0 | 0 | 0 | 0 | 0 | 99% |
| Photo and image editing | 26 | 21 | 1 | 0 | 0 | 0 | 4 | 0 | 83% |
| Masking and compositing | 25 | 23 | 0 | 0 | 0 | 0 | 2 | 0 | 92% |
| Audio editing and mixing | 61 | 51 | 3 | 0 | 0 | 0 | 4 | 3 | 91% |
| Text, typography and captions | 56 | 51 | 5 | 0 | 0 | 0 | 0 | 0 | 96% |
| Templates, presets and reusable assets | 25 | 23 | 1 | 0 | 0 | 0 | 0 | 1 | 98% |
| Transitions and animations | 25 | 24 | 0 | 0 | 1 | 0 | 0 | 0 | 96% |
| Keyframes and motion controls | 25 | 24 | 1 | 0 | 0 | 0 | 0 | 0 | 98% |
| Visual effects and filters | 30 | 23 | 3 | 0 | 0 | 0 | 4 | 0 | 82% |
| Color correction and grading | 26 | 25 | 1 | 0 | 0 | 0 | 0 | 0 | 98% |
| AI-powered editing tools | 41 | 21 | 6 | 0 | 0 | 0 | 13 | 1 | 60% |
| Media importing and organization | 30 | 23 | 4 | 0 | 1 | 0 | 0 | 2 | 89% |
| Exporting, rendering and encoding | 31 | 24 | 3 | 0 | 0 | 2 | 0 | 2 | 88% |
| Project management and autosaving | 23 | 21 | 0 | 0 | 1 | 0 | 0 | 1 | 95% |
| Performance and optimization | 18 | 16 | 2 | 0 | 0 | 0 | 0 | 0 | 94% |
| **Overall** | **644** | **564** | **36** | **0** | **4** | **2** | **27** | **11** | **92%** |

## Summary at the initial audit (2026-12-10): 48% parity

| Category | Total | FULL | PARTIAL | DEFECTIVE | MISSING | ARCH | EXTERNAL | INFEASIBLE | Parity |
|---|---|---|---|---|---|---|---|---|---|
| Timeline editing and navigation | 52 | 25 | 12 | 0 | 14 | 1 | 0 | 0 | 60% |
| Keyboard shortcuts and contextual menus | 54 | 12 | 13 | 0 | 27 | 2 | 0 | 0 | 34% |
| User interface and user experience | 29 | 11 | 10 | 0 | 8 | 0 | 0 | 0 | 55% |
| Accessibility and application preferences/settings | 22 | 0 | 14 | 0 | 7 | 0 | 0 | 1 | 33% |
| Video editing and manipulation | 45 | 18 | 14 | 0 | 12 | 0 | 1 | 0 | 56% |
| Photo and image editing | 26 | 9 | 4 | 0 | 6 | 0 | 7 | 0 | 42% |
| Masking and compositing | 25 | 12 | 3 | 0 | 8 | 0 | 2 | 0 | 54% |
| Audio editing and mixing | 61 | 22 | 12 | 0 | 19 | 0 | 5 | 3 | 48% |
| Text, typography and captions | 56 | 19 | 14 | 0 | 20 | 1 | 2 | 0 | 46% |
| Templates, presets and reusable assets | 25 | 6 | 5 | 1 | 12 | 0 | 0 | 1 | 36% |
| Transitions and animations | 25 | 8 | 7 | 0 | 10 | 0 | 0 | 0 | 46% |
| Keyframes and motion controls | 25 | 12 | 8 | 0 | 5 | 0 | 0 | 0 | 64% |
| Visual effects and filters | 30 | 12 | 7 | 0 | 7 | 0 | 4 | 0 | 52% |
| Color correction and grading | 26 | 8 | 6 | 0 | 12 | 0 | 0 | 0 | 42% |
| AI-powered editing tools | 41 | 5 | 11 | 0 | 9 | 0 | 13 | 3 | 28% |
| Media importing and organization | 30 | 12 | 6 | 0 | 10 | 0 | 0 | 2 | 54% |
| Exporting, rendering and encoding | 31 | 9 | 9 | 0 | 9 | 2 | 0 | 2 | 47% |
| Project management and autosaving | 23 | 11 | 4 | 0 | 7 | 0 | 0 | 1 | 59% |
| Performance and optimization | 18 | 7 | 5 | 0 | 5 | 1 | 0 | 0 | 53% |
| **Overall** | **644** | **218** | **164** | **1** | **207** | **7** | **34** | **13** | **48%** |


## Feature index

| ID | Feature | Category | Status now | Status at audit | Batch | Priority | Complexity | Completion note |
|---|---|---|---|---|---|---|---|---|
| TL-001 | Multitrack timeline with a main track | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-002 | Main track magnet (toggle, P) | Timeline editing and navigation | FULL | MISSING | 1 | P0 | M | main-track magnet P, saved in project |
| TL-003 | Auto snapping (N) | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-004 | Linkage (~): attached items follow main-track clips | Timeline editing and navigation | FULL | PARTIAL | 1 | P1 | M | linkage: overlays starting inside a main clip and separated audio follow it |
| TL-005 | Preview axis / hover skimming (S) | Timeline editing and navigation | FULL | MISSING | 2 | P1 | M | skimming (S) |
| TL-006 | Select tool (A) and Split/blade tool (B) | Timeline editing and navigation | FULL | MISSING | 2 | P2 | S | select A / blade B tools |
| TL-007 | Select everything left/right of the playhead ([ / ]) | Timeline editing and navigation | FULL | MISSING | 2 | P2 | S | select left/right [ ] |
| TL-008 | Delete left / Delete right of the playhead (Q / W) | Timeline editing and navigation | FULL | MISSING | 1 | P0 | S | Q/W delete left/right (unit timelineMagnet.test.ts + e2e timeline1a) |
| TL-009 | Split at the playhead | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-010 | Split all tracks (⌘⇧B) | Timeline editing and navigation | FULL | PARTIAL | 2 | P2 | S | split all tracks ⌘⇧B |
| TL-011 | Trim by dragging edges | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-012 | Trim duration readout while dragging | Timeline editing and navigation | FULL | MISSING | 2 | P2 | S | move/trim readout |
| TL-013 | Ripple edit and ripple delete | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-014 | Select and delete a gap | Timeline editing and navigation | FULL | PARTIAL | 1 | P1 | S | click a gap to select, Delete closes it |
| TL-015 | Move clips in time and across tracks | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-016 | Overlap handling on overlay tracks (auto new track) | Timeline editing and navigation | FULL | PARTIAL | 2 | P2 | S | overlay overlap goes to a new track |
| TL-017 | Multi-select (shift/cmd-click, marquee, select all) | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-018 | Group / ungroup clips | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-019 | Compound clips (create, open/edit, undo, pre-process) | Timeline editing and navigation | FULL | ARCH | 2 | P1 | L | compound clips (e2e compound) |
| TL-020 | Enable / disable (hide) a clip | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-021 | Duplicate, copy, cut, paste | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-022 | Copy / paste attributes | Timeline editing and navigation | FULL | MISSING | 1 | P1 | M | copy/paste attributes with group dialog (unit attributes.test.ts + e2e attributes) |
| TL-023 | Freeze frame | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-024 | Toolbar quick actions: reverse, mirror, rotate, crop | Timeline editing and navigation | FULL | PARTIAL | 2 | P2 | S | toolbar mirror, rotate 90°, crop ratios, reverse |
| TL-025 | Replace clip | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-026 | Extract / restore audio (separate audio) | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-027 | Track lock / hide / mute / solo | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-028 | Track rename, reorder, add/delete, select all on track | Timeline editing and navigation | FULL | FULL |  | P2 | - |  |
| TL-029 | Main-track "Cover" (thumbnail/cover frame) button | Timeline editing and navigation | FULL | PARTIAL | 2 | P2 | M | project cover |
| TL-030 | Timeline zoom (buttons, slider, ⌘-wheel, zoom to fit) | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-031 | Horizontal and vertical scroll gestures (⌥-wheel / ⇧-wheel / trackpad) | Timeline editing and navigation | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| TL-032 | Playhead follows during playback / page scroll | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-033 | Markers (add, colour, rename, drag, jump) | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-034 | Markers with notes on clips (clip markers) | Timeline editing and navigation | FULL | MISSING | 3 | P3 | S | stream 3A |
| TL-035 | In/out range on the timeline (I / O) | Timeline editing and navigation | FULL | PARTIAL | 1 | P1 | S | I/O range, ⌥X, ⇧Space play range, ruler shading, saved in project (e2e timeline1a) |
| TL-036 | Frame step, ±N frames, edit-point and start/end navigation | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-037 | Click and drag the ruler or lanes to seek | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-038 | Clip thumbnails, waveforms, photo tiles | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-039 | Audio clip volume line and fade handles on the timeline | Timeline editing and navigation | FULL | MISSING | 1 | P1 | M | volume line + fade handles on clips (e2e audioenvelope) |
| TL-040 | Keyframe diamonds on the selected clip | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-041 | Transitions shown on the timeline (select, edit, delete) | Timeline editing and navigation | FULL | MISSING | 1 | P0 | M | transition badges on the timeline: select, edit, delete (e2e transitionsTimeline) |
| TL-042 | Apply transition to all cuts | Timeline editing and navigation | FULL | MISSING | 1 | P2 | S | apply transition to all cuts |
| TL-043 | Clip badges (speed, reverse, missing, effects/filter/mask/keyframe icons) | Timeline editing and navigation | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| TL-044 | Clip rename | Timeline editing and navigation | FULL | MISSING | 1 | P2 | S | rename clips (menu, F2, properties) |
| TL-045 | Beat markers on audio clips | Timeline editing and navigation | FULL | PARTIAL | 2 | P2 | S | beat marks on clips |
| TL-046 | Drag media, sounds and files onto the timeline | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-047 | Insert vs overwrite on the main track | Timeline editing and navigation | FULL | PARTIAL | 4 | P2 | M | Option-drop replaces a main-track clip |
| TL-048 | Nudge a clip by one frame (⌥←/→ or ,/.) | Timeline editing and navigation | FULL | MISSING | 2 | P2 | S | nudge ⌥←/→ |
| TL-049 | Long-timeline performance | Timeline editing and navigation | FULL | FULL |  | P1 | - |  |
| TL-050 | Track height / timeline display density | Timeline editing and navigation | FULL | MISSING | 3 | P3 | S | stream 3A |
| TL-051 | Undo/redo granularity (one step per gesture) | Timeline editing and navigation | FULL | FULL |  | P0 | - |  |
| TL-052 | Collapse / expand track area, scroll to selected clip | Timeline editing and navigation | PARTIAL | PARTIAL | 3 | P3 | S | scroll to selected done; track collapse not done |
| KB-001 | Shortcut editor (view, rebind, conflicts, reset) | Keyboard shortcuts and contextual menus | FULL | FULL |  | P1 | - |  |
| KB-002 | Conflict "reassign" option and multiple bindings per command | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| KB-003 | Keymap presets (CapCut / Premiere Pro / Final Cut Pro) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | keymap presets (CreatorLand / Premiere-style / Final Cut-style) |
| KB-004 | J/K/L shuttle playback | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P1 | M | J/K/L shuttle (picture only at rates other than 1x) |
| KB-005 | Shift+arrows step "many frames" | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| KB-006 | Space / arrows / Home / End / ↑↓ navigation | Keyboard shortcuts and contextual menus | FULL | FULL |  | P0 | - |  |
| KB-007 | Split (⌘B) | Keyboard shortcuts and contextual menus | FULL | FULL |  | P0 | - |  |
| KB-008 | Undo/redo, copy/cut/paste/duplicate/select all, Delete | Keyboard shortcuts and contextual menus | FULL | FULL |  | P0 | - |  |
| KB-009 | Set In / Out (I / O) and clear range | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P1 | S | I/O marks |
| KB-010 | Split all tracks (⌘⇧B) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | ⌘⇧B |
| KB-011 | Duplicate (⌘D) | Keyboard shortcuts and contextual menus | FULL | FULL |  | P2 | - |  |
| KB-012 | Freeze frame key collides with CapCut fullscreen (⌘⇧F) | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 2 | P2 | S | ⌘⇧F stays freeze frame (menu); fullscreen preview on ⌘⌥F (documented) |
| KB-013 | Select / blade tool keys (A / B) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | A / B |
| KB-014 | Delete left / right (Q / W) | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P0 | S | Q/W |
| KB-015 | Shortcuts ignored while typing | Keyboard shortcuts and contextual menus | FULL | FULL |  | P0 | - |  |
| KB-016 | Shortcut hints in tooltips and context menus | Keyboard shortcuts and contextual menus | FULL | FULL |  | P2 | - |  |
| KB-017 | Group / Ungroup (⌘G / ⌘⇧G) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | ⌘G / ⌘⇧G |
| KB-018 | Copy / paste attributes (⌘⌥C / ⌘⌥V) | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P1 | S | ⌘⌥C / ⌘⌥V |
| KB-019 | Toggle clip enabled (V) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | V enable/disable |
| KB-020 | Select left / right of the playhead ([ / ]) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | [ ] |
| KB-021 | Deselect (⌥X) / select by clip (⇧X) | Keyboard shortcuts and contextual menus | PARTIAL | PARTIAL | 3 | P3 | S | Cmd+Shift+A deselects; Opt+X kept for Clear In/Out |
| KB-022 | Compound clip keys (⌥G / ⌥⇧G) | Keyboard shortcuts and contextual menus | FULL | ARCH | 2 | P1 | S (after TL-019) | ⌥G / ⌥⇧G |
| KB-023 | Extract / restore audio (⌘⇧S) | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P2 | S | stream 3A |
| KB-024 | Clip volume ±0.1 dB (⌘. / ⌘,) | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P3 | S | stream 3A |
| KB-025 | Speed panel (⌘R) and curve speed (⇧B) | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P3 | S | stream 3A |
| KB-026 | Main track magnet (P), Linkage (~), Preview axis (S) | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P1 | S | magnet P, linkage `, skimming S |
| KB-027 | Snapping (N), zoom (⌘= / ⌘-), fit (⇧Z) | Keyboard shortcuts and contextual menus | FULL | FULL |  | P1 | - |  |
| KB-028 | Wheel modifiers (⌘-wheel zoom, ⌥-wheel horizontal scroll) | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| KB-029 | Add marker (M), marker in new colour (⌥M) | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| KB-030 | Next / previous marker (⇧M / ⌥⇧M) | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| KB-031 | Keyframe keys (⌥K panel, add keyframe at playhead, previous/next keyframe) | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 2 | P2 | S | ⌥K, ⌥[ ⌥] |
| KB-032 | Fullscreen preview (shortcut) and Esc exit | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 2 | P2 | S | fullscreen preview ⌘⌥F, Esc |
| KB-033 | Preview zoom / fit keys (⌥⇧+ / ⌥⇧- / ⌥⇧Z) | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P3 | S | stream 3A |
| KB-034 | Rulers and guides on the preview (⌘⌥R / ⌘;) | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P3 | M | stream 3A |
| KB-035 | Bypass canvas snapping while dragging | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| KB-036 | Caption editing keys (Return splits a caption, ⌘Return inserts a line break) | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P2 | S | stream 3A |
| KB-037 | Project and file keys (⌘S, ⌘E, ⌘N, ⌘O, ⌘I, ⌘Q, ⌘⇧S Save As, ⌘⇧H home) | Keyboard shortcuts and contextual menus | FULL | FULL |  | P0 | - |  |
| KB-038 | Tab cycles panels / keyboard focus between panels | Keyboard shortcuts and contextual menus | FULL | MISSING | 3 | P3 | S | stream 3A |
| KB-039 | Native Mac menu bar coverage | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 3 | P2 | M | stream 3A |
| KB-040 | Clip right-click menu | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 1 | P1 | S | clip context menu registry |
| KB-041 | Clip menu: Paste / Paste attributes | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P1 | S | paste + paste attributes in clip menu |
| KB-042 | Clip menu: Separate / restore audio | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P1 | S | separate/restore audio in clip menu |
| KB-043 | Clip menu: Speed / Reverse / Mirror / Rotate / Crop | Keyboard shortcuts and contextual menus | FULL | MISSING | 4 | P2 | S | Crop submenu in clip menu |
| KB-044 | Clip menu: Link / Unlink audio | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | link/unlink audio ⌘L |
| KB-045 | Clip menu: Locate in media library / Show in Finder | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P2 | S | show in media library |
| KB-046 | Clip menu: Rename | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P2 | S | rename |
| KB-047 | Clip menu: Compound clip / Pre-process | Keyboard shortcuts and contextual menus | FULL | ARCH | 3 | P1 | S | stream 3F render cache |
| KB-048 | Track header right-click menu | Keyboard shortcuts and contextual menus | FULL | FULL |  | P2 | - |  |
| KB-049 | Empty timeline / ruler right-click menu | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P2 | S | empty timeline / ruler menus |
| KB-050 | Media library card right-click menu | Keyboard shortcuts and contextual menus | FULL | FULL |  | P1 | - |  |
| KB-051 | Preview canvas right-click menu | Keyboard shortcuts and contextual menus | FULL | MISSING | 1 | P2 | S | preview canvas menu |
| KB-052 | Marker and keyframe right-click menus | Keyboard shortcuts and contextual menus | FULL | FULL |  | P2 | - |  |
| KB-053 | Library item (effect / filter / transition / text / sticker) right-click: Favorite, Apply to all, Apply | Keyboard shortcuts and contextual menus | FULL | MISSING | 2 | P2 | S | library item right-click menu |
| KB-054 | Context menu keyboard navigation | Keyboard shortcuts and contextual menus | FULL | PARTIAL | 2 | P2 | S | keyboard navigation in context menus |
| UI-001 | Editor workspace: library / player / properties / timeline, dark theme | User interface and user experience | FULL | FULL |  | P0 | - |  |
| UI-002 | Resizable panels, persisted | User interface and user experience | FULL | FULL |  | P1 | - |  |
| UI-003 | Hide/show panels and layout presets | User interface and user experience | FULL | MISSING | 2 | P2 | S | hide/show panels + reset layout (⌘1/2/3) |
| UI-004 | Top bar: project name (rename), undo/redo with labels, save state, export | User interface and user experience | FULL | FULL |  | P0 | - |  |
| UI-005 | Home screen (project list, new with aspect presets, search, covers, card actions) | User interface and user experience | FULL | PARTIAL | 2 | P2 | S | home search/sort + aspect presets |
| UI-006 | Left asset tabs (media, audio, text, stickers, effects, transitions, filters, templates, AI) | User interface and user experience | FULL | FULL |  | P0 | - |  |
| UI-007 | Search inside asset tabs | User interface and user experience | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| UI-008 | Drag assets (effects, filters, transitions, text, stickers) onto the timeline or a clip | User interface and user experience | PARTIAL | PARTIAL | 1 | P1 | M | effects/filters/stickers/text/transitions drag onto the timeline; shapes still click-only |
| UI-009 | Favorites for assets | User interface and user experience | FULL | MISSING | 2 | P2 | S | favourites |
| UI-010 | Live hover preview of assets in the player | User interface and user experience | FULL | FULL |  | P1 | - |  |
| UI-011 | Transition hover preview in the player | User interface and user experience | PARTIAL | PARTIAL |  | P3 | M |  |
| UI-012 | Properties panel organised in tabs (Video: Basic / Remove BG / Mask / Adjust / Animation / Speed / Audio) | User interface and user experience | FULL | PARTIAL | 2 | P1 | M | properties tabs per clip type |
| UI-013 | Reset buttons per property group | User interface and user experience | FULL | PARTIAL | 2 | P2 | S | reset per property group |
| UI-014 | Scrubbable numeric fields and sliders with direct entry | User interface and user experience | FULL | FULL |  | P1 | - |  |
| UI-015 | Tooltips with shortcuts, toasts with undo label | User interface and user experience | FULL | FULL |  | P2 | - |  |
| UI-016 | Toast "Undo" action for destructive operations | User interface and user experience | FULL | MISSING | 3 | P3 | S | stream 3A |
| UI-017 | Player controls (timecode, play, step, ratio, quality, zoom, fullscreen) | User interface and user experience | FULL | FULL |  | P0 | - |  |
| UI-018 | Click timecode to type a time (jump to time) | User interface and user experience | FULL | MISSING | 2 | P2 | S | click a timecode to type a time (⌘J) |
| UI-019 | Loop playback / play range | User interface and user experience | FULL | MISSING | 4 | P2 | S | loop toggle Cmd+Shift+L |
| UI-020 | Player safe zones for platforms (TikTok/Reels/Shorts UI overlays) | User interface and user experience | FULL | PARTIAL | 2 | P2 | S | vertical-video safe zones overlay |
| UI-021 | Background job feedback (conversion, proxies, AI, export) | User interface and user experience | FULL | FULL |  | P1 | - |  |
| UI-022 | Export finished notification and Dock progress | User interface and user experience | PARTIAL | MISSING | 2 | P2 | S | same as EX-023 |
| UI-023 | Window state restore | User interface and user experience | FULL | MISSING | 3 | P3 | S | stream 3A |
| UI-024 | First-run onboarding / feature tips / Help menu | User interface and user experience | FULL | MISSING | 3 | P3 | S | stream 3A |
| UI-025 | Confirmation for destructive actions | User interface and user experience | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| UI-026 | Canvas selection, handles, snapping guides | User interface and user experience | FULL | FULL |  | P0 | - |  |
| UI-027 | Media panel view options (thumbnail size, list view, "used" badge) | User interface and user experience | FULL | PARTIAL | 2 | P2 | S | media list/size views |
| UI-028 | Empty-state hints and inline guidance | User interface and user experience | FULL | FULL |  | P3 | - |  |
| UI-029 | Multi-selection properties (edit several clips at once) | User interface and user experience | FULL | PARTIAL | 1 | P2 | M | same as VE-035 |
| PR-001 | Settings window with categories | Accessibility and application preferences/settings | FULL | PARTIAL | 1 | P1 | M | Settings window with 7 pages, every setting applies (e2e appshell) |
| PR-002 | Project (draft) location | Accessibility and application preferences/settings | FULL | MISSING | 2 | P2 | S | projects folder |
| PR-003 | Cache size and clear cache | Accessibility and application preferences/settings | FULL | MISSING | 1 | P1 | S | cache sizes + clear per category |
| PR-004 | Proxy settings (enable, resolution, auto-create on import) | Accessibility and application preferences/settings | FULL | PARTIAL | 1 | P2 | S | Settings > Playback & proxies |
| PR-005 | Hardware decoding / encoding toggles | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P3 | S | stream 3B |
| PR-006 | Auto-save preference | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P3 | S | stream 3B |
| PR-007 | Default durations (image/photo, text, transition, freeze) | Accessibility and application preferences/settings | FULL | PARTIAL | 1 | P2 | S | Settings > Editing default durations |
| PR-008 | New project defaults (resolution/aspect, frame rate, "match first clip") | Accessibility and application preferences/settings | FULL | PARTIAL | 2 | P2 | S | new project defaults incl. match first clip |
| PR-009 | Interface language | Accessibility and application preferences/settings | MISSING | MISSING |  | P3 | L |  |
| PR-010 | Appearance: theme / UI scale | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P2 | S | stream 3B |
| PR-011 | Timeline preferences (follow playhead, default zoom, thumbnails/waveforms on clips) | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P2 | S | stream 3B |
| PR-012 | Playback/navigation preferences (shift-step size, playback start behaviour) | Accessibility and application preferences/settings | FULL | MISSING | 3 | P3 | S | stream 3B |
| PR-013 | Export defaults (location, format preset) | Accessibility and application preferences/settings | FULL | PARTIAL | 1 | P2 | S | Settings > Export defaults |
| PR-014 | Reset all preferences | Accessibility and application preferences/settings | FULL | MISSING | 3 | P3 | S | stream 3B |
| PR-015 | Privacy / offline guarantees surfaced in settings | Accessibility and application preferences/settings | INFEASIBLE | INFEASIBLE |  | P3 | S |  |
| PR-016 | Keyboard operability of the timeline (focusable clips, move/trim with keys) | Accessibility and application preferences/settings | FULL | MISSING | 2 | P2 | M | keyboard-operable timeline |
| PR-017 | Visible focus indicators | Accessibility and application preferences/settings | FULL | PARTIAL | 1 | P2 | S | :focus-visible rings |
| PR-018 | Screen reader labels and live regions | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P3 | S | stream 3B |
| PR-019 | Reduced motion | Accessibility and application preferences/settings | FULL | MISSING | 3 | P3 | S | stream 3B |
| PR-020 | Contrast and colour-independent cues | Accessibility and application preferences/settings | FULL | PARTIAL | 4 | P3 | S | accent labels >= 4.5:1 |
| PR-021 | Panel landmarks and focus cycling | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P3 | S | stream 3B |
| PR-022 | Caption display preferences for accessibility (default caption style) | Accessibility and application preferences/settings | FULL | PARTIAL | 3 | P3 | S | stream 3B |
| VE-001 | Split at playhead | Video editing and manipulation | FULL | FULL |  | P0 | S |  |
| VE-002 | Delete left / delete right of playhead (trim to playhead) | Video editing and manipulation | FULL | MISSING | 1 | P1 | S | Q/W |
| VE-003 | Split all tracks at playhead | Video editing and manipulation | FULL | FULL |  | P2 | S |  |
| VE-004 | Freeze frame | Video editing and manipulation | FULL | FULL |  | P0 | S |  |
| VE-005 | Reverse video clip | Video editing and manipulation | FULL | PARTIAL | 1 | P1 | M | reverse video in UI; smooth playback via cached reversed proxy; exact export |
| VE-006 | Constant speed (0.1x–100x) with duration display | Video editing and manipulation | FULL | PARTIAL | 1 | P1 | S | speed 0.1–100x + duration field (silent above 10x) |
| VE-007 | Speed curve presets + custom curve | Video editing and manipulation | FULL | FULL |  | P1 | S |  |
| VE-008 | Smooth slow-mo (optical flow) | Video editing and manipulation | FULL | PARTIAL | 2 | P1 | L | optical-flow slow-mo (FFmpeg minterpolate, cached) |
| VE-009 | Motion blur from speed/movement | Video editing and manipulation | FULL | FULL |  | P2 | — |  |
| VE-010 | Crop (free) with keyframes | Video editing and manipulation | FULL | FULL |  | P0 | — |  |
| VE-011 | Crop ratio presets | Video editing and manipulation | FULL | MISSING | 2 | P2 | S | crop ratio presets |
| VE-012 | Crop rotate / straighten | Video editing and manipulation | FULL | MISSING | 3 | P3 | S | stream 3C |
| VE-013 | Rotate (field, canvas handle) | Video editing and manipulation | FULL | FULL |  | P0 | — |  |
| VE-014 | Rotate 90° quick button | Video editing and manipulation | FULL | MISSING | 2 | P2 | S | rotate 90° |
| VE-015 | Mirror / flip horizontal and vertical | Video editing and manipulation | FULL | FULL |  | P1 | — |  |
| VE-016 | Position / scale with uniform scale lock | Video editing and manipulation | FULL | FULL |  | P0 | — |  |
| VE-017 | Align / position presets on canvas | Video editing and manipulation | FULL | FULL |  | P2 | — |  |
| VE-018 | Reset transform / reset all properties | Video editing and manipulation | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| VE-019 | Fit / Fill / Stretch | Video editing and manipulation | FULL | FULL |  | P0 | — |  |
| VE-020 | Project aspect ratio presets | Video editing and manipulation | FULL | PARTIAL | 1 | P1 | S | aspect presets incl. Original, 3:4, 2:1, 2.35:1, 1.85:1 |
| VE-021 | Custom canvas resolution | Video editing and manipulation | FULL | PARTIAL | 1 | P2 | S | custom canvas size |
| VE-022 | Canvas background: color | Video editing and manipulation | FULL | PARTIAL | 1 | P2 | M | per-clip colour background (pixel-tested preview + export) |
| VE-023 | Canvas background: blur | Video editing and manipulation | FULL | PARTIAL | 1 | P1 | S | per-clip blur background |
| VE-024 | Canvas background: image / pattern | Video editing and manipulation | FULL | MISSING | 3 | P3 | M | stream 3C |
| VE-025 | Picture-in-picture / overlay tracks | Video editing and manipulation | FULL | FULL |  | P0 | — |  |
| VE-026 | Move clip between main track and overlay ("Switch to main track") | Video editing and manipulation | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| VE-027 | Replace clip | Video editing and manipulation | FULL | FULL |  | P1 | — |  |
| VE-028 | Stabilize | Video editing and manipulation | FULL | FULL |  | P1 | — |  |
| VE-029 | Reduce image noise (video denoise) | Video editing and manipulation | FULL | MISSING | 2 | P2 | M | reduce noise Low/Medium/High |
| VE-030 | Remove flicker | Video editing and manipulation | FULL | MISSING | 3 | P3 | M | stream 3C |
| VE-031 | Enhance image quality / video upscale | Video editing and manipulation | FULL | EXTERNAL | 4 | P3 | L | Real-ESRGAN video upscale |
| VE-032 | Auto reframe | Video editing and manipulation | PARTIAL | PARTIAL |  | P2 | M |  |
| VE-033 | Scene detection / split scenes | Video editing and manipulation | FULL | MISSING | 1 | P2 | S | same as AI-021 scene split |
| VE-034 | Copy / paste attributes | Video editing and manipulation | FULL | MISSING | 1 | P1 | M | copy/paste attributes |
| VE-035 | Apply to all / multi-clip property editing | Video editing and manipulation | FULL | MISSING | 1 | P1 | M | multi-clip property editing, mixed values shown as — |
| VE-036 | Opacity per clip | Video editing and manipulation | FULL | FULL |  | P0 | — |  |
| VE-037 | Blur part of the frame (mosaic/face blur) | Video editing and manipulation | FULL | FULL |  | P1 | — |  |
| VE-038 | Split screen / layout presets | Video editing and manipulation | FULL | MISSING | 2 | P2 | M | split-screen layouts |
| VE-039 | Detach / extract still frame | Video editing and manipulation | FULL | FULL |  | P2 | — |  |
| VE-040 | Video animations In/Out/Combo on clips | Video editing and manipulation | FULL | PARTIAL | 1 | P1 | M | 7 new in/out presets + 6 combos |
| VE-041 | Clip duration field for videos/photos | Video editing and manipulation | FULL | PARTIAL | 3 | P2 | S | stream 3A |
| VE-042 | Track-matte style "Overlay as" / layer ordering commands | Video editing and manipulation | FULL | PARTIAL | 3 | P3 | S | stream 3A |
| VE-043 | Image/video quality preview proxies per clip | Video editing and manipulation | FULL | FULL |  | P2 | — |  |
| VE-044 | Retime handles: "Speed by drag" (Alt-drag edge to change speed) | Video editing and manipulation | FULL | MISSING | 3 | P3 | S | stream 3A |
| VE-045 | Body effects / AI video effects on subject | Video editing and manipulation | FULL | PARTIAL | 3 | P2 | M | body effects |
| PH-001 | Import photos (PNG/JPG/WebP/HEIC/BMP) | Photo and image editing | FULL | FULL |  | P0 | — |  |
| PH-002 | Default photo duration setting | Photo and image editing | FULL | MISSING | 1 | P2 | S | Settings > Editing default photo duration |
| PH-003 | Animated GIF playback | Photo and image editing | PARTIAL | PARTIAL |  | P2 | S |  |
| PH-004 | Photo crop / rotate / flip | Photo and image editing | FULL | FULL |  | P0 | — |  |
| PH-005 | Photo adjust (exposure, contrast, saturation, temperature, highlights/shadows, sharpen, vignette) | Photo and image editing | FULL | FULL |  | P0 | — |  |
| PH-006 | Auto adjust / one-click enhance | Photo and image editing | FULL | MISSING | 1 | P2 | S | same as CO-012 auto adjust |
| PH-007 | Filters on photos | Photo and image editing | FULL | FULL |  | P1 | — |  |
| PH-008 | Ken Burns / photo motion | Photo and image editing | FULL | FULL |  | P1 | — |  |
| PH-009 | Photo background removal | Photo and image editing | FULL | PARTIAL | 2 | P1 | M | any-object photo cutout |
| PH-010 | Retouch (face smoothing, whiten, slim face, eyes) | Photo and image editing | EXTERNAL | EXTERNAL |  | P2 | L |  |
| PH-011 | Remove object / magic eraser (inpainting) | Photo and image editing | FULL | EXTERNAL | 4 | P3 | L | LaMa object removal on photos (Apache-2.0) |
| PH-012 | AI expand (outpainting) | Photo and image editing | EXTERNAL | EXTERNAL |  | P3 | L |  |
| PH-013 | Image upscaler / enhance | Photo and image editing | FULL | EXTERNAL | 4 | P3 | M | Real-ESRGAN upscale (BSD-3) |
| PH-014 | Old photo restoration / colorize | Photo and image editing | EXTERNAL | EXTERNAL |  | P3 | L |  |
| PH-015 | Photo style transfer / AI art styles | Photo and image editing | EXTERNAL | EXTERNAL |  | P3 | M |  |
| PH-016 | Text, stickers and shapes on photos | Photo and image editing | FULL | FULL |  | P1 | — |  |
| PH-017 | Border, rounded corners, drop shadow on photo layers | Photo and image editing | FULL | FULL |  | P2 | S |  |
| PH-018 | Frames / decorative photo frames | Photo and image editing | FULL | MISSING | 3 | P3 | S | stream 3C |
| PH-019 | Export a frame / design as image (PNG/JPG) | Photo and image editing | FULL | FULL |  | P1 | — |  |
| PH-020 | Transparent PNG export | Photo and image editing | FULL | MISSING | 2 | P2 | S | transparent PNG |
| PH-021 | Cover / thumbnail designer | Photo and image editing | FULL | MISSING | 2 | P2 | M | cover designer (frame/photo + text) |
| PH-022 | Photo slideshow (multiple photos, auto transitions, beat sync) | Photo and image editing | FULL | PARTIAL | 3 | P2 | S | stream 3C |
| PH-023 | Live Photo / image sequence import | Photo and image editing | FULL | MISSING | 3 | P3 | M | stream 3C |
| PH-024 | Image to video (AI motion) | Photo and image editing | FULL | EXTERNAL | 4 | P3 | L | 3D photo via Depth Anything V2 Small (Apache-2.0) |
| PH-025 | Photo transparency preserved on overlays | Photo and image editing | FULL | FULL |  | P1 | — |  |
| PH-026 | EXIF orientation honoured | Photo and image editing | FULL | PARTIAL | 3 | P2 | S | stream 3C |
| MK-001 | Blend modes (core set) | Masking and compositing | FULL | FULL |  | P1 | — |  |
| MK-002 | Extra blend modes (Linear burn, Subtract, Hue, Saturation, Color, Luminosity) | Masking and compositing | FULL | MISSING | 3 | P3 | S (native ops) / M (shader ops) | stream 3C |
| MK-003 | Opacity + keyframed opacity | Masking and compositing | FULL | FULL |  | P0 | — |  |
| MK-004 | Overlay compositing order and transparent media | Masking and compositing | FULL | FULL |  | P0 | — |  |
| MK-005 | Chroma key (strength, edges/shadow, spill) | Masking and compositing | FULL | FULL |  | P1 | — |  |
| MK-006 | Chroma key eyedropper on the preview | Masking and compositing | FULL | MISSING | 1 | P1 | S | chroma-key eyedropper on the preview |
| MK-007 | Chroma key keyframes / auto key colour | Masking and compositing | FULL | MISSING | 3 | P3 | S | stream 3C |
| MK-008 | Mask shapes: Linear (split), Mirror (filmstrip), Circle, Rectangle, Heart (love), Star | Masking and compositing | FULL | FULL |  | P1 | — |  |
| MK-009 | Mask controls: position, size, rotation, feather, rounded corners, invert | Masking and compositing | FULL | FULL |  | P1 | — |  |
| MK-010 | On-canvas mask handles (move, resize, rotate, feather drag) | Masking and compositing | FULL | MISSING | 1 | P1 | M | on-canvas mask handles (move, resize, rotate, feather, round) |
| MK-011 | Pen / custom mask with bezier and path keyframes | Masking and compositing | FULL | FULL |  | P2 | — |  |
| MK-012 | Auto cutout (remove background on video) | Masking and compositing | FULL | PARTIAL | 4 | P1 | M | non-destructive cutout, source size up to 4096, toggle |
| MK-013 | Cutout edge refinement (feather, shrink/expand, smooth) | Masking and compositing | FULL | MISSING | 2 | P2 | M | edge shrink/feather/temporal smoothing |
| MK-014 | Custom cutout (brush / smart select) | Masking and compositing | EXTERNAL | EXTERNAL |  | P2 | L |  |
| MK-015 | Cutout stroke / outline styles | Masking and compositing | FULL | PARTIAL | 3 | P3 | S | stream 3C |
| MK-016 | Replace background after cutout / green screen | Masking and compositing | FULL | FULL |  | P1 | — |  |
| MK-017 | Multiple masks per clip | Masking and compositing | FULL | MISSING | 3 | P3 | M | stream 3C |
| MK-018 | Mask on adjustment layers / effect regions | Masking and compositing | FULL | FULL |  | P1 | — |  |
| MK-019 | Mask follows motion tracking | Masking and compositing | FULL | PARTIAL | 3 | P2 | S | stream 3C |
| MK-020 | Track matte (alpha/luma matte from another layer) | Masking and compositing | FULL | MISSING | 3 | P3 | M | stream 3C |
| MK-021 | Luma key | Masking and compositing | FULL | MISSING | 3 | P3 | S | stream 3C |
| MK-022 | Auto face mosaic / blur faces | Masking and compositing | EXTERNAL | EXTERNAL |  | P2 | M |  |
| MK-023 | Rounded corners on layers (PiP) | Masking and compositing | FULL | FULL |  | P2 | — |  |
| MK-024 | Spotlight / background dim around subject | Masking and compositing | FULL | FULL |  | P3 | — |  |
| MK-025 | Mask/compositing parity in fast export | Masking and compositing | FULL | FULL |  | P1 | — |  |
| AU-001 | Clip volume (slider + numeric dB, boost) | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-002 | Volume keyframes | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-003 | Drag volume line on the timeline clip (rubber band) | Audio editing and mixing | FULL | MISSING | 1 | P1 | M | drag volume line (segment drag between keys not built) |
| AU-004 | Fade in / fade out duration | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-005 | Fade handles on timeline clips | Audio editing and mixing | FULL | MISSING | 1 | P1 | S | fade handles |
| AU-006 | Audio crossfade between adjacent/overlapping clips and across video transitions | Audio editing and mixing | FULL | MISSING | 4 | P1 | M | picture follows audio through transitions |
| AU-007 | Mute clip | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-008 | Track mute / solo / lock | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-009 | Track and master volume (mixer) | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-010 | Audio level meters | Audio editing and mixing | FULL | FULL |  | P2 | S |  |
| AU-011 | Separate (extract) audio from a video clip | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-012 | Audio actions in the clip context menu and keyboard shortcuts | Audio editing and mixing | FULL | MISSING | 1 | P1 | S | audio actions in clip menu |
| AU-013 | Extract audio from a video file in the library (audio-only import) | Audio editing and mixing | FULL | PARTIAL | 2 | P2 | S | extract audio to the library |
| AU-014 | Reduce noise | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-015 | Enhance voice | Audio editing and mixing | FULL | PARTIAL | 3 | P1 | M | DeepFilterNet optional model, +12 dB SNR measured |
| AU-016 | Normalize loudness | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-017 | Apply audio settings to several clips / "Apply to all" | Audio editing and mixing | FULL | MISSING | 1 | P1 | M | audio Apply to all + multi-clip audio edits |
| AU-018 | Copy / paste audio attributes | Audio editing and mixing | FULL | MISSING | 2 | P2 | S | audio attributes copy/paste |
| AU-019 | Reset audio settings | Audio editing and mixing | FULL | MISSING | 3 | P3 | S | stream 3E |
| AU-020 | Isolate voice / remove vocals (vocal isolation, stem separation) | Audio editing and mixing | FULL | EXTERNAL | 4 | P1 | L | Spleeter 2-stem isolate/remove vocals (MIT) |
| AU-021 | Auto ducking (lower music under speech) | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-022 | Ducking attack / release and per-clip amount | Audio editing and mixing | FULL | PARTIAL | 3 | P3 | S | stream 3E |
| AU-023 | Voice changer: voice filters (effects) | Audio editing and mixing | FULL | PARTIAL | 2 | P1 | M | non-destructive voice changer + presets |
| AU-024 | Voice changer parameters (pitch / timbre / intensity sliders) | Audio editing and mixing | FULL | MISSING | 2 | P2 | M | pitch / formant / intensity |
| AU-025 | Voice characters (AI voice conversion) | Audio editing and mixing | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AU-026 | Speech to song / AI singing | Audio editing and mixing | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AU-027 | Text to speech | Audio editing and mixing | PARTIAL | PARTIAL |  | P2 | M |  |
| AU-028 | Voice clone / custom voice | Audio editing and mixing | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AU-029 | Speed change with keep-pitch / pitch shift | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-030 | Reverse audio | Audio editing and mixing | FULL | FULL |  | P2 | S |  |
| AU-031 | Equalizer | Audio editing and mixing | FULL | FULL |  | P2 | S |  |
| AU-032 | Record voiceover | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-033 | Recording latency compensation and timeline-toolbar record button | Audio editing and mixing | PARTIAL | PARTIAL | 2 | P2 | S | record button R + latency compensation; not tried with a real Mac mic |
| AU-034 | Punch-in / record over range, auto-stop | Audio editing and mixing | FULL | MISSING | 3 | P3 | S | stream 3E |
| AU-035 | Beat detection (auto beat) | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-036 | Beat marks drawn on the audio clip | Audio editing and mixing | FULL | MISSING | 2 | P2 | S | beat marks on audio clips (e2e audio2d) |
| AU-037 | Manual beat points (add/remove while playing) | Audio editing and mixing | FULL | PARTIAL | 2 | P2 | S | manual beats ⇧B |
| AU-038 | Beat detection modes (beats vs melody, sensitivity) | Audio editing and mixing | FULL | PARTIAL | 3 | P3 | S | stream 3E |
| AU-039 | Snap to beats | Audio editing and mixing | FULL | PARTIAL | 2 | P2 | S | snap to beats |
| AU-040 | Cut / sync clips to the beat | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-041 | Audio waveform display on clips | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-042 | Waveform follows the volume envelope (keys, fades, ducking) | Audio editing and mixing | FULL | MISSING | 2 | P2 | S | waveform shows volume, fades, ducking, crossfades |
| AU-043 | Audio track height / waveform zoom | Audio editing and mixing | FULL | MISSING | 2 | P2 | M | track height / waveform zoom |
| AU-044 | Audio scrubbing (hear audio while dragging the playhead) | Audio editing and mixing | FULL | MISSING | 2 | P2 | M | audio scrubbing ⇧S |
| AU-045 | CapCut music library (licensed, by mood/genre, trending) | Audio editing and mixing | INFEASIBLE | INFEASIBLE |  | P2 | M |  |
| AU-046 | Sound effects library | Audio editing and mixing | PARTIAL | PARTIAL |  | P2 | M |  |
| AU-047 | Import your own music / sound packs | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-048 | Favorites / recently used sounds and music | Audio editing and mixing | FULL | MISSING | 3 | P3 | S | stream 3E |
| AU-049 | Add music by link / TikTok-linked sounds | Audio editing and mixing | INFEASIBLE | INFEASIBLE |  | P3 | — |  |
| AU-050 | Music copyright check | Audio editing and mixing | INFEASIBLE | INFEASIBLE |  | P3 | — |  |
| AU-051 | AI music generation | Audio editing and mixing | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AU-052 | Fit music to video length (smart trim / loop / remix duration) | Audio editing and mixing | FULL | MISSING | 2 | P2 | M | fit music to video length |
| AU-053 | Remove silences / auto-cut pauses | Audio editing and mixing | FULL | MISSING | 1 | P1 | M | remove silences |
| AU-054 | Remove filler words | Audio editing and mixing | FULL | MISSING | 4 | P2 | M | filler word detection |
| AU-055 | Stereo pan / balance and channel selection | Audio editing and mixing | FULL | MISSING | 1 | P2 | S | pan (keyframable) + channel mode |
| AU-056 | Audio-only export (MP3/WAV) and audio export settings | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-057 | Master loudness target on export | Audio editing and mixing | FULL | MISSING | 2 | P2 | S | master loudness target on export |
| AU-058 | One-click "Clean up voice" | Audio editing and mixing | FULL | FULL |  | P1 | S |  |
| AU-059 | Multi-track audio playback in sync with video | Audio editing and mixing | FULL | FULL |  | P0 | S |  |
| AU-060 | Sync external audio to video by waveform | Audio editing and mixing | FULL | PARTIAL | 3 | P2 | S | stream 3E |
| AU-061 | Audio effects on music (low-pass/"muffled", radio, reverb) with keyframes | Audio editing and mixing | FULL | PARTIAL | 2 | P2 | M | audio effects: filters, reverb, echo, distortion |
| TX-001 | Add default text at the playhead | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-002 | Edit text content in the properties panel | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-003 | Edit text directly on the canvas | Text, typography and captions | FULL | MISSING | 2 | P1 | M | double-click text in the player to edit in place |
| TX-004 | Choose a font from installed system fonts | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-005 | Font search, favourite fonts and recent fonts | Text, typography and captions | FULL | MISSING | 2 | P1 | S | font search, favourites, recents |
| TX-006 | Use a custom font file and warn about missing fonts | Text, typography and captions | FULL | MISSING | 3 | P2 | M | stream 3D |
| TX-007 | Font size, weight, italic and underline | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-008 | Case options | Text, typography and captions | FULL | PARTIAL | 3 | P3 | S | stream 3D |
| TX-009 | Alignment and vertical text | Text, typography and captions | FULL | PARTIAL | 3 | P3 | M | stream 3D |
| TX-010 | Letter spacing and line spacing | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-011 | Resize the text box by dragging and auto-wrap | Text, typography and captions | FULL | PARTIAL | 2 | P2 | S | drag side handles to set wrap width |
| TX-012 | Solid text colour | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-013 | Gradient text fill | Text, typography and captions | FULL | MISSING | 2 | P2 | S | gradient text fill |
| TX-014 | Text outline (stroke) | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-015 | Several strokes (double outline) | Text, typography and captions | FULL | MISSING | 2 | P2 | S | up to 3 extra outlines |
| TX-016 | Background box | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-017 | Text shadow | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-018 | Glow | Text, typography and captions | FULL | MISSING | 2 | P2 | S | text glow |
| TX-019 | Built-in one-click text style presets | Text, typography and captions | FULL | MISSING | 2 | P1 | S | 22 original one-click text styles (e2e 2a-text) |
| TX-020 | Word art (text effects) | Text, typography and captions | FULL | MISSING | 3 | P2 | L | stream 3D |
| TX-021 | Bubble text (speech bubbles and frames) | Text, typography and captions | FULL | MISSING | 2 | P2 | M | 6 bubble/frame shapes |
| TX-022 | Curved text | Text, typography and captions | FULL | FULL |  | P2 | S |  |
| TX-023 | Style part of a text (per-word or per-character) | Text, typography and captions | FULL | ARCH | 3 | P1 | L | stream 3D |
| TX-024 | Text in/out animations | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-025 | Text loop animations | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-026 | Larger per-character animation library | Text, typography and captions | FULL | PARTIAL | 2 | P1 | M | 10 per-letter / per-word animations |
| TX-027 | Keyframe text-specific properties | Text, typography and captions | FULL | PARTIAL | 2 | P2 | M | keyframable font size, spacing, outline, box, colours |
| TX-028 | Motion tracking for text | Text, typography and captions | FULL | FULL |  | P2 | S |  |
| TX-029 | Text to speech | Text, typography and captions | FULL | PARTIAL | 3 | P1 | S | neural TTS (Kokoro) |
| TX-030 | Keep speech linked to its text and update it after edits | Text, typography and captions | FULL | MISSING | 3 | P2 | S | stream 3D |
| TX-031 | Natural voices (neural text to speech) | Text, typography and captions | FULL | EXTERNAL | 4 | P2 | M | same as AI-015 (Kokoro local TTS) |
| TX-032 | Auto captions from speech | Text, typography and captions | PARTIAL | PARTIAL |  | P0 | S |  |
| TX-033 | Choose what to caption (source) | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-034 | Spoken language choice | Text, typography and captions | PARTIAL | PARTIAL |  | P1 | S |  |
| TX-035 | Replace existing captions when regenerating | Text, typography and captions | PARTIAL | MISSING | 2 | P2 | S | replace captions on regenerate: unit-tested, UI path needs a real Whisper model |
| TX-036 | Translated and bilingual captions | Text, typography and captions | PARTIAL | EXTERNAL | 4 | P2 | M | same as AI-003 |
| TX-037 | Caption list editor | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-038 | Edit caption timing in the list | Text, typography and captions | FULL | PARTIAL | 2 | P2 | S | per-cue start/end fields |
| TX-039 | Split or merge caption lines | Text, typography and captions | FULL | MISSING | 1 | P1 | M | split/merge captions |
| TX-040 | Batch edit or delete several captions | Text, typography and captions | FULL | PARTIAL | 1 | P1 | S | batch select/delete captions |
| TX-041 | Find and replace in captions and text | Text, typography and captions | FULL | MISSING | 1 | P1 | S | find & replace in captions/text |
| TX-042 | Line length and caption length settings | Text, typography and captions | FULL | PARTIAL | 1 | P1 | S | caption length presets + re-split |
| TX-043 | Animated word-by-word caption styles | Text, typography and captions | FULL | FULL |  | P0 | S |  |
| TX-044 | Highlight keywords automatically | Text, typography and captions | FULL | MISSING | 2 | P2 | M | automatic keyword highlight (heuristic) |
| TX-045 | Emoji in captions automatically | Text, typography and captions | FULL | MISSING | 3 | P3 | S | stream 3D |
| TX-046 | Remove filler words from captions and clips | Text, typography and captions | FULL | MISSING | 4 | P2 | M | filler word removal |
| TX-047 | Edit the video by editing the transcript | Text, typography and captions | FULL | MISSING | 1 | P1 | L | edit video by editing transcript |
| TX-048 | Auto lyrics | Text, typography and captions | PARTIAL | PARTIAL |  | P3 | M |  |
| TX-049 | Import SRT | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-050 | Import other subtitle formats (VTT, ASS, LRC, TXT) | Text, typography and captions | FULL | MISSING | 2 | P2 | S | import VTT/ASS/LRC/TXT |
| TX-051 | Export captions as SRT | Text, typography and captions | FULL | FULL |  | P1 | S |  |
| TX-052 | Export captions as TXT or VTT, and from the export dialog | Text, typography and captions | FULL | MISSING | 2 | P2 | S | export captions SRT/VTT/TXT |
| TX-053 | Soft (switchable) subtitles in the exported video | Text, typography and captions | FULL | MISSING | 3 | P3 | S | stream 3D |
| TX-054 | Caption track visibility, lock and delete | Text, typography and captions | FULL | FULL |  | P2 | S |  |
| TX-055 | Caption position and safe area for all captions | Text, typography and captions | FULL | PARTIAL | 2 | P1 | S | linked caption positions + platform safe area |
| TX-056 | Automatic spell check in text fields | Text, typography and captions | FULL | PARTIAL | 3 | P3 | S | stream 3D |
| TP-001 | Built-in text and graphic templates | Templates, presets and reusable assets | FULL | PARTIAL | 3 | P1 | M | stream 3D |
| TP-002 | CapCut online template and asset library | Templates, presets and reusable assets | INFEASIBLE | INFEASIBLE |  | P3 | L |  |
| TP-003 | Search and categories for text templates | Templates, presets and reusable assets | FULL | MISSING | 2 | P2 | S | text template search + categories |
| TP-004 | Save the selection as a text template | Templates, presets and reusable assets | FULL | FULL |  | P1 | S |  |
| TP-005 | Rename, duplicate and reorder user templates | Templates, presets and reusable assets | FULL | PARTIAL | 3 | P3 | S | stream 3B |
| TP-006 | Edit templates with placeholders (intro, outro, edit, overlay) | Templates, presets and reusable assets | FULL | FULL |  | P1 | S |  |
| TP-007 | Editable text fields in edit templates | Templates, presets and reusable assets | FULL | MISSING | 3 | P2 | S | stream 3B |
| TP-008 | Replace clip, keeping its effects | Templates, presets and reusable assets | FULL | FULL |  | P1 | S |  |
| TP-009 | Project templates (new from template) | Templates, presets and reusable assets | FULL | FULL |  | P2 | S |  |
| TP-010 | Favourites (stars) across libraries | Templates, presets and reusable assets | FULL | MISSING | 2 | P1 | S | favourites in every library (e2e libraries) |
| TP-011 | Recently used items | Templates, presets and reusable assets | FULL | MISSING | 2 | P2 | S | recently used |
| TP-012 | Save a text style as a preset | Templates, presets and reusable assets | FULL | MISSING | 2 | P1 | S | save text style presets |
| TP-013 | Save caption style templates | Templates, presets and reusable assets | FULL | MISSING | 2 | P1 | S | save caption style templates |
| TP-014 | Custom presets for adjustments, effects, animation and audio | Templates, presets and reusable assets | FULL | MISSING | 2 | P2 | M | custom presets: effects stacks, animations, audio |
| TP-015 | Brand kit and saved colours | Templates, presets and reusable assets | FULL | MISSING | 2 | P2 | M | brand kit: colours, fonts, logos |
| TP-016 | Built-in stickers and importing your own sticker packs | Templates, presets and reusable assets | FULL | FULL |  | P1 | S |  |
| TP-017 | Animated GIF and WebP stickers | Templates, presets and reusable assets | FULL | DEFECTIVE | 1 | P2 | M | animated GIF stickers play in preview + export |
| TP-018 | Emoji sticker category | Templates, presets and reusable assets | PARTIAL | MISSING | 4 | P3 | S | re-audit: 321 Noto emoji stickers |
| TP-019 | Sticker and text animations (in, out, loop) | Templates, presets and reusable assets | FULL | FULL |  | P2 | S |  |
| TP-020 | Drag library items onto the timeline or preview | Templates, presets and reusable assets | FULL | PARTIAL | 1 | P1 | M | drag library items onto timeline |
| TP-021 | Copy and paste attributes | Templates, presets and reusable assets | FULL | MISSING | 1 | P1 | M | copy/paste incl. text style |
| TP-022 | Apply to all clips | Templates, presets and reusable assets | FULL | MISSING | 1 | P1 | S | Apply to all per section |
| TP-023 | Share and import templates or presets as files | Templates, presets and reusable assets | FULL | PARTIAL | 3 | P3 | M | stream 3B |
| TP-024 | Live preview of templates and animations on hover | Templates, presets and reusable assets | FULL | PARTIAL | 2 | P2 | M | hover preview of animations/templates in the player |
| TP-025 | Defaults for new text and clips | Templates, presets and reusable assets | FULL | MISSING | 2 | P2 | S | default text style and length |
| TR-001 | Transition library panel (categories, animated thumbnails) | Transitions and animations | FULL | FULL |  | P0 | S |  |
| TR-002 | Basic transitions (dissolve, dip to black/white, flash, blur) | Transitions and animations | FULL | FULL |  | P0 | S |  |
| TR-003 | Slide, push, wipe and whip transitions | Transitions and animations | FULL | FULL |  | P1 | S |  |
| TR-004 | Zoom and camera-move transitions (zoom in/out, pull in, spin, zoom punch) | Transitions and animations | FULL | PARTIAL | 2 | P1 | S | zoom/camera transitions |
| TR-005 | Light, glitch and distort shader transitions | Transitions and animations | FULL | FULL |  | P1 | S |  |
| TR-006 | Shape and mask transitions (heart, star, circle, split screens) | Transitions and animations | FULL | PARTIAL | 2 | P2 | M | shape/mask transitions |
| TR-007 | 3D transitions (cube, page curl, flip, door) | Transitions and animations | FULL | MISSING | 2 | P2 | M | 3D transitions (cube, page curl, flip, door) |
| TR-008 | Transition duration control | Transitions and animations | FULL | PARTIAL | 1 | P0 | S | drag badge edges / duration field |
| TR-009 | Transition shown on the timeline (select, edit, delete) | Transitions and animations | FULL | MISSING | 1 | P0 | M | transitions on the timeline |
| TR-010 | Apply transition to all cuts | Transitions and animations | FULL | MISSING | 1 | P1 | S | apply transition to all cuts |
| TR-011 | Drag a transition from the library onto a cut | Transitions and animations | FULL | MISSING | 1 | P1 | S | drag a transition onto a cut |
| TR-012 | Transition live preview in the player | Transitions and animations | FULL | PARTIAL | 2 | P2 | S | transition preview loops in the player on hover |
| TR-013 | Transitions on overlay / PiP tracks | Transitions and animations | FULL | FULL |  | P2 | S |  |
| TR-014 | Transitions keep both clips moving (handles) | Transitions and animations | FULL | FULL | 4 | P1 | S | transitions use handle footage; A/V in sync |
| TR-015 | Transition favourites | Transitions and animations | FULL | MISSING | 4 | P3 | S | re-audit: favourites already done |
| TR-016 | Transition parameters (direction, colour, softness) | Transitions and animations | FULL | MISSING | 3 | P3 | S | stream 3D |
| TR-017 | Transition easing / speed curve | Transitions and animations | FULL | MISSING | 3 | P3 | S | stream 3D |
| TR-018 | Clip In animations (video/photo) | Transitions and animations | FULL | PARTIAL | 1 | P1 | M | clip In animations |
| TR-019 | Clip Out animations | Transitions and animations | FULL | PARTIAL | 1 | P1 | S | clip Out animations |
| TR-020 | Combo animations | Transitions and animations | FULL | PARTIAL | 1 | P2 | M | combo animations |
| TR-021 | Keyframe animation presets (editable) | Transitions and animations | FULL | FULL |  | P2 | S |  |
| TR-022 | Ken Burns / photo auto-motion | Transitions and animations | FULL | FULL |  | P2 | S |  |
| TR-023 | Animation duration handles on the timeline | Transitions and animations | FULL | MISSING | 3 | P3 | S | stream 3A |
| TR-024 | Apply animation to multiple clips | Transitions and animations | FULL | MISSING | 1 | P2 | S | animation to multiple clips via attributes/multi-edit |
| TR-025 | Transition and animation preview at the edit (play around) | Transitions and animations | MISSING | MISSING |  | P3 | S |  |
| KF-001 | Keyframe add/remove per property (diamond button) | Keyframes and motion controls | FULL | FULL |  | P0 | S |  |
| KF-002 | Keyframable transform, opacity, crop, mask, volume | Keyframes and motion controls | FULL | FULL |  | P0 | S |  |
| KF-003 | Keyframable colour adjustments, HSL, wheels, effect params | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-004 | Keyframable text properties (font size, colour, letter spacing, outline) | Keyframes and motion controls | FULL | PARTIAL | 2 | P2 | M | keyframable text properties |
| KF-005 | Keyframable filter intensity and chroma-key params | Keyframes and motion controls | FULL | MISSING | 3 | P3 | S | stream 3C |
| KF-006 | Keyframe interpolation (linear/ease/hold) | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-007 | Keyframe graph / custom easing curves with presets | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-008 | Keyframe diamonds on the timeline clip (select, drag, delete) | Keyframes and motion controls | FULL | FULL |  | P0 | S |  |
| KF-009 | Multi-select keyframes and move together | Keyframes and motion controls | FULL | PARTIAL | 2 | P2 | S | box-select keyframes, move together |
| KF-010 | Copy / paste keyframes | Keyframes and motion controls | FULL | MISSING | 2 | P2 | S | copy/paste keyframes |
| KF-011 | Keyframe shortcut (add at playhead) | Keyframes and motion controls | FULL | MISSING | 2 | P2 | S | add keyframe at playhead ⌥K |
| KF-012 | Keyframe list panel (value, time, interpolation) | Keyframes and motion controls | FULL | FULL |  | P3 | S |  |
| KF-013 | Motion path visualisation / spatial bezier on canvas | Keyframes and motion controls | FULL | MISSING | 3 | P3 | M | stream 3C |
| KF-014 | Constant speed change (0.1×–100×) with duration field | Keyframes and motion controls | FULL | PARTIAL | 1 | P1 | S | speed 0.1–100x + duration |
| KF-015 | Speed curve presets | Keyframes and motion controls | FULL | PARTIAL | 3 | P3 | S | stream 3D |
| KF-016 | Custom speed curve editor | Keyframes and motion controls | FULL | PARTIAL | 3 | P2 | S | stream 3D |
| KF-017 | Smooth slow-mo (optical flow / AI frame interpolation) | Keyframes and motion controls | FULL | PARTIAL | 2 | P2 | L | optical-flow slow-mo |
| KF-018 | Reverse and freeze frame | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-019 | Motion tracking (box track, attach text/sticker) | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-020 | Tracking with rotation | Keyframes and motion controls | FULL | MISSING | 3 | P3 | M | stream 3C |
| KF-021 | Auto person / face tracking (no box) | Keyframes and motion controls | PARTIAL | PARTIAL |  | P3 | M |  |
| KF-022 | Motion blur | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-023 | Stabilization | Keyframes and motion controls | FULL | FULL |  | P1 | S |  |
| KF-024 | Beat sync / beat markers for animation timing | Keyframes and motion controls | FULL | PARTIAL | 2 | P2 | S | beats as snap points for keyframes/edits |
| KF-025 | Ease presets on in/out animations | Keyframes and motion controls | FULL | FULL |  | P3 | S |  |
| FX-001 | Video effects library with categories and search | Visual effects and filters | PARTIAL | PARTIAL |  | P1 | L |  |
| FX-002 | Stack, reorder, enable/disable and remove effects on a clip | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-003 | Effect parameters (intensity, speed, etc.) and keyframes | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-004 | Effects as independent timeline segments (effect track) with "Apply to" | Visual effects and filters | FULL | PARTIAL | 2 | P1 | M | effect/filter segments with Apply to (e2e 2e-effects) |
| FX-005 | Effect live hover preview in the player | Visual effects and filters | FULL | FULL |  | P2 | S |  |
| FX-006 | Colour, retro and film effects (B&W, sepia, VHS, old film, grain, scanlines) | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-007 | Light and glow effects (light leak, glow, strobe, vignette) | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-008 | Lens flare, bokeh, light rays, sparkle particles | Visual effects and filters | FULL | MISSING | 2 | P2 | M | lens flare, light leak, bokeh, rays |
| FX-009 | Nature / weather particles (snow, rain, confetti, hearts, fire) | Visual effects and filters | FULL | MISSING | 2 | P2 | M | snow, rain, confetti, hearts, sparkles |
| FX-010 | Distortion and lens effects (fisheye, swirl, wave, mirror, kaleidoscope) | Visual effects and filters | FULL | FULL |  | P2 | S |  |
| FX-011 | Glitch effects (RGB split, block glitch, chromatic) | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-012 | Split-screen / multi-screen effects (2, 3, 4, 9 panels) | Visual effects and filters | FULL | MISSING | 2 | P2 | S | split-screen layouts 2/3/4/9 |
| FX-013 | Frame and border effects (cinematic bars, film frame, letterbox open/close) | Visual effects and filters | FULL | MISSING | 2 | P2 | S | frame effects |
| FX-014 | Camera shake, zoom pulse and other motion effects | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-015 | Blur effects (Gaussian, zoom, directional) | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-016 | Stylize (sketch/edge, emboss, comic, cartoon, oil paint) | Visual effects and filters | FULL | PARTIAL | 3 | P3 | M | stream 3C |
| FX-017 | Body effects (outline, aura, silhouette, afterimage) | Visual effects and filters | FULL | PARTIAL | 3 | P2 | M | body effects |
| FX-018 | Face retouch / beauty (smooth skin, whiten teeth, eye brighten, face reshape) | Visual effects and filters | EXTERNAL | EXTERNAL |  | P1 | L |  |
| FX-019 | Body reshape (slim body, longer legs) | Visual effects and filters | EXTERNAL | EXTERNAL |  | P3 | L |  |
| FX-020 | Effect favourites / recently used | Visual effects and filters | FULL | MISSING | 4 | P3 | S | re-audit: favourites already done |
| FX-021 | Filters library with intensity | Visual effects and filters | FULL | FULL |  | P0 | S |  |
| FX-022 | Filter as a timeline segment / applied to multiple clips | Visual effects and filters | FULL | PARTIAL | 2 | P2 | S | filter segments |
| FX-023 | Video denoise / image enhance (quality) | Visual effects and filters | FULL | MISSING | 2 | P2 | M | denoise |
| FX-024 | Remove flicker (deflicker) | Visual effects and filters | FULL | MISSING | 3 | P3 | S | stream 3C |
| FX-025 | Relight (AI lighting) | Visual effects and filters | EXTERNAL | EXTERNAL |  | P3 | M |  |
| FX-026 | AI style effects (anime, cartoonize, AI art) | Visual effects and filters | EXTERNAL | EXTERNAL |  | P3 | L |  |
| FX-027 | Chroma key | Visual effects and filters | FULL | FULL |  | P1 | S |  |
| FX-028 | Background removal (auto cutout) | Visual effects and filters | PARTIAL | PARTIAL | 2 | P2 | L | no manual refine brush |
| FX-029 | Effects on Mac GPU parity | Visual effects and filters | PARTIAL | PARTIAL |  | P1 | S |  |
| FX-030 | Effect applied to text/stickers | Visual effects and filters | FULL | FULL |  | P3 | S |  |
| CO-001 | Basic Adjust: exposure, brightness, contrast, saturation, temperature, tint, highlights, shadows | Color correction and grading | FULL | FULL |  | P0 | S |  |
| CO-002 | Vibrance | Color correction and grading | FULL | MISSING | 1 | P1 | S | vibrance (GPU = CPU, e2e colortools) |
| CO-003 | Whites and Blacks | Color correction and grading | FULL | MISSING | 1 | P2 | S | whites/blacks |
| CO-004 | Brilliance / Light sensation and Clarity | Color correction and grading | FULL | MISSING | 2 | P2 | M | clarity + brilliance (GPU = CPU) |
| CO-005 | Fade and Grain in Adjust | Color correction and grading | FULL | PARTIAL | 3 | P3 | S | stream 3C |
| CO-006 | Blur, sharpen, vignette in Adjust | Color correction and grading | FULL | FULL |  | P2 | S |  |
| CO-007 | HSL (8 colours × hue/saturation/luminance) | Color correction and grading | FULL | FULL |  | P1 | S |  |
| CO-008 | Curves (luma + R/G/B) | Color correction and grading | FULL | FULL |  | P1 | S |  |
| CO-009 | Colour wheels (shadows/midtones/highlights + offset) | Color correction and grading | FULL | PARTIAL | 3 | P3 | S | stream 3C |
| CO-010 | LUT import (.cube, .3dl) with intensity | Color correction and grading | FULL | PARTIAL | 1 | P1 | S | separate LUT slot, .3dl + 1D .cube |
| CO-011 | LUT management (list, rename, delete imported LUTs) | Color correction and grading | FULL | PARTIAL | 4 | P3 | S | stable LUT ids; compound preload; cache keys hash LUT/font files |
| CO-012 | Auto adjust (one-click auto colour/exposure) | Color correction and grading | FULL | MISSING | 1 | P1 | M | auto adjust (strong casts >20% only partly removed) |
| CO-013 | Colour match (match clip to reference clip/frame) | Color correction and grading | FULL | MISSING | 1 | P1 | M | colour match (Lab mean/std onto Adjust sliders) |
| CO-014 | Video scopes (waveform, RGB parade, vectorscope, histogram) | Color correction and grading | FULL | MISSING | 2 | P2 | M | scopes: histogram, waveform, parade, vectorscope |
| CO-015 | Save adjustment preset / My presets | Color correction and grading | FULL | MISSING | 1 | P1 | S | saved colour presets |
| CO-016 | Apply adjustments to all clips | Color correction and grading | FULL | MISSING | 1 | P2 | S | Adjust Apply to all (batch 1 attributes) |
| CO-017 | Reset per section and per slider | Color correction and grading | FULL | FULL |  | P2 | S |  |
| CO-018 | Before/after compare toggle | Color correction and grading | FULL | MISSING | 2 | P2 | S | before/after split compare |
| CO-019 | Adjustment layer (grade multiple clips) | Color correction and grading | FULL | FULL |  | P1 | S |  |
| CO-020 | Copy / paste attributes (adjust, filter, effects, animation) | Color correction and grading | FULL | MISSING | 1 | P0 | M | copy/paste adjust, filter, effects, animation |
| CO-021 | Masked / selective grading | Color correction and grading | FULL | FULL |  | P2 | S |  |
| CO-022 | Skin tone protection | Color correction and grading | FULL | MISSING | 3 | P3 | S | stream 3C |
| CO-023 | White balance eyedropper | Color correction and grading | FULL | MISSING | 2 | P2 | S | white balance eyedropper |
| CO-024 | HDR / colour-managed grading | Color correction and grading | PARTIAL | PARTIAL |  | P3 | L |  |
| CO-025 | Filter + adjust stacking order and intensity per clip | Color correction and grading | FULL | PARTIAL | 2 | P2 | S | adjust/filter order and intensity |
| CO-026 | Colour keyframes in the timeline (graded transitions over time) | Color correction and grading | FULL | FULL |  | P2 | S |  |
| AI-001 | Auto captions (speech to caption track) | AI-powered editing tools | FULL | FULL | 4 | P0 | S | real Whisper (GitHub sherpa-onnx export) with DTW word timing; speed-ramp timing fixed |
| AI-002 | Animated word-by-word caption styles (karaoke / highlight) | AI-powered editing tools | PARTIAL | PARTIAL |  | P1 | M |  |
| AI-003 | Caption translation / bilingual captions | AI-powered editing tools | PARTIAL | PARTIAL | 3 | P2 | M | translation engine + UI; real Opus-MT weights untested (huggingface blocked) |
| AI-004 | Auto lyrics (song lyric recognition) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P3 | M |  |
| AI-005 | Remove silences / pauses (auto jump-cut) | AI-powered editing tools | FULL | MISSING | 1 | P0 | M | remove pauses (Smart cut tab; e2e speech incl. export) |
| AI-006 | Remove filler words ("um", "uh", repeated words) | AI-powered editing tools | FULL | MISSING | 4 | P1 | M | real Whisper filler words |
| AI-007 | Transcript-based editing (edit video by editing text) | AI-powered editing tools | FULL | MISSING | 4 | P1 | L | real word timing + speed-curve mapping |
| AI-008 | Long video to shorts (auto highlights) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P2 | L |  |
| AI-009 | Auto reframe | AI-powered editing tools | PARTIAL | PARTIAL | 3 | P1 | S | reframe falls back to object model when MODNet missing |
| AI-010 | Remove background (auto cutout) | AI-powered editing tools | FULL | PARTIAL | 2 | P1 | M | any-object cutout with optional ISNet / u2netp models (real models tested) |
| AI-011 | Custom cutout (click or brush to select an object) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P2 | L |  |
| AI-012 | Vocal isolation / remove vocals | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P2 | M |  |
| AI-013 | Enhance voice (AI speech enhancement) | AI-powered editing tools | FULL | PARTIAL | 3 | P2 | M | neural voice enhance (DeepFilterNet) |
| AI-014 | Reduce noise (audio) | AI-powered editing tools | FULL | FULL |  | P1 | S |  |
| AI-015 | Text to speech | AI-powered editing tools | FULL | PARTIAL | 3 | P1 | M | Kokoro TTS optional model, licence-clean |
| AI-016 | Voice clone / custom voice | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AI-017 | Voice changer / AI voice characters | AI-powered editing tools | PARTIAL | PARTIAL |  | P3 | L |  |
| AI-018 | Script to video | AI-powered editing tools | EXTERNAL | INFEASIBLE | 4 | P3 | L | re-audit: generative, needs an LLM/video model |
| AI-019 | AI writer (script / title / caption copy generation) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P3 | M |  |
| AI-020 | AutoCut (auto-edit clips to music with a style) | AI-powered editing tools | FULL | PARTIAL | 3 | P2 | M | stream 3D |
| AI-021 | Scene detection / split by scene | AI-powered editing tools | FULL | MISSING | 1 | P1 | S | FFmpeg scene detection, cancellable, cached; split clip + linked audio |
| AI-022 | Smart search (find media by content) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P2 | M |  |
| AI-023 | AI video enhancer / upscale | AI-powered editing tools | FULL | EXTERNAL | 4 | P2 | M | AI upscale |
| AI-024 | Video denoise ("Reduce image noise") | AI-powered editing tools | FULL | MISSING | 2 | P2 | S | denoise (classical filters) |
| AI-025 | Auto adjust / one-click color enhancement | AI-powered editing tools | FULL | MISSING | 1 | P1 | S | auto adjust |
| AI-026 | Color match between clips | AI-powered editing tools | FULL | MISSING | 1 | P2 | M | same as CO-013 colour match |
| AI-027 | Retouch / beauty (face smoothing, teeth, reshape, makeup) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P2 | L |  |
| AI-028 | Body effects (AI-driven outline, aura, spotlight, trail) | AI-powered editing tools | FULL | PARTIAL | 3 | P2 | S | body effects on object matte fallback |
| AI-029 | AI frame interpolation (smooth slow motion / optical flow) | AI-powered editing tools | FULL | PARTIAL | 2 | P2 | L | motion-compensated interpolation (classical, not neural) |
| AI-030 | Object removal (video inpainting) | AI-powered editing tools | PARTIAL | EXTERNAL | 4 | P3 | L | video object removal only for a fixed area |
| AI-031 | Relight (AI lighting) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P3 | M |  |
| AI-032 | Deflicker | AI-powered editing tools | FULL | MISSING | 3 | P3 | S | stream 3C |
| AI-033 | AI image generation (text to image, AI stickers) | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AI-034 | AI video generation (text/image to video) | AI-powered editing tools | INFEASIBLE | INFEASIBLE |  | P3 | L |  |
| AI-035 | AI avatars / presenter / lip-sync dubbing (video translator) | AI-powered editing tools | EXTERNAL | INFEASIBLE | 4 | P3 | L | re-audit: dubbing needs translation + voice cloning |
| AI-036 | AI music / sound effect generation | AI-powered editing tools | EXTERNAL | EXTERNAL |  | P3 | L |  |
| AI-037 | Keyword highlight / emoji in captions | AI-powered editing tools | PARTIAL | MISSING | 2 | P2 | M | keyword highlight done; emoji in captions not built |
| AI-038 | Motion tracking (AI tracking of objects) | AI-powered editing tools | FULL | FULL |  | P1 | S |  |
| AI-039 | Auto beat detection | AI-powered editing tools | FULL | FULL |  | P1 | S |  |
| AI-040 | AI model manager (download, size, license, delete) | AI-powered editing tools | FULL | PARTIAL | 4 | P1 | S | install from folder with checksum verify |
| AI-041 | Auto-generate captions from imported SRT / clean existing captions | AI-powered editing tools | FULL | FULL |  | P1 | S |  |
| MI-001 | Import via file picker (multi-select) | Media importing and organization | FULL | FULL |  | P0 | S |  |
| MI-002 | Drag and drop import (library, preview, timeline) | Media importing and organization | FULL | FULL |  | P0 | S |  |
| MI-003 | Import a whole folder | Media importing and organization | FULL | MISSING | 2 | P2 | S | import a folder |
| MI-004 | Broad format support (AVI, MPG/MPEG-TS, MTS/AVCHD, 3GP, MXF, FLV, WMV; TIFF, SVG, PSD; Opus, WMA, AIFF) | Media importing and organization | PARTIAL | PARTIAL | 1 | P1 | S | AVI/MPG/3GP/MXF/FLV/WMV/VOB/OGV imported via conversion; MPEG-TS (.ts/.mts/.m2ts) untested (Linux ffmpeg crashes on TS) |
| MI-005 | HEIC / HEIF photos | Media importing and organization | PARTIAL | PARTIAL |  | P1 | S |  |
| MI-006 | Animated GIF / animated WebP as moving media | Media importing and organization | PARTIAL | PARTIAL | 1 | P2 | S | animated GIF plays (tested); animated WebP same code, untested |
| MI-007 | Library thumbnails and posters | Media importing and organization | FULL | FULL |  | P0 | S |  |
| MI-008 | Hover-scrub (skim) on media thumbnails | Media importing and organization | FULL | MISSING | 2 | P2 | S | hover-scrub media thumbnails |
| MI-009 | Mark a sub-range (In/Out) in the source preview and add only that part | Media importing and organization | FULL | MISSING | 2 | P1 | S | source In/Out |
| MI-010 | Media info / metadata | Media importing and organization | FULL | FULL |  | P2 | S |  |
| MI-011 | Search, sort and filter media | Media importing and organization | FULL | FULL |  | P1 | S |  |
| MI-012 | "Added" badge for media used on the timeline and a used/unused filter | Media importing and organization | FULL | MISSING | 2 | P2 | S | used badge + used/unused filter |
| MI-013 | Remove all unused media | Media importing and organization | FULL | MISSING | 3 | P3 | S | stream 3B |
| MI-014 | Media folders / bins | Media importing and organization | FULL | FULL |  | P2 | S |  |
| MI-015 | Multi-select in the media library (batch add / move / delete / proxy) | Media importing and organization | FULL | MISSING | 1 | P1 | S | library multi-select + batch add/proxy/move/remove (multi-card drag not built) |
| MI-016 | Add to timeline (+ button / at playhead) | Media importing and organization | FULL | FULL |  | P0 | S |  |
| MI-017 | Relink missing media | Media importing and organization | FULL | FULL |  | P1 | S |  |
| MI-018 | Replace media / replace clip | Media importing and organization | FULL | FULL |  | P1 | S |  |
| MI-019 | Background conversion of unsupported codecs | Media importing and organization | FULL | FULL |  | P1 | S |  |
| MI-020 | Media list view and thumbnail size | Media importing and organization | MISSING | MISSING |  | P3 | S |  |
| MI-021 | Favorites / starred media | Media importing and organization | FULL | MISSING | 3 | P3 | S | stream 3B |
| MI-022 | Copy media into the project folder on import | Media importing and organization | FULL | PARTIAL | 2 | P2 | S | copy media into project |
| MI-023 | Record screen | Media importing and organization | PARTIAL | MISSING | 4 | P2 | M | not yet run on macOS (MAC-TEST rows added) |
| MI-024 | Record from webcam | Media importing and organization | FULL | MISSING | 3 | P3 | S | stream 3E |
| MI-025 | Extract audio from a video file into the library | Media importing and organization | FULL | PARTIAL | 2 | P2 | S | extract audio |
| MI-026 | Cloud space / phone import / sync | Media importing and organization | INFEASIBLE | INFEASIBLE |  | P3 | L |  |
| MI-027 | Stock library (videos, photos, music, GIFs) | Media importing and organization | INFEASIBLE | INFEASIBLE |  | P3 | L |  |
| MI-028 | Solid colour / blank placeholder clips (library "Basics") | Media importing and organization | FULL | PARTIAL | 3 | P3 | S | stream 3E |
| MI-029 | Show in Finder / remove from project | Media importing and organization | FULL | FULL |  | P3 | S |  |
| MI-030 | Import progress and analysis status | Media importing and organization | FULL | FULL |  | P2 | S |  |
| EX-001 | Video export MP4 / MOV / WebM | Exporting, rendering and encoding | FULL | FULL |  | P0 | S |  |
| EX-002 | Codec choice H.264 / HEVC / ProRes / VP9 | Exporting, rendering and encoding | FULL | FULL |  | P0 | S |  |
| EX-003 | AV1 export | Exporting, rendering and encoding | FULL | MISSING | 3 | P3 | S | stream 3E |
| EX-004 | Resolution presets and custom size | Exporting, rendering and encoding | FULL | FULL |  | P0 | S |  |
| EX-005 | Frame rate (24/25/30/50/60 + exact NTSC) | Exporting, rendering and encoding | FULL | FULL |  | P0 | S |  |
| EX-006 | Bitrate (Lower / Recommended / Higher / Custom) | Exporting, rendering and encoding | FULL | FULL |  | P1 | S |  |
| EX-007 | Hardware encoding (VideoToolbox) | Exporting, rendering and encoding | PARTIAL | PARTIAL |  | P1 | S |  |
| EX-008 | Color space / HDR export (Rec.709 SDR, Rec.2020 HLG/PQ, 10-bit) | Exporting, rendering and encoding | ARCH | ARCH |  | P2 | L |  |
| EX-009 | Smart HDR (SDR to HDR conversion on export) | Exporting, rendering and encoding | ARCH | ARCH |  | P3 | M |  |
| EX-010 | Audio-only export (MP3, WAV, AAC/M4A, FLAC) | Exporting, rendering and encoding | FULL | PARTIAL | 2 | P2 | S | audio-only export WAV/M4A/MP3/FLAC |
| EX-011 | Export video and audio files together in one go | Exporting, rendering and encoding | FULL | PARTIAL | 3 | P3 | S | stream 3E |
| EX-012 | GIF export | Exporting, rendering and encoding | FULL | MISSING | 2 | P2 | S | GIF export (e2e 2f-export) |
| EX-013 | Export captions file (SRT / TXT) from the export dialog | Exporting, rendering and encoding | FULL | PARTIAL | 2 | P2 | S | captions file from the export dialog |
| EX-014 | Still frame export (current frame PNG/JPG) | Exporting, rendering and encoding | FULL | FULL |  | P1 | S |  |
| EX-015 | Quick snapshot button in the player | Exporting, rendering and encoding | FULL | MISSING | 3 | P3 | S | stream 3A |
| EX-016 | Range export: selection and In/Out marks | Exporting, rendering and encoding | FULL | PARTIAL | 1 | P1 | S | export dialog defaults to the In/Out range; exact frame count (e2e timeline1a) |
| EX-017 | Export queue, progress, ETA, cancel, history | Exporting, rendering and encoding | FULL | FULL |  | P1 | S |  |
| EX-018 | Keep editing during export | Exporting, rendering and encoding | FULL | PARTIAL | 3 | P2 | S | stream 3E |
| EX-019 | Export presets (saved, platform presets) | Exporting, rendering and encoding | FULL | PARTIAL | 1 | P1 | S | export presets: 5 built-in + user presets |
| EX-020 | File size estimate | Exporting, rendering and encoding | FULL | PARTIAL | 3 | P3 | S | stream 3E |
| EX-021 | Transparent (alpha) video / image export | Exporting, rendering and encoding | FULL | MISSING | 2 | P2 | M | alpha export PNG / ProRes 4444 / WebM VP9 |
| EX-022 | Cover / thumbnail selection embedded in the file | Exporting, rendering and encoding | PARTIAL | MISSING | 2 | P2 | M | cover embedded in MP4; MOV/WebM get a sidecar JPEG |
| EX-023 | Completion notification / dock progress | Exporting, rendering and encoding | PARTIAL | MISSING | 2 | P2 | S | notification + Dock progress; not seen on a real Mac |
| EX-024 | Pre-export check for missing media / offline files | Exporting, rendering and encoding | FULL | MISSING | 1 | P1 | S | offline media check before export with relink |
| EX-025 | Chapters from markers / metadata | Exporting, rendering and encoding | FULL | MISSING | 3 | P3 | S | stream 3E |
| EX-026 | Share / upload to TikTok, YouTube, etc. | Exporting, rendering and encoding | INFEASIBLE | INFEASIBLE |  | P3 | S |  |
| EX-027 | Copyright check | Exporting, rendering and encoding | INFEASIBLE | INFEASIBLE |  | P3 | L |  |
| EX-028 | No watermark / no ending clip | Exporting, rendering and encoding | FULL | FULL |  | P1 | S |  |
| EX-029 | Export render speed (smart render / fast path / GPU encode) | Exporting, rendering and encoding | FULL | PARTIAL | 3 | P1 | M | stream 3F render cache |
| EX-030 | Export safety (never overwrite originals, user-chosen paths) | Exporting, rendering and encoding | FULL | FULL |  | P1 | S |  |
| EX-031 | Export single clips / batch export of multiple ranges | Exporting, rendering and encoding | FULL | MISSING | 3 | P3 | S | stream 3E |
| PM-001 | New project with aspect presets | Project management and autosaving | FULL | FULL |  | P0 | S |  |
| PM-002 | Project dashboard (covers, search, recent) | Project management and autosaving | FULL | FULL |  | P0 | S |  |
| PM-003 | Dashboard sort, list view and details (duration, size, modified) | Project management and autosaving | FULL | MISSING | 3 | P3 | S | stream 3B |
| PM-004 | Batch manage drafts (multi-select delete/duplicate) | Project management and autosaving | FULL | MISSING | 3 | P3 | S | stream 3B |
| PM-005 | Save / Save As / open | Project management and autosaving | FULL | FULL |  | P0 | S |  |
| PM-006 | Auto-save (on by default, toggle) | Project management and autosaving | FULL | FULL |  | P0 | S |  |
| PM-007 | Auto-save interval setting | Project management and autosaving | FULL | MISSING | 3 | P3 | S | stream 3B |
| PM-008 | Crash recovery | Project management and autosaving | FULL | FULL |  | P0 | S |  |
| PM-009 | Version history / restore earlier versions | Project management and autosaving | FULL | MISSING | 2 | P2 | M | version history |
| PM-010 | Rename / duplicate / move to Trash | Project management and autosaving | FULL | FULL |  | P1 | S |  |
| PM-011 | Project templates and edit templates | Project management and autosaving | FULL | FULL |  | P2 | S |  |
| PM-012 | Package project with media (move to another Mac) | Project management and autosaving | FULL | FULL |  | P2 | S |  |
| PM-013 | Undo/redo | Project management and autosaving | FULL | FULL |  | P0 | S |  |
| PM-014 | Undo history panel | Project management and autosaving | FULL | MISSING | 3 | P3 | S | stream 3A |
| PM-015 | Dirty indicator and unsaved-changes prompt | Project management and autosaving | FULL | PARTIAL | 2 | P2 | S | unsaved prompt e2e |
| PM-016 | Project resolution: custom size and more aspect presets | Project management and autosaving | FULL | PARTIAL | 1 | P1 | S | custom resolution + presets |
| PM-017 | Project frame rate | Project management and autosaving | FULL | FULL |  | P1 | S |  |
| PM-018 | Open recent (File menu) and open from Finder | Project management and autosaving | FULL | PARTIAL | 2 | P2 | S | File > Open Recent |
| PM-019 | Default project location setting | Project management and autosaving | FULL | MISSING | 2 | P2 | S | default projects folder |
| PM-020 | Preferences / settings window (general, editing defaults) | Project management and autosaving | FULL | PARTIAL | 1 | P1 | M | preferences |
| PM-021 | Cloud drafts / collaboration / team spaces | Project management and autosaving | INFEASIBLE | INFEASIBLE |  | P3 | L |  |
| PM-022 | Schema versioning and migration | Project management and autosaving | FULL | FULL | 4 | P1 | S | schema v2, newer projects refused |
| PM-023 | Multiple projects open at once | Project management and autosaving | MISSING | MISSING |  | P3 | L |  |
| PF-001 | Proxy generation and toggle | Performance and optimization | FULL | FULL |  | P1 | S |  |
| PF-002 | Automatic proxies for heavy media | Performance and optimization | FULL | MISSING | 1 | P1 | S | auto proxies by rule |
| PF-003 | Proxy resolution and location options | Performance and optimization | FULL | MISSING | 3 | P3 | S | stream 3B |
| PF-004 | Preview quality (Full / 1/2 / 1/4) | Performance and optimization | FULL | PARTIAL | 2 | P1 | S | preview quality e2e |
| PF-005 | Adaptive preview (auto-lower quality when frames drop) | Performance and optimization | FULL | MISSING | 2 | P2 | S | adaptive preview |
| PF-006 | Render preview / render cache for heavy segments | Performance and optimization | FULL | ARCH | 3 | P2 | L | stream 3F render cache |
| PF-007 | Hardware video decoding | Performance and optimization | PARTIAL | PARTIAL |  | P2 | S |  |
| PF-008 | Hardware encoding toggle | Performance and optimization | FULL | FULL |  | P2 | S |  |
| PF-009 | Cache management (size, location, clear) | Performance and optimization | FULL | MISSING | 1 | P2 | S | same as PR-003 cache management |
| PF-010 | Thumbnail / waveform / PCM caches | Performance and optimization | FULL | FULL |  | P1 | S |  |
| PF-011 | Long timeline virtualization | Performance and optimization | FULL | FULL |  | P1 | S |  |
| PF-012 | Large-file streaming (Range) | Performance and optimization | FULL | FULL |  | P1 | S |  |
| PF-013 | GPU compositor (WebGL2) with CPU fallback | Performance and optimization | PARTIAL | PARTIAL |  | P1 | S |  |
| PF-014 | Background workers for heavy analysis | Performance and optimization | FULL | FULL |  | P2 | S |  |
| PF-015 | Undo memory bound (structural sharing) | Performance and optimization | FULL | FULL |  | P2 | S |  |
| PF-016 | Playback performance indicator (dropped frames / fps) | Performance and optimization | FULL | MISSING | 3 | P3 | S | stream 3A |
| PF-017 | Optimized media for multicam / smooth scrubbing (intra-frame proxies) | Performance and optimization | FULL | PARTIAL | 3 | P3 | S | stream 3E |
| PF-018 | Low-memory / long-session robustness | Performance and optimization | FULL | PARTIAL | 3 | P2 | M | stream 3F render cache |

# Detailed entries (as audited; "Completion" lines show later changes)

### Notes: CapCut parity audit: timeline, shortcuts/menus, UI, accessibility/preferences

Scope: CapCut desktop (2025-2026 builds, Mac first), checked against the CreatorLand source tree at /home/claude/creatorland (read-only). How the code was checked: docs/CHECKLIST.md, then the code path UI -> store/commands -> core op -> resolver. Key files: `src/renderer/src/features/timeline/TimelinePanel.tsx`, `TrackHeader.tsx`, `ClipView.tsx`, `src/renderer/src/app/commands.ts`, `src/renderer/src/platform/shortcuts.ts`, `src/main/menu.ts`, `src/core/timeline/*.ts`, `src/core/store/editorStore.ts`.

How reliable the shortcut sources are: the CapCut default keymap below agrees across defkey.com, a public gist and editlogic.io. Several "cheat sheet" sites list bindings that disagree with these three, so those sites were ignored. CapCut shows Windows keys; on Mac, Ctrl becomes Cmd and Alt becomes Option. The in-app Help > Shortcut panel is the authority for each build.

Short source keys used below:
- [DEFKEY] https://defkey.com/capcut-video-editor-shortcuts
- [GIST] https://gist.github.com/natthasath/cbcfad46ab260007b009d0b6889d5109
- [EDITLOGIC] https://editlogic.io/capcut-keyboard-shortcuts-pc/
- [FILMORA-TL] https://filmora.wondershare.com/advanced-video-editing/capcut-timeline.html
- [TOURBOX] https://tourboxtech.com/en/news/capcut-what-is-a-compound-clip.html
- [PERF] https://editlogic.io/tutorial-blueprint-how-to-fix-capcut-desktop-lagging/
- [LANG] https://www.capcut.com/help/how-to-switch-languages-in-capcut
- [KFHELP] https://www.capcut.com/help/keyframes-in-capcut-pc

## Timeline editing and navigation

### TL-001 Multitrack timeline with a main track
- CapCut: One main (magnetic) video track at the bottom, with overlay, text, sticker, effect and audio tracks above or below it. Tracks are unlimited and created automatically when you drop onto empty space.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `core/model` tracks/clips; add track buttons and drop above/below to make a new track (`TimelinePanel.tsx` `newTrack`); `mainTrack()` in `core/timeline/rippleInsert.ts`. Unit tests plus tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dropping a clip above the top track creates a new track, and one undo removes both the clip and the track.

### TL-002 Main track magnet (toggle, P)
- Completion: **FULL** in batch 1: main-track magnet P, saved in project
- CapCut: When on, clips on the main track always stay packed together with no gaps. Deleting, moving or trimming a main-track clip closes the gap, and dragging a clip within the main track reorders by insertion. Toolbar toggle plus P.
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Only a global ripple mode exists (`rippleMode` in `core/store/editorStore.ts`, ⌘⇧R), and it applies to every track. `mainTrack()` exists, but there is no per-main-track magnet and no reorder-by-insert on the main track (moving a clip there leaves a gap, or is blocked by the overlap check in `moveClips`).
- Approach: Add `settings.mainMagnet` (project or editor pref). In `moveClips`/`deleteClips`/`trimClip*`, when the clip is on `mainTrack(p)` and the magnet is on, run a `packTrack(p, mainId)` pass after the op that ripples linked overlays (reuse the push logic in `rippleInsertClips`). Dragging on the main track computes an insertion index instead of a time (reuse `insertPointFor`).
- Deps: TL-004 (linkage), KB-028 | Complexity: M | Priority: P0
- Acceptance: With the magnet on, deleting the 2nd of 3 main-track clips leaves no gap and overlays move with their clips. Dragging clip 3 before clip 1 reorders them to 3,1,2 with no gaps.

### TL-003 Auto snapping (N)
- CapCut: Clips snap to clip edges, the playhead and markers, with a yellow snap line. Toggled with N.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `core/timeline/snapping.ts` (`collectSnapPoints`, `snapEdges`), snap line in `TimelinePanel.tsx`, N toggle, ⌥ bypass. Includes beats.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dragging a clip within the snap distance of the playhead lands exactly on it, and the snap line shows.

### TL-004 Linkage (~): attached items follow main-track clips
- Completion: **FULL** in batch 1: linkage: overlays starting inside a main clip and separated audio follow it
- CapCut: With linkage on, overlays, text, stickers and audio sitting above a main-track clip are tied to it, so they move and ripple with it. Separated audio stays linked to its video. Toggled with ~.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Separated audio has `linkedClipId` (`core/model/types.ts:325`) and follows its video only during ripple insert and freeze frame (`rippleInsert.ts`, `freezeFrame.ts`). A normal drag (`moveClips`) or delete does not move the linked audio, and overlays are not linked to main clips.
- Approach: Give `moveClips`/`deleteClips`/trim-ripple an `expandLinked(ids)` step that adds audio clips whose `linkedClipId` is in the set and, when linkage is on, clips on other tracks that start inside a main-track clip's span. Add an editor toggle and a ~ shortcut.
- Deps: TL-002 | Complexity: M | Priority: P1
- Acceptance: Dragging a video whose audio was separated moves the audio by the same delta in one undo step. Turning linkage off lets them move independently.

### TL-005 Preview axis / hover skimming (S)
- Completion: **FULL** in batch 2: skimming (S)
- CapCut: When on, hovering over the timeline shows the frame under the mouse in the player without moving the playhead (a secondary hover line). Toggled with S.
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: The preview only follows `playhead`. Click-to-seek exists. Hover previews exist for library effects (`features/effects/hoverPreview.ts`), so a non-committing preview override mechanism already exists.
- Approach: Add `skimTime: Micros | null` to UI state, set from `pointermove` over the lanes/ruler (frame-snapped) and cleared on leave. The preview loop renders `skimTime ?? playhead` when paused. Draw a thin hover line in `TimelinePanel`. Add a toggle and S.
- Deps: KB-031 | Complexity: M | Priority: P1
- Acceptance: With skimming on, moving the mouse over a clip changes the preview frame and leaves the playhead where it was. Leaving the timeline restores the playhead frame.

### TL-006 Select tool (A) and Split/blade tool (B)
- Completion: **FULL** in batch 2: select A / blade B tools
- CapCut: Cursor modes. In blade mode, clicking a clip splits it at the mouse position (with a split-preview line). A returns to select mode.
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Only select/move. Splitting happens only at the playhead (`splitAt`).
- Approach: Add `tool: 'select'|'blade'` to editor UI state. In blade mode, `onClipPointerDown` calls `splitClip(p, id, snapToFrame(timeAt(x)))` (snapping applies) and the cursor becomes a razor line.
- Deps: KB-013 | Complexity: S | Priority: P2
- Acceptance: In blade mode, clicking 2 s into a clip splits it at that frame (not at the playhead). A returns to select mode.

### TL-007 Select everything left/right of the playhead ([ / ])
- Completion: **FULL** in batch 2: select left/right [ ]
- CapCut: Selects all clips before or after the playhead (the cursor variants "Select leftward/rightward").
- Sources: [DEFKEY], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Select all, marquee select and select-all-on-track (track menu) exist. Nothing selects relative to the playhead.
- Approach: Add `clipsAfter(p, t)`/`clipsBefore(p, t)` in `core/timeline/navigation.ts`, register the commands and bind [ / ].
- Deps: KB-020 | Complexity: S | Priority: P2
- Acceptance: Pressing ] selects every clip that starts at or after the playhead, on unlocked tracks.

### TL-008 Delete left / Delete right of the playhead (Q / W)
- Completion: **FULL** in batch 1: Q/W delete left/right (unit timelineMagnet.test.ts + e2e timeline1a)
- CapCut: Trims the selected clip (or the clip under the playhead on the main track) from its start up to the playhead (Q) or from the playhead to its end (W). On the main track the gap closes.
- Sources: [DEFKEY], [GIST], [FILMORA-TL]
- Status: MISSING
- CreatorLand: Trimming is by dragging edges only (`trimClipStart`/`trimClipEnd` in `core/timeline/operations.ts`). There is no trim-to-playhead.
- Approach: Add commands `trimStartToPlayhead`/`trimEndToPlayhead` that call `trimClipStart(p, id, playhead, {ripple: rippleMode || onMain})` on the selection, or on the topmost clip under the playhead. Add toolbar buttons plus Q/W.
- Deps: KB-014, TL-002 | Complexity: S | Priority: P0
- Acceptance: With the playhead at 3 s in a 0-10 s clip, Q leaves a clip starting at 0 with source in-point 3 s (ripple) and duration 7 s. W leaves 0-3 s. Each is one undo step.

### TL-009 Split at the playhead
- CapCut: ⌘B splits the selected clip, or all clips under the playhead.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `splitAtPlayhead` (`editorStore.ts:287`) uses the selection, otherwise every clip under the playhead. Keyframes are preserved. Covered by unit tests and e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘B on a selected clip splits only that clip.

### TL-010 Split all tracks (⌘⇧B)
- Completion: **FULL** in batch 2: split all tracks ⌘⇧B
- CapCut: Splits every clip on every track at the playhead, whatever is selected.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: `splitAt(p, t)` with no ids splits everything, but only when nothing is selected. There is no explicit command.
- Approach: Add a `splitAll` command calling `splitAt(p, playhead)` and bind ⌘⇧B.
- Deps: KB-012 | Complexity: S | Priority: P2
- Acceptance: With one clip selected, ⌘⇧B still splits all 3 overlapping clips under the playhead.

### TL-011 Trim by dragging edges
- CapCut: Drag a clip's edges. Trimming stops at the source length and at neighbours, and ripples on the main track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `trimClipStart/End`, frame-snapped with snapping. Covered by unit tests and tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: A trim cannot extend past the end of the source media.

### TL-012 Trim duration readout while dragging
- Completion: **FULL** in batch 2: move/trim readout
- CapCut: While trimming or moving, a small tooltip shows the new duration and start time next to the clip.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only the snap line is shown. The duration appears in Properties after the drag.
- Approach: Show a floating label in `TimelinePanel` drag state (`drag.current`) with `formatTimecode(newDuration)`, or `start` for moves.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: While trimming, a label shows the clip duration updating frame by frame, and it disappears on pointer up.

### TL-013 Ripple edit and ripple delete
- CapCut: Ripple behaviour comes from the main track magnet. Deleting a selected gap closes it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Ripple mode ⌘⇧R, ripple trim/delete (`deleteClips({ripple})`), ⇧Delete. Unit tests plus tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⇧Delete on a middle clip pulls later clips left by its length.

### TL-014 Select and delete a gap
- Completion: **FULL** in batch 1: click a gap to select, Delete closes it
- CapCut: Click an empty gap on a track to select it (highlighted) and press Delete to close it.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `closeGap(p, trackId, t)` exists in `core/timeline/operations.ts:355`, but nothing in the UI calls it. Clicking an empty lane seeks and deselects.
- Approach: In the lane click handler, if the click lands between two clips on the same track, set `selection.gap = {trackId, t}` and draw a highlight. Delete calls `closeGap`. Also add "Close gap" to the empty-lane context menu (KB-059).
- Deps: KB-059 | Complexity: S | Priority: P1
- Acceptance: Clicking a 2 s gap highlights it, and Delete moves the following clips left by 2 s.

### TL-015 Move clips in time and across tracks
- CapCut: Drag to move. Dropping on an occupied overlay spot creates a new track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Atomic `moveClips`, cross-track moves, new track above/below, and ripple insert when the target spot is taken (`TimelinePanel.tsx` 360-440).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dragging a clip onto another track keeps its start frame-exact, in one undo step.

### TL-016 Overlap handling on overlay tracks (auto new track)
- Completion: **FULL** in batch 2: overlay overlap goes to a new track
- CapCut: Dropping an overlay onto a time range already occupied on that track bumps it to a new track instead of refusing or inserting.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: An occupied target does a ripple insert (pushes everything right) or is blocked horizontally. Library drops use `findOrCreateTrackFor` (auto track), but clip drags never auto-create a track mid-stack.
- Approach: When a drag targets a non-main track whose range is taken, fall back to `findOrCreateTrackFor`-style placement (a new track above the target) when the user holds no modifier. Keep ripple insert for the main track.
- Deps: TL-002 | Complexity: S | Priority: P2
- Acceptance: Dragging a sticker onto an occupied range of an overlay track puts it on a new track above, and nothing shifts.

### TL-017 Multi-select (shift/cmd-click, marquee, select all)
- CapCut: Ctrl/Cmd-click and box select.
- Sources: [TOURBOX]
- Status: FULL
- CreatorLand: `clipsInBox`, additive marquee, ⌘A. tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: A shift-marquee adds clips to the existing selection.

### TL-018 Group / ungroup clips
- CapCut: ⌘G / ⌘⇧G. Grouped clips select and move together.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `groupClips/ungroupClips` (operations.ts) from the clip context menu, with group expansion on select. The shortcut is missing (KB-022).
- Deps: KB-022 | Complexity: - | Priority: P1
- Acceptance: Clicking one member of a group selects all members.

### TL-019 Compound clips (create, open/edit, undo, pre-process)
- Completion: **FULL** in batch 2: compound clips (e2e compound)
- CapCut: Select clips, then right-click "Create compound clip" (⌥G). The clips collapse into one clip on one track that can be trimmed, effected and keyframed as a unit. Double-click opens it for editing inside. "Undo compound clip" (⌥⇧G) expands it again, and "Pre-process" renders it for smooth playback.
- Sources: [TOURBOX], [DEFKEY]
- Status: ARCH
- CreatorLand: Not present. Grouping only ties selection together. The model has no nested sequence, and `core/composition/resolve.ts` resolves one flat timeline.
- Approach: Add a `compound` clip type that references `project.sequences[id]` (a sub-project of tracks and clips with its own duration). The resolver resolves the child at `sourceTime` (recursion with transform/effects applied to the flattened child layer output, rendered to an offscreen layer). Editing inside means switching the timeline's "current sequence" with a breadcrumb. Pre-process renders it to a cached intermediate using the export pipeline. Undo compound copies the child clips back, offset.
- Deps: export fast path (must fall back), audio mix (`resolveAudio` recursion) | Complexity: L | Priority: P1
- Acceptance: Compounding a title plus video and then scaling the compound to 50% scales both. Undo compound restores the original clips at the same times. Export equals the preview.

### TL-020 Enable / disable (hide) a clip
- CapCut: V toggles a clip off. A disabled clip is greyed out and neither rendered nor heard.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `setClipsEnabled`, context menu, and the Properties checkbox. The resolver ignores disabled clips (unit test). The V shortcut is missing (KB-019).
- Deps: KB-019 | Complexity: - | Priority: P1
- Acceptance: A disabled clip renders nothing in the preview or export.

### TL-021 Duplicate, copy, cut, paste
- CapCut: Standard. Paste goes in at the playhead.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: `copySelection/paste/duplicateSelection` in `editorStore.ts`. Unit tests plus e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘C then ⌘V inserts copies at the playhead, keeping their relative offsets.

### TL-022 Copy / paste attributes
- Completion: **FULL** in batch 1: copy/paste attributes with group dialog (unit attributes.test.ts + e2e attributes)
- CapCut: Copy a clip's attributes (transform, adjustments, filter, effects, animation, speed, volume, mask) and paste them onto other selected clips. A dialog lets you choose which groups to paste. ⌘⌥C / ⌘⌥V and the right-click menu.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: The clipboard holds whole clips only (`editorStore.clipboard`). There is no attribute paste. Text has "apply style to whole track" for subtitles only.
- Approach: Add `copyAttributes(clip)` that snapshots `visual.*`, `adjust`, `color`, `filter`, `effects`, `animation*`, `audio`, `speed/speedCurve`, `mask` (with keyframes rebased to clip-local time), and `pasteAttributes(p, ids, groups)` in `core/timeline/`. Add a small checkbox dialog in the renderer, plus menu items and shortcuts.
- Deps: KB-018, KB-050 | Complexity: M | Priority: P1
- Acceptance: Copying the attributes of a clip with filter X and 120% scale, then pasting onto 3 clips, gives all 3 filter X and 120% scale in one undo step. Unticking "Filter" leaves the filters unchanged.

### TL-023 Freeze frame
- CapCut: A Freeze button on the toolbar inserts a 3 s still at the playhead.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `core/timeline/freezeFrame.ts`, toolbar ❄, ⌘⇧F, context menu. Unit tests plus `freeze.e2e.cjs`.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A freeze holds the exact source frame in the export.

### TL-024 Toolbar quick actions: reverse, mirror, rotate, crop
- Completion: **FULL** in batch 2: toolbar mirror, rotate 90°, crop ratios, reverse
- CapCut: The timeline toolbar has Crop, Reverse, Mirror (flip) and Rotate 90° buttons acting on the selected clip.
- Sources: [FILMORA-TL]
- Status: PARTIAL
- CreatorLand: All of these exist in Properties and on the canvas (flip/crop in `VisualStyleSections.tsx`, reverse in speed/motion), but the timeline toolbar has only split, freeze, insert, delete and marker (`TimelinePanel.tsx` ~615).
- Approach: Add IconButtons to `timeline__toolbar` that call existing ops (flip `visual.transform.flipX`, rotation +90, enter crop mode via the canvas crop event, reverse via the speed op).
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Clicking Mirror with a clip selected flips it in the preview, in one undo step.

### TL-025 Replace clip
- CapCut: Right-click > Replace clip keeps length and effects.
- Sources: https://www.capcut.com/help/how-to-set-replaceable-material-clips
- Status: FULL
- CreatorLand: `core/timeline/replaceMedia.ts`, `ReplaceClipDialog`. Unit tests plus e2e.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A replaced clip keeps its start, duration and keyframes.

### TL-026 Extract / restore audio (separate audio)
- CapCut: ⌘⇧S or right-click. The audio goes to its own track, linked, and can be restored.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `separateAudio/restoreAudio` (`core/audio/operations.ts`) with a button in `AudioProperties.tsx`. Unit tests plus e2e. Not in the clip context menu (KB-052), and there is no shortcut (KB-024).
- Deps: KB-024, KB-052 | Complexity: - | Priority: P1
- Acceptance: After separating and then restoring, the mix is unchanged.

### TL-027 Track lock / hide / mute / solo
- CapCut: Track header icons for lock, hide (eye) and mute.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `TrackHeader.tsx` buttons, `updateTrack`, and `requireUnlocked` in operations. The resolver honours hidden/muted/solo. Solo is e2e tested, and lock/hide/mute are covered by unit tests only.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A clip on a locked track cannot be moved or trimmed, and the user gets an error toast.

### TL-028 Track rename, reorder, add/delete, select all on track
- CapCut: Track context and drag. CapCut tracks are mostly auto-managed.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TrackHeader.tsx` menu (rename, move up/down, add above/below, select all, delete) and grip drag.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: Dragging the grip reorders the track, and the render layer order follows.

### TL-029 Main-track "Cover" (thumbnail/cover frame) button
- Completion: **FULL** in batch 2: project cover
- CapCut: The main track header has a Cover tile. Click it to pick a frame from the video or an image (with text) as the export cover/thumbnail.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The home dashboard shows covers derived from media (`coverMediaPath` in `main/ipc/project.ts`). There is no user-chosen cover frame and no cover embedded in the export.
- Approach: Add `project.cover = {time}|{imagePath}`. Put a cover tile in the main track header that opens a picker (scrub frame), render it with the export render API, and use it for the dashboard and as MP4 `attached_pic` (FFmpeg `-disposition:v:1 attached_pic`).
- Deps: export | Complexity: M | Priority: P2
- Acceptance: Picking frame 00:05 shows it as the project card cover, and the exported MP4 has an attached cover image (ffprobe shows the disposition).

### TL-030 Timeline zoom (buttons, slider, ⌘-wheel, zoom to fit)
- CapCut: ⌘= / ⌘-, ⌘-wheel, ⇧Z fit, a zoom slider.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: FULL
- CreatorLand: `setZoomAt` with a cursor anchor, `maxZoomFor`, zoom to fit. tl-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⇧Z shows the whole project within the viewport.

### TL-031 Horizontal and vertical scroll gestures (⌥-wheel / ⇧-wheel / trackpad)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: The wheel scrolls tracks vertically, ⌥/Alt-wheel scrolls horizontally, and a trackpad pans both ways.
- Sources: [EDITLOGIC], [DEFKEY]
- Status: PARTIAL
- CreatorLand: Native overflow scrolling (trackpad and ⇧-wheel horizontal work through Chromium). ⌥-wheel is not mapped (`onWheel` in `TimelinePanel.tsx` only handles ⌘/ctrl zoom). Track headers and the ruler are sticky (`styles/app.css` 739-794).
- Approach: In `onWheel`, when `e.altKey`, add `deltaY` to `scrollLeft` and call preventDefault.
- Deps: KB-034 | Complexity: S | Priority: P3
- Acceptance: ⌥ plus a vertical wheel scrolls the timeline horizontally.

### TL-032 Playhead follows during playback / page scroll
- CapCut: The timeline scrolls to keep the playhead visible while playing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TimelinePanel.tsx:216` keeps the playhead in view.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Playing past the right edge pages the view.

### TL-033 Markers (add, colour, rename, drag, jump)
- CapCut: M adds a marker, ⌥M adds one in a new colour, ⇧M / ⌥⇧M jump between them. Markers can be renamed, recoloured and deleted.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `addMarker/updateMarker/removeMarker`, the marker context menu (rename, colour, delete), and ⇧↑/⇧↓ jumps. tl-e2e. Key differences: KB-036, KB-037.
- Deps: KB-036, KB-037 | Complexity: - | Priority: P1
- Acceptance: Dragging a marker moves it on frames, and double-click renames it.

### TL-034 Markers with notes on clips (clip markers)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Markers can be placed on a selected clip (they move with the clip) as well as on the timeline ruler.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Markers are project-level only (`project.markers`).
- Approach: Add optional `clipId` and a clip-local time to `Marker`. When a clip is selected, M adds a clip marker. Draw it on the clip body and move it in `moveClips` (it is clip-local, so it moves for free). Include it in snap points.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: With a clip selected, M adds a marker that stays at the same frame of the clip after the clip is moved.

### TL-035 In/out range on the timeline (I / O)
- Completion: **FULL** in batch 1: I/O range, ⌥X, ⇧Space play range, ruler shading, saved in project (e2e timeline1a)
- CapCut: I and O set a timeline range (shaded on the ruler), used for range export and playback.
- Sources: [DEFKEY], https://capcutguide.com/capcut-keyboard-shortcuts.md
- Status: PARTIAL
- CreatorLand: The export dialog has a custom in/out range (`ExportDialog.tsx`, e2e frames 30-59). There is no timeline in/out, no shading and no keys.
- Approach: Add `editor.range {in, out}` (stored in the project for reopen), I/O/⌥X commands and ruler shading. The export dialog defaults to "In/out range" when one is set, and playback can loop within the range (UI-021).
- Deps: KB-009, UI-021 | Complexity: S | Priority: P1
- Acceptance: Pressing I at 2 s and O at 5 s shades the ruler, and the export dialog preselects 2-5 s.

### TL-036 Frame step, ±N frames, edit-point and start/end navigation
- CapCut: ←/→ step one frame, ⇧←/→ jump many frames, ↑/↓ go to cut points, Home/End.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `commands.ts` (frameBack/Forward, secondBack/Forward = 1 s, prev/nextEdit, jumpStart/End). Unit tests plus e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ↓ lands exactly on the next clip boundary.

### TL-037 Click and drag the ruler or lanes to seek
- CapCut: Click anywhere on the ruler to seek, and drag the playhead.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The click-to-seek handler on the ruler and lanes is frame-snapped (dropseek-e2e).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Clicking the ruler moves the playhead, and the preview updates.

### TL-038 Clip thumbnails, waveforms, photo tiles
- CapCut: Film strip on video clips, waveforms on audio and on video clips with audio.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ClipView.tsx` VideoThumbs, WaveformCanvas, image tiles (photo tiles are untested).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Video clips show thumbnail tiles from clmedia:// URLs.

### TL-039 Audio clip volume line and fade handles on the timeline
- Completion: **FULL** in batch 1: volume line + fade handles on clips (e2e audioenvelope)
- CapCut: Audio clips show a horizontal volume line you can drag up or down, and fade-in/out handles at the clip corners that you drag to set fade length.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Volume and fades are set only in `AudioProperties.tsx`. The clip body has no handles.
- Approach: In `ClipView`, for audio clips (and video clips with audio) add an overlay with a draggable line mapped to `audio.volumeDb` (merge key for one undo step) and two corner handles mapped to `audio.fadeIn/fadeOut`. Draw the fade ramp shape.
- Deps: - | Complexity: M | Priority: P1
- Acceptance: Dragging the fade-in corner 1 s to the right sets fade-in to 1.0 s (shown in Properties). Dragging the line down to -6 dB changes the mix by -6 dB.

### TL-040 Keyframe diamonds on the selected clip
- CapCut: Keyframes show as diamonds on the selected clip in the timeline and can be dragged.
- Sources: [KFHELP]
- Status: FULL
- CreatorLand: `ClipKeyframes.tsx` (select, seek, drag, right-click easing/delete). e2e.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Dragging a diamond moves the key by whole frames, in one undo step.

### TL-041 Transitions shown on the timeline (select, edit, delete)
- Completion: **FULL** in batch 1: transition badges on the timeline: select, edit, delete (e2e transitionsTimeline)
- CapCut: A transition shows as an icon/bar at the cut between two clips. Clicking it selects it, the right panel shows Duration and "Apply to all", and Delete removes it. The transition can be dragged from the library onto the cut.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Transitions exist in the model (`project.transitions`, `setTransition`) and render fully, but the timeline draws nothing for them (no reference in `features/timeline/*`). There is no UI to remove a transition or change an existing one's duration, and the only removal is automatic via `pruneTransitions`. Applying uses the playhead or selection ("nearest cut", `features/effects/apply.ts`).
- Approach: Render a small badge centred on `fromClip` end / `toClip` start with width = duration. Clicking it sets `selection.transitionId`. Add a `TransitionProperties` panel (type picker, duration slider that calls `setTransition`, Remove, Apply to all). Delete and Backspace remove the selected transition (`delete p.transitions[id]`). Add a context menu "Remove transition".
- Deps: TL-042, UI-013 | Complexity: M | Priority: P0
- Acceptance: After a dissolve is applied, a badge appears at the cut. Selecting it and pressing Delete removes the transition (the render becomes a hard cut), in one undo step. Changing duration to 1.5 s updates the render window.

### TL-042 Apply transition to all cuts
- Completion: **FULL** in batch 1: apply transition to all cuts
- CapCut: The "Apply to all" button on a transition applies it to every cut on the main track.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only one cut at a time (`applyTransitionNear`).
- Approach: Add `applyTransitionToAll(p, trackId, type, dur)` looping adjacent pairs on `mainTrack` with `setTransition`, as one undo step.
- Deps: TL-041 | Complexity: S | Priority: P2
- Acceptance: With 5 back-to-back clips, Apply to all creates 4 transitions.

### TL-043 Clip badges (speed, reverse, missing, effects/filter/mask/keyframe icons)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Clip bodies show small icons for applied effects, filters, speed, mute, animation and similar.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Speed, reverse and missing-media badges (`ClipView.tsx`). Nothing for filter, effects, mask, animation, muted clip volume or stabilisation.
- Approach: Derive flags from the clip model and render compact lucide icons in `clip__label` with tooltips.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: A clip with a filter shows a filter icon, and removing the filter removes the icon.

### TL-044 Clip rename
- Completion: **FULL** in batch 1: rename clips (menu, F2, properties)
- CapCut: Clips show their name and can be renamed (right-click > Rename, or in the properties header).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `clip.name` is shown read-only in Properties (`PropertiesPanel.tsx:123`) and on the clip label. There is no rename UI.
- Approach: Make the Properties Name an inline input (`updateClip`), add "Rename" to the clip context menu, and double-click the label to rename.
- Deps: KB-056 | Complexity: S | Priority: P2
- Acceptance: Renaming a clip updates its timeline label and survives save and reopen.

### TL-045 Beat markers on audio clips
- Completion: **FULL** in batch 2: beat marks on clips
- CapCut: Auto beat detection puts yellow beat dots on the music clip, used for snapping.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Beats are detected and shown as ruler markers, and snap points include beats (`core/beats`). They are not drawn on the clip (CHECKLIST §19 ⬜).
- Approach: In `WaveformCanvas`, draw ticks at `media.beats` mapped through clip trim, speed and reverse.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Beat ticks stay aligned to the waveform after trimming the clip start.

### TL-046 Drag media, sounds and files onto the timeline
- CapCut: Drag from the media panel or Finder onto any track or new track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TimelinePanel.tsx` `onDrop` (media, sounds, Finder files), dropseek-e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dropping a file below the last track creates a new track at the drop time.

### TL-047 Insert vs overwrite on the main track
- Completion: **FULL** in batch 4: Option-drop replaces a main-track clip
- CapCut: Dropping between main-track clips inserts and pushes the rest. Dropping onto a clip replaces it (with a "Replace" hint). The + button on a media card appends at the playhead.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Ripple insert by drag or `,` (`rippleInsertClips`, insert.e2e). Replace on drop-onto-clip is not offered (Replace is only in the menu). Library drops do not insert-ripple on the main track. They place on a free track.
- Approach: In `onDrop`, if the target is the main track and the drop lands on a clip, show "Insert"/"Replace" zones (edge third vs centre) and call `rippleInsertClips` or `replaceClipMedia`.
- Deps: TL-002 | Complexity: M | Priority: P2
- Acceptance: Dropping a library video between two main-track clips pushes the second clip right by the new clip's length.

### TL-048 Nudge a clip by one frame (⌥←/→ or ,/.)
- Completion: **FULL** in batch 2: nudge ⌥←/→
- CapCut: Move the selected clip one frame left or right with the keyboard (reported by some sources. Not confirmed in the defkey list).
- Sources: https://www.skillademia.com/shortcuts/capcut-shortcuts/ (unverified)
- Status: MISSING
- CreatorLand: Arrows only move the playhead.
- Approach: Add a `nudgeLeft/Right` command calling `moveClips(p, sel, ±frame)` with a merge key so repeated presses form one undo step. Bind ⌥←/⌥→.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: ⌥→ moves the selected clip exactly one frame, and is refused (with a toast) at a neighbour.

### TL-049 Long-timeline performance
- CapCut: Handles hour-long projects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Clip virtualisation, tested with 3,072 clips over 1 h 59 m (tl-e2e).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Fewer than 200 clip DOM nodes with 3,000 clips.

### TL-050 Track height / timeline display density
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Tracks can be made taller or shorter to see thumbnails and waveforms better (timeline view options). The main track is taller by default.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed `TRACK_H[kind]` in `features/timeline/geometry.ts`.
- Approach: Add a `trackScale` UI pref (S/M/L) or a per-track `height` dragged at the header's bottom edge. Geometry already reads `TRACK_H`, so make it a function of the pref.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Choosing Large increases video track height, and thumbnails rescale.

### TL-051 Undo/redo granularity (one step per gesture)
- CapCut: Every edit is undoable.
- Sources: general knowledge
- Status: FULL
- CreatorLand: History with merge keys, 300 steps (`core/store/history.ts`).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: One drag is one undo step.

### TL-052 Collapse / expand track area, scroll to selected clip
- Completion: **PARTIAL** in batch 3: scroll to selected done; track collapse not done
- CapCut: Double-clicking a clip in the preview selects it on the timeline and scrolls to it. Tracks scroll vertically when many exist.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Selecting on the canvas selects the clip, but the timeline does not auto-scroll vertically or horizontally to reveal it.
- Approach: On a selection change from the canvas, scroll `scrollRef` so the clip rectangle is visible.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Selecting a layer on the preview whose clip is off-screen scrolls the timeline to it.

## Keyboard shortcuts and contextual menus

CreatorLand defaults are in `src/renderer/src/platform/shortcuts.ts` (`DEFAULT_SHORTCUTS`) and `src/main/menu.ts`. Commands are in `src/renderer/src/app/commands.ts`. CapCut defaults are for Mac (Ctrl becomes ⌘, Alt becomes ⌥).

Full CapCut desktop default list (Mac), consolidated from [DEFKEY], [GIST] and [EDITLOGIC]:

| Group | Action | CapCut Mac | CreatorLand today |
| --- | --- | --- | --- |
| Playback | Play/pause | Space | Space ✓ |
| Playback | Shuttle back / stop / forward | J / K / L | missing |
| Playback | Previous / next frame | ← / → | ← / → ✓ |
| Playback | Step many frames back / forward | ⇧← / ⇧→ | ⇧← / ⇧→ = 1 s |
| Playback | First / last frame | Home / End (fn←/fn→) | Home / End ✓ |
| Playback | Previous / next cut point | ↑ / ↓ | ↑ / ↓ ✓ |
| Playback | Set In / Out point | I / O | missing |
| Edit | Split | ⌘B | ⌘B ✓ |
| Edit | Split all tracks | ⌘⇧B | missing |
| Edit | Select tool / Split tool | A / B | missing |
| Edit | Delete left / right of playhead | Q / W | missing |
| Edit | Delete | Delete / ⌫ | ✓ |
| Edit | Copy / Cut / Paste / Select all | ⌘C / ⌘X / ⌘V / ⌘A | ✓ |
| Edit | Duplicate | (menu) | ⌘D ✓ |
| Edit | Undo / Redo | ⌘Z / ⌘⇧Z (⌘Y) | ✓ |
| Edit | Copy / Paste attributes | ⌘⌥C / ⌘⌥V (some lists: ⌘⇧C / ⌘⇧V) | missing |
| Edit | Activate/deactivate clip | V | missing |
| Edit | Select left / right of playhead | [ / ] | missing |
| Edit | Select by clip / Deselect | ⇧X / ⌥X | Esc deselect |
| Edit | Group / Ungroup | ⌘G / ⌘⇧G | missing (menu only) |
| Edit | Create / undo compound clip | ⌥G / ⌥⇧G | missing (no feature) |
| Audio | Extract / restore audio | ⌘⇧S | missing (⌘⇧S = Save As) |
| Audio | Volume +/- 0.1 dB | ⌘. / ⌘, | missing (⌘, = Settings) |
| Speed | Speed panel / Curve speed | ⌘R / ⇧B | missing |
| Timeline | Main track magnet | P | missing |
| Timeline | Auto snapping | N | N ✓ |
| Timeline | Linkage | ~ | missing |
| Timeline | Preview axis | S | missing |
| Timeline | Zoom in / out | ⌘= / ⌘- | ✓ |
| Timeline | Zoom to fit | ⇧Z (⌘⇧=) | ⇧Z ✓ |
| Timeline | Zoom / horizontal scroll with the wheel | ⌘-wheel / ⌥-wheel | ⌘-wheel ✓ / ⌥ missing |
| Markers | Add / add with new colour | M / ⌥M | M ✓ / missing |
| Markers | Next / previous marker | ⇧M / ⌥⇧M | ⇧↓ / ⇧↑ |
| Keyframes | Show/hide keyframe panel | ⌥K | missing |
| Keyframes | Add keyframe | ⇧-click on panel | ◇ button |
| Player | Fullscreen / exit | ⌘⇧F / Esc | button only (⌘⇧F = Freeze) |
| Player | Fit preview / zoom preview | ⌥⇧Z / ⌥⇧+ / ⌥⇧- | missing |
| Player | Rulers / guides | ⌘⌥R / ⌘; | missing |
| Player | Ignore alignment snapping while dragging | hold ⌘ | hold ⌥ |
| Captions | Split caption at cursor / line break | Return / ⌘Return | missing |
| Project | Save / Export / New / Open / Import / Quit | ⌘S / ⌘E / ⌘N / ⌘O / ⌘I / ⌘Q | ✓ |
| UI | Cycle panels | Tab | missing |

### KB-001 Shortcut editor (view, rebind, conflicts, reset)
- CapCut: Help > Shortcut (or the keyboard icon) opens a panel grouped as Timeline / Player / Basic. Click a binding, press keys, get a conflict warning with an offer to reassign, and Reset to defaults.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: `features/settings/ShortcutsDialog.tsx` (⌘/ and ⌘,) with groups, a filter, record, conflict refusal, menu-reserved protection, reset one or all, and live persistence. tl-e2e. Difference: conflicts are refused rather than offering "reassign".
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Rebinding Split to ⌘K makes ⌘K split, and ⌘B stops splitting (if it was rebound away).

### KB-002 Conflict "reassign" option and multiple bindings per command
- Completion: **FULL** in batch 3: stream 3A
- CapCut: When a key is taken, CapCut offers to move it to the new command.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: `bindingProblem` refuses the binding ("Remove it there first"). The model supports multiple combos per command (`string[]`), but recording replaces the list with one combo, so alternates such as ⌘Y redo get lost after a rebind.
- Approach: In the dialog, show "Reassign" on a `taken` conflict (remove the combo from the owner and add it to the target). Add a "+" to append an alternate binding.
- Deps: KB-001 | Complexity: S | Priority: P3
- Acceptance: Assigning N to Add marker and confirming Reassign leaves snapping unbound and N adding markers.

### KB-003 Keymap presets (CapCut / Premiere Pro / Final Cut Pro)
- Completion: **FULL** in batch 2: keymap presets (CreatorLand / Premiere-style / Final Cut-style)
- CapCut: Recent desktop builds let you pick a shortcut preset modelled on other editors (unconfirmed for every build).
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: One default map.
- Approach: Ship preset `ShortcutMap`s (CapCut-style, FCP-style, Premiere-style) in `platform/shortcuts.ts` with a picker in the dialog. Presets can only use commands that exist.
- Deps: KB-004..KB-040 | Complexity: S | Priority: P2
- Acceptance: Choosing the "CapCut" preset makes ⇧M jump to the next marker and P toggle the magnet.

### KB-004 J/K/L shuttle playback
- Completion: **FULL** in batch 1: J/K/L shuttle (picture only at rates other than 1x)
- CapCut: L plays forward (repeat for 2×/4×/8×), J plays in reverse, K stops.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: MISSING
- CreatorLand: Playback is 1× forward only (`setPlaying`). The audio engine and video pool support rate for speed ramps (`playbackRate` in `features/audio/audioEngine.ts`, `videoPool.ts`), but there is no transport rate.
- Approach: Add `playRate` to the editor store. L/J step through ±1, 2, 4, 8 and K sets 0. Forward rates scale the audio clock (pitch kept via the existing WSOLA path, or muted above 2×). Reverse uses seek-driven frame display (as reversed clips do) with audio muted.
- Deps: playback clock (`core/playback`) | Complexity: M | Priority: P1
- Acceptance: Pressing L twice plays at 2× (the playhead advances 2 s per wall second). J plays backwards, and K stops.

### KB-005 Shift+arrows step "many frames"
- Completion: **FULL** in batch 3: stream 3A
- CapCut: ⇧←/⇧→ jump several frames (about 10 frames by default).
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: ⇧←/⇧→ jump 1 s (`secondBack/Forward`). The behaviour is equivalent, but the step is not configurable.
- Approach: Add a preference "Shift-step: 1 s / 5 / 10 frames" (PR-012).
- Deps: PR-012 | Complexity: S | Priority: P3
- Acceptance: With the 10-frame setting, ⇧→ advances exactly 10 frames.

### KB-006 Space / arrows / Home / End / ↑↓ navigation
- CapCut: As in the table above.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `DEFAULT_SHORTCUTS` playPause, frameBack/Forward, jumpStart/End, prev/nextEdit. e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: → steps exactly one frame.

### KB-007 Split (⌘B)
- CapCut: ⌘B.
- Sources: [DEFKEY]
- Status: FULL
- CreatorLand: `split` command plus menu.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: e2e.

### KB-008 Undo/redo, copy/cut/paste/duplicate/select all, Delete
- CapCut: Standard.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: The menu plus the renderer map, with menu edit commands routed to focused text fields (`runMenuCommand`).
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘Z in a focused text field undoes the typing, not the timeline.

### KB-009 Set In / Out (I / O) and clear range
- Completion: **FULL** in batch 1: I/O marks
- CapCut: I / O.
- Sources: [DEFKEY], https://capcutguide.com/capcut-keyboard-shortcuts.md
- Status: MISSING
- CreatorLand: None (only export dialog fields).
- Approach: See TL-035. Commands `markIn`, `markOut`, `clearRange` (⌥X is CapCut's deselect, so use ⌥⇧X or Esc twice).
- Deps: TL-035 | Complexity: S | Priority: P1
- Acceptance: I then O sets the range shown on the ruler.

### KB-010 Split all tracks (⌘⇧B)
- Completion: **FULL** in batch 2: ⌘⇧B
- CapCut: ⌘⇧B.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: No command (see TL-010).
- Approach: Register `splitAll` and bind ⌘⇧B.
- Deps: TL-010 | Complexity: S | Priority: P2
- Acceptance: See TL-010.

### KB-011 Duplicate (⌘D)
- CapCut: Duplicate is in the menu, and CapCut has no default ⌘D on some builds.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: ⌘D.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: e2e.

### KB-012 Freeze frame key collides with CapCut fullscreen (⌘⇧F)
- Completion: **FULL** in batch 2: ⌘⇧F stays freeze frame (menu); fullscreen preview on ⌘⌥F (documented)
- CapCut: ⌘⇧F is full-screen preview.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: ⌘⇧F is Freeze frame (menu-reserved in `MENU_RESERVED`). Fullscreen preview has no shortcut (button only, `PreviewPanel.tsx:340`).
- Approach: Add a `toggleFullscreenPreview` command. In a "CapCut" preset bind it to ⌘⇧F and move Freeze to ⇧R or ⌥F. The default map could keep ⌘⇧F for Freeze but add ⌃⌘F (macOS standard) for fullscreen. Esc exits.
- Deps: KB-003 | Complexity: S | Priority: P2
- Acceptance: ⌃⌘F toggles the preview stage fullscreen, and Esc exits.

### KB-013 Select / blade tool keys (A / B)
- Completion: **FULL** in batch 2: A / B
- CapCut: A / B.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: No tools (TL-006).
- Approach: Commands `toolSelect`, `toolBlade`.
- Deps: TL-006 | Complexity: S | Priority: P2
- Acceptance: B changes the cursor to a blade, and A restores it.

### KB-014 Delete left / right (Q / W)
- Completion: **FULL** in batch 1: Q/W
- CapCut: Q / W.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None.
- Approach: See TL-008.
- Deps: TL-008 | Complexity: S | Priority: P0
- Acceptance: See TL-008.

### KB-015 Shortcuts ignored while typing
- CapCut: Standard.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `isEditableTarget` and `GLOBAL_COMMANDS` (save/export still fire). e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Space in a text field types a space.

### KB-016 Shortcut hints in tooltips and context menus
- CapCut: Menus show their key combos.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `IconButton shortcut` and context-menu `shortcut: sc(...)` follow the live map.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: After rebinding, the tooltip shows the new combo.

### KB-017 Group / Ungroup (⌘G / ⌘⇧G)
- Completion: **FULL** in batch 2: ⌘G / ⌘⇧G
- CapCut: ⌘G / ⌘⇧G.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Context menu only (TL-018).
- Approach: Add `group`/`ungroup` commands (ops exist) and bind ⌘G / ⌘⇧G.
- Deps: TL-018 | Complexity: S | Priority: P2
- Acceptance: Selecting 2 clips and pressing ⌘G groups them.

### KB-018 Copy / paste attributes (⌘⌥C / ⌘⌥V)
- Completion: **FULL** in batch 1: ⌘⌥C / ⌘⌥V
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: No feature (TL-022).
- Approach: See TL-022.
- Deps: TL-022 | Complexity: S | Priority: P1
- Acceptance: ⌘⌥V with 2 clips selected pastes the attributes to both.

### KB-019 Toggle clip enabled (V)
- Completion: **FULL** in batch 2: V enable/disable
- CapCut: V.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Menu and Properties only.
- Approach: Add a `toggleEnabled` command calling `setClipsEnabled(p, sel, !allEnabled)`.
- Deps: TL-020 | Complexity: S | Priority: P2
- Acceptance: V greys out the selected clip, and pressing V again restores it.

### KB-020 Select left / right of the playhead ([ / ])
- Completion: **FULL** in batch 2: [ ]
- CapCut: [ / ].
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None.
- Approach: See TL-007.
- Deps: TL-007 | Complexity: S | Priority: P2
- Acceptance: See TL-007.

### KB-021 Deselect (⌥X) / select by clip (⇧X)
- Completion: **PARTIAL** in batch 3: Cmd+Shift+A deselects; Opt+X kept for Clear In/Out
- CapCut: ⌥X clears the selection, and ⇧X selects by clip.
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: Esc deselects.
- Approach: Add ⌥X as a second default for `deselect`. ⇧X can be skipped (its semantics are unclear).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⌥X clears the selection.

### KB-022 Compound clip keys (⌥G / ⌥⇧G)
- Completion: **FULL** in batch 2: ⌥G / ⌥⇧G
- CapCut: As listed.
- Sources: [DEFKEY], [TOURBOX]
- Status: ARCH
- CreatorLand: No feature.
- Approach: See TL-019.
- Deps: TL-019 | Complexity: S (after TL-019) | Priority: P1
- Acceptance: ⌥G compounds the selected clips.

### KB-023 Extract / restore audio (⌘⇧S)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: ⌘⇧S.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Button in AudioProperties only. ⌘⇧S is Save As in the native menu (`menu.ts`), which is the macOS convention, so keep it.
- Approach: Add a `toggleSeparateAudio` command, default ⌥⌘S (CapCut preset: ⌘⇧S with Save As moved to ⌥⌘⇧S).
- Deps: TL-026, KB-003 | Complexity: S | Priority: P2
- Acceptance: The shortcut separates audio for the selected video, and pressing it again restores it.

### KB-024 Clip volume ±0.1 dB (⌘. / ⌘,)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: ⌘. / ⌘,.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None. ⌘, is Settings on macOS (reserved).
- Approach: Add `volumeUp/Down` commands adjusting `audio.volumeDb` by ±0.1 dB (⇧ for ±1 dB) with a merge key. Defaults ⌥⌘. / ⌥⌘,.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Pressing 10 times raises the selected clip volume by 1.0 dB, as one undo step.

### KB-025 Speed panel (⌘R) and curve speed (⇧B)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: These jump to the Speed section or the Curve tab of the selected clip.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: Speed is in `features/motion/SpeedSection.tsx` inside the Properties scroll.
- Approach: A `focusSection(id)` event scrolls Properties to the section and opens it. Commands `showSpeed`, `showCurveSpeed`.
- Deps: UI-014 | Complexity: S | Priority: P3
- Acceptance: ⌘R with a video selected scrolls the Speed section into view.

### KB-026 Main track magnet (P), Linkage (~), Preview axis (S)
- Completion: **FULL** in batch 2: magnet P, linkage `, skimming S
- CapCut: Single-key toggles.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: None (features missing: TL-002, TL-004, TL-005).
- Approach: Add commands with toolbar toggles next to ripple and snapping.
- Deps: TL-002, TL-004, TL-005 | Complexity: S | Priority: P1
- Acceptance: P toggles the magnet button state and shows a toast.

### KB-027 Snapping (N), zoom (⌘= / ⌘-), fit (⇧Z)
- CapCut: As listed. Fit also has ⌘⇧=.
- Sources: [DEFKEY], [EDITLOGIC]
- Status: FULL
- CreatorLand: Present. ⌘⇧= is not a second binding for fit (trivial).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: tl-e2e.

### KB-028 Wheel modifiers (⌘-wheel zoom, ⌥-wheel horizontal scroll)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: ⌘-wheel and ctrl-wheel zoom work. ⌥-wheel does not.
- Approach: See TL-031.
- Deps: TL-031 | Complexity: S | Priority: P3
- Acceptance: See TL-031.

### KB-029 Add marker (M), marker in new colour (⌥M)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: As listed.
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: M works. ⌥M does not exist (colour is changed via the menu).
- Approach: Add an `addMarkerNextColor` command cycling through the marker palette.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⌥M adds a marker whose colour differs from the previous one.

### KB-030 Next / previous marker (⇧M / ⌥⇧M)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: As listed.
- Sources: [DEFKEY]
- Status: PARTIAL
- CreatorLand: ⇧↓ / ⇧↑ do this.
- Approach: Add ⇧M / ⌥⇧M as second defaults (no conflicts).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⇧M jumps to the next marker.

### KB-031 Keyframe keys (⌥K panel, add keyframe at playhead, previous/next keyframe)
- Completion: **FULL** in batch 2: ⌥K, ⌥[ ⌥]
- CapCut: ⌥K shows or hides the keyframe panel. ⇧-click on the panel adds a key.
- Sources: [DEFKEY], [KFHELP]
- Status: PARTIAL
- CreatorLand: ◇ per property, keyframe list, graph editor and timeline diamonds (FULL as features). No shortcut to add or remove a keyframe for the last-touched property at the playhead, no previous/next keyframe keys, and no panel toggle.
- Approach: Add commands `toggleKeyframe` (uses the last focused `AnimatedField` path group, via `toggleKeyframes`) and `prevKeyframe/nextKeyframe` (keyframe times of the selected clip). Bind ⌥K and ⌥[ / ⌥].
- Deps: - | Complexity: S | Priority: P2
- Acceptance: After editing Scale, ⌥K at a new time adds a scale keyframe there.

### KB-032 Fullscreen preview (shortcut) and Esc exit
- Completion: **FULL** in batch 2: fullscreen preview ⌘⌥F, Esc
- CapCut: ⌘⇧F / Esc.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Button, and Esc exits.
- Approach: See KB-012.
- Deps: KB-012 | Complexity: S | Priority: P2
- Acceptance: See KB-012.

### KB-033 Preview zoom / fit keys (⌥⇧+ / ⌥⇧- / ⌥⇧Z)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: The canvas zoom select exists (`previewSettings.ts` zoom 'fit', 0.25-2). There are no keys and no pinch or wheel zoom on the canvas.
- Approach: Commands cycle the `PreviewZoom` values. Add ⌘-wheel zoom on the stage.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: ⌥⇧+ moves the preview zoom from Fit to the next step.

### KB-034 Rulers and guides on the preview (⌘⌥R / ⌘;)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Show rulers along the player edges. Drag guides from the rulers. ⌘; toggles guides.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: Safe areas, rule-of-thirds grid and smart snapping guides (`CanvasOverlay.tsx`). No rulers or user guides.
- Approach: Add rulers in `CanvasOverlay` (project pixel units). Guides are stored in the project (`settings.guides`), dragged from the rulers, and added to `snapMove` targets.
- Deps: - | Complexity: M | Priority: P3
- Acceptance: A guide dragged to x=540 attracts layer edges while moving.

### KB-035 Bypass canvas snapping while dragging
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Hold ⌘.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Hold ⌥ (`CanvasOverlay`), consistent with timeline snapping.
- Approach: Also accept ⌘ while dragging (optional).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Holding ⌘ while dragging disables the centre snap.

### KB-036 Caption editing keys (Return splits a caption, ⌘Return inserts a line break)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: In the caption or text editor, Return splits the caption at the cursor into two timed cues. ⌘Return adds a newline.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: The subtitle cue list edits text (`features/text`). Return does not split a cue.
- Approach: In the cue editor `onKeyDown`, Return splits the cue at a time proportional to the caret position (or the word time if word timings exist, via `core/text/subtitles.ts`). ⌘Return inserts `\n`.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Pressing Return in the middle of "hello world" makes 2 cues whose times are contiguous.

### KB-037 Project and file keys (⌘S, ⌘E, ⌘N, ⌘O, ⌘I, ⌘Q, ⌘⇧S Save As, ⌘⇧H home)
- CapCut: As listed.
- Sources: [EDITLOGIC]
- Status: FULL
- CreatorLand: `menu.ts`.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: ⌘N creates a new project.

### KB-038 Tab cycles panels / keyboard focus between panels
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Tab cycles the media-area panels.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: Panels are not focus regions, and the timeline clips are not focusable.
- Approach: Add `F6`/Tab-style region cycling (library, preview, properties, timeline) with landmarks. See PR-021.
- Deps: PR-021 | Complexity: S | Priority: P3
- Acceptance: Pressing F6 moves the focus ring through 4 panels.

### KB-039 Native Mac menu bar coverage
- Completion: **FULL** in batch 3: stream 3A
- CapCut: The Mac app menu bar mirrors editing commands (Edit, Clip, Timeline/View, Playback, Window, Help > Shortcut).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `src/main/menu.ts` has App (Settings…), File, Edit (Undo..Select All, Split, Freeze), View (fullscreen only) and Window. Missing: Clip menu (enable, group, separate audio, speed, ripple delete, insert), Timeline/View items (snapping, ripple, zoom, zoom to fit, markers), Playback menu (play, frame step, go to), and a Help menu (shortcuts, docs). Menu accelerators are not regenerated after the user rebinds.
- Approach: Generate the menu from `commandLabels` plus the current `ShortcutMap` (send the map to main over IPC and rebuild the menu on change). Add checkbox items for the toggles.
- Deps: KB-001 | Complexity: M | Priority: P2
- Acceptance: The View menu shows "Snapping ✓ N". Rebinding snapping to ⇧N updates the menu accelerator.

### KB-040 Clip right-click menu
- Completion: **FULL** in batch 1: clip context menu registry
- CapCut: Clip menu items, roughly: Copy, Cut, Paste, Delete, Split, Copy/Paste attributes, Separate audio, Speed, Reverse, Freeze, Replace clip, Create compound clip / Undo compound clip / Pre-process, Group/Ungroup, Link/Unlink, Show/Hide (enable) clip, Rename, Locate in media, Sync video and audio.
- Sources: [TOURBOX], [FILMORA-TL]
- Status: PARTIAL
- CreatorLand: `TimelinePanel.tsx:465` has Split, Freeze (video), Insert at playhead, Replace clip…, Duplicate, Copy, Cut, Enable/Disable, Group/Ungroup, Delete, Ripple delete. Missing items follow as KB-041..KB-047.
- Approach: Extend the menu array (existing ops in most cases).
- Deps: KB-041..KB-047 | Complexity: S | Priority: P1
- Acceptance: Right-clicking a video shows every listed item that applies to its type.

### KB-041 Clip menu: Paste / Paste attributes
- Completion: **FULL** in batch 1: paste + paste attributes in clip menu
- CapCut: Present.
- Sources: [EDITLOGIC]
- Status: MISSING
- CreatorLand: Copy and Cut are there, but Paste is not.
- Approach: Add `Paste` (runCommand('paste')) and "Paste attributes…" (TL-022).
- Deps: TL-022 | Complexity: S | Priority: P1
- Acceptance: The clip menu Paste inserts the clipboard at the playhead.

### KB-042 Clip menu: Separate / restore audio
- Completion: **FULL** in batch 1: separate/restore audio in clip menu
- CapCut: "Extract audio".
- Sources: [FILMORA-TL]
- Status: MISSING
- CreatorLand: Only in AudioProperties.
- Approach: Add a menu item calling `separateAudio`/`restoreAudio`.
- Deps: TL-026 | Complexity: S | Priority: P1
- Acceptance: The menu item creates the linked audio clip.

### KB-043 Clip menu: Speed / Reverse / Mirror / Rotate / Crop
- Completion: **FULL** in batch 4: Crop submenu in clip menu
- CapCut: Quick actions.
- Sources: [FILMORA-TL]
- Status: MISSING
- CreatorLand: Properties only.
- Approach: Add a "Reverse" item plus a submenu "Speed" (0.5×, 1×, 2×, Custom…) calling `setClipSpeed`.
- Deps: TL-024 | Complexity: S | Priority: P2
- Acceptance: The menu item Reverse marks the clip with the Reverse badge.

### KB-044 Clip menu: Link / Unlink audio
- Completion: **FULL** in batch 2: link/unlink audio ⌘L
- CapCut: Present when audio is separated.
- Sources: [DEFKEY]
- Status: MISSING
- CreatorLand: No link UI.
- Approach: Set or clear `linkedClipId` (TL-004).
- Deps: TL-004 | Complexity: S | Priority: P2
- Acceptance: Unlink lets the audio move independently.

### KB-045 Clip menu: Locate in media library / Show in Finder
- Completion: **FULL** in batch 1: show in media library
- CapCut: Jumps to the source in the media panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Show in Finder exists only on media cards.
- Approach: Items "Show in media" (switch to the media tab, open its folder, scroll to and select the card) and "Show in Finder" (`api.media.reveal`).
- Deps: - | Complexity: S | Priority: P2
- Acceptance: The menu item selects and highlights the media card.

### KB-046 Clip menu: Rename
- Completion: **FULL** in batch 1: rename
- CapCut: Present.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None (TL-044).
- Approach: See TL-044.
- Deps: TL-044 | Complexity: S | Priority: P2
- Acceptance: See TL-044.

### KB-047 Clip menu: Compound clip / Pre-process
- Completion: **FULL** in batch 3: stream 3F render cache
- CapCut: Present.
- Sources: [TOURBOX]
- Status: ARCH
- CreatorLand: No feature.
- Approach: See TL-019.
- Deps: TL-019 | Complexity: S | Priority: P1
- Acceptance: See TL-019.

### KB-048 Track header right-click menu
- CapCut: Hide/lock/mute toggles. CapCut track menus are minimal.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TrackHeader.tsx` (rename, move, add above/below, select all clips, delete). Richer than CapCut. Lock/hide/mute could also go in the menu.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: "Add track below" inserts a track of the same kind.

### KB-049 Empty timeline / ruler right-click menu
- Completion: **FULL** in batch 1: empty timeline / ruler menus
- CapCut: Right-clicking empty timeline space offers Paste (at that point), Add marker and similar.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The App root suppresses the default menu (`App.tsx:92`). There is no handler for empty lanes or the ruler.
- Approach: In `onLanesPointerDown`/`onContextMenu` for empty lanes, offer: Paste here (pasteClips at the clicked time), Close gap (TL-014), Add marker here, Add text here, Select all after this point, Zoom to fit. For the ruler: Add marker, Set In/Out (TL-035).
- Deps: TL-014, TL-035 | Complexity: S | Priority: P2
- Acceptance: Right-clicking an empty lane at 4 s and choosing Paste here pastes the clip at 4 s on that track.

### KB-050 Media library card right-click menu
- CapCut: Add to timeline, Show in folder/Finder, Rename, Delete, plus proxy actions.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `MediaBrowser.tsx:75` (add at playhead, preview and info, rename, move to folder, proxy create/remove/cancel, relink/replace file, Show in Finder, remove) plus a folder menu.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: Show in Finder reveals the file.

### KB-051 Preview canvas right-click menu
- Completion: **FULL** in batch 1: preview canvas menu
- CapCut: Right-clicking a selected layer in the player offers layer actions (copy, paste, delete, arrange order, reset).
- Sources: general knowledge (unconfirmed exact items)
- Status: MISSING
- CreatorLand: No context menu on the canvas (the default menu is suppressed app-wide).
- Approach: In `CanvasOverlay`, on contextmenu hit-test the layer, select it, and show: Copy/Cut/Paste/Delete, Bring forward / Send backward (move the clip to the track above or below via `moveClips` trackDelta), Fit / Fill / Reset transform, Crop, Align submenu.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Right-clicking a title on the canvas and choosing "Bring forward" moves it above the overlay above it.

### KB-052 Marker and keyframe right-click menus
- CapCut: Marker edit/delete. Keyframe easing.
- Sources: [KFHELP]
- Status: FULL
- CreatorLand: The marker menu (rename, colour, delete) and the keyframe menu (interpolation, delete) in `ClipKeyframes.tsx`.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: Choosing Hold on a keyframe makes the value step.

### KB-053 Library item (effect / filter / transition / text / sticker) right-click: Favorite, Apply to all, Apply
- Completion: **FULL** in batch 2: library item right-click menu
- CapCut: Asset cards have a star (favorite) and, for filters and transitions, "Apply to all".
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only text templates and edit templates have context menus (`TextLibrary.tsx:121`, `TemplatesTab.tsx:137`).
- Approach: In `LibraryGrid` add a menu with Add to favorites (UI-009), Apply to selected clips, and Apply to all (transitions: TL-042; filters: every clip on the main track).
- Deps: UI-009, TL-042 | Complexity: S | Priority: P2
- Acceptance: "Apply to all" on a filter sets the filter on every main-track clip, in one undo step.

### KB-054 Context menu keyboard navigation
- Completion: **FULL** in batch 2: keyboard navigation in context menus
- CapCut: Native menus support arrow keys and Return.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `ui/ContextMenu.tsx` has `role=menu`/`menuitem` and Esc closes it. There is no ↑/↓/Return navigation and no focus on open.
- Approach: Add a roving tabindex and key handling, and focus the first item on open.
- Deps: PR-021 | Complexity: S | Priority: P2
- Acceptance: Opening the menu then pressing ↓↓ and Return runs the third item.

## User interface and user experience

### UI-001 Editor workspace: library / player / properties / timeline, dark theme
- CapCut: A four-zone dark workspace. The media and asset tabs sit on the left, the player in the centre, details/properties on the right, and the timeline at the bottom.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `app/App.tsx` grid layout, `styles/global.css` dark tokens. Screenshot review.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: All four panels are visible on a 1440×900 window with no overlap.

### UI-002 Resizable panels, persisted
- CapCut: Panel dividers can be dragged.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ui/Resizer.tsx` (mouse plus keyboard), `state/ui.ts` `creatorland.layout.v1`. e2e.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: The library width survives a restart.

### UI-003 Hide/show panels and layout presets
- Completion: **FULL** in batch 2: hide/show panels + reset layout (⌘1/2/3)
- CapCut: Panels can be collapsed (for example hiding the details panel to enlarge the player). Menu > Layout offers presets and "Reset layout".
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Panels can be resized down to a minimum (220/240 px) but cannot be collapsed. There is no reset and no presets.
- Approach: Add `collapsed: {left,right}` to `Layout`, toggle buttons in the panel headers, View menu items ("Show Library ⌘1", "Show Properties ⌘2"), and "Reset layout" restoring `DEFAULT_LAYOUT`. Presets: Default, Big player, Big timeline.
- Deps: KB-039 | Complexity: S | Priority: P2
- Acceptance: Collapsing the properties panel widens the preview, and Reset layout restores 320/320/300.

### UI-004 Top bar: project name (rename), undo/redo with labels, save state, export
- CapCut: The title bar shows the project name (click to rename), autosave status and an Export button.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `features/toolbar/Toolbar.tsx`: rename on double-click, a dirty dot, undo/redo with action labels, Save, Settings, Export.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: The undo tooltip shows "Undo Move clips" after a drag.

### UI-005 Home screen (project list, new with aspect presets, search, covers, card actions)
- Completion: **FULL** in batch 2: home search/sort + aspect presets
- CapCut: The home page has a Create project button, a draft grid with thumbnails, duration and size, search, multi-select delete, and a list/grid toggle.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `features/home/HomeScreen.tsx`: aspect presets, Projects/Templates tabs, search, covers, menu (open, rename, duplicate, package, Show in Finder, Trash), recovery banner. Missing: sort options, grid/list toggle, multi-select batch delete, and duration/size shown on cards.
- Approach: Add a sort dropdown (modified, name, size) and a list view to the project listing (`main/ipc/project.ts` already returns stats, so add duration/size if absent). Add shift/cmd multi-select with a batch Trash.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Selecting 3 cards and choosing Move to Trash removes all 3 after one confirmation.

### UI-006 Left asset tabs (media, audio, text, stickers, effects, transitions, filters, templates, AI)
- CapCut: Media / Audio / Text / Stickers / Effects / Transitions / Captions / Filters / Adjustment / Templates / AI tabs.
- Sources: [FILMORA-TL]
- Status: FULL
- CreatorLand: `features/library/LibraryPanel.tsx`. Captions live in the AI and text tabs. Adjustment is a timeline button.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: e2e drives every tab.

### UI-007 Search inside asset tabs
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Each asset tab has a search box.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Media, stickers, effects, filters and sounds have search (`LibraryGrid.tsx`, `MediaBrowser.tsx`). Transitions and text templates do not.
- Approach: Reuse the `LibraryGrid` search input in `TransitionsTab` and `TextLibrary`.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Typing "zoom" in Transitions shows only zoom transitions.

### UI-008 Drag assets (effects, filters, transitions, text, stickers) onto the timeline or a clip
- Completion: **PARTIAL** in batch 1: effects/filters/stickers/text/transitions drag onto the timeline; shapes still click-only
- CapCut: Any asset card can be dragged onto a clip (effect/filter applies to that clip), onto a cut (transition), or onto a track/time (text/sticker/effect as its own timeline item). The + button adds at the playhead.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Media and sounds are draggable (`MediaBrowser.tsx:113`, `SoundsTab.tsx:157`). Effects, filters, transitions, text and stickers are click-to-apply only (apply to the selection or the playhead, `features/effects/apply.ts`). `LibraryGrid` sets `draggable={false}`.
- Approach: Add `ASSET_DRAG_TYPE` with `{kind, id}`. In `TimelinePanel.onDrop`, hit-test the clip under the drop point (effect/filter applies to that clip), the nearest cut within N px (transition via `setTransition`), or empty space (text/sticker/adjustment clip at the drop time). Highlight the target during dragover.
- Deps: TL-041 | Complexity: M | Priority: P1
- Acceptance: Dragging "Dissolve" onto the cut between clips A and B creates a transition between exactly A and B, even if the playhead is elsewhere.

### UI-009 Favorites for assets
- Completion: **FULL** in batch 2: favourites
- CapCut: Star effects, filters, transitions, text styles and stickers. A Favorites category shows them.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Store favourite ids per asset kind in the app data (main-process JSON, like templates). Add a star on hover in `LibraryGrid` and a "Favorites" chip in `CategoryChips`.
- Deps: KB-053 | Complexity: S | Priority: P2
- Acceptance: A starred filter appears under Favorites after a restart.

### UI-010 Live hover preview of assets in the player
- CapCut: Hovering an effect or filter previews it on the selected clip in the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `features/effects/hoverPreview.ts`, `livepreview.e2e.cjs`.
- Deps: - | Complexity: - | Priority: P1
- Acceptance: The player pixels change on hover and are restored on leave, with no undo step added.

### UI-011 Transition hover preview in the player
- CapCut: Hovering a transition plays it across the current cut in the player.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The animated preview plays on the card only (CHECKLIST §9-11).
- Approach: Extend `hoverPreview` with a transition override (a temporary `transitions` entry at the nearest cut) and loop the player over the cut window while hovering.
- Deps: - | Complexity: M | Priority: P3
- Acceptance: Hovering Spin loops the cut region in the player with spin applied, and the project is unchanged after leaving.

### UI-012 Properties panel organised in tabs (Video: Basic / Remove BG / Mask / Adjust / Animation / Speed / Audio)
- Completion: **FULL** in batch 2: properties tabs per clip type
- CapCut: The right panel has top-level tabs per clip type with sub-tabs, so a section can be found without scrolling.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `features/properties/PropertiesPanel.tsx` stacks every section in one long scroll (Visual, Style, Adjust, Color, Animation, Motion, Effects, Audio…). There are no tabs and no section collapse memory.
- Approach: Add a tab bar (Video / Audio / Speed / Animation / Adjust / Effects / AI) mapping to existing section components. Remember the last tab per clip type. This also gives KB-025 its focus targets.
- Deps: - | Complexity: M | Priority: P1
- Acceptance: Selecting a video clip shows tabs. Choosing Audio shows only the audio sections, and the choice persists when another video is selected.

### UI-013 Reset buttons per property group
- Completion: **FULL** in batch 2: reset per property group
- CapCut: Every section header has a reset icon.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Reset exists for transform (`VisualStyleSections.tsx:125`), colour and curves (`ColorSection.tsx`). Adjust, mask, audio, text style and effects have no section reset.
- Approach: Add a generic `SectionHeader` with `onReset` that restores the factory defaults (`core/model/factories.ts`) for that group's paths.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Reset on Adjust sets every slider back to 0, in one undo step.

### UI-014 Scrubbable numeric fields and sliders with direct entry
- CapCut: Sliders with a numeric box. Drag to scrub.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ui/NumberField.tsx` (drag-to-scrub label, one undo step per scrub).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: One scrub is one undo step.

### UI-015 Tooltips with shortcuts, toasts with undo label
- CapCut: Tooltips and transient notifications.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ui/Tooltip.tsx`, `ui/Toasts.tsx` (aria-live). Toasts have no "Undo" action button.
- Deps: - | Complexity: - | Priority: P2
- Acceptance: Hovering Split shows "Split ⌘B".

### UI-016 Toast "Undo" action for destructive operations
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Some operations show a notice with an action.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Toasts are text only.
- Approach: Add an optional `action {label, run}` to `Toast` and use it for delete, ripple delete, remove media and delete track.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Deleting a track shows a toast with Undo, and clicking it restores the track.

### UI-017 Player controls (timecode, play, step, ratio, quality, zoom, fullscreen)
- CapCut: The player shows current/total time, ratio, a quality menu ("Performance / Full quality"), fullscreen and zoom.
- Sources: [PERF]
- Status: FULL
- CreatorLand: `features/preview/PreviewPanel.tsx` (ratio, quality 1/½/¼, canvas zoom, safe areas, grid, snapping, follow player, transport, fullscreen). Quality and zoom are untested.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Switching to 9:16 changes the canvas aspect.

### UI-018 Click timecode to type a time (jump to time)
- Completion: **FULL** in batch 2: click a timecode to type a time (⌘J)
- CapCut: Clicking the player timecode lets you type a time and jump there.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The timecode is display-only (`timeline__time`, preview time). Clip Start and Duration in Properties are read-only text.
- Approach: Make the timecode an input that parses `HH:MM:SS:FF` or seconds (add `parseTimecode` in `core/model/time.ts`) and calls `setPlayhead(snapToFrame)`. Reuse it to make clip Start and Duration editable in Properties (moveClip / trimClipEnd).
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Typing 00:00:05:12 moves the playhead to 5 s plus 12 frames. Typing a clip duration of 3 s trims the clip end.

### UI-019 Loop playback / play range
- Completion: **FULL** in batch 4: loop toggle Cmd+Shift+L
- CapCut: The player has a loop toggle. With an In/Out range set, playback loops within it.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Playback stops at the end of the project.
- Approach: Add a `loop` flag in preview settings. In the playback clock, at range end (or project end) seek back to range start (or 0) and keep playing.
- Deps: TL-035 | Complexity: S | Priority: P2
- Acceptance: With loop on and range 2-4 s, after 5 s of playback the playhead is between 2 and 4 s.

### UI-020 Player safe zones for platforms (TikTok/Reels/Shorts UI overlays)
- Completion: **FULL** in batch 2: vertical-video safe zones overlay
- CapCut: Player overlay option showing where TikTok or YouTube Shorts UI elements cover the frame.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Generic title/action safe areas plus a thirds grid (`CanvasOverlay.tsx`). No platform-specific overlays.
- Approach: Add overlay presets (TikTok, Reels, Shorts) drawn as translucent masks in `CanvasOverlay`, selectable in the safe-area toggle.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Choosing TikTok shows a right-side button column and a bottom caption zone on 9:16.

### UI-021 Background job feedback (conversion, proxies, AI, export)
- CapCut: Progress shown inline.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Media job badges, the AI job queue and the export queue with ETA (CHECKLIST §3, §14, §18).
- Deps: - | Complexity: - | Priority: P1
- Acceptance: A proxy job shows a percentage that reaches 100.

### UI-022 Export finished notification and Dock progress
- Completion: **PARTIAL** in batch 2: same as EX-023
- CapCut: A notification or dialog when the export finishes.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Export history in the app. No `BrowserWindow.setProgressBar`, no Dock badge and no macOS notification.
- Approach: In `main/export` job progress, call `win.setProgressBar(fraction)`. On completion, show `new Notification({title:'Export finished'})` (local, offline), plus `app.dock.bounce('informational')`.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: During export the Dock icon shows a progress bar, and on completion a macOS notification appears.

### UI-023 Window state restore
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Reopens at the last window size and position.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `main/index.ts:29` always opens at 1600×980.
- Approach: Save `getBounds()` and the maximized state to the state dir on close, and restore them (clamped to the visible displays).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: Resize, quit and relaunch: the window keeps its size.

### UI-024 First-run onboarding / feature tips / Help menu
- Completion: **FULL** in batch 3: stream 3A
- CapCut: New-feature tooltips, a beginner guide and links to the help center.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No onboarding and no Help menu. Inline hints exist in some tabs.
- Approach: Add a Help menu (Keyboard shortcuts, "Getting started" dialog with bundled offline docs). A one-time coach-mark overlay on first launch, stored in localStorage.
- Deps: KB-039 | Complexity: S | Priority: P3
- Acceptance: The first launch shows the getting-started dialog once. Help > Keyboard Shortcuts opens the editor.

### UI-025 Confirmation for destructive actions
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Confirms deleting drafts and similar actions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Trash and pack removal confirm. Delete track with clips, remove media in use and delete folder happen immediately (undoable).
- Approach: Because everything is undoable, prefer UI-016 (toast with Undo) over modal confirms. Confirm only for non-undoable file operations.
- Deps: UI-016 | Complexity: S | Priority: P3
- Acceptance: Deleting a track that holds clips shows a toast with an Undo action.

### UI-026 Canvas selection, handles, snapping guides
- CapCut: A bounding box with corner, edge and rotate handles, plus alignment guides.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `features/preview/CanvasOverlay.tsx`. e2e.
- Deps: - | Complexity: - | Priority: P0
- Acceptance: Dragging near the centre snaps the layer to the centre.

### UI-027 Media panel view options (thumbnail size, list view, "used" badge)
- Completion: **FULL** in batch 2: media list/size views
- CapCut: Media cards show an "Added" check when the media is used on the timeline. Grid and list views are available.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Grid with posters, duration, sort and filter. Usage appears only in the preview/info dialog. No in-use badge, no list view and no size slider.
- Approach: Compute the set of used media ids from `project.clips` and add a badge to `media-card`. Add a list view toggle.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: After a media file is added to the timeline its card shows the used badge, and removing the clip removes the badge.

### UI-028 Empty-state hints and inline guidance
- CapCut: Placeholder prompts ("Drag media here").
- Sources: general knowledge
- Status: FULL
- CreatorLand: Hints in the transitions tab, library and properties ("Select a clip…").
- Deps: - | Complexity: - | Priority: P3
- Acceptance: An empty project shows the drop prompt.

### UI-029 Multi-selection properties (edit several clips at once)
- Completion: **FULL** in batch 1: same as VE-035
- CapCut: With several clips selected, some properties (volume, speed, filter) can be applied to all of them.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: With several clips selected, the panel shows "N clips selected" with limited content (`PropertiesPanel.tsx:254`). Library apply actions use the selection.
- Approach: Show the shared sections (Volume, Opacity, Speed, Filter intensity) that write to every selected clip in one `apply`.
- Deps: - | Complexity: M | Priority: P2
- Acceptance: With 3 clips selected, setting volume to -6 dB changes all 3, and one undo reverts all.

## Accessibility and application preferences/settings

### PR-001 Settings window with categories
- Completion: **FULL** in batch 1: Settings window with 7 pages, every setting applies (e2e appshell)
- CapCut: Menu > Settings (gear) has tabs General, Performance, Project/Cache, and Shortcuts (Help > Shortcut).
- Sources: [PERF]
- Status: PARTIAL
- CreatorLand: The Settings button and ⌘, open only the shortcuts dialog (`commands.ts` `settings` case, comment "more join it later"). The toolbar label says "Settings: keyboard shortcuts". Other prefs are scattered: autosave on the Home screen, proxies in the Library, preview prefs in the Preview, freeze length in Properties.
- Approach: Add `features/settings/SettingsDialog.tsx` with sidebar tabs (General, Editing, Playback & Performance, Storage, Accessibility, Shortcuts = the existing dialog body). Back it with a `usePrefs` zustand store persisted through main (JSON in `stateDir`) so main-side prefs (paths, cache) work.
- Deps: PR-002..PR-020 | Complexity: M | Priority: P1
- Acceptance: ⌘, opens Settings on General, and Shortcuts is one of its tabs.

### PR-002 Project (draft) location
- Completion: **FULL** in batch 2: projects folder
- CapCut: Settings > General > Draft location lets you choose where projects are stored.
- Sources: https://editlogic.io/where-are-capcut-drafts-stored-windows/
- Status: MISSING
- CreatorLand: Fixed at `~/Movies/CreatorLand/Projects` (`main/services/appPaths.ts:36`). It can be overridden only through the env var `CREATORLAND_HOME`.
- Approach: Store `projectsRoot` in main prefs. A folder picker in Settings updates it and `IPC.projectFolders`. Offer "Move existing projects" (copy plus verify). Keep the `inside()` path guard working for the new root.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: After choosing /Volumes/X/CL, new projects save there and appear on the Home screen.

### PR-003 Cache size and clear cache
- Completion: **FULL** in batch 1: cache sizes + clear per category
- CapCut: Settings > Project shows the cache size with a delete button. Projects and media are untouched.
- Sources: [PERF]
- Status: MISSING
- CreatorLand: `cacheDir()` (userData/Cache) holds thumbnails, waveforms, PCM, proxies, mattes and analysis. There is no UI to see or clear it.
- Approach: Add IPC `cache:stats` (du per subdir) and `cache:clear(subdirs)` that refuses while jobs run and skips proxies in use unless chosen. Show per-category sizes in Settings > Storage.
- Deps: PR-001 | Complexity: S | Priority: P1
- Acceptance: Clear thumbnails drops the reported size to ~0, and thumbnails regenerate when a project is opened.

### PR-004 Proxy settings (enable, resolution, auto-create on import)
- Completion: **FULL** in batch 1: Settings > Playback & proxies
- CapCut: Settings > Performance has a Proxy toggle with resolution (720p/540p). Proxies are created automatically for large media.
- Sources: [PERF]
- Status: PARTIAL
- CreatorLand: A global "use proxies" toggle (`state/ui.ts useProxies`) and per-media "Create proxy" (≤540p). No resolution choice and no auto-create above a threshold.
- Approach: Add prefs `proxyResolution` (540/720/1080) passed to the proxy job args, and `autoProxy: off|>1080p|>4K` triggered after import.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: With auto-proxy >4K, importing a 4K clip queues a proxy job automatically.

### PR-005 Hardware decoding / encoding toggles
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Settings > Performance has "Speed up hardware decoding" and "Speed up hardware encoding" checkboxes.
- Sources: [PERF]
- Status: PARTIAL
- CreatorLand: Encoding: the export dialog shows "Hardware encoding" and picks VideoToolbox after a test encode (`ExportDialog.tsx:160-235`). Decoding: always Chromium/WebCodecs with no switch.
- Approach: Add a global default "Prefer hardware encoding" used by the export dialog, and a "Hardware video decoding" pref that sets `hardwareAcceleration: 'prefer-software'` in WebCodecs configs and the Chromium switch `--disable-accelerated-video-decode` on relaunch.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: Turning hardware decoding off and relaunching still plays and exports correctly (software path).

### PR-006 Auto-save preference
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Drafts are saved automatically and continuously.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: An auto-save checkbox on the Home screen (`HomeScreen.tsx:161`). The interval is fixed at 30 s (`AUTOSAVE_FILE_MS`). Crash recovery exists.
- Approach: Move the toggle into Settings > General and add an interval choice (10 s/30 s/2 min). Keep the Home checkbox as a shortcut.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: With a 10 s interval, an edit is on disk within 12 s.

### PR-007 Default durations (image/photo, text, transition, freeze)
- Completion: **FULL** in batch 1: Settings > Editing default durations
- CapCut: Settings let you set the default length of photos, and of freeze frames and transitions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Constants: `DEFAULT_IMAGE_DURATION` and `DEFAULT_TEXT_DURATION` of 5 s (`core/model/factories.ts:40`). Freeze length is remembered (`freezePref.ts`). The transition duration is a slider in the tab that is not persisted.
- Approach: Add `prefs.defaults {image, text, transition, freeze}`, passed into `placeMediaSequence`/`createImageClip`/`applyTransitionHere` (the factories already take a `duration` parameter).
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: With a 3 s image default, a dropped photo is 3 s long.

### PR-008 New project defaults (resolution/aspect, frame rate, "match first clip")
- Completion: **FULL** in batch 2: new project defaults incl. match first clip
- CapCut: Project settings default to adapting to the first added clip (ratio and frame rate), or a fixed preset.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Aspect presets at creation, per-project fps select, and a "Use 59.94 fps (footage)" button (`MatchFootageFps`). Nothing adapts automatically to the first clip, and there is no default fps pref.
- Approach: Add a pref `newProjectFps` (default 30 or "match first clip"). On the first media placement into an empty project, when "Original/auto" was chosen, set width, height and fps from the media.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: In a new "Auto" project, adding a 1080×1920 60 fps clip sets the project to 9:16 at 60 fps.

### PR-009 Interface language
- CapCut: 20+ UI languages, chosen in settings.
- Sources: [LANG]
- Status: MISSING
- CreatorLand: English strings are hard-coded in components. There is no i18n layer.
- Approach: Introduce a light message catalog (`t('id')`) and migrate strings incrementally (menus and toolbar first). Electron `app.getLocale()` sets the default. The offline constraint is fine.
- Deps: - | Complexity: L | Priority: P3
- Acceptance: Switching to French translates the menus, toolbar and context menus after a relaunch.

### PR-010 Appearance: theme / UI scale
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Dark UI only (no light theme in most builds). The UI scales with OS display settings.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Dark only (`color-scheme: dark`). No UI zoom or scale pref: Electron's zoom roles are absent from the View menu in packaged builds.
- Approach: Add an "Interface size" pref (90-125%) using `webContents.setZoomFactor`, plus View menu zoom in/out/reset. Layout must stay usable at 125% on 1440×900.
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: At 125% all panels render without clipped toolbars at the minimum window size.

### PR-011 Timeline preferences (follow playhead, default zoom, thumbnails/waveforms on clips)
- Completion: **FULL** in batch 3: stream 3B
- CapCut: The timeline has toggles for waveforms and thumbnail display, the snapping default and the preview axis.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Snapping and ripple toggles exist but are not persisted across sessions (editor store state). Thumbnails and waveforms are always on, and auto-scroll is always on.
- Approach: Persist `snapping`/`rippleMode`/`mainMagnet`/`linkage`/`skim` in prefs. Add toggles "Show thumbnails", "Show waveforms" and "Auto-scroll while playing".
- Deps: PR-001, TL-002, TL-004, TL-005 | Complexity: S | Priority: P2
- Acceptance: Turning snapping off, restarting and reopening a project keeps snapping off.

### PR-012 Playback/navigation preferences (shift-step size, playback start behaviour)
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Fixed. Varies by build.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed 1 s shift-step. Play at the end restarts from 0.
- Approach: Prefs `shiftStep` (frames or seconds) and "After stop: return to start position" (a common NLE pref).
- Deps: KB-005 | Complexity: S | Priority: P3
- Acceptance: With the 5-frame setting, ⇧→ moves 5 frames.

### PR-013 Export defaults (location, format preset)
- Completion: **FULL** in batch 1: Settings > Export defaults
- CapCut: The export dialog remembers the last location and settings.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The save dialog defaults to `~/Movies` (`main/ipc/export.ts:52`). "Match source" fps is remembered. Other settings are not persisted as a default preset across projects (to verify in the export audit).
- Approach: Persist the last export settings and folder in prefs, and offer "Set as default".
- Deps: PR-001 | Complexity: S | Priority: P2
- Acceptance: After exporting to /tmp/out as HEVC, the next export dialog opens with HEVC and /tmp/out.

### PR-014 Reset all preferences
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Not prominent (reinstalling resets).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Prefs are spread over localStorage keys (`creatorland.layout.v1`, `shortcuts.v1`, `preview.v1`, `useProxies`, `autosave`).
- Approach: Add a "Reset all settings" button that clears these keys and the main-process prefs.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: After a reset, the layout, shortcuts and preview prefs return to their defaults.

### PR-015 Privacy / offline guarantees surfaced in settings
- CapCut: Account, cloud space and sign-in settings (cloud features are not applicable here).
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: The app is fully offline with no account (CHECKLIST §1). Cloud drafts, team spaces and account settings are intentionally absent. Optional: an "AI models" storage section already exists in the AI tab.
- Approach: n/a (show an "Offline, no telemetry" note in Settings > General).
- Deps: - | Complexity: S | Priority: P3
- Acceptance: n/a

### PR-016 Keyboard operability of the timeline (focusable clips, move/trim with keys)
- Completion: **FULL** in batch 2: keyboard-operable timeline
- CapCut: Limited, mouse-centric.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Clips are `div`s without `tabIndex` or ARIA roles (`ClipView.tsx`). Selection is mouse-only apart from select all and the track menu.
- Approach: Give clips `role="button"`, `tabIndex` (roving within a track), `aria-label` (name, start, duration) and `aria-selected`. Arrow keys move focus to the previous or next clip on the track, ⌥↑/↓ change track, and Space/Return selects. Combine with TL-048 nudge.
- Deps: TL-048 | Complexity: M | Priority: P2
- Acceptance: Using only the keyboard, a user can focus the third clip, select it and delete it.

### PR-017 Visible focus indicators
- Completion: **FULL** in batch 1: :focus-visible rings
- CapCut: Not documented.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Inputs, selects and textareas have a focus ring (`styles/global.css:78`). Buttons and icon buttons reset `outline: none` (`styles/app.css:57`, `global.css:75`) without a `:focus-visible` replacement. No `focus-visible` rules exist anywhere.
- Approach: Add `:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px }` for buttons, cards, tabs and menu items.
- Deps: - | Complexity: S | Priority: P2
- Acceptance: Tabbing through the toolbar shows a ring on each button.

### PR-018 Screen reader labels and live regions
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Minimal.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: IconButtons carry `aria-label` (`ui/IconButton.tsx`). Panels are labelled sections. Toasts are `aria-live=polite`. Dialogs use `role=dialog`. Gaps: clips, timeline ruler and player canvas have no accessible names. The playhead timecode is not announced, and asset cards are canvas-only thumbnails (they have names).
- Approach: Add `aria-label`s on clips and markers. Make the ruler a `role=slider` with `aria-valuetext` timecode. Add an `aria-live` announcement on command toasts (already present).
- Deps: PR-016 | Complexity: S | Priority: P3
- Acceptance: VoiceOver reads "Video clip Beach.mp4, starts 0:05, 3 seconds" when a clip is focused.

### PR-019 Reduced motion
- Completion: **FULL** in batch 3: stream 3B
- CapCut: n/a.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Animated hover thumbnails and transition cards play continuously. No `prefers-reduced-motion` handling.
- Approach: Respect `prefers-reduced-motion` (and add a pref): pause card animations unless hovered or clicked, and disable UI transitions.
- Deps: - | Complexity: S | Priority: P3
- Acceptance: With macOS "Reduce motion" on, effect cards do not animate until clicked.

### PR-020 Contrast and colour-independent cues
- Completion: **FULL** in batch 4: accent labels >= 4.5:1
- CapCut: Dark UI with low-contrast secondary text.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The token `--text-3: #5d6170` on a near-black background is below WCAG AA for text. Track kinds and selection rely partly on colour. Marker colours are user-selectable.
- Approach: Raise `--text-2`/`--text-3` to meet 4.5:1 for text. Add a "High contrast" pref that strengthens borders and selection outlines. Keep the icon and shape cues already used (track icons, badges).
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: Every text token measures ≥4.5:1 against its panel background.

### PR-021 Panel landmarks and focus cycling
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Tab cycles panels.
- Sources: [EDITLOGIC]
- Status: PARTIAL
- CreatorLand: Panels are `<section aria-label>` (Preview, Properties, Timeline), but there is no shortcut to move focus between them.
- Approach: F6 / ⇧F6 cycle the focus to each panel's first focusable element (KB-038).
- Deps: KB-038 | Complexity: S | Priority: P3
- Acceptance: F6 moves focus Library → Preview → Properties → Timeline.

### PR-022 Caption display preferences for accessibility (default caption style)
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Caption templates and a default style can be applied to all captions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: "Style whole track" and 7 animated styles (CHECKLIST §10, §18). No saved default caption style used for new auto-captions.
- Approach: Add a pref `defaultCaptionStyle` (a saved text style id) applied by the auto-caption and SRT import paths.
- Deps: PR-001 | Complexity: S | Priority: P3
- Acceptance: With a default style "Bold yellow", newly generated captions use it.

## Video editing and manipulation

### VE-001 Split at playhead
- CapCut: Split button / Ctrl+B (Cmd+B) cuts the selected clip (or the main-track clip under the playhead if nothing is selected) at the playhead; separated audio is cut too.
- Sources: https://www.capcut.com/resource/how-to-do-slow-motion-on-capcut ; general knowledge
- Status: FULL
- CreatorLand: `splitClip`/`splitAt` in src/core/timeline/operations.ts (keyframes, bezier curves and speed ramps are cut exactly: `retimeCurvedClip`, `bezierPiece`); command `split` in src/renderer/src/app/commands.ts; timeline toolbar Scissors, clip right-click; unit + e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: ⌘B at mid-clip produces two clips whose concatenated frames equal the original.

### VE-002 Delete left / delete right of playhead (trim to playhead)
- Completion: **FULL** in batch 1: Q/W
- CapCut: "Delete left" (Q) and "Delete right" (W) split at the playhead and remove the part before/after it in one step (ripple on main track).
- Sources: general knowledge (CapCut desktop shortcut list)
- Status: MISSING
- CreatorLand: No command; only split + delete/ripple delete (commands.ts has no trim-to-playhead).
- Approach: New commands `trimLeft`/`trimRight` that call `trimClipStart`/`trimClipEnd` with the playhead time and `{ ripple: rippleMode || mainTrack }`; add to commandLabels so they're rebindable; add to clip context menu.
- Deps: TL ripple mode | Complexity: S | Priority: P1
- Acceptance: Q with the playhead inside a selected clip leaves the clip starting at the playhead (ripple: shifted to old start); one undo step.

### VE-003 Split all tracks at playhead
- CapCut: With nothing selected, split applies to the main track; with multiple clips selected, all are split. Desktop has no explicit "split all" but box-select + split covers it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `splitAt(p, t, ids?)` splits every unlocked clip under t when ids omitted; selection respected.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Selecting 3 clips on 3 tracks and pressing ⌘B splits all three.

### VE-004 Freeze frame
- CapCut: Freeze button on the toolbar inserts a 3 s still of the frame under the playhead and splits the clip around it; freeze length adjustable by trimming.
- Sources: https://www.capcut.com/resource/how-to-do-slow-motion-on-capcut ; general knowledge
- Status: FULL
- CreatorLand: src/core/timeline/freezeFrame.ts; ❄ button, Edit > Freeze Frame ⌘⇧F, context menu; Length field in Properties (SpeedSection.tsx "Freeze frame"); tests/core/freezeFrame.test.ts, tests/e2e/freeze.e2e.cjs.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: Already covered by freeze.e2e (held frame identical in export).

### VE-005 Reverse video clip
- Completion: **FULL** in batch 1: reverse video in UI; smooth playback via cached reversed proxy; exact export
- CapCut: "Reverse" button on the toolbar/right-click; renders a reversed copy (progress dialog) and plays it smoothly; audio reversed too.
- Sources: general knowledge; https://filmora.wondershare.com/video-editing-tool/capcut-video-controller.html
- Status: PARTIAL
- CreatorLand: Model + resolver support `clip.reverse` (src/core/composition/resolve.ts `sourceTimeAt`, audio plan reverses PCM). But the only UI toggle is in AudioProperties.tsx and is shown for `clip.type === 'audio'` only, so a video clip cannot be reversed from the UI. Live preview of reversed video is seek-driven (`canPlay: false` in core/playback/videoSync.ts), i.e. choppy at normal speed; export takes the slow path (directPlan fails "clip speed or reverse").
- Approach: (1) Add a "Reverse" command (toolbar + context menu + shortcut) that toggles `reverse` on video clips (and their linked separated audio). (2) For smooth playback, generate a reversed intermediate with FFmpeg (`reverse` filter on GOP-sized chunks, all-intra H.264/ProRes proxy) through the existing media job queue (main/media proxy/convert jobs) and point preview + direct export at it via a `reversedPath` on MediaAsset (like `proxyPath`).
- Deps: proxy jobs (§3), directPlan | Complexity: M | Priority: P1
- Acceptance: Right-click > Reverse on a frame-numbered clip shows descending frame numbers in export; live playback stays ≥25 fps on a 1080p clip.

### VE-006 Constant speed (0.1x–100x) with duration display
- Completion: **FULL** in batch 1: speed 0.1–100x + duration field (silent above 10x)
- CapCut: Speed > Normal: slider 0.1x–100x, shows resulting duration, "Change pitch" toggle; also lets you type a new duration.
- Sources: https://www.capcut.com/resource/how-to-speed-up-a-video ; https://vocalremover.easeus.com/ai-article/how-to-speed-up-a-video-on-capcut.html
- Status: PARTIAL
- CreatorLand: `setClipSpeed` (operations.ts), SpeedSection.tsx NumberField limited to 0.1–10×; keep-pitch + pitch semitones present. No duration field; the max is 10×.
- Approach: Raise the field max to 100 (check audioPlan/WSOLA and decoder at 100× — likely needs frame-skipping decode or force seek-mode above ~16×); add a "Duration" NumberField that sets speed = sourceSpan / newDuration.
- Deps: core/playback/videoSync, audioPlan | Complexity: S | Priority: P1
- Acceptance: Setting 50× on a 100 s clip gives a 2 s clip that previews and exports; typing duration 4 s sets the matching speed.

### VE-007 Speed curve presets + custom curve
- CapCut: Speed > Curve: Custom, Montage, Hero, Bullet, Jump cut, Flash in, Flash out; editable beat points; duration shown.
- Sources: https://www.capcut.com/features/how-to-speed-ramp-a-video-capcut-workflow ; https://filmora.wondershare.com/video-editing/capcut-speed-ramp.html
- Status: FULL
- CreatorLand: src/core/speed/speedCurve.ts (8 presets: hero, montage, bullet, flash-in/out, ramp-up/down, pulse), SpeedSection CurveEditor with draggable points; split/trim keep the ramp.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: covered by existing unit/e2e.

### VE-008 Smooth slow-mo (optical flow)
- Completion: **FULL** in batch 2: optical-flow slow-mo (FFmpeg minterpolate, cached)
- CapCut: "Smooth slow-mo" toggle (Optical flow / frame blending) on speeds below 1x, rendered in background.
- Sources: https://www.capcut.com/resource/how-to-do-slow-motion-on-capcut
- Status: PARTIAL
- CreatorLand: Frame blending only: `VideoClip.slowMo = 'blend'`, src/core/composition/temporal.ts, SmoothMotionSection.tsx; e2e smoothmotion. No optical-flow interpolation, so ghosting at strong slow-mo.
- Approach: EXTERNAL-backed render: run RIFE (ONNX, MIT, ~10–20 MB; runs on onnxruntime-node already bundled) in the AI worker to pre-render interpolated frames into a cached intermediate file per clip span, consumed like a proxy (`slowMo: 'flow'`). Keep blend as fallback.
- Deps: AI worker (src/main/ai), media cache | Complexity: L | Priority: P1
- Acceptance: At 0.25× a moving ball shows one sharp ball per frame (no double image) in export; cancel leaves no file.

### VE-009 Motion blur from speed/movement
- CapCut: Effects/"Motion blur" adds shutter blur; speed-ramped clips can get blur.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `VisualProps.motionBlur` (temporal.ts, render/temporalDraw.ts), tested in smoothmotion.e2e.
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### VE-010 Crop (free) with keyframes
- CapCut: Crop button opens a crop dialog (free mode), drag handles; crop values keyframable.
- Sources: https://www.capcut.com/resource/how-to-crop-video-in-capcut-pc
- Status: FULL
- CreatorLand: On-canvas crop mode (CanvasOverlay `useCropMode`, double-click layer), numeric L/T/R/B keyframable fields + Reset crop in VisualStyleSections.tsx; e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-011 Crop ratio presets
- Completion: **FULL** in batch 2: crop ratio presets
- CapCut: Crop dialog offers Free, 16:9, 9:16, 1:1, 4:3, 3:4, 4:5, 2:1, 2.35:1 etc. and constrains handles to the ratio.
- Sources: https://www.capcut.com/resource/how-to-crop-video-in-capcut-pc
- Status: MISSING
- CreatorLand: Crop mode is free only (no ratio lock in core/composition/canvasEdit.ts cropDrag).
- Approach: Add a ratio dropdown in the Crop section; `cropDrag` gets an optional target aspect (in source pixels, accounting for media w/h) and adjusts the opposite edge; "apply ratio" centres a max-size crop.
- Deps: canvasEdit.ts | Complexity: S | Priority: P2
- Acceptance: Choosing 1:1 on a 1920×1080 clip sets crop left/right to 21.875% each; dragging a corner keeps 1:1.

### VE-012 Crop rotate / straighten
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Crop dialog has a rotation slider (straighten horizon) that auto-zooms to avoid empty corners.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Rotation exists in Transform but rotating shows canvas corners; no auto-fill.
- Approach: "Straighten" slider = rotation + computed minimum scale so the rotated box covers the original frame (closed-form cover scale = |cosθ|+|sinθ|·max(a,1/a)); store as transform values, keyframable.
- Deps: VE-013 | Complexity: S | Priority: P3
- Acceptance: Straighten 5° on a full-frame clip shows no background pixels in any corner.

### VE-013 Rotate (field, canvas handle)
- CapCut: Rotation field in Basic > Transform, rotate handle on the preview, keyframable.
- Sources: general knowledge
- Status: FULL
- CreatorLand: AnimatedField `visual.transform.rotation` (PropertiesPanel.tsx), rotate handle with Shift 15° snap (CanvasOverlay); e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-014 Rotate 90° quick button
- Completion: **FULL** in batch 2: rotate 90°
- CapCut: Mobile "Rotate" and desktop player toolbar/shortcut rotate by 90° steps.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only free rotation field/handle.
- Approach: Add "Rotate 90° CW/CCW" IconButtons next to Flip in VisualSection (setAnimatable rotation ±90, normalised); optionally swap fit when the source becomes portrait.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Clicking twice on a landscape clip yields rotation 180 and one undo step per click.

### VE-015 Mirror / flip horizontal and vertical
- CapCut: Mirror (flip horizontal) and flip vertical buttons.
- Sources: general knowledge
- Status: FULL
- CreatorLand: flipH/flipV IconButtons in PropertiesPanel.tsx; resolver/compositor handle flips (crop mode compensates).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### VE-016 Position / scale with uniform scale lock
- CapCut: Scale slider (uniform scale toggle), X/Y position fields, drag on canvas, all keyframable.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: X/Y/W/H AnimatedFields with aspect lock, canvas drag/resize with guides; e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-017 Align / position presets on canvas
- CapCut: Position alignment buttons (left/centre/right/top/middle/bottom) in Transform.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Align row in VisualStyleSections.tsx (`align`), uses resolved bounds; e2e covers Align left (others untested).
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered; add e2e for the other 5 buttons.

### VE-018 Reset transform / reset all properties
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Reset icon per section (Transform, Adjust, etc.) and "Reset" for the whole panel.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Reset transform + Reset crop buttons; no per-section reset for Style/Chroma/Mask, no "reset all".
- Approach: Generic `resetSection(clip, paths)` that deletes keyframes and restores factory defaults from `factories.ts`; reset icon in each prop-section title.
- Deps: — | Complexity: S | Priority: P3
- Acceptance: Reset on Style section restores corners 0, border/shadow off in one undo step.

### VE-019 Fit / Fill / Stretch
- CapCut: Canvas scale modes "Fit", "Fill", plus manual scale.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `visual.fit` (fit/fill/stretch/none) select in PropertiesPanel.tsx; resolver unit tests.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-020 Project aspect ratio presets
- Completion: **FULL** in batch 1: aspect presets incl. Original, 3:4, 2:1, 2.35:1, 1.85:1
- CapCut: Ratio menu under the player: Original, 16:9, 9:16, 1:1, 4:3, 3:4, 5.8", 2:1, 2.35:1, 1.85:1 (desktop also 4:5 / custom on web).
- Sources: https://www.alphr.com/capcut-how-to-change-aspect-ratio/ ; https://www.tourboxtech.com/en/news/how-to-change-aspect-ratio-capcut.html
- Status: PARTIAL
- CreatorLand: PreviewPanel.tsx ASPECTS = 16:9, 9:16, 1:1, 4:5, 4:3, 21:9 (factories.ts ASPECT_PRESETS). Missing Original, 3:4, 2:1, 2.35:1, 1.85:1.
- Approach: Extend `AspectPreset` + ASPECT_PRESETS (no schema bump needed: string union addition, keep validate in sync); "Original" = size of the first main-track media (rounded to even), computed on select.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: Choosing Original with a 1080×1350 first clip sets 1080×1350; 2.35:1 gives 2538×1080 (even).

### VE-021 Custom canvas resolution
- Completion: **FULL** in batch 1: custom canvas size
- CapCut: Project settings allow custom width/height (and resolution such as 720p/1080p/4K for the canvas).
- Sources: https://www.capcut.com/resource/how-to-change-canvas-size
- Status: PARTIAL
- CreatorLand: Model has `aspectPreset: 'custom'` and width/height, but no UI to enter them (ProjectProperties shows resolution read-only; select hides 'custom' unless already set). Export can choose custom output size separately.
- Approach: Width/Height NumberFields in ProjectProperties (even numbers, 16–8192) that set `aspectPreset: 'custom'`; base resolution selector (720/1080/1440/2160) scaling presets.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Entering 1200×628 updates the preview canvas and default export size; layouts keep normalized positions.

### VE-022 Canvas background: color
- Completion: **FULL** in batch 1: per-clip colour background (pixel-tested preview + export)
- CapCut: Canvas > Color: palette of swatches + custom picker, per clip, "Apply to all".
- Sources: https://www.capcut.com/resource/how-to-change-background-color ; https://www.capcut.com/tools/change-video-background
- Status: PARTIAL
- CreatorLand: Project-level only: `settings.background {type:'color'}` with a colour input (PropertiesPanel.tsx ProjectProperties). Per-clip `visual.backgroundColor` exists but fills only the layer box, not the canvas. No swatches.
- Approach: Add optional `clip.canvasBackground` on main-track media clips (resolved in resolve.ts as `frame.background` when that clip is the bottom-most layer, falling back to project setting); swatch row + "Apply to all" writing project default; keep project-level as default.
- Deps: VE-023, VE-024 | Complexity: M | Priority: P2
- Acceptance: Two main-track clips with different canvas colours show their own colour in letterboxed areas, in preview and export.

### VE-023 Canvas background: blur
- Completion: **FULL** in batch 1: per-clip blur background
- CapCut: Canvas > Blur with 4 strength presets, per clip, "Apply to all".
- Sources: https://recapio.com/digest/how-to-blur-the-background-of-a-video-that-doesn-t-fit-the-canvas-in-capcut-for-windows-pc-or-mac-by ; https://www.capcut.com/resource/how-to-blur-background-in-capcut
- Status: PARTIAL
- CreatorLand: Project-level `{type:'blur', amount}` slider; compositor.ts draws a blurred fill of the bottom-most media layer. Not per clip; not pixel-tested (CHECKLIST §5–6 🟡).
- Approach: Same per-clip override as VE-022; add an e2e pixel check (letterbox area non-black and smooth).
- Deps: VE-022 | Complexity: S | Priority: P1
- Acceptance: 16:9 clip in a 9:16 project shows blurred content top/bottom in export; differs between two clips.

### VE-024 Canvas background: image / pattern
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Canvas > Style: built-in pattern images or upload your own image as background.
- Sources: https://photography.tutsplus.com/tutorials/how-to-create-custom-backgrounds-in-capcut--cms-108866
- Status: MISSING
- CreatorLand: CanvasBackground union has only color|blur.
- Approach: Add `{type:'image', mediaId, fit:'fill'}` (and a few bundled CC0/generated gradient patterns); compositor draws it fill-scaled before layers; media usage tracking so relink/package include it.
- Deps: VE-022 | Complexity: M | Priority: P3
- Acceptance: Picking an imported PNG as background shows it behind a letterboxed clip in export; packaging copies it.

### VE-025 Picture-in-picture / overlay tracks
- CapCut: Add media as overlay (drag above main track or "Add to overlay"), position/scale over the main clip.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Unlimited video tracks, top track composited on top; drop on preview adds at playhead (dropseek e2e); transforms.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-026 Move clip between main track and overlay ("Switch to main track")
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Right-click overlay > "Switch to main track" / drag main clip up to overlay.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Drag across tracks and ripple insert onto Main (insert.e2e). No explicit context-menu command.
- Approach: Context-menu item calling the existing ripple-insert op for overlay→main and `moveClips` to a new top track for main→overlay.
- Deps: TL ripple insert | Complexity: S | Priority: P3
- Acceptance: Right-click overlay clip > Move to main track inserts it at its start time and pushes later clips.

### VE-027 Replace clip
- CapCut: Right-click > Replace clip; keeps length, effects, keyframes.
- Sources: general knowledge
- Status: FULL
- CreatorLand: src/core/timeline/replaceMedia.ts, ReplaceClipDialog.tsx; unit + e2e.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### VE-028 Stabilize
- CapCut: Video > Basic > Stabilize with levels (Recommended, Minimal crop, Most stable).
- Sources: https://www.capcut.com/resource/capcut-stabilizer
- Status: FULL
- CreatorLand: src/core/stabilize/*, main/analysis/stabilize.ts worker, StabilizeSection.tsx; rolling-shutter fix; e2e stabilize/rollingshutter. Not checked on real wobbly footage.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered; pending real-footage check.

### VE-029 Reduce image noise (video denoise)
- Completion: **FULL** in batch 2: reduce noise Low/Medium/High
- CapCut: Video > Basic "Reduce image noise" toggle / strength.
- Sources: https://www.capcut.com/tools/denoise-video-with-ai ; https://www.capcut.com/resource/ai-video-denoiser
- Status: MISSING
- CreatorLand: Audio denoise only; no video denoise.
- Approach: Pre-render cached denoised intermediate via FFmpeg `hqdn3d` (fast) or `nlmeans` (quality) through the media job queue, consumed like a proxy (`clip.denoise {strength}` → derived path keyed by span+strength). A live preview approximation could use a small temporal GLSL pass, but parity is easier with the intermediate.
- Deps: proxy/convert jobs, directPlan | Complexity: M | Priority: P2
- Acceptance: Grain PSNR vs clean reference improves ≥3 dB on a synthetic noisy clip; preview = export.

### VE-030 Remove flicker
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Video > Basic "Remove flickers" (deflicker for lights/timelapse).
- Sources: https://capcut.com/tools/remove-video-flicker
- Status: MISSING
- CreatorLand: none.
- Approach: Analysis pass (per-frame mean luma, like stabilize analysis) stored on clip; resolver applies a per-frame exposure gain via adjustments (keeps GPU/CPU parity, no intermediate); or FFmpeg `deflicker` intermediate.
- Deps: stabilize-style analysis cache | Complexity: M | Priority: P3
- Acceptance: A synthetic clip with ±10% luma flicker has <2% frame-to-frame mean variation after the fix.

### VE-031 Enhance image quality / video upscale
- Completion: **FULL** in batch 4: Real-ESRGAN video upscale
- CapCut: "Enhance image quality" / AI upscaler (HD, UHD) for low-res video.
- Sources: https://www.capcut.com/resource/ai-video-enhancer-free ; https://www.capcut.com/resource/increase-video-quality-free
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Optional download Real-ESRGAN x2/x4 (BSD-3) or realesr-general-x4v3 ONNX run in the AI worker to produce a cached upscaled intermediate; local models exist and run on CPU/CoreML (slow, show ETA).
- Deps: AI worker, model downloads | Complexity: L | Priority: P3
- Acceptance: 480p clip upscaled to 1080p media with visible sharper edges; job cancellable.

### VE-032 Auto reframe
- CapCut: Auto reframe to a new ratio, tracking the subject; adjustable tracking speed.
- Sources: https://www.capcut.com/tl-ph/resource/how-to-make-a-horizontal-video-vertical
- Status: PARTIAL
- CreatorLand: src/core/ai/reframe.ts + AI tab "Auto reframe" (aspect + smoothing), follow-cam player tracking; person tracking via MODNet untested.
- Approach: Validate on real footage; add face/saliency fallback.
- Deps: AI | Complexity: M | Priority: P2
- Acceptance: On a real interview clip the face stays inside the 9:16 window ≥95% of frames.

### VE-033 Scene detection / split scenes
- Completion: **FULL** in batch 1: same as AI-021 scene split
- CapCut: Right-click media "Scene split"/"Split scene" detects cuts in a long video and splits it.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none (no scene/cut detection in src/main/analysis).
- Approach: FFmpeg `select='gt(scene,0.3)'`/`scdet` in main analysis worker → cut times stored on MediaAsset; "Split at scenes" calls `splitAt` for each mapped time (via `sourceTimeAt` inverse).
- Deps: analysis worker | Complexity: S | Priority: P2
- Acceptance: A file concatenated from 3 shots is split into exactly 3 clips at the cut frames.

### VE-034 Copy / paste attributes
- Completion: **FULL** in batch 1: copy/paste attributes
- CapCut: Right-click > Copy attributes, then Paste attributes (choose which: adjustments, filters, effects, animation, transform, speed…) to other clips.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Clip copy/paste copies whole clips; no attribute paste; multi-select shows "Multi-clip editing arrives with the timeline phase".
- Approach: `copyAttributes(clip, groups)` into editor clipboard; `pasteAttributes(p, ids, groups)` writes `visual.*`/`audio.*` subtrees + matching keyframes (rescaled to target duration for in/out presets); checkbox dialog.
- Deps: TL selection | Complexity: M | Priority: P1
- Acceptance: Paste "Adjust + Filter" from clip A to 5 selected clips sets identical values in one undo step; transform untouched.

### VE-035 Apply to all / multi-clip property editing
- Completion: **FULL** in batch 1: multi-clip property editing, mixed values shown as —
- CapCut: "Apply to all" for canvas backgrounds, duration of photos, filters/adjust; editing with multiple selection.
- Sources: https://www.capcut.com/tools/change-video-background ; general knowledge
- Status: MISSING
- CreatorLand: PropertiesPanel shows only a note for multi-selection.
- Approach: Show shared sections for multi-selection; edits fan out via apply() over all ids (same mergeKey); "Apply to all" buttons reuse VE-034 paste.
- Deps: VE-034 | Complexity: M | Priority: P1
- Acceptance: Selecting 3 clips and setting opacity 50% changes all three in one undo step.

### VE-036 Opacity per clip
- CapCut: Basic > Blend > Opacity slider, keyframable.
- Sources: https://resources.oreateai.com/resources/how-to-edit-blend-modes-in-capcut-pc-for-cinematic-video-overlays
- Status: FULL
- CreatorLand: AnimatedField `visual.opacity`; e2e pixel-tested keyframes.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### VE-037 Blur part of the frame (mosaic/face blur)
- CapCut: Effects "Blur"/"Mosaic" applied with mask, or "Face mosaic" auto.
- Sources: https://www.capcut.com/resource/how-to-blur-videos-in-capcut
- Status: FULL
- CreatorLand: Blur region (src/core/timeline/blurRegion.ts, BlurRegionOverlay.tsx), follows motion track; e2e. No automatic face detection (see MK-022).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### VE-038 Split screen / layout presets
- Completion: **FULL** in batch 2: split-screen layouts
- CapCut: Layout/"Split screen" templates or manual masks to place 2–4 clips in a grid.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: MISSING
- CreatorLand: Possible manually (transform + crop + mask), no one-click layouts.
- Approach: Layout presets (2 side-by-side, 2 stacked, 3, 2×2) in Templates tab that set fill + crop/scale/position of N selected clips on separate tracks, with gap/border options.
- Deps: VE-034 | Complexity: M | Priority: P2
- Acceptance: Selecting 4 clips + "2×2" places each in a quadrant with no overlap and no letterbox.

### VE-039 Detach / extract still frame
- CapCut: "Export still frame" / snapshot from the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG/JPG frame export at playhead (CHECKLIST §14, e2e).
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### VE-040 Video animations In/Out/Combo on clips
- Completion: **FULL** in batch 1: 7 new in/out presets + 6 combos
- CapCut: Animation tab for video clips (In, Out, Combo) with duration.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: animationIn/Out/Loop presets (AnimationSection.tsx; fade, slide×4, zoom in/out, Ken Burns, loops); procedural presets not individually pixel-tested; no "Combo" category and far fewer presets than CapCut's ~100.
- Approach: Owned by the animation category; noted here for completeness.
- Deps: animation category | Complexity: M | Priority: P1
- Acceptance: see animation audit.

### VE-041 Clip duration field for videos/photos
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Duration shown; photos have a duration you can type; video duration via speed.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Duration read-only in ClipProperties; changed only by trimming; freeze-frame has a Length field.
- Approach: Editable Duration NumberField: images/text/shapes → `trimClipEnd(ripple per mode)`; video → VE-006 speed-by-duration.
- Deps: VE-006 | Complexity: S | Priority: P2
- Acceptance: Typing 2.5 s on a photo clip makes it exactly 2.5 s and ripples in ripple mode.

### VE-042 Track-matte style "Overlay as" / layer ordering commands
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Right-click overlay: "Bring forward/Send backward" equivalent by moving tracks; layer level shown.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Track reorder (Move up/down menu, grip drag); no per-clip "bring to front".
- Approach: Context command that moves a clip to the nearest track above/below free at its span (create track if needed) via `moveClips(trackDelta)`.
- Deps: — | Complexity: S | Priority: P3
- Acceptance: Bring to front on a clip under a title moves it above the title track.

### VE-043 Image/video quality preview proxies per clip
- CapCut: Proxy toggle, preview quality.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Proxies + use-proxies toggle, preview quality select (preview category owns details).
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### VE-044 Retime handles: "Speed by drag" (Alt-drag edge to change speed)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: Not in CapCut desktop by default (Premiere's rate stretch); CapCut mobile lets you pinch speed only via panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none.
- Approach: Modifier-drag of a clip edge calls `setClipSpeed` so the new length fits.
- Deps: TL trim | Complexity: S | Priority: P3
- Acceptance: Alt-drag right edge from 10 s to 5 s sets speed 2×.

### VE-045 Body effects / AI video effects on subject
- Completion: **FULL** in batch 3: body effects
- CapCut: Body effects (outline, glow, shadow clone, afterimage) via auto cutout.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: AI tab body effects (outline, aura, spotlight, background blur, trail) on MODNet cutout; real model quality only checked on two clips.
- Approach: Owned by effects/AI categories.
- Deps: MK-012 | Complexity: M | Priority: P2
- Acceptance: see effects audit.

## Photo and image editing

### PH-001 Import photos (PNG/JPG/WebP/HEIC/BMP)
- CapCut: Import photos into media; added as 5 s (mobile 3 s) clips.
- Sources: general knowledge
- Status: FULL
- CreatorLand: src/shared/mediaFormats.ts (png, jpg, jpeg, webp, heic, heif, gif, bmp); HEIC via `sips` on mac (needs MAC-TEST); `createImageClip` 5 s default.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered (HEIC pending Mac check).

### PH-002 Default photo duration setting
- Completion: **FULL** in batch 1: Settings > Editing default photo duration
- CapCut: Settings > Edit > default duration for photos (and "Apply to all").
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Hard-coded `DEFAULT_IMAGE_DURATION = 5 s` in src/core/model/factories.ts; no settings UI (Settings currently only has shortcuts).
- Approach: App preference (persisted like shortcuts) passed into placement (`placeMediaSequence`) for images; "Apply to all photos" button using ripple trim.
- Deps: settings dialog | Complexity: S | Priority: P2
- Acceptance: Setting 3 s then importing 4 photos places 12 s of clips.

### PH-003 Animated GIF playback
- CapCut: GIFs import as animated clips/stickers.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: .gif accepted as `image`; compositor draws images as stills (no ImageDecoder/frames found in render/mediaSource.ts), so animation is very likely lost (needs verification).
- Approach: On import, transcode animated GIFs (ffprobe nb_frames > 1) to a VP9-alpha WebM via existing convert jobs and treat as video (looping, like animated stickers).
- Deps: media convert jobs | Complexity: S | Priority: P2
- Acceptance: A 10-frame GIF shows different frames at t=0 and t=0.5 s in export.

### PH-004 Photo crop / rotate / flip
- CapCut: Same crop, rotate, mirror tools as video.
- Sources: https://www.capcut.com/resource/image-ratio-changer
- Status: FULL
- CreatorLand: Shared with video (VE-010, VE-013, VE-015).
- Deps: VE-011 | Complexity: — | Priority: P0
- Acceptance: covered.

### PH-005 Photo adjust (exposure, contrast, saturation, temperature, highlights/shadows, sharpen, vignette)
- CapCut: Adjust panel for photos with the same sliders as video.
- Sources: https://www.capcut.com/resource/how-to-edit-photos
- Status: FULL
- CreatorLand: AdjustSection.tsx on image clips; only brightness pixel-tested; HSL/curves/wheels in ColorSection (color.e2e).
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered (more pixel tests advisable).

### PH-006 Auto adjust / one-click enhance
- Completion: **FULL** in batch 1: same as CO-012 auto adjust
- CapCut: "Auto adjust" (AI auto exposure/colour) toggle with intensity.
- Sources: https://www.capcut.com/resource/ai-enhance-image ; https://www.capcut.com/resource/ai-image-enhancer
- Status: MISSING
- CreatorLand: none.
- Approach: Analyse a downscaled frame (histogram: black/white points, grey-world white balance) in the renderer and write ordinary Adjust values (exposure, contrast, temperature, tint, highlights, shadows) with an intensity slider — no model needed.
- Deps: AdjustSection | Complexity: S | Priority: P2
- Acceptance: An under-exposed test image's mean luma moves into 0.4–0.6 and greys become neutral (|a|,|b| < 3 in Lab).

### PH-007 Filters on photos
- CapCut: Filter library applies to photos with intensity.
- Sources: general knowledge
- Status: FULL
- CreatorLand: 48 filters + .cube LUT import (FiltersTab.tsx).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-008 Ken Burns / photo motion
- CapCut: Animation "Zoom in/out", Ken Burns-style combos for photos.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Ken Burns loop preset and keyframe presets (core/animation/presets.ts), e2e pixels.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-009 Photo background removal
- Completion: **FULL** in batch 2: any-object photo cutout
- CapCut: Remove background (auto) on images, any subject.
- Sources: https://www.capcut.com/resource/how-to-remove-background-in-capcut
- Status: PARTIAL
- CreatorLand: AI tab Remove background → PNG via optional MODNet (people only); objects/products/animals not supported.
- Approach: Add a general salient-object model option (BiRefNet-lite / RMBG-1.4 (non-commercial licence: check) / u2net (Apache-2.0) / ISNet) in the same `cutout` job; choose model by "People / Any subject".
- Deps: MK-012 | Complexity: M | Priority: P1
- Acceptance: A product photo on a white table gets an alpha matte with IoU ≥ 0.9 vs hand mask.

### PH-010 Retouch (face smoothing, whiten, slim face, eyes)
- CapCut: Retouch panel: Smooth, Whiten, Teeth whitening, face shape/slim, eye enlarge, auto retouch, for photos and video.
- Sources: https://www.capcut.com/resource/old-photo-editor ; https://www.capcut.com/resource/magic-photo-editor
- Status: EXTERNAL
- CreatorLand: none.
- Approach: MediaPipe Face Landmarker (Apache-2.0, tflite/ONNX, small) in the AI worker → per-frame landmarks cached; skin smoothing = bilateral/guided filter masked by the face-skin polygon as a GLSL+CPU kernel; warps (slim/eyes) as mesh warp. Smoothing alone is S/M; shape warps are L.
- Deps: AI worker, effects kernels | Complexity: L | Priority: P2
- Acceptance: Smooth 50% lowers skin-region high-frequency energy ≥40% while eyes/edges change <5%.

### PH-011 Remove object / magic eraser (inpainting)
- Completion: **FULL** in batch 4: LaMa object removal on photos (Apache-2.0)
- CapCut: Brush over an unwanted object and AI fills it in (photos; video "remove object" on web).
- Sources: https://www.capcut.com/resource/smart-photo-editor ; https://www.capcut.com/tools/ai-photo-editing
- Status: EXTERNAL
- CreatorLand: none.
- Approach: LaMa (Apache-2.0) ONNX for photos (~200 MB optional download); brush mask UI reusing mask canvas overlay; output new PNG media. Video inpainting (ProPainter etc.) too heavy: INFEASIBLE locally for now.
- Deps: brush tool (MK-014), AI worker | Complexity: L | Priority: P3
- Acceptance: Erasing a small object on a textured background leaves no visible outline at 100% zoom.

### PH-012 AI expand (outpainting)
- CapCut: Expand image beyond borders to a new ratio with generated content.
- Sources: https://www.capcut.com/resource/expand-your-image
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Requires a diffusion inpainting model (SD-inpaint, multi-GB, slow on CPU); realistic only as optional heavy download with CoreML. Cheap fallback: blurred/mirrored edge extension (non-AI).
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: 1:1 photo expanded to 16:9 without hard seams.

### PH-013 Image upscaler / enhance
- Completion: **FULL** in batch 4: Real-ESRGAN upscale (BSD-3)
- CapCut: AI image upscaler 2x/4x, "Enhance quality".
- Sources: https://www.capcut.com/tools/ai-image-upscaler ; https://www.capcut.com/resource/ai-image-enhancer
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Real-ESRGAN ONNX (BSD-3) in AI worker → new PNG media; shared with VE-031.
- Deps: VE-031 | Complexity: M | Priority: P3
- Acceptance: 512 px image → 2048 px PNG; job cancellable.

### PH-014 Old photo restoration / colorize
- CapCut: Restore old photos (scratches, faces) and colorize B&W.
- Sources: https://www.capcut.com/tools/old-photo-restoration ; https://www.capcut.com/resource/old-photo-editor
- Status: EXTERNAL
- CreatorLand: none.
- Approach: DeOldify/DDColor ONNX for colorize, GFPGAN (Apache) for faces; optional downloads.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: Greyscale input yields an RGB output with mean chroma > threshold.

### PH-015 Photo style transfer / AI art styles
- CapCut: "AI styles"/image style (cartoon, anime, sketch).
- Sources: https://www.capcut.com/tools/online-ai-photo-editor
- Status: EXTERNAL
- CreatorLand: Stylize effects exist (halftone, posterize, edge detect) but no AI stylization.
- Approach: AnimeGANv2 ONNX (MIT) small; optional.
- Deps: AI worker | Complexity: M | Priority: P3
- Acceptance: Photo → cartoon PNG added as new media.

### PH-016 Text, stickers and shapes on photos
- CapCut: Add text, stickers, shapes over images.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Text/shape/sticker clips over any layer.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-017 Border, rounded corners, drop shadow on photo layers
- CapCut: Photo frames / stroke / shadow styles on overlay images.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Style section: corners, background fill, border, shadow (VisualStyleSections.tsx); rendering of shadows/borders not pixel-tested (CHECKLIST 🟡).
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Add an e2e pixel check for border + shadow (export = preview).

### PH-018 Frames / decorative photo frames
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Library of decorative frames (polaroid, film strip) for photos.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none (stickers could be used as frames manually).
- Approach: Bundle a few transparent frame stickers + "Frame" preset that scales the photo into the frame's window via mask/crop.
- Deps: stickers library | Complexity: S | Priority: P3
- Acceptance: Applying "Polaroid" to a photo shows the photo inside the frame aperture.

### PH-019 Export a frame / design as image (PNG/JPG)
- CapCut: Export still frame or image project as PNG/JPG with size options.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG/JPG frame export (playhead frame or sequence), resolution presets.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-020 Transparent PNG export
- Completion: **FULL** in batch 2: transparent PNG
- CapCut: Export image with transparent background (e.g. cutout result) as PNG.
- Sources: https://www.capcut.com/resource/how-to-remove-background-in-capcut
- Status: MISSING
- CreatorLand: Export renders the project background (compositor has a "leave canvas transparent" option used only for direct-export overlays); no user option for alpha PNG / ProRes 4444 / WebM alpha.
- Approach: Export option "Transparent background" → compositor skips background, PNG keeps alpha; extend to ProRes 4444 / VP9 alpha (export category).
- Deps: export | Complexity: S | Priority: P2
- Acceptance: Exported PNG of a cutout has alpha 0 in background pixels.

### PH-021 Cover / thumbnail designer
- Completion: **FULL** in batch 2: cover designer (frame/photo + text)
- CapCut: "Cover" button on the main track: pick a frame or import an image, add text templates, export cover with the video.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none (text templates and PNG export exist).
- Approach: Cover mode = temporary single-frame composition (chosen frame + text template) saved in project (`project.cover`), exported as JPG and optionally embedded as MP4 `attached_pic`.
- Deps: text templates, export | Complexity: M | Priority: P2
- Acceptance: Exported MP4 contains an attached cover image; Finder shows it.

### PH-022 Photo slideshow (multiple photos, auto transitions, beat sync)
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Select many photos → add to timeline with default duration; apply transition to all; match cut to beats.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Multi-import places back to back; beat cut (`cutToBeats`); transitions are per cut (no "apply to all").
- Approach: "Apply to all cuts" button in TransitionsTab using `setTransition` on every touching pair of the track.
- Deps: transitions | Complexity: S | Priority: P2
- Acceptance: 10 photos + "Apply dissolve to all" creates 9 transitions in one undo step.

### PH-023 Live Photo / image sequence import
- Completion: **FULL** in batch 3: stream 3C
- CapCut: iPhone Live Photos import as video; image sequences treated as video.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: HEIC still only; no sequence detection.
- Approach: Detect numbered image sequences on import and wrap via FFmpeg concat → intermediate video; Live Photo = paired .MOV import.
- Deps: media import | Complexity: M | Priority: P3
- Acceptance: Importing img_0001..0120.png creates one 4 s clip at 30 fps.

### PH-024 Image to video (AI motion)
- Completion: **FULL** in batch 4: 3D photo via Depth Anything V2 Small (Apache-2.0)
- CapCut: Animate a still into a video clip with AI.
- Sources: https://www.capcut.com/resource/capcut-ai
- Status: EXTERNAL
- CreatorLand: none.
- Approach: Requires video diffusion models (multi-GB, GPU); INFEASIBLE locally on most Macs today; Ken Burns + depth-parallax (Depth-Anything small ONNX) "3D photo" is a feasible alternative.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: Depth-parallax "3D zoom" on a photo shows foreground/background moving differently.

### PH-025 Photo transparency preserved on overlays
- CapCut: PNG overlays keep alpha.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG posters/thumbnails keep transparency; compositor draws alpha; body effects on transparent PNG e2e.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### PH-026 EXIF orientation honoured
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Photos appear upright according to EXIF.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Not verified: Chromium honours EXIF in `<img>`/createImageBitmap by default, but probe width/height from ffprobe and thumbnails may not (no orientation handling found in main/media).
- Approach: Read EXIF orientation in probe; swap reported w/h; pass `-autorotate`/transpose for thumbnails; add a test with a rotated JPG.
- Deps: media probe | Complexity: S | Priority: P2
- Acceptance: A portrait phone JPG with orientation 6 shows portrait in preview, thumbnail and export with correct fit.

## Masking and compositing

### MK-001 Blend modes (core set)
- CapCut: Basic > Blend: Normal, Darken, Screen, Overlay, Multiply, Lighten, Hard light, Soft light, Linear burn, Color burn, Color dodge, Exclusion/Difference, Add.
- Sources: https://resources.oreateai.com/resources/how-to-edit-blend-modes-in-capcut-pc-for-cinematic-video-overlays ; https://www.capcut.com/create/blend-modes-creative-video-photo-effects
- Status: FULL
- CreatorLand: 13 modes (types.ts BlendMode; BLEND_OPS in render/compositor.ts via canvas `globalCompositeOperation`); e2e pixel checks GPU=CPU.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-002 Extra blend modes (Linear burn, Subtract, Hue, Saturation, Color, Luminosity)
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Linear burn (and on some versions Subtract/Divide).
- Sources: https://www.capcut.com/create/blend-modes-creative-video-photo-effects
- Status: MISSING
- CreatorLand: Not in BlendMode union.
- Approach: Hue/Saturation/Color/Luminosity are native canvas composite ops (trivial additions to BLEND_OPS). Linear burn/Subtract/Divide need a two-input pass: draw the layer to a scratch canvas and blend with the backdrop in the GPU processor (reuse render/transitionBlender.ts two-input path) with CPU twin.
- Deps: compositor | Complexity: S (native ops) / M (shader ops) | Priority: P3
- Acceptance: Linear burn of 50% grey over 50% grey gives 0 (black) within 1/255, GPU = CPU.

### MK-003 Opacity + keyframed opacity
- CapCut: Opacity slider under blend mode, keyframable.
- Sources: https://resources.oreateai.com/resources/how-to-edit-blend-modes-in-capcut-pc-for-cinematic-video-overlays
- Status: FULL
- CreatorLand: `visual.opacity` AnimatedField; e2e.
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### MK-004 Overlay compositing order and transparent media
- CapCut: Upper overlay tracks draw on top; transparent PNG/WebM/MOV overlays keep alpha.
- Sources: general knowledge
- Status: FULL
- CreatorLand: resolver layer order (unit), VP9-alpha WebM encode/decode e2e, transparent sticker packs (WebM/MOV).
- Deps: — | Complexity: — | Priority: P0
- Acceptance: covered.

### MK-005 Chroma key (strength, edges/shadow, spill)
- CapCut: Remove BG > Chroma key: color picker, Strength (intensity), Shadow; edge feather.
- Sources: https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut ; https://www.capcut.com/help/chroma-key-feature
- Status: FULL
- CreatorLand: `ChromaKey {color, similarity, smoothness, spill}` with UI in VisualStyleSections.tsx (Key, Strength, Edges, Spill); rendering e2e pixel-checked GPU=CPU.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-006 Chroma key eyedropper on the preview
- Completion: **FULL** in batch 1: chroma-key eyedropper on the preview
- CapCut: Color picker: drag a picker over the preview and pick the backdrop colour (averaged sample).
- Sources: https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut
- Status: MISSING
- CreatorLand: Key colour is a native `<input type="color">` (no canvas picking; no EyeDropper usage in src).
- Approach: "Pick from preview" button → CanvasOverlay pick mode; on click read the source layer's unkeyed pixel (render the layer alone at the playhead with `renderFrame` minus chroma key, 5×5 average) → set `chromaKey.color`. Chromium's `EyeDropper` API is a fallback but samples the keyed result.
- Deps: canvas overlay | Complexity: S | Priority: P1
- Acceptance: Clicking a #00b140 area sets the key colour within ±3 per channel and the backdrop becomes transparent.

### MK-007 Chroma key keyframes / auto key colour
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Intensity values can be keyframed (desktop); auto pick of dominant green.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Chroma fields are plain NumberFields (not AnimatedField).
- Approach: Switch to AnimatedField for similarity/smoothness/spill (resolve.ts:565 currently passes `v.chromaKey` through statically, so the resolver must evaluate `visual.chromaKey.*` keyframes like the mask fields, and ANIMATABLE_PROPERTIES must list them); "Auto" button = dominant saturated hue in border pixels.
- Deps: keyframes | Complexity: S | Priority: P3
- Acceptance: Strength keyed 0→60% over 2 s changes coverage mid-way in export.

### MK-008 Mask shapes: Linear (split), Mirror (filmstrip), Circle, Rectangle, Heart (love), Star
- CapCut: Mask tab shape row: None, Split, Filmstrip, Circle, Rectangle, Love, Star (+ custom pen on newer versions).
- Sources: https://capcutguide.com/capcut-masking-tutorial/ ; https://filmora.wondershare.com/video-editing/capcut-mask.html
- Status: FULL
- CreatorLand: MaskShape rect/ellipse/linear/mirror/star/polygon/heart/text/pen (core/mask/shapes.ts, sdf.ts, render/maskRaster.ts); e2e mask.e2e.cjs GPU=CPU.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-009 Mask controls: position, size, rotation, feather, rounded corners, invert
- CapCut: Fields + diamonds for Position, Rotation, Size, Feather, Round corners; Invert button.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: FULL
- CreatorLand: MaskSection.tsx animated fields (center, size, rotation, feather, roundness, expand, star inner radius), invert checkbox; keyframes unit + e2e.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-010 On-canvas mask handles (move, resize, rotate, feather drag)
- Completion: **FULL** in batch 1: on-canvas mask handles (move, resize, rotate, feather, round)
- CapCut: Mask shows on the preview with drag-to-move, edge/corner resize handles, rotate handle and a feather arrow handle; round-corner handle on rectangles.
- Sources: https://capcutguide.com/capcut-masking-tutorial/ ; https://www.techbloat.com/how-to-add-mask-in-capcut.html
- Status: MISSING
- CreatorLand: src/renderer/src/features/mask/MaskOverlay.tsx draws only a dashed outline for parametric shapes; interactive editing exists only for the pen tool. Position/size/feather require typing numbers.
- Approach: Add a mask-edit gizmo in MaskOverlay reusing `maskUnitToCanvas`/`canvasToMaskUnit` and canvasEdit `resizeBox`/rotate math (already used for layers): body drag → center, handles → width/height, rotate knob, feather arrow (distance → feather), corner dot → roundness; all through `setAnimatable` with a mergeKey per gesture.
- Deps: canvasEdit.ts | Complexity: M | Priority: P1
- Acceptance: Dragging the mask on the preview moves `visual.mask.centerX/Y` (keyed if animated), one undo step per drag; feather arrow drag changes feather and the render.

### MK-011 Pen / custom mask with bezier and path keyframes
- CapCut: Custom (pen) mask on newer desktop builds.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Pen tool (MaskOverlay pen mode, core/mask/penOps.ts), path keyframes morph; e2e.
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### MK-012 Auto cutout (remove background on video)
- Completion: **FULL** in batch 4: non-destructive cutout, source size up to 4096, toggle
- CapCut: Remove BG > Auto removal for people (and general subjects), processed in the background; toggle off restores.
- Sources: https://www.capcut.com/resource/how-to-remove-background-in-capcut ; https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut
- Status: PARTIAL
- CreatorLand: AI tab Remove background (src/renderer/src/features/ai/aiActions.ts `removeBackground` → cutout job → VP9-alpha WebM, replaces `mediaId`), person-only MODNet optional download with person-focused crop passes (main/ai/personMatte.ts). Gaps: people only; dark hair vs dark background dropped; no toggle to switch back (undo only); not a clip property.
- Approach: (1) Store `clip.cutout {enabled, model, mediaIdOriginal}` so it toggles like CapCut; (2) add a general-object model option (u2net / ISNet / BiRefNet-lite ONNX); (3) temporal smoothing of mattes (EMA guided by flow) to cut flicker.
- Deps: AI worker | Complexity: M | Priority: P1
- Acceptance: Toggle off/on swaps original/cutout without re-running; a dog clip gets a usable matte with the general model.

### MK-013 Cutout edge refinement (feather, shrink/expand, smooth)
- Completion: **FULL** in batch 2: edge shrink/feather/temporal smoothing
- CapCut: After cutout, edge options (feather/stroke) to clean halos.
- Sources: https://www.capcut.com/resource/how-to-remove-green-screen-in-capcut
- Status: MISSING
- CreatorLand: Cutout result is baked into the WebM alpha; no matte edge controls (mask Expand only applies to shape masks).
- Approach: Add `visual.matte {choke, feather}` applied in the GPU/CPU processor to the layer's alpha (erode/dilate via min/max pass + Gaussian on alpha, reusing blur.ts passes); works for chroma key and cutouts alike.
- Deps: core/effects/passes.ts | Complexity: M | Priority: P2
- Acceptance: Choke 2 px removes a 1 px green fringe on a keyed test image; GPU = CPU.

### MK-014 Custom cutout (brush / smart select)
- CapCut: Custom removal: Smart brush, brush, eraser on a frame; propagates through the video.
- Sources: general knowledge
- Status: EXTERNAL
- CreatorLand: none (no brush tool anywhere).
- Approach: Click/brush prompts → SAM-family model (MobileSAM/EfficientSAM ONNX, Apache-2.0) for the keyframe; propagate with SAM2-tiny (Apache-2.0, heavier) or XMem-style tracking; or use the existing player tracker to re-prompt each frame. Brush/eraser UI as an overlay on the preview writing a per-frame matte.
- Deps: MK-012, AI worker | Complexity: L | Priority: P2
- Acceptance: Clicking a racket in one frame yields a matte of the racket in the following 2 s with IoU ≥ 0.8.

### MK-015 Cutout stroke / outline styles
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Stroke styles around a cutout subject (solid outline, glow, dashed, offset shadow).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Effects → Body: Body Outline, Body Aura, Silhouette on any transparent layer (core/effects/kernels, e2e); no dashed/offset-shadow/multiple-stroke styles.
- Approach: Extend body-outline kernel params (offset X/Y, dash) or add "stroke" kernels sharing the SDF approach in core/mask/sdf.ts.
- Deps: effects | Complexity: S | Priority: P3
- Acceptance: Offset-shadow stroke draws a copy of the silhouette shifted by the set offset only outside the subject.

### MK-016 Replace background after cutout / green screen
- CapCut: Put any clip/image/colour on the track below the cutout.
- Sources: https://www.capcut.com/resource/how-to-use-green-screen-on-capcut
- Status: FULL
- CreatorLand: Track layering + chroma/cutout alpha.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-017 Multiple masks per clip
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Single mask per clip historically; workaround by duplicating. (Unconfirmed whether 2025 builds allow several.)
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: `VisualProps.mask` is a single Mask.
- Approach: `masks?: Mask[]` with add/subtract/intersect modes combined in maskRaster coverage; keep `mask` as first for migration (fillOptionalDefaults).
- Deps: core/mask, maskRaster | Complexity: M | Priority: P3
- Acceptance: Two ellipse masks with Add show both holes; Subtract cuts one out of the other; GPU = CPU.

### MK-018 Mask on adjustment layers / effect regions
- CapCut: Adjustment layers and effects can be masked to an area.
- Sources: https://www.capcut.com/create/clipping-masks-video-effects-adjustments
- Status: FULL
- CreatorLand: Adjustment layer mask (adjustment.e2e), blur region masks with tracking (blurregion.e2e).
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

### MK-019 Mask follows motion tracking
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Mask animated via keyframes; tracking on effects/text only.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: PARTIAL
- CreatorLand: Blur-region masks follow a track (core/timeline/blurRegion.ts); ordinary clip masks can only be keyframed by hand.
- Approach: Generalise the blur-region track link to any clip's `visual.mask.centerX/Y` (generated keys like `trackingLink` in core/tracking/attach.ts).
- Deps: tracking | Complexity: S | Priority: P2
- Acceptance: A circle mask linked to a tracked ball stays centred on it in export.

### MK-020 Track matte (alpha/luma matte from another layer)
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Not a native CapCut feature (done with text masks / overlays); common in Premiere/AE.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Text mask exists (shape 'text'), but no "use layer above as matte".
- Approach: `visual.matte {sourceClipId, mode: alpha|luma, invert}`; compositor renders the matte layer to a scratch canvas and uses its alpha/luma as coverage (destination-in), CPU twin; matte layer hidden.
- Deps: compositor, maskRaster | Complexity: M | Priority: P3
- Acceptance: Video matted by a text clip above shows video only inside letters, animated text animates the matte.

### MK-021 Luma key
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Not in CapCut (only via blend modes); common in other editors.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: none.
- Approach: Chroma-key sibling kernel keyed on luminance (threshold, softness, invert) in the same layer processor.
- Deps: MK-005 | Complexity: S | Priority: P3
- Acceptance: Black background of a light-leak clip becomes transparent at threshold 0.1.

### MK-022 Auto face mosaic / blur faces
- CapCut: Effect "Face mosaic"/auto face blur tracks faces.
- Sources: https://www.capcut.com/resource/how-to-blur-videos-in-capcut
- Status: EXTERNAL
- CreatorLand: Manual blur region + tracking only.
- Approach: Face detector (BlazeFace / YuNet ONNX, MIT/Apache, <1 MB) per frame in analysis worker → one blur region per face track with generated keyframes.
- Deps: VE-037, tracking | Complexity: M | Priority: P2
- Acceptance: Two faces in a test clip are both blurred in ≥95% of frames.

### MK-023 Rounded corners on layers (PiP)
- CapCut: Rectangle mask round corners commonly used for rounded PiP.
- Sources: https://capcutguide.com/capcut-masking-tutorial/
- Status: FULL
- CreatorLand: `visual.cornerRadius` (Style section) plus rectangle mask roundness; e2e corners pixel check.
- Deps: — | Complexity: — | Priority: P2
- Acceptance: covered.

### MK-024 Spotlight / background dim around subject
- CapCut: Body effects "Spotlight" style.
- Sources: general knowledge
- Status: FULL
- CreatorLand: AI tab Spotlight body effect (bodyEffects.ts); e2e with stand-in model; quality depends on MODNet.
- Deps: MK-012 | Complexity: — | Priority: P3
- Acceptance: covered.

### MK-025 Mask/compositing parity in fast export
- CapCut: n/a (internal).
- Sources: general knowledge
- Status: FULL
- CreatorLand: Masks, blend, chroma rendered by the app compositor; fast export splices rendered windows (CHECKLIST §14); mask PNG export = render.
- Deps: — | Complexity: — | Priority: P1
- Acceptance: covered.

## Audio editing and mixing

Notes: code was verified in `src/core/audio/*`, `src/core/composition/resolve.ts` (`resolveAudio`, `clipGainAt`), `src/renderer/src/features/audio/*` (AudioProperties, Mixer, VoiceoverRecorder, mixGraph, audioEngine), `src/renderer/src/features/motion/{SpeedSection,BeatSection}.tsx`, `src/renderer/src/features/effects/SoundsTab.tsx`, `src/main/ai/{voice,tts}.ts`, `src/main/media/audioPcm.ts`, `src/renderer/src/features/timeline/*`, plus docs/CHECKLIST.md §8, §18, §19. Recurring CapCut sources:
- [S1] https://store.hollyland.com/apps/arenza/blogs/creator-hub/add-audio-transitions-in-capcut
- [S2] https://www.capcut.com/resource/video-sound-editor
- [S3] https://www.capcut.com/create/audio-ducking-in-capcut-for-clear-commentary
- [S4] https://store.hollyland.com/blogs/creator-hub/increase-volume-in-capcut-pc
- [S5] https://www.capcut.com/resource/how-to-change-your-voice-in-a-video-with-capcut
- [S6] https://www.capcut.com/create/beat-detection-workflow-goal-compilation-edits
- [S7] https://www.capcut.com/resource/extract-audio-from-video
- [S8] https://www.capcut.com/help/auto-cut-in-capcut

### AU-001 Clip volume (slider + numeric dB, boost)
- CapCut: Audio > Basic > Volume slider in dB (-∞ to +20 dB) on any audio or video clip; typing a value is allowed.
- Sources: [S4]
- Status: FULL
- CreatorLand: `AudioProperties.tsx` has a dB NumberField and a range slider, linear gain `AudioProps.volume` from 0 to 50x (+34 dB), with a soft limiter (`core/audio/limiter.ts`). Unit and e2e tests (CHECKLIST §8).
- Deps: mixGraph | Complexity: S | Priority: P0
- Acceptance: Setting -6 dB halves the RMS in `mixAudioOffline`. A +34 dB boost stays under full scale.

### AU-002 Volume keyframes
- CapCut: A keyframe diamond next to Volume. Adding keys at different times automates the level, often used for manual ducking.
- Sources: [S1], https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: The `audio.volume` path is keyframable (`KeyframeButton` in AudioProperties). `clipGainAt` evaluates it, and keyframe diamonds show on selected clips (`ClipKeyframes.tsx`). The e2e test checks the mix halfway between 0 dB and -∞ keys.
- Deps: keyframes | Complexity: S | Priority: P0
- Acceptance: Keys at 0 dB and -∞ give 0.5x gain at the midpoint in the export mix.

### AU-003 Drag volume line on the timeline clip (rubber band)
- Completion: **FULL** in batch 1: drag volume line (segment drag between keys not built)
- CapCut: In the desktop timeline, an audio clip shows a horizontal volume line. Dragging it up or down changes clip volume, with a dB tooltip. Keyframes show as points on the line.
- Sources: general knowledge (CapCut desktop timeline), [S4]
- Status: MISSING
- CreatorLand: `ClipView.tsx` draws only the waveform. Volume can be changed only in the Properties panel.
- Approach: Add an overlay line in `ClipView` at `volumeToDb(volume)` mapped to the clip height. A pointer drag calls `setAnimatedValue(clipId,'audio.volume',…)` with one mergeKey, and Alt/Cmd-click adds a key. When `audio.volume` keys exist, draw the line as a polyline through the evaluated keyframe values.
- Deps: AU-002, AU-042 | Complexity: M | Priority: P1
- Acceptance: Dragging the line down to -6 dB sets the volume to 0.5 in one undo step. A tooltip shows the dB value during the drag.

### AU-004 Fade in / fade out duration
- CapCut: Audio > Basic > Fade in and Fade out sliders, in seconds (up to the clip length).
- Sources: [S1]
- Status: FULL
- CreatorLand: The `audio.fadeIn` and `audio.fadeOut` NumberFields are in AudioProperties. Fades are linear in `clipGainAt`. The e2e test checks the 1 s RMS shape.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: A 1 s fade-in gives about 0.5 gain at 0.5 s.

### AU-005 Fade handles on timeline clips
- Completion: **FULL** in batch 1: fade handles
- CapCut: Small handles at the top-left and top-right corners of an audio clip. Dragging one inward sets the fade length, and the clip shows a fade ramp.
- Sources: general knowledge (CapCut desktop), [S1]
- Status: MISSING
- CreatorLand: There is no handle or ramp in `ClipView.tsx` or `TimelinePanel.tsx`. Fades can be set only in Properties.
- Approach: Add corner handles to audible clips in `ClipView`. A drag sets `audio.fadeIn` or `audio.fadeOut` (clamped like `maxFade`) through `editorStore.apply` with a mergeKey, and a translucent triangle shows the ramp. Snap the handles to frames.
- Deps: AU-004 | Complexity: S | Priority: P1
- Acceptance: Dragging the left handle 1 s right sets fadeIn to 1,000,000 µs in one undo step. The ramp is drawn and the export mix matches.

### AU-006 Audio crossfade between adjacent/overlapping clips and across video transitions
- Completion: **FULL** in batch 4: picture follows audio through transitions
- CapCut: Users overlap clips on two tracks and combine a fade-out with a fade-in. With a video transition between two clips, both clips' audio blends over the transition.
- Sources: [S1]
- Status: MISSING
- CreatorLand: `resolveAudio` ignores `project.transitions`, and `clipGainAt` applies only fades, keys, normalization and ducking. Audio cuts hard at a transition even while the pictures cross-dissolve.
- Approach: In `resolveAudio`, for each transition on a track, extend the gain curves: fade the outgoing clip out over the transition window (using source handles if the model overlaps clips, otherwise half-window fades on both sides). Add an optional "Crossfade" action (context menu on adjacent audio clips) that overlaps them onto two tracks and sets matching fades. Use equal-power curves.
- Deps: transitions model (TL/TR category), AU-004 | Complexity: M | Priority: P1
- Acceptance: With a 1 s dissolve between two tone clips, the export RMS shows no step and both tones are present mid-transition.

### AU-007 Mute clip
- CapCut: A Mute toggle on a clip, plus "Mute clip audio" on the main track header.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `audio.muted` checkbox in AudioProperties. `resolveAudio` skips muted clips.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: A muted clip contributes 0 RMS to the mix.

### AU-008 Track mute / solo / lock
- CapCut: Track header buttons mute a whole track. The main track has a "turn off original sound" toggle.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `TrackHeader.tsx` has mute, solo and lock. `resolveAudio` applies mute and solo (unit test plus mixer-mute e2e). The lock, mute and rename buttons themselves have no e2e test.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: Soloing one track silences all the others in the export.

### AU-009 Track and master volume (mixer)
- CapCut: CapCut has no full mixer, only per-clip volume and track mute. CreatorLand goes further with a mixer.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `Mixer.tsx` (opened from the Preview panel `MixerButton`) has track faders, a master fader and `settings.masterVolume`. The e2e test checks track -6 dB plus master -6 dB.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: Track -6 dB plus master -6 dB gives -12 dB in the export.

### AU-010 Audio level meters
- CapCut: The desktop shows a vertical L/R audio level meter beside the timeline during playback.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The Mixer has master L/R meters and per-track meters (`LevelBar`), tested in e2e. They are visible only while the mixer is open. There is no always-on meter next to the timeline.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Meters read signal during playback.

### AU-011 Separate (extract) audio from a video clip
- CapCut: Right-click a video clip > "Extract audio" / "Separate audio", or use the shortcut (Ctrl/Cmd+Shift+S on desktop). The audio goes to an audio track and stays linked in time.
- Sources: [S3], [S7]
- Status: FULL
- CreatorLand: `core/audio/operations.ts` `separateAudio`/`restoreAudio`, with a button in AudioProperties. Timing, speed, reverse and keys are carried over (unit and e2e). There is no context-menu item and no shortcut (see AU-012).
- Deps: — | Complexity: S | Priority: P0
- Acceptance: The mix is unchanged after separating and after restoring.

### AU-012 Audio actions in the clip context menu and keyboard shortcuts
- Completion: **FULL** in batch 1: audio actions in clip menu
- CapCut: The clip right-click menu has Separate audio, Mute and others. The desktop has shortcuts for separating audio and for recording.
- Sources: general knowledge (CapCut desktop shortcuts list)
- Status: MISSING
- CreatorLand: `onClipContextMenu` in `TimelinePanel.tsx` has no audio items. `commands.ts` has no separateAudio, muteClip, recordVoiceover or detectBeats commands.
- Approach: Add `CommandId`s separateAudio, restoreAudio, toggleClipMute, normalize and cleanUpVoice. Wire them into `runCommand`, the context menu (for audible clips), the Edit/Clip menu (`main/menu.ts`) and the shortcuts dialog. Use Cmd+Shift+S for separate audio, as in CapCut.
- Deps: AU-011 | Complexity: S | Priority: P1
- Acceptance: Right-click on a video clip > Separate audio works the same as the panel button. The shortcut works and is undoable.

### AU-013 Extract audio from a video file in the library (audio-only import)
- Completion: **FULL** in batch 2: extract audio to the library
- CapCut: Audio panel > "Extracted": pick a video file, and only its audio is imported as a music asset.
- Sources: [S7]
- Status: PARTIAL
- CreatorLand: A video can be added and then separated (AU-011). The Audio tab `MediaBrowser kinds={['audio']}` lists audio files only. There is no "use audio only" action on library video items.
- Approach: Add "Add audio only" to the right-click menu of library video items and an "Extract audio from video…" button in the Audio tab. Either add an AudioClip referencing the video MediaAsset (`resolveAudio` already handles mediaId-based PCM), or transcode to an m4a in Library. List video-with-audio assets under an "Extracted" filter.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: Picking a video creates an audio clip with only that video's sound, and the mix equals the video's audio.

### AU-014 Reduce noise
- CapCut: Audio > Enhance > "Reduce noise" toggle (AI denoise). Newer versions add strength levels.
- Sources: [S2]
- Status: FULL
- CreatorLand: The `audio.denoise {enabled,strength}` checkbox plus strength slider. FFT denoiser baked into a PCM variant (`main/media/audioPcm.ts`) with latency compensation. Tests: main unit (-6 dB of noise) and e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: White noise drops by more than 6 dB while a clean tone stays within 1.5 dB.

### AU-015 Enhance voice
- Completion: **FULL** in batch 3: DeepFilterNet optional model, +12 dB SNR measured
- CapCut: Audio > Enhance > "Enhance voice", a one-click AI speech enhancement for studio-like clarity.
- Sources: [S2], https://www.capcut.com/tools/voice-enhancer
- Status: PARTIAL
- CreatorLand: A DSP chain (`voiceEnhanceFilter`: high-pass, de-mud, compression, presence) with an amount slider (`audio.voiceEnhance`). Tested numerically only. Nobody has listened to it on a real voice (CHECKLIST 🟡). It is not ML-based like CapCut's.
- Approach: Run a listening test on real recordings and tune. Optionally add an ML mode using a local open model (DeepFilterNet3 ONNX, or Resemble-Enhance) through the AI jobs pipeline, baked as a PCM variant like denoise.
- Deps: AI job runner (`main/ai/jobs.ts`) | Complexity: M | Priority: P1
- Acceptance: A noisy, reverberant voice sample improves measurably (e.g. a DNSMOS score rises) without timing drift (onsets within 3 ms).

### AU-016 Normalize loudness
- CapCut: Audio > Enhance > "Normalize loudness" evens out the clip level.
- Sources: [S2]
- Status: FULL
- CreatorLand: `audio.normalizeLufs` with targets of -14, -16 and -23 LUFS. EBU R128 measurement in main (`audio:analyze`), gain in `resolveAudio`. Tested in unit, main and e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: A clip measured at -20 LUFS gets +6 dB with the -14 target.

### AU-017 Apply audio settings to several clips / "Apply to all"
- Completion: **FULL** in batch 1: audio Apply to all + multi-clip audio edits
- CapCut: With several clips selected, the Audio panel edits them together. Normalize and Reduce noise offer "apply to all".
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `PropertiesPanel.tsx` shows "Multi-clip editing arrives with the timeline phase." for a multi-selection. `cleanUpSpeech(p, ids)` accepts several ids, but the UI passes one.
- Approach: Add a multi-select audio section for volume (relative dB offset), fades, mute, normalize, denoise, enhance, duck and clean up. Each applies its op over `selection.clipIds` in one `apply`. Add "Apply to all audio clips" links next to normalize and denoise.
- Deps: AU-001, AU-014, AU-016 | Complexity: M | Priority: P1
- Acceptance: Selecting 3 clips and setting -6 dB changes all 3 in one undo step. "Normalize all" sets normalizeLufs on every audible clip.

### AU-018 Copy / paste audio attributes
- Completion: **FULL** in batch 2: audio attributes copy/paste
- CapCut: Copy a clip, then "Paste attributes" (desktop) applies its audio settings to other clips.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No paste-attributes code (grep found nothing).
- Approach: Add a "Paste attributes…" context-menu item with checkboxes (Audio: volume, fades, EQ, denoise, enhance, normalize, voice effect, keys) that copies `AudioProps` from the clipboard clip. Share it with the visual paste-attributes feature from the other category.
- Deps: AU-017 | Complexity: S | Priority: P2
- Acceptance: Pasting audio attributes copies the EQ and denoise settings to the target, in one undo step.

### AU-019 Reset audio settings
- Completion: **FULL** in batch 3: stream 3E
- CapCut: A reset icon on each audio section restores the defaults.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No reset in AudioProperties.
- Approach: Add a reset button per section title that restores the default `AudioProps` fields (keeping `speech` and `duck` flags as needed).
- Deps: — | Complexity: S | Priority: P3
- Acceptance: Clicking Reset on Enhance turns off denoise, enhance and normalize in one undo step.

### AU-020 Isolate voice / remove vocals (vocal isolation, stem separation)
- Completion: **FULL** in batch 4: Spleeter 2-stem isolate/remove vocals (MIT)
- CapCut: Audio > "Isolate voice" / "Vocal isolation". It keeps the voice only or removes the vocals (karaoke), as a background job.
- Sources: [S2], https://www.capcut.com/resource/background-voice-remover
- Status: EXTERNAL
- CreatorLand: Nothing found (grep for vocal, isolate and demucs found nothing). Noise reduction is not source separation.
- Approach: Local open models exist: HTDemucs (Demucs v4) and MDX-Net/UVR ONNX. Run them through `main/ai/jobs.ts` like the voice changer, rendering a FLAC (vocals or accompaniment) into `Generated/Stems`. Swap the media like `applyVoiceEffect`, or add a non-destructive `audio.stem: 'vocals'|'music'|null` that selects a cached processed variant. Download the model on demand (`models.ts`).
- Deps: AI model manager | Complexity: L | Priority: P1
- Acceptance: On a song, "Remove vocals" lowers energy in the voice band at least 15 dB relative to the original, and undo restores the original.

### AU-021 Auto ducking (lower music under speech)
- CapCut: A Ducking toggle on music lowers it automatically when speech is detected on other tracks.
- Sources: [S3]
- Status: FULL
- CreatorLand: Voice-over tracks plus clips with `audio.speech` (detected speech spans) duck clips that have `duckUnderVoice` on (`core/audio/ducking.ts`, `speech.ts`). Depth is set in the Mixer. Tested in unit and e2e (synthetic speech only).
- Deps: — | Complexity: S | Priority: P1
- Acceptance: Music is -12 dB during speech and at full level in a 1.2 s pause.

### AU-022 Ducking attack / release and per-clip amount
- Completion: **FULL** in batch 3: stream 3E
- CapCut: The mobile version has a ducking strength setting. Pro editors also expose fade timing.
- Sources: [S3]
- Status: PARTIAL
- CreatorLand: `DuckingSettings.attack/release` exist in the model (`types.ts`), but the Mixer UI exposes only `amountDb`. There is no per-clip depth.
- Approach: Add attack and release sliders under the Mixer "Ducking depth" control. Optionally add a per-clip `audio.duckDb` override used by `resolveAudio`.
- Deps: AU-021 | Complexity: S | Priority: P3
- Acceptance: Changing release to 1 s lengthens the ramp-up in the export envelope.

### AU-023 Voice changer: voice filters (effects)
- Completion: **FULL** in batch 2: non-destructive voice changer + presets
- CapCut: Audio > Voice changer > Voice filters, about 30-40 presets (e.g. Chipmunk, Deep, Robot, Vinyl, Lo-fi, Big house, Megaphone, Low battery, Echo, Tremble, Electronic, Distorted). Applying one is a live, reversible setting.
- Sources: [S5], https://www.capcut.com/tools/voice-changer
- Status: PARTIAL
- CreatorLand: 11 FFmpeg presets in `main/ai/voice.ts` (chipmunk, deep, monster, robot, alien, echo, hall, telephone, megaphone, whisper, shaky), in the AI tab. Rendering is destructive: it writes a new FLAC and swaps the media, which undo reverses. Re-picking another preset or removing it means undo. There is no preview before applying and no "None" option.
- Approach: Add about 15 more FFmpeg recipes (vinyl, lo-fi, underwater/muffled, radio, cave, stadium, low battery, distorted, synth/vocoder-like, tremble, high pitch, low pitch). Store `audio.voiceEffect {id, params}` on the clip and bake it into a processed PCM variant like denoise (`audioPcm` cache key), instead of swapping the media. That makes it non-destructive, re-pickable and removable. Show the effect in the Audio properties.
- Deps: audioPcm processed variants | Complexity: M | Priority: P1
- Acceptance: Choosing a preset, then "None", restores the original audio without undo. Switching presets re-renders. The export mix matches the preview.

### AU-024 Voice changer parameters (pitch / timbre / intensity sliders)
- Completion: **FULL** in batch 2: pitch / formant / intensity
- CapCut: Many voice filters have adjustable parameters, e.g. Pitch and Timbre sliders (0-100) or Strength.
- Sources: [S5]
- Status: MISSING
- CreatorLand: The presets are fixed. There is a separate pitch semitone field in Speed (AU-029).
- Approach: Give the presets in `voiceFilter` parameter schemas (pitch st, formant/timbre via `rubberband` if the FFmpeg build has it, otherwise asetrate tricks; and a wet/dry mix via `amix`). The UI shows sliders, and changes re-bake the cached variant (debounced).
- Deps: AU-023 | Complexity: M | Priority: P2
- Acceptance: Changing the Robot intensity from 100 to 50 produces an audibly different render (spectral difference > threshold). The value is saved with the project.

### AU-025 Voice characters (AI voice conversion)
- CapCut: Voice changer > Voice characters: converts the speaker into AI personas (e.g. female, male, elderly, cartoon characters).
- Sources: [S5], https://www.capcut.com/resource/ai-character-voice
- Status: EXTERNAL
- CreatorLand: Not present.
- Approach: Local open models exist: RVC v2, Seed-VC and OpenVoice (tone color converter), each a few hundred MB. Run them as an AI job like the voice changer, with a small set of bundled or royalty-free target voices. Watch the licensing of the target-voice timbres.
- Deps: AI model manager, AU-023 | Complexity: L | Priority: P3
- Acceptance: Converting a 10 s clip produces same-length audio in the target timbre, and words stay aligned (onsets within 20 ms).

### AU-026 Speech to song / AI singing
- CapCut: The "Speech to song" voice effect turns spoken lines into a sung melody.
- Sources: general knowledge (CapCut voice effects)
- Status: EXTERNAL
- CreatorLand: Not present.
- Approach: Use a local SVC model (e.g. RVC over an auto-tuned pitch contour, or DiffSinger). This is heavy, niche and low priority.
- Deps: AU-025 | Complexity: L | Priority: P3
- Acceptance: The output follows a target melody (the pitch contour matches the notes within 50 cents).

### AU-027 Text to speech
- CapCut: Text > Text to speech offers many neural voices in many languages, with speed and pitch. It reads text clips or captions into an audio track.
- Sources: https://www.capcut.com/tools/ai-voice-generator-pc
- Status: PARTIAL
- CreatorLand: macOS `say` (`main/ai/tts.ts`) in the AI tab, with voice and rate. It reads typed text or selected text/captions. e2e uses a fake `say`. Real voices are untested, the voices are not neural, and there is no pitch control.
- Approach: Add a local neural engine (Kokoro-82M or Piper ONNX, both permissive and offline) as an optional model through the AI model manager. Add a pitch slider. When reading captions, keep each TTS clip aligned with its caption.
- Deps: AI model manager | Complexity: M | Priority: P2
- Acceptance: TTS on 3 selected captions produces 3 audio clips starting at the captions' start times. A neural voice works offline after the model download.

### AU-028 Voice clone / custom voice
- CapCut: "Clone voice" records a short sample, which then becomes a TTS voice.
- Sources: general knowledge (CapCut 2025 TTS)
- Status: EXTERNAL
- CreatorLand: Not present.
- Approach: Use local zero-shot TTS (F5-TTS, XTTS-v2 with a non-commercial license, or OpenVoice v2 with an MIT license) as an optional model. Store voice profiles in Library.
- Deps: AU-027 | Complexity: L | Priority: P3
- Acceptance: A 10 s reference produces speech that a speaker-similarity model scores above a threshold.

### AU-029 Speed change with keep-pitch / pitch shift
- CapCut: Speed > Normal speed with a "Pitch" toggle (keep the original pitch), plus speed curves.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `SpeedSection.tsx` has a "Keep audio pitch" toggle (`preservePitch`) and a pitch field in semitones (±12). WSOLA stretch (`core/audio/timeStretch.ts`). Ramps and curves are supported. Tested in unit and e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: At 2x with keep-pitch on, 440 Hz stays 440 Hz.

### AU-030 Reverse audio
- CapCut: Reversing a clip reverses its audio.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `reverse` checkbox for audio clips and the video reverse. Tested in e2e.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: In a silence-then-tone file, the tone plays first after reversing.

### AU-031 Equalizer
- CapCut: Not a standard CapCut desktop feature. CapCut offers voice-type presets instead. Pro editors have it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: A 5-band EQ plus presets (`core/audio/eq.ts`, AudioProperties). Tested in e2e.
- Deps: — | Complexity: S | Priority: P2
- Acceptance: A 1 kHz band at -12 dB gives -12 dB in the mix.

### AU-032 Record voiceover
- CapCut: The microphone button in the timeline toolbar records at the playhead onto a new audio track. Options: input device, countdown, and mute other audio while recording.
- Sources: general knowledge, https://www.capcut.com/resource/edit-voice-recording
- Status: FULL
- CreatorLand: `VoiceoverRecorder.tsx` (Audio tab) has mic selection, count-in, play-along, WAV saving and placement on a voice-over track. Tested in e2e with a fake mic. The macOS permission prompt still needs checking on a Mac.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: A 2 s recording lands at the playhead on a voice-over track and has signal.

### AU-033 Recording latency compensation and timeline-toolbar record button
- Completion: **PARTIAL** in batch 2: record button R + latency compensation; not tried with a real Mac mic
- CapCut: The record button sits in the timeline toolbar. The recording lines up with the picture.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Input latency (tens of ms) is not compensated (CHECKLIST 🟡). The recorder sits only in the Audio tab, not in the timeline toolbar, and has no shortcut.
- Approach: Measure `AudioContext.baseLatency + outputLatency` and the MediaRecorder start offset, then shift the clip start or trim `sourceIn` by that amount. Add a timeline-toolbar mic button and an R shortcut that open the recorder.
- Deps: AU-032 | Complexity: S | Priority: P2
- Acceptance: Recording a click played by the project in a loopback test lands within 1 frame of the original.

### AU-034 Punch-in / record over range, auto-stop
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Not in CapCut. Common in pro editors: recording stops at the end of the project or at the out point.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Recording stops only when the user stops it.
- Approach: Add an option to stop at the project end or at the next clip on the voice-over track, and to record over the in/out range (marked from markers).
- Deps: AU-032 | Complexity: S | Priority: P3
- Acceptance: With auto-stop on, recording stops at the project end.

### AU-035 Beat detection (auto beat)
- CapCut: Right-click music > "Beat" / auto beat marks beats on the audio clip, as dots under the clip.
- Sources: [S6]
- Status: FULL
- CreatorLand: `core/audio/beats.ts` (spectral flux, tempo, DP) and `BeatSection.tsx` (detect, BPM). Tested in unit, main and e2e.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: A 100 BPM click track reads about 100 BPM.

### AU-036 Beat marks drawn on the audio clip
- Completion: **FULL** in batch 2: beat marks on audio clips (e2e audio2d)
- CapCut: Beat points appear as yellow dots along the bottom of the music clip in the timeline.
- Sources: [S6]
- Status: MISSING
- CreatorLand: The CHECKLIST marks it ⬜. Beats show only as ruler markers after "Mark beats".
- Approach: In `ClipView`, draw ticks at `clipBeats(project, clip)` (already mapped through trim, speed and reverse) along the bottom of audible clips, with downbeats taller.
- Deps: AU-035 | Complexity: S | Priority: P2
- Acceptance: After detection, the ticks render at the beat x-positions and follow trim and speed.

### AU-037 Manual beat points (add/remove while playing)
- Completion: **FULL** in batch 2: manual beats ⇧B
- CapCut: Manual mode: "Add beat" at the playhead (tap while playing), and remove individual points.
- Sources: [S6]
- Status: PARTIAL
- CreatorLand: Generic markers (`addMarker`, M key) can be dropped while playing and are snap points. Per-clip beat points cannot be edited, and removing one detected beat isn't possible except by deleting its marker.
- Approach: Store `clip.beatEdits {added[], removed[]}` (timeline-relative to source) merged by `clipBeats`. Add "Add beat" and "Remove beat" buttons and a shortcut in BeatSection.
- Deps: AU-035, AU-036 | Complexity: S | Priority: P2
- Acceptance: Pressing the add-beat key during playback adds a beat at that time. It snaps clips and survives a save and reload.

### AU-038 Beat detection modes (beats vs melody, sensitivity)
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Auto beat has "Beat 1 / Beat 2" (strong beats vs denser rhythm/melody).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: "Mark beats" and "Mark bars" (downbeats only) exist. There is no sensitivity or density control, and no half/double tempo.
- Approach: Add half, normal and double density (beat subdivision or bars) plus an onset-strength threshold option to `addBeatMarkers` and `cutToBeats`.
- Deps: AU-035 | Complexity: S | Priority: P3
- Acceptance: "Double" yields about 2x the beat count of "Normal".

### AU-039 Snap to beats
- Completion: **FULL** in batch 2: snap to beats
- CapCut: Clips snap to beat points when dragged.
- Sources: [S6]
- Status: PARTIAL
- CreatorLand: Beats are in the snap points (unit test). Dragging is not covered by e2e (CHECKLIST 🟡).
- Approach: Add an e2e test that drags a clip near a beat and checks it snaps.
- Deps: AU-035 | Complexity: S | Priority: P2
- Acceptance: A clip dropped within the snap threshold of a beat starts exactly on it.

### AU-040 Cut / sync clips to the beat
- CapCut: "AI beat sync" / "Match cut" cuts or places clips on beats automatically.
- Sources: [S6]
- Status: FULL
- CreatorLand: `cutToBeats` (1/2/4/8 beats per clip) in BeatSection. Tested in unit and e2e.
- Deps: AU-035 | Complexity: S | Priority: P1
- Acceptance: With 2 beats per clip, the clip boundaries land on every second beat.

### AU-041 Audio waveform display on clips
- CapCut: Audio clips and video clips show waveforms, which update with the volume.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ClipView.tsx` `WaveformCanvas` draws on a 48 dB scale, scaled by the static volume. Waveforms show under video clips too. Cached (`clipVisuals.ts`). CHECKLIST line 171 (⬜ "Display waveforms on clips") is stale: line 91 says ✅.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: The waveform canvas draws for audio and video clips.

### AU-042 Waveform follows the volume envelope (keys, fades, ducking)
- Completion: **FULL** in batch 2: waveform shows volume, fades, ducking, crossfades
- CapCut: The waveform height follows volume changes. Fades show as ramps.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `WaveformCanvas` multiplies by the static `clip.audio.volume` only. Keyframes, fades, normalization and ducking don't show.
- Approach: In `WaveformCanvas`, per column, multiply the peak by `clipGainAt(segment, t)`, or a lighter evaluation (volume keys × fades × normalizeGain). Optionally show ducking as a shaded overlay.
- Deps: AU-005 | Complexity: S | Priority: P2
- Acceptance: A clip with a 2 s fade-in shows a waveform rising from zero.

### AU-043 Audio track height / waveform zoom
- Completion: **FULL** in batch 2: track height / waveform zoom
- CapCut: Tracks can be resized (drag the track border, or use the timeline height setting), so the waveform gets taller.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed `TRACK_H` (audio 52 px) in `geometry.ts`.
- Approach: Add a per-track `height` (UI state or project field) with a drag handle on the header bottom edge. Add a "waveform scale" toggle (48 dB vs linear).
- Deps: — | Complexity: M | Priority: P2
- Acceptance: Dragging the track border to 100 px doubles the waveform height and persists across reloads.

### AU-044 Audio scrubbing (hear audio while dragging the playhead)
- Completion: **FULL** in batch 2: audio scrubbing ⇧S
- CapCut: Dragging the playhead or skimming plays short audio snippets. There is a toggle for audio while skimming.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Ruler scrubbing (`TimelinePanel.tsx`) seeks video only. No audio code in the scrub path.
- Approach: During a scrub, play about 60 ms grains from the PCM cache at the new position through the `AudioEngine` (mixGraph with the same gains), rate-limited. Add a toggle in the timeline toolbar.
- Deps: audioEngine, pcmStore | Complexity: M | Priority: P2
- Acceptance: With the toggle on, scrubbing over a tone produces output in the meters. With it off, there is silence.

### AU-045 CapCut music library (licensed, by mood/genre, trending)
- CapCut: The Audio > Music tab has thousands of licensed tracks by genre and mood, TikTok trending songs, and favorites.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: Not possible offline without licensing. There are 6 locally synthesized loops (`core/audio/synth.ts`, CHECKLIST 🟡: not listened to).
- Approach: Bundle CC0 or royalty-free packs (e.g. from Pixabay-licensed or self-produced tracks) through the existing sound-pack import format. Grow the synthesized loops and get a listening pass.
- Deps: AU-047 | Complexity: M | Priority: P2
- Acceptance: n/a (licensing). For the local alternative: at least 20 bundled tracks with mood tags that play and add at the playhead.

### AU-046 Sound effects library
- CapCut: Audio > Sound effects: thousands of SFX by category (whoosh, transition, laugh, game, etc.), searchable, with a preview.
- Sources: [S1]
- Status: PARTIAL
- CreatorLand: 12 bundled sounds in 4 categories (`SoundsTab.tsx`, `main/library/sfx.ts`, `resources/sfx`) with search, hover preview, drag and +. Sound packs can be imported. The CapCut catalogue itself is INFEASIBLE. The gap is catalogue size.
- Approach: Add CC0 SFX (e.g. Kenney, freesound CC0 subsets) with `scripts/sfx/add_sounds.py`, aiming at 150+ across transition, UI, cartoon, impact, ambience and nature.
- Deps: — | Complexity: M | Priority: P2
- Acceptance: At least 150 sounds, all decoding and loudness-normalized (`tests/main/sfx.test.ts`).

### AU-047 Import your own music / sound packs
- CapCut: Import local audio files, which appear under the Audio tab's "Your sounds"/"Imported".
- Sources: general knowledge
- Status: FULL
- CreatorLand: Audio files import into the media library (the Audio tab lists them). Sound packs (WAV/MP3/M4A/AIFF/FLAC/OGG) import to Library. Tested in e2e.
- Deps: — | Complexity: S | Priority: P0
- Acceptance: An imported MP3 appears in the Audio tab and can be added to the timeline.

### AU-048 Favorites / recently used sounds and music
- Completion: **FULL** in batch 3: stream 3E
- CapCut: A star marks sounds or music as favorites, and there is a "Favorites" tab.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No favorite or recent code (grep found none) in `SoundsTab.tsx`.
- Approach: Store favorite ids in preferences (main persistence). Add a "Favorites" and a "Recent" chip in `CategoryChips`.
- Deps: AU-046 | Complexity: S | Priority: P3
- Acceptance: A starred sound shows under Favorites after a restart.

### AU-049 Add music by link / TikTok-linked sounds
- CapCut: Paste a TikTok or other link to extract its audio. TikTok account sounds sync in.
- Sources: [S7], https://www.capcut.com/resource/extract-audio-from-youtube
- Status: INFEASIBLE
- CreatorLand: Not present (offline, with legal concerns).
- Deps: — | Complexity: — | Priority: P3
- Acceptance: n/a

### AU-050 Music copyright check
- CapCut: The desktop "Copyright check" scans the timeline for music that may be blocked on TikTok/YouTube.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: Not present. It needs online fingerprint databases.
- Deps: — | Complexity: — | Priority: P3
- Acceptance: n/a

### AU-051 AI music generation
- CapCut: AI music: generate a royalty-free track from a prompt or mood with a set length.
- Sources: general knowledge (CapCut AI music, 2025)
- Status: EXTERNAL
- CreatorLand: Only the deterministic synth loops (`core/audio/synth.ts`).
- Approach: A local open model exists: MusicGen-small (Meta, CC-BY-NC weights) or Stable Audio Open (with a license check). It is heavy (GBs) and slow on CPU, so offer it as an optional download. A cheaper path is to extend `synth.ts` with mood/tempo/length parameters.
- Deps: AI model manager | Complexity: L | Priority: P3
- Acceptance: "Upbeat, 30 s" produces a 30 s loudness-normalized clip at the playhead.

### AU-052 Fit music to video length (smart trim / loop / remix duration)
- Completion: **FULL** in batch 2: fit music to video length
- CapCut: The music "Adjust duration"/"AI remix" smartly shortens or extends a track to match the video, cutting on musical boundaries.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Not present. Beat and bar analysis (`media.beats`) exists and could drive it.
- Approach: Add `fitMusicToLength(p, clipId, target)` in `core/beats`. It chooses bar-aligned cut points (detected downbeats with similar spectra), splits and removes the middle sections or repeats loops, and adds short crossfades (needs AU-006 style crossfade) plus a final fade-out. The UI is a "Fit to video" button in BeatSection.
- Deps: AU-035, AU-006 | Complexity: M | Priority: P2
- Acceptance: A 3-minute song fit to 45 s ends within one bar of 45 s, all cuts land on downbeats, and the cuts produce no clicks (no RMS spike).

### AU-053 Remove silences / auto-cut pauses
- Completion: **FULL** in batch 1: remove silences
- CapCut: "Auto cut" / "Remove silences" detects pauses in speech and deletes them (with a gap threshold), rippling the timeline.
- Sources: [S8], https://www.capcut.com/help/how-to-use-auto-cut
- Status: MISSING
- CreatorLand: No silence-removal operation exists. Speech detection exists (`core/audio/speech.ts`, `media.speech`, mapped to the timeline by `clipSpeechSpans`), and so do ripple delete and split ops.
- Approach: Add `removeSilences(p, clipIds, {minGap, padding})` in `core/audio`. It inverts the speech spans in timeline time, splits the clip (with separated or linked audio) at the gap edges, and ripple-deletes the gaps in one undo step. The UI has threshold and padding sliders plus a preview of the gaps shaded on the clip.
- Deps: speech detection, ripple delete | Complexity: M | Priority: P1
- Acceptance: A clip with three 1.5 s pauses (min gap 0.5 s) loses about 4.5 s minus padding, words stay intact, and one undo restores it.

### AU-054 Remove filler words
- Completion: **FULL** in batch 4: filler word detection
- CapCut: The Auto cut / captions view finds "um" and "uh" (and repeated words) and deletes them in one click.
- Sources: [S8]
- Status: MISSING
- CreatorLand: Whisper with word timestamps exists for captions (`core/ai/captions.ts`). No filler detection or deletion.
- Approach: Run Whisper word timing, match fillers against a word list (per language), then use the same split and ripple-delete path as AU-053. Show the list for review before deleting.
- Deps: AU-053, AI captions | Complexity: M | Priority: P2
- Acceptance: With a fake recognizer returning "um" at 2.0-2.3 s, removal cuts exactly that span.

### AU-055 Stereo pan / balance and channel selection
- Completion: **FULL** in batch 1: pan (keyframable) + channel mode
- CapCut: CapCut has no pan. Pro editors and creator needs include: picking the left or right mic channel (lav on L), mono downmix, and panning.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No pan or channel controls (`AudioProps` has none). The mixer has none.
- Approach: Add `audio.pan` (-1..1, keyframable) and `audio.channels: 'stereo'|'left'|'right'|'mono'` to `AudioProps`. In `mixGraph`, add a `StereoPannerNode` plus a ChannelSplitter/Merger per piece, shared by live and offline playback. Add the UI to AudioProperties.
- Deps: mixGraph | Complexity: S | Priority: P2
- Acceptance: "Left only" on an L-tone/R-silence file gives equal L and R in the mix. Pan at -1 silences R.

### AU-056 Audio-only export (MP3/WAV) and audio export settings
- CapCut: Export > Audio (MP3/WAV/AAC/FLAC). Video export has audio bitrate and sample rate options.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ExportDialog.tsx` offers audio kind MP3 and WAV (16/24-bit, mono or stereo), codec, bitrate, sample rate and an include-audio toggle. Tested in e2e. AAC/M4A and FLAC audio-only are not offered.
- Deps: — | Complexity: S | Priority: P1
- Acceptance: A 44.1 kHz MP3 export probes as 44.1 kHz and has the mix's level.

### AU-057 Master loudness target on export
- Completion: **FULL** in batch 2: master loudness target on export
- CapCut: Not explicit in CapCut. A common need is a whole-mix -14 LUFS target for YouTube or TikTok.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Normalization is per clip only. There is no master loudness option in `shared/export.ts`.
- Approach: Add an export option "Normalize mix to -14/-16 LUFS". Measure the rendered f32le mix with `loudnorm` (main has `audio:analyze`), then apply the gain plus the true-peak limiter before encoding.
- Deps: AU-016 | Complexity: S | Priority: P2
- Acceptance: The exported file measures -14 ±0.5 LUFS integrated with true peak ≤ -1 dBTP.

### AU-058 One-click "Clean up voice"
- CapCut: A combination of Enhance voice, Reduce noise and Normalize (CapCut offers them separately).
- Sources: [S2]
- Status: FULL
- CreatorLand: `core/audio/cleanup.ts` `cleanUpSpeech` (denoise, enhance, -14 LUFS, speech ducking of music). Tested in e2e.
- Deps: AU-014, AU-015, AU-016, AU-021 | Complexity: S | Priority: P1
- Acceptance: One click marks speech, measures loudness and ducks overlapping music.

### AU-059 Multi-track audio playback in sync with video
- CapCut: The basic engine.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The Web Audio clock is the master, with a PCM cache and timestamp-corrected decode (`audioTiming.ts`). Tested in e2e (avsync).
- Deps: — | Complexity: S | Priority: P0
- Acceptance: The frame shown stays within 3 frames of the audio clock.

### AU-060 Sync external audio to video by waveform
- Completion: **FULL** in batch 3: stream 3E
- CapCut: CapCut has no dedicated feature. Creators with an external mic use other editors' "synchronize clips".
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Audio cross-correlation sync exists for multicam (`core/audio/sync.ts`, tested to 30 ms), but there is no "sync this audio clip to that video clip" action for a single camera plus mic.
- Approach: Add a context-menu action "Sync audio to video" on 2 selected clips. It computes the offset with `core/audio/sync.ts`, moves the audio clip, and optionally mutes or detaches the camera audio.
- Deps: multicam sync | Complexity: S | Priority: P2
- Acceptance: A WAV recorded 2.5 s before the camera's AAC is aligned within 30 ms.

### AU-061 Audio effects on music (low-pass/"muffled", radio, reverb) with keyframes
- Completion: **FULL** in batch 2: audio effects: filters, reverb, echo, distortion
- CapCut: The voice effects/filters can be applied to any audio, including music. A common edit is the "muffled music" transition built with a low-pass filter.
- Sources: [S5]
- Status: PARTIAL
- CreatorLand: The voice changer works on any audible clip but bakes the result and has no muffled/low-pass preset. The live EQ (BiquadFilter in mixGraph) has no low-pass type in its UI and no keyframes.
- Approach: Add a live "Filter" audio effect (lowpass/highpass cutoff, keyframable as `audio.filter.cutoff`) in `mixGraph`, evaluated per block for both live and offline playback. Add a reverb (ConvolverNode with a generated IR) with a wet amount.
- Deps: mixGraph, keyframes | Complexity: M | Priority: P2
- Acceptance: A low-pass keyed from 20 kHz down to 400 Hz over 1 s reduces 4 kHz content more than 20 dB at the end, the same in preview and export.

### Notes: D. Text, captions, templates and reusable assets

Audit date 2026-12-10. CapCut reference: desktop 2025-2026 builds (plus web and mobile features that make sense on desktop). CreatorLand checked by reading the code (UI -> store op -> resolver/drawText -> export), not just the buttons.

Main code: `src/core/text/{layout,srt,subtitles,templates,words}.ts`, `src/core/ai/captions.ts`, `src/core/templates/editTemplates.ts`, `src/core/library/stickers.ts`, `src/core/model/types.ts` (TextProps l.744), `src/renderer/src/features/text/*`, `src/renderer/src/features/ai/{AiPanel,aiActions}.tsx`, `src/renderer/src/features/templates/*`, `src/renderer/src/features/effects/StickersTab.tsx`, `src/main/text/*`, `src/main/templates/*`.

Source keys used below:
- [CAP] https://capcut.com/desktop/captions-for-video
- [BIL] https://www.capcut.com/help/bilingual-subtitles
- [BATCH] https://www.capcut.com/help/batch-edit-to-recognize-subtitle
- [BATCHTXT] https://www.capcut.com/help/batch-edit-text
- [LYR] https://www.capcut.com/help/entrance-to-auto-lyrics
- [TTS] https://www.capcut.com/help/text-to-speech-feature
- [EMOJI] https://www.capcut.com/id-id/help/caption-emoji-on-capcut
- [ANIM] https://autoae.online/blog/how-to-do-text-animation-in-capcut-pc
- [PRESET] https://capcutguide.com/capcut-text-presets/
- [TXFX] https://www.capcut.com/explore/text-effects-templates
- [CURVE] https://capcut.com/resource/create-curved-text
- [BRAND] https://capcut.com/resource/manage-brand-assets
- [KAP] https://www.kapwing.com/resources/how-to-get-capcut-caption-styles-and-best-alternatives/
- [DESC] https://descript.com/blog/article/capcut-captions-arent-free-anymore-heres-a-better-option
- [SHOT] https://shotkit.com/add-text-capcut/
- [GK] general knowledge of CapCut desktop (not confirmed on a page during this audit)

## Text, typography and captions

### TX-001 Add default text at the playhead
- CapCut: Text > Add text > "Default text" drops a text clip at the playhead on a free track; you can also drag it onto the timeline.
- Sources: [SHOT], [GK]
- Status: FULL
- CreatorLand: `TextLibrary.tsx` `addTextAtPlayhead` ("Default text" and "Title" cards) -> `createTextClip` + `findOrCreateTrackFor` + `addClip`. Covered by e2e (`tests/e2e/text.e2e.cjs`). Click only: you can't drag the card (see TP-020).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Clicking "Default text" adds one text clip at the playhead and selects it.

### TX-002 Edit text content in the properties panel
- CapCut: Text > Basic has a multi-line text box. Edits show up live on the canvas.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `TextProperties.tsx` textarea -> `setTextContent` (re-times caption words via `retimeWords`). Typing merges into one undo step.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Typing changes the preview and the export. One undo reverts the typing burst.

### TX-003 Edit text directly on the canvas
- Completion: **FULL** in batch 2: double-click text in the player to edit in place
- CapCut: Double-click a text layer in the player to get a caret and type straight onto the canvas.
- Sources: [GK]
- Status: MISSING
- CreatorLand: In `CanvasOverlay.tsx` `onDoubleClick`, a double-click only toggles crop for video/image. On a text hit it does nothing.
- Approach: On a double-click that hits text, place a positioned `<textarea>` over the layer box. Use the same transform as the box, the CSS font from TextProps and transparent text over the canvas render, or hide the layer while editing. Commit through `setTextContent` with a merge key. Esc or a click outside ends editing.
- Deps: TX-002 | Complexity: M | Priority: P1
- Acceptance: Double-clicking a title in the preview lets you type. The new text appears in the clip and is one undo step.

### TX-004 Choose a font from installed system fonts
- CapCut: The font list holds CapCut cloud fonts plus system fonts. It has a search box, shows each name in its own face, and has a favourites tab.
- Sources: [SHOT], [GK]
- Status: FULL
- CreatorLand: `src/main/text/fonts.ts` scans the system font folders and reads name tables. `fonts.ts` `useFonts`. A plain `<select>` in `TextProperties.tsx` shows each name in its own face. The macOS folders still need a manual check (CHECKLIST §9).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Picking any installed family changes the preview and the export identically.

### TX-005 Font search, favourite fonts and recent fonts
- Completion: **FULL** in batch 2: font search, favourites, recents
- CapCut: The font dropdown has a search field, a starred "Favorites" list and recently used fonts.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The `<select>` has no search, favourites or recent list. With hundreds of fonts it is slow to use.
- Approach: Replace the select with a combobox: a filter input plus a virtualised list. Store favourites and recent fonts in a renderer prefs store kept in userData (same pattern as `freezePref.ts` or shortcuts). Reuse the TP-010 favourites store.
- Deps: TP-010 | Complexity: S | Priority: P1
- Acceptance: Typing "hel" narrows the list to Helvetica families. A starred font stays at the top after a restart.

### TX-006 Use a custom font file and warn about missing fonts
- Completion: **FULL** in batch 3: stream 3D
- CapCut: You can add a local font (mobile "Import font"; desktop uses installed fonts plus uploaded ones). Opening a project whose font is missing shows a substitute and a warning.
- Sources: [PRESET] (notes that fonts are not embedded), [GK]
- Status: MISSING
- CreatorLand: Only system-installed fonts work. You can't add a .ttf/.otf from inside the app. Fonts are not bundled into templates or projects. When a font is missing it silently falls back (`fontList` prepends the missing name).
- Approach: Add a main IPC `text:importFont` that copies the file into `~/Movies/CreatorLand/Library/Fonts` and registers it in the renderer with `FontFace` (both the preview and the export renderer use the canvas). Add that folder to `fontDirectories`. On project open, compare the fonts used with `listFonts` and toast the missing families.
- Deps: TX-004 | Complexity: M | Priority: P2
- Acceptance: An imported .otf can be picked and renders in an MP4 export. A project that uses a missing font shows a warning naming it.

### TX-007 Font size, weight, italic and underline
- CapCut: Basic panel: size slider, bold/italic/underline toggles.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `TextProps.fontSize/fontWeight/italic/underline`; the UI is in `TextProperties.tsx`; drawn by `drawText.ts`. Weight, italic and underline are not asserted in e2e (CHECKLIST row 186 is marked 🟡). Strikethrough is missing.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: An e2e test toggles italic and underline and sees an underline pixel row in the export.

### TX-008 Case options
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Case buttons for uppercase, lowercase and title case (newer builds).
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Only `uppercase` (the All caps toggle). `layout.ts` `displayText`.
- Approach: Replace `uppercase?: boolean` with `textCase?: 'none'|'upper'|'lower'|'title'` and handle the new values in `displayText`. Migrate the boolean.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Title case turns "game set match" into "Game Set Match" in both the preview and the export.

### TX-009 Alignment and vertical text
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Left, centre, right and justify, plus top/middle/bottom alignment in the box and a vertical (top-to-bottom) writing direction.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: `align: left|center|right` and edge anchoring (`anchor: 'align'`). No justify, no vertical alignment and no vertical writing.
- Approach: Add `direction: 'horizontal'|'vertical'` to `layoutText`: stack glyphs per column, the same way as the curved-text glyph path (`ArcGlyph`). Justify spreads the leftover width across word gaps.
- Deps: none | Complexity: M | Priority: P3
- Acceptance: Vertical text draws one character per row and the resolver box matches the drawn bounds.

### TX-010 Letter spacing and line spacing
- CapCut: Character spacing and line spacing sliders.
- Sources: [GK]
- Status: FULL
- CreatorLand: `letterSpacing` and `lineHeight` in TextProps. Unit-tested via `layoutText`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Already covered.

### TX-011 Resize the text box by dragging and auto-wrap
- Completion: **FULL** in batch 2: drag side handles to set wrap width
- CapCut: Dragging the side handles of a text box changes the wrap width instead of scaling the glyphs. The corner handle scales.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: `wrapWidth` is only a number field. All canvas handles scale the layer (`CanvasOverlay.tsx`).
- Approach: For text layers, make the side handles in `CanvasOverlay` write `text.wrapWidth` (as a fraction of the canvas width) instead of `scaleX`. Keep the corner handles as scale.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Dragging the right edge of a long title rewraps it onto 2 lines at the same font size.

### TX-012 Solid text colour
- CapCut: Colour swatches, a colour picker and an eyedropper.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `TextProps.color` is set with a native `<input type=color>`. The picker has no eyedropper on the canvas and no swatch row (see TP-015).
- Deps: TP-015 | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### TX-013 Gradient text fill
- Completion: **FULL** in batch 2: gradient text fill
- CapCut: The colour panel offers gradient fills (preset gradients plus an editable gradient) for text.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `color` is a single string.
- Approach: Add `fill?: {type:'gradient'; stops; angle}` to TextProps. In `drawText.ts`, build a `createLinearGradient` over the layout box. Because the export goes through the same function, the export gets it for free.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A red-to-blue gradient title shows red on the left and blue on the right in the PNG export.

### TX-014 Text outline (stroke)
- CapCut: Stroke toggle with colour and thickness.
- Sources: [SHOT]
- Status: FULL
- CreatorLand: `stroke {enabled,color,width}`. E2E checks the outline pixels.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered.

### TX-015 Several strokes (double outline)
- Completion: **FULL** in batch 2: up to 3 extra outlines
- CapCut: Word-art styles stack 2-3 outlines in different colours (for example a white inner and a black outer outline).
- Sources: [TXFX], [GK]
- Status: MISSING
- CreatorLand: Only one stroke.
- Approach: Add `extraStrokes?: {color,width}[]` and draw them from the widest to the narrowest in `drawText.ts` before the fill.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Two strokes render as two distinct rings around the glyphs.

### TX-016 Background box
- CapCut: Background with colour, opacity, roundness, height and width padding, and a per-line style.
- Sources: [GK]
- Status: FULL
- CreatorLand: `background {enabled,color,opacity,padding,radius}`. E2E checks the box pixels. No per-line "hug" style. Padding is one value, not separate width and height.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered. A per-line box would be an enhancement (P3).

### TX-017 Text shadow
- CapCut: Shadow with colour, opacity, blur, distance and angle.
- Sources: [GK]
- Status: FULL
- CreatorLand: `shadow` with offsetX/Y, blur and opacity. E2E-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TX-018 Glow
- Completion: **FULL** in batch 2: text glow
- CapCut: The text "Glow" option (colour, intensity, range) is used heavily by creators for neon titles.
- Sources: [GK]
- Status: MISSING
- CreatorLand: No glow. A shadow with zero offset and a big blur only approximates it, with one pass.
- Approach: Add `glow?: {color,blur,strength}` and draw the text 2-3 times with `shadowBlur` and no offset under the fill in `drawText.ts`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A neon preset shows coloured pixels around the glyphs whose strength falls off with distance.

### TX-019 Built-in one-click text style presets
- Completion: **FULL** in batch 2: 22 original one-click text styles (e2e 2a-text)
- CapCut: Text > Basic shows a grid of ready styles (colour + stroke + shadow + background combinations) that apply in one click.
- Sources: [PRESET], [GK]
- Status: MISSING
- CreatorLand: Only caption style presets (`CAPTION_STYLE_PRESETS`, word animation) and graphic templates. There is no grid of plain text looks.
- Approach: Add `TEXT_STYLE_PRESETS: Partial<TextProps>[]` in `core/text` and a chip grid in `TextStyleSection` that merges the preset into the clip's TextProps (keeping the content). Ship about 20 original styles.
- Deps: TX-013, TX-015, TX-018 for richer looks | Complexity: S | Priority: P1
- Acceptance: Clicking a style changes colour and stroke but not the content or position, in one undo step.

### TX-020 Word art (text effects)
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Text > Effects: a library of word-art looks (metallic, 3D extrude, textured, multi-colour, sticker-style).
- Sources: [TXFX]
- Status: MISSING
- CreatorLand: Nothing equivalent. CapCut's own effect assets are licensed (INFEASIBLE to copy), but original procedural ones can be made.
- Approach: Build on TX-013/015/018: add an image or texture fill (`createPattern`), a pseudo-3D extrude (draw the glyphs N times with an offset), and an inner bevel via the shadow composite. Ship original presets as data.
- Deps: TX-013, TX-015, TX-018 | Complexity: L | Priority: P2
- Acceptance: 10 original word-art presets render identically in the preview and the export (PSNR at least 35 dB).

### TX-021 Bubble text (speech bubbles and frames)
- Completion: **FULL** in batch 2: 6 bubble/frame shapes
- CapCut: Text > Bubble: decorative frames and speech balloons behind the text that resize with it.
- Sources: [GK]
- Status: MISSING
- CreatorLand: Shapes exist (`ShapeKind` rectangle/ellipse/triangle/star/arrow/line), but there is no bubble shape that follows the text box.
- Approach: Add `bubble?: {kind, color, stroke, tail}` to TextProps and draw it in `drawText.ts` around the layout box (a rounded rectangle or ellipse with a tail path). Alternatively, add bubble shapes and group them via templates.
- Deps: none | Complexity: M | Priority: P2
- Acceptance: A bubble grows when the text gets longer. The tail position can be set.

### TX-022 Curved text
- CapCut: Curve slider from -100 to 100.
- Sources: [CURVE]
- Status: FULL
- CreatorLand: `curve` in TextProps, `layout.ts` arc glyphs, `CurveSection` UI. Unit and e2e tested, including the export.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TX-023 Style part of a text (per-word or per-character)
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Select some words in the text box and change their colour, size or font only (desktop rich-text editing).
- Sources: [GK]
- Status: ARCH
- CreatorLand: TextProps is one style per clip. Only animated captions colour single words, and only through `wordStyle`.
- Approach: Add `runs?: {start,end,overrides:Partial<TextStyle>}[]` to TextProps. Teach `layoutText` and `drawText` to measure and draw runs (the word-by-word path in `drawText` already draws word by word). Keep `retimeWords`-style diffing so runs follow edits. The UI needs a selection in the textarea (or in TX-003).
- Deps: TX-003 | Complexity: L | Priority: P1
- Acceptance: Colouring one word yellow in a white sentence survives typing elsewhere in the sentence and exports identically.

### TX-024 Text in/out animations
- CapCut: Animation tab with In, Out and Loop slots, each with a duration slider.
- Sources: [ANIM]
- Status: FULL
- CreatorLand: `AnimationRow` in `TextProperties.tsx` (fade, pop, rise, typewriter, slide x4, zoom in/out) with a duration in seconds. Resolver presets. E2E for typewriter.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered.

### TX-025 Text loop animations
- CapCut: Loop slot (blink, wave, shake, heartbeat...) with a speed control.
- Sources: [ANIM]
- Status: FULL
- CreatorLand: `EffectsProperties.tsx` loop select (`LOOP_PRESETS`: pulse, bounce, spin, wiggle, float, swing, heartbeat, flicker) shows for text too. Note that `AnimationSection` (keyframe presets) is NOT shown for text (`PropertiesPanel.tsx` l.148 excludes text).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered. Consider showing the keyframe presets for text too (S).

### TX-026 Larger per-character animation library
- Completion: **FULL** in batch 2: 10 per-letter / per-word animations
- CapCut: Dozens of character-level presets: wave, flip-up, blur-in, glitch, scramble, bounce letters, ink, trail, fold.
- Sources: [ANIM]
- Status: PARTIAL
- CreatorLand: 11 in and 11 out presets. The only character-level one is typewriter (`textReveal`).
- Approach: Generalise `textReveal` into a per-glyph transform callback: drawText already has a glyph loop for curved text. Add per-glyph offset, scale, opacity and blur with a stagger. Make 10-15 original presets as data plus a pure function in core so they can be unit-tested.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: The "Wave in" preset lifts letters in sequence, and the frame at t is identical in the preview and the export.

### TX-027 Keyframe text-specific properties
- Completion: **FULL** in batch 2: keyframable font size, spacing, outline, box, colours
- CapCut: Keyframes on text colour, size, stroke and background as well as on transform.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: `ANIMATABLE_PROPERTIES` (`core/animation/properties.ts`) holds only transform, opacity, crop, mask, colour and volume. There is no `text.*` path.
- Approach: Add `text.fontSize`, `text.letterSpacing`, `text.stroke.width`, `text.background.opacity` and `text.curve` (numbers) to the list. For colours, add a colour interpolation in `resolve.ts`.
- Deps: none | Complexity: M | Priority: P2
- Acceptance: A keyframed letter spacing from 0 to 50 animates in the preview and the export.

### TX-028 Motion tracking for text
- CapCut: Text > Tracking makes text follow a tracked object.
- Sources: [GK]
- Status: FULL
- CreatorLand: CHECKLIST §19, "Attach text/sticker/clip to a track" (`core/tracking`), unit and e2e tested.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TX-029 Text to speech
- Completion: **FULL** in batch 3: neural TTS (Kokoro)
- CapCut: Text > Text-to-speech: pick a voice character, change the speed, and apply it to the selected text clip(s). An audio clip is generated under the text.
- Sources: [TTS]
- Status: PARTIAL
- CreatorLand: `AiPanel.tsx` "Text to speech" with a voice and a rate. "Read selected text" uses `speak(..., fromSelection)` to place the speech at each clip's start. macOS `say` only. Tested with a fake `say`. Real voices are unverified (CHECKLIST §18).
- Approach: Verify on a Mac (MAC-TEST). Add a per-clip "Text to speech" button in TextProperties. Expose the language filter for voices (`englishVoices` is currently all voices).
- Deps: TX-030, TX-031 | Complexity: S | Priority: P1
- Acceptance: On macOS, the selected caption makes a WAV clip starting at the caption's start, audible in the export.

### TX-030 Keep speech linked to its text and update it after edits
- Completion: **FULL** in batch 3: stream 3D
- CapCut: The generated speech is linked to its text clip. After editing the text, "Update speech" regenerates the audio.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The speech becomes an unlinked audio clip. Editing the text leaves the old audio.
- Approach: Store `ttsSource {textClipId, voice, rate, contentHash}` on the audio clip. Show an "Update speech" badge in TextProperties when the hash differs and replace the media through `replaceClipMedia`.
- Deps: TX-029 | Complexity: S | Priority: P2
- Acceptance: After editing a caption, "Update speech" swaps the audio clip and keeps its start, in one undo step.

### TX-031 Natural voices (neural text to speech)
- Completion: **FULL** in batch 4: same as AI-015 (Kokoro local TTS)
- CapCut: Dozens of natural cloud voices and characters, plus custom voice clone.
- Sources: [TTS]
- Status: EXTERNAL
- CreatorLand: Only macOS system voices. Local open models exist: Piper (MIT, ONNX, many languages) and Kokoro-82M (Apache-2.0, ONNX). Both run on onnxruntime-node, which is already shipped.
- Approach: Add a model in `shared/ai.ts` with an optional download. Run it in the existing AI worker and output a WAV, then reuse `placeSpeech`. Voice cloning (XTTS, Coqui licence) is P3.
- Deps: TX-029, AI worker | Complexity: M | Priority: P2
- Acceptance: With Kokoro downloaded, "Add speech" works offline on a non-macOS-voice path and is under 1 s per sentence on an M1.

### TX-032 Auto captions from speech
- CapCut: Captions > Auto captions: pick the spoken language and generate a caption track from the audio.
- Sources: [CAP]
- Status: PARTIAL
- CreatorLand: `AiPanel.tsx` "Generate captions" -> Whisper (tiny/base/small) in the worker -> `segmentsToCues` -> `insertCaptionTrack`. The pipeline is e2e-tested with a fake recognizer. Real Whisper accuracy and word timestamps are untested (CHECKLIST §18).
- Approach: Run MAC-TEST with real models. Add a Whisper medium/turbo option for accuracy.
- Deps: AI worker | Complexity: S | Priority: P0
- Acceptance: A 60 s English talking-head clip captions with fewer than 10% word errors and cues aligned within 0.3 s.

### TX-033 Choose what to caption (source)
- CapCut: Caption all clips, selected clips, or voiceover only.
- Sources: [CAP], [BATCH]
- Status: FULL
- CreatorLand: `captionScope()` captions the selected clips, or all clips with sound when nothing is selected.
- Deps: TX-032 | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### TX-034 Spoken language choice
- CapCut: Spoken-language dropdown and an auto-detect option.
- Sources: [BIL]
- Status: PARTIAL
- CreatorLand: `CAPTION_LANGUAGES` plus "Detect automatically", passed to Whisper. Untested without the model.
- Approach: Verify with real models.
- Deps: TX-032 | Complexity: S | Priority: P1
- Acceptance: A Spanish clip with "Spanish" selected gives Spanish text.

### TX-035 Replace existing captions when regenerating
- Completion: **PARTIAL** in batch 2: replace captions on regenerate: unit-tested, UI path needs a real Whisper model
- CapCut: The "Clear current captions" checkbox replaces the old caption track instead of stacking a new one.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `insertCaptionTrack` always adds a new "Captions" track.
- Approach: Add an option that deletes the clips on the existing caption tracks covering the scope before inserting (one undo step).
- Deps: TX-032 | Complexity: S | Priority: P2
- Acceptance: Generating twice with the option on leaves one caption track.

### TX-036 Translated and bilingual captions
- Completion: **PARTIAL** in batch 4: same as AI-003
- CapCut: Auto captions can translate into a target language and show both lines (original plus translation) as bilingual subtitles.
- Sources: [BIL]
- Status: EXTERNAL
- CreatorLand: Only Whisper's translate-to-English (`translate` checkbox), which replaces the original. No other target languages and no two-line bilingual layout.
- Approach: Use a local MT model via transformers.js in the AI worker, such as Marian opus-mt (Apache-2.0) per language pair or NLLB-200-distilled-600M (CC-BY-NC, so check the licence). Create a second subtitle track with the same cue times, or a second line, with a style option for line 2 (smaller, different colour).
- Deps: TX-032, AI worker | Complexity: M | Priority: P2
- Acceptance: An English clip with "Bilingual: Spanish" gets cues with an English line and a Spanish line at the same timings.

### TX-037 Caption list editor
- CapCut: The Captions panel lists every line with its time. Click a line to jump there, edit it inline, and the timeline updates.
- Sources: [BATCH]
- Status: FULL
- CreatorLand: The "Subtitles" section in `TextLibrary.tsx`: cue list with the time button (jumps the playhead), a textarea per cue, delete, add at the playhead, and a track selector. The active cue is highlighted.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### TX-038 Edit caption timing in the list
- Completion: **FULL** in batch 2: per-cue start/end fields
- CapCut: Each line's start and end can be adjusted in the caption editor as well as by dragging on the timeline.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Timing can only be changed by dragging or trimming clips on the timeline. Per-word In/Out exists in `CaptionAnimation.tsx`.
- Approach: Add start and end timecode fields per cue row that call the existing trim and move ops, clamped by neighbours.
- Deps: TX-037 | Complexity: S | Priority: P2
- Acceptance: Typing an end time of 00:03.50 on cue 1 trims that clip without overlapping cue 2.

### TX-039 Split or merge caption lines
- Completion: **FULL** in batch 1: split/merge captions
- CapCut: In the caption editor, Enter at the cursor splits a line in two (time split by words), and "merge" joins a line with the next.
- Sources: [GK]
- Status: MISSING
- CreatorLand: A timeline split cuts the time, but both halves keep the FULL text (word timing is split by `splitCaptionWords`, but the content isn't). There is no merge.
- Approach: Add `splitCue(p, clipId, charIndex)`: the cut time comes from the word timings (`words`), or proportionally from characters, and each half gets its own text. Add `mergeCues` (concatenate the content and words, extend the end). Bind Enter at the textarea caret and a merge button.
- Deps: TX-037 | Complexity: M | Priority: P1
- Acceptance: Splitting "hello there world" after "there" gives two clips, "hello there" and "world", with the cut at the start of "world".

### TX-040 Batch edit or delete several captions
- Completion: **FULL** in batch 1: batch select/delete captions
- CapCut: Multi-select lines (Ctrl/Cmd for single lines, Shift for ranges) to restyle, delete or replace them together.
- Sources: [BATCH], [BATCHTXT]
- Status: PARTIAL
- CreatorLand: "Apply this style to all subtitles" (`applySubtitleStyleToTrack`, which copies the whole text style AND the visual/position) and track-wide caption animation. Selected clips are highlighted in the cue list, but the list itself has no multi-select, no "delete selected" and no style that applies to only the selection.
- Approach: Add Cmd/Shift-click selection in the cue list (it already reflects the timeline selection). Add "Delete selected" and "Apply style to selected", reusing `applySubtitleStyleToTrack` with an id filter. Add a toggle to copy the style without the position.
- Deps: TX-037 | Complexity: S | Priority: P1
- Acceptance: Selecting cues 2-4 and applying a style changes only those three.

### TX-041 Find and replace in captions and text
- Completion: **FULL** in batch 1: find & replace in captions/text
- CapCut: Find & replace in the caption editor (desktop) fixes a misheard name everywhere.
- Sources: [BATCH]
- Status: MISSING
- CreatorLand: Nothing.
- Approach: Add a pure core op `replaceInText(p, trackIds, find, replace, {caseSensitive, wholeWord})` that runs `setTextContent` per clip, so the word timing is kept by `retimeWords`. Add a search bar over the cue list with a match count and next/previous.
- Deps: TX-037 | Complexity: S | Priority: P1
- Acceptance: Replacing "Nadel" with "Nadal" changes every matching cue in one undo step and keeps word timings for the unchanged words.

### TX-042 Line length and caption length settings
- Completion: **FULL** in batch 1: caption length presets + re-split
- CapCut: Caption options for the number of characters or words per line and lines per caption ("single line" or "short" styles for Shorts).
- Sources: [KAP], [GK]
- Status: PARTIAL
- CreatorLand: `CueOptions.maxChars/maxSeconds/minSeconds` exist in `core/ai/captions.ts` (default 42) but are not shown in the UI. Existing captions can't be re-chunked.
- Approach: Add a "Caption length" select (Short 1-3 words / Medium 20 chars / Standard 42) to the AI panel that passes `CueOptions`. Add a "Re-split track" op that rebuilds cues from the stored word timings.
- Deps: TX-032 | Complexity: S | Priority: P1
- Acceptance: "Short" gives cues of at most 3 words, and re-splitting a track keeps the word timings.

### TX-043 Animated word-by-word caption styles
- CapCut: Caption templates and styles where the spoken word lights up, pops or gets a box (karaoke style).
- Sources: [KAP], [DESC]
- Status: FULL
- CreatorLand: `words.ts` `WORD_ANIMATIONS` (highlight, pop, box, karaoke, word by word, bounce, one word), `CAPTION_STYLE_PRESETS` (7), `CaptionAnimation.tsx`, editable word timing. The export matches the preview (e2e). The quality of real Whisper word timing is part of TX-032.
- Deps: TX-032 | Complexity: S | Priority: P0
- Acceptance: Covered.

### TX-044 Highlight keywords automatically
- Completion: **FULL** in batch 2: automatic keyword highlight (heuristic)
- CapCut: "Highlight keywords" colours the important words in captions automatically (AI).
- Sources: [KAP], [GK]
- Status: MISSING
- CreatorLand: No per-word emphasis apart from the current spoken word.
- Approach: Add `CaptionWord.emphasis?: boolean` and draw emphasised words with the word-style colour all the time. Picking the words can be done with a heuristic (longest or rare nouns using a stop-word list, numbers, proper nouns) and no model. A local LLM is optional. Clicking a word in the timing list toggles it by hand.
- Deps: TX-043 | Complexity: M | Priority: P2
- Acceptance: Toggling the word "match" keeps it yellow for the whole cue in the preview and the export.

### TX-045 Emoji in captions automatically
- Completion: **FULL** in batch 3: stream 3D
- CapCut: The caption emoji option adds emojis that fit the words.
- Sources: [EMOJI]
- Status: MISSING
- CreatorLand: Emoji typed by hand render through the system emoji font, but nothing adds them automatically.
- Approach: Use a keyword-to-emoji table (offline, an open emoji keyword dataset such as emojilib, MIT) and insert at most one emoji per cue. As an alternative, make it a sticker: rasterise the emoji to an image clip above the caption.
- Deps: TX-032 | Complexity: S | Priority: P3
- Acceptance: The cue "I love pizza" gets a pizza or heart emoji at most once.

### TX-046 Remove filler words from captions and clips
- Completion: **FULL** in batch 4: filler word removal
- CapCut: The transcript tool finds filler words ("um", "uh") and pauses and removes them from the captions and the video.
- Sources: [DESC], [GK]
- Status: MISSING
- CreatorLand: Whisper drops most fillers. Nothing removes them from the timeline.
- Approach: Use word timings to find filler tokens and gaps, then build split and ripple-delete ops (reuse the timeline `rippleDelete`). Whisper often hides fillers, so prompt it with a filler-heavy initial prompt. Overlaps with transcript editing (TX-047).
- Deps: TX-032, TX-047 | Complexity: M | Priority: P2
- Acceptance: A clip with 3 marked "um"s loses those 3 spans after one click, and the captions stay in sync.

### TX-047 Edit the video by editing the transcript
- Completion: **FULL** in batch 1: edit video by editing transcript
- CapCut: Delete words or sentences in the transcript to cut the matching video ("text-based editing" or transcript editing).
- Sources: [DESC], [GK]
- Status: MISSING
- CreatorLand: Not present. Word timing exists (`CaptionWord`) and is mapped through clip speed and reverse (`core/ai/captions.ts`).
- Approach: Add a transcript view that maps each word to its source media time. Deleting a word range splits and ripple-deletes the matching span on the source clip and its linked audio. Reuse the speed mapping. It may also belong to the editing or AI category.
- Deps: TX-032 | Complexity: L | Priority: P1
- Acceptance: Deleting a sentence in the transcript removes the matching 2.3 s from the video, in one undo step.

### TX-048 Auto lyrics
- CapCut: Text > Auto lyrics recognises song lyrics into a timed lyrics track (karaoke styles).
- Sources: [LYR]
- Status: PARTIAL
- CreatorLand: Auto captions can run on any audio clip with Whisper, but there is no lyrics mode. Whisper on mixed music is weak without vocal isolation.
- Approach: Add a "Lyrics" mode: separate the vocals first with a local model (Demucs or htdemucs ONNX, MIT), then run Whisper with `keepAnnotations=false` and line-based cues. Default to the karaoke style.
- Deps: TX-032, audio separation (EXTERNAL) | Complexity: M | Priority: P3
- Acceptance: A sung clip gives lines that are at least 70% correct, timed within 0.5 s.

### TX-049 Import SRT
- CapCut: Import a subtitle file into a caption track.
- Sources: [GK]
- Status: FULL
- CreatorLand: `srt.ts` `parseSrt` (BOM, CRLF, tags, encodings), `importSubtitleCues`, IPC `subtitles:open`. E2E-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TX-050 Import other subtitle formats (VTT, ASS, LRC, TXT)
- Completion: **FULL** in batch 2: import VTT/ASS/LRC/TXT
- CapCut: Desktop imports SRT, LRC and ASS.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The dialog filter only allows `srt` (`src/main/text/ipc.ts`).
- Approach: Add parsers in `core/text` (VTT is close to SRT; LRC is line times only, so an end is the next line's start; ASS takes Dialogue lines and strips override tags) that return `SubtitleCue[]`. Extend the file filter.
- Deps: TX-049 | Complexity: S | Priority: P2
- Acceptance: Importing a .vtt and an .lrc gives the expected number of cues and times.

### TX-051 Export captions as SRT
- CapCut: Export captions as SRT or TXT from the export dialog.
- Sources: [GK]
- Status: FULL
- CreatorLand: `serializeSrt` and `subtitles:save` from the Subtitles section. E2E-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TX-052 Export captions as TXT or VTT, and from the export dialog
- Completion: **FULL** in batch 2: export captions SRT/VTT/TXT
- CapCut: The export dialog has a "Captions" checkbox with a format (SRT/TXT) next to the video export.
- Sources: [GK]
- Status: MISSING
- CreatorLand: SRT only, and only from the Text tab. The video export dialog has no caption option.
- Approach: Add serialisers for TXT (plain lines) and VTT. In `features/export`, add a "Captions file" checkbox that writes the sidecar next to the video after the job finishes.
- Deps: TX-051 | Complexity: S | Priority: P2
- Acceptance: Exporting with "Captions: SRT" writes `video.srt` next to `video.mp4`.

### TX-053 Soft (switchable) subtitles in the exported video
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Not a core CapCut feature (it burns captions in). Desktop users want MP4/MOV with a subtitle stream for YouTube or players.
- Sources: [GK]
- Status: MISSING
- CreatorLand: Captions are always burned in (they are text clips).
- Approach: An option in the export settings: "Captions: burned / soft track / both". For soft, skip subtitle tracks in the compositor and mux the SRT with FFmpeg `-c:s mov_text` (MP4) or `srt` (MKV) in `src/main/export`.
- Deps: TX-051 | Complexity: S | Priority: P3
- Acceptance: ffprobe shows a subtitle stream, and the frames have no burned text.

### TX-054 Caption track visibility, lock and delete
- CapCut: The caption track can be hidden, locked or deleted like any track.
- Sources: [GK]
- Status: FULL
- CreatorLand: Captions are a normal text track (`subtitles: true`), and the track header menu covers this (`TrackHeader.tsx`).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by the general track tests.

### TX-055 Caption position and safe area for all captions
- Completion: **FULL** in batch 2: linked caption positions + platform safe area
- CapCut: Moving one caption moves the whole caption track (captions are linked in position), and there are safe-zone guides for TikTok/Shorts UI.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Position is copied to every cue only when you press "Apply this style to all subtitles" (it clones `visual`). Moving one cue on the canvas moves only that cue. Safe-zone overlays may belong to the preview category.
- Approach: Add a "Link caption positions" track flag (default on for caption tracks). A transform edit on one cue then writes `visual.transform.x/y` to all cues in the same store op.
- Deps: TX-040 | Complexity: S | Priority: P1
- Acceptance: Dragging cue 5 up moves all cues on that track up by the same amount, in one undo step.

### TX-056 Automatic spell check in text fields
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Not prominent. A common desktop expectation is red underlines while correcting captions.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Plain `<textarea>`s. Chromium's spellcheck depends on the Electron session and is not configured.
- Approach: `session.setSpellCheckerLanguages` and a context-menu "replace with suggestion" through `webContents.on('context-menu')`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: A misspelt caption word is underlined, and right-click offers a fix.

## Templates, presets and reusable assets

### TP-001 Built-in text and graphic templates
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Text > Text templates: hundreds of animated title, lower-third, subscribe and caption templates in categories.
- Sources: [TXFX]
- Status: PARTIAL
- CreatorLand: `BUILT_IN_TEMPLATES` (7: title, title + subheading, YouTube title, lower third, player intro, tennis scoreboard, subtitle), `insertTemplate` groups the clips, thumbnails in `TemplateThumb.tsx`. CapCut's own template library is licensed and online (INFEASIBLE). Growth has to come from original templates.
- Approach: Write 30-50 original templates as data (they can use the TX-026 animations and TX-019 styles). Add categories and search (TP-003).
- Deps: TX-019, TX-026, TP-003 | Complexity: M | Priority: P1
- Acceptance: At least 30 built-ins across at least 5 categories, each inserting valid grouped clips (unit test that loops over all of them).

### TP-002 CapCut online template and asset library
- CapCut: Cloud libraries of video templates, text templates, stickers, music and stock, refreshed weekly.
- Sources: [TXFX]
- Status: INFEASIBLE
- CreatorLand: Offline app. Licensed content can't be copied.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a. Covered by user packs (TP-016) and original built-ins.

### TP-003 Search and categories for text templates
- Completion: **FULL** in batch 2: text template search + categories
- CapCut: Category tabs (Trending, Titles, Social...) and a search for templates.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `GraphicTemplate.category` exists ('title'|'lower-third'|'scoreboard'|'subtitle'|'custom'), but `TemplatesSection` shows a flat grid with no chips or search. Stickers, effects and filters already use `CategoryChips` and `SearchBox` (`effects/LibraryGrid.tsx`).
- Approach: Reuse `CategoryChips` and `SearchBox` in `TextLibrary.tsx`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Typing "lower" shows only lower-third templates.

### TP-004 Save the selection as a text template
- CapCut: Save a text style or text template as "Mine" for reuse.
- Sources: [PRESET]
- Status: FULL
- CreatorLand: `templateFromClips` and `textTemplates:save` -> `<userData>/text-templates.json`. Saved templates appear under "My templates". Unit and e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-005 Rename, duplicate and reorder user templates
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Long-press or right-click a saved item to rename or delete it.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: The context menu has only "Add at playhead" and "Delete template" (`TextLibrary.tsx`). Edit templates have a similar set.
- Approach: Add "Rename…" (save with the same id) and "Duplicate" to both template menus. The stores already overwrite by id.
- Deps: TP-004 | Complexity: S | Priority: P3
- Acceptance: Renaming a template persists after a restart.

### TP-006 Edit templates with placeholders (intro, outro, edit, overlay)
- CapCut: CapCut templates: replaceable media slots, "Use template", fill with your clips.
- Sources: [GK]
- Status: FULL
- CreatorLand: `core/templates/editTemplates.ts`, `TemplatesTab.tsx`, `ApplyTemplateDialog.tsx` (fill the slots, choose the placement, ripple). Unit and e2e tested (`templates.e2e.cjs`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-007 Editable text fields in edit templates
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Template text slots are listed in the "Use template" flow so you can retype the titles without touching the timeline.
- Sources: [GK]
- Status: MISSING
- CreatorLand: `slots` are only media clips (`'mediaId' in c`). Text has to be edited after inserting.
- Approach: Add `textSlots: Id[]` to `EditTemplate`, plus text inputs in `ApplyTemplateDialog` that call `setTextContent` on the copied clips during `applyEditTemplate`.
- Deps: TP-006 | Complexity: S | Priority: P2
- Acceptance: Applying an intro with the title field "Match day" makes the inserted title read "Match day".

### TP-008 Replace clip, keeping its effects
- CapCut: Right-click > Replace keeps the length, effects and keyframes.
- Sources: [GK]
- Status: FULL
- CreatorLand: `ReplaceClipDialog.tsx` and `core/timeline/replaceMedia.ts`, in the clip context menu.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-009 Project templates (new from template)
- CapCut: Start a new project from a saved draft or template.
- Sources: [GK]
- Status: FULL
- CreatorLand: `.cland` templates in `~/Movies/CreatorLand/Templates`. `HomeScreen.tsx` `api.project.listTemplates`. E2E-tested (CHECKLIST row 246).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TP-010 Favourites (stars) across libraries
- Completion: **FULL** in batch 2: favourites in every library (e2e libraries)
- CapCut: Star or heart any effect, filter, transition, sticker, sound, text template, animation or font. They appear under "Favorites" in each tab.
- Sources: [GK]
- Status: MISSING
- CreatorLand: No favourites anywhere (a grep for favorite/starred finds nothing).
- Approach: Add a `favorites` prefs store (`{kind: id[]}`) persisted via a small main IPC in userData. Add a star button on `LibraryGrid` `Card` and template cards, plus a "Favorites" chip in `CategoryChips`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A starred filter shows under "Favorites" in the Filters tab after a restart.

### TP-011 Recently used items
- Completion: **FULL** in batch 2: recently used
- CapCut: The libraries show recently used effects, stickers, text templates and fonts first.
- Sources: [GK]
- Status: MISSING
- CreatorLand: Nothing.
- Approach: Same store as TP-010: push on apply (in `effects/apply.ts`, `insertTemplate` and the sticker add), cap at 12, and show a "Recent" chip.
- Deps: TP-010 | Complexity: S | Priority: P2
- Acceptance: After applying "Blur", the Effects "Recent" chip lists Blur first.

### TP-012 Save a text style as a preset
- Completion: **FULL** in batch 2: save text style presets
- CapCut: Text > Basic > "Save as preset" stores font, size, colour, stroke, shadow and background. It appears under Text > Presets (Mine).
- Sources: [PRESET]
- Status: MISSING
- CreatorLand: Only whole-clip templates (TP-004), which carry position and content. There are no style-only presets.
- Approach: Store `Partial<TextProps>` without content or words (and optionally the animations) in a userData JSON beside text-templates. Add a "Save style" button in `TextStyleSection` and a presets row next to the TX-019 built-ins. Applying one merges the style only.
- Deps: TX-019 | Complexity: S | Priority: P1
- Acceptance: A saved style applied to another text changes its look but not its content or position.

### TP-013 Save caption style templates
- Completion: **FULL** in batch 2: save caption style templates
- CapCut: Caption templates and styles that you can save and reuse across projects.
- Sources: [KAP]
- Status: MISSING
- CreatorLand: Only the built-in `CAPTION_STYLE_PRESETS`. A custom colour or word style can't be saved.
- Approach: Extend TP-012's store with `CaptionStylePreset` (text + wordStyle). Show user presets in the `CaptionAnimation.tsx` chips and in the AI panel style select.
- Deps: TP-012 | Complexity: S | Priority: P1
- Acceptance: A saved "My yellow pop" style can be chosen in "Generate captions" in a new project.

### TP-014 Custom presets for adjustments, effects, animation and audio
- Completion: **FULL** in batch 2: custom presets: effects stacks, animations, audio
- CapCut: Adjust > "Save preset" for colour settings (My presets). Effect and animation combinations and keyframe curves can also be saved.
- Sources: [GK]
- Status: MISSING
- CreatorLand: All presets are built in (`FILTER_PRESETS`, `EQ_PRESETS`, `KEYFRAME_PRESETS`, `CURVE_PRESETS`, `SPEED_PRESETS`). Users can import `.cube` LUTs (a partial substitute for colour).
- Approach: Add a generic `UserPresetStore<kind>` in main (one JSON per kind). Kinds: adjust and colour (`visual.adjustments` + `visual.color`), effect stack, EQ and speed curve. Add "Save as preset…" buttons in each section and list the presets beside the built-ins.
- Deps: TP-010 storage pattern | Complexity: M | Priority: P2
- Acceptance: A saved Adjust preset applied to another clip gives identical adjustment values.

### TP-015 Brand kit and saved colours
- Completion: **FULL** in batch 2: brand kit: colours, fonts, logos
- CapCut: Brand kit (CapCut web, Pro) holds brand colours, fonts and logos that can be reached from text and colour pickers. Colour pickers also show recent colours.
- Sources: [BRAND]
- Status: MISSING
- CreatorLand: The native colour input has no swatches. There are no brand assets.
- Approach: Add a custom colour picker component (HSV + hex + eyedropper via the `EyeDropper` API in Chromium) with a "Brand" and "Recent" swatch row persisted in userData. Brand fonts pin to the top of the font list (TX-005). Brand logos are a sticker pack (TP-016).
- Deps: TX-005, TP-016 | Complexity: M | Priority: P2
- Acceptance: Adding #FFCC00 to the brand kit makes it appear in every colour field, and the eyedropper picks a canvas pixel.

### TP-016 Built-in stickers and importing your own sticker packs
- CapCut: The Stickers tab has categories, search and thousands of animated stickers. You can upload your own images as stickers.
- Sources: [GK]
- Status: FULL
- CreatorLand: 60 original animated SVG stickers in 8 categories (`core/library/stickers.ts`), `StickersTab.tsx` with search and category chips, and pack import into `~/Movies/CreatorLand/Library/Stickers`. E2E-tested. The size of CapCut's library is INFEASIBLE (TP-002).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered.

### TP-017 Animated GIF and WebP stickers
- Completion: **FULL** in batch 1: animated GIF stickers play in preview + export
- CapCut: GIF/animated stickers (including GIPHY search) play in motion on the timeline.
- Sources: [GK]
- Status: DEFECTIVE
- CreatorLand: The pack import accepts `gif` and `webp` (`src/main/library/library.ts` l.30). But images are decoded with `new Image()` -> `createImageBitmap` (`preview/render/mediaSource.ts` l.53-60), which keeps only the FIRST frame. So animated GIF and WebP stickers show a still image in the preview and the export. WebM/MOV stickers go through the video path and should animate. GIPHY is online and INFEASIBLE.
- Approach: Decode animated images with WebCodecs `ImageDecoder` (in Chromium) into a frame list with durations, and treat them as looping video in `mediaSource`. Alternatively, transcode them on import to VP9-alpha WebM with FFmpeg (the alpha pipeline already exists for background removal).
- Deps: media pipeline | Complexity: M | Priority: P2
- Acceptance: A 10-frame GIF sticker shows different frames at t=0 and t=0.3 s in an exported MP4, and loops.

### TP-018 Emoji sticker category
- Completion: **PARTIAL** in batch 4: re-audit: 321 Noto emoji stickers
- CapCut: The Stickers tab has an Emoji section with the full system emoji set.
- Sources: [GK]
- Status: MISSING
- CreatorLand: There are 7 hand-drawn "emoji" faces. The system emoji set is not offered.
- Approach: Add an emoji grid (Unicode list with CLDR names for search). Pressing one rasterises it with the system emoji font on a 512 px canvas, then follows the same `library:storeSticker` path as the SVG stickers.
- Deps: TP-016 | Complexity: S | Priority: P3
- Acceptance: Searching "fire" and clicking it adds a 512 px emoji image clip on an overlay track.

### TP-019 Sticker and text animations (in, out, loop)
- CapCut: Stickers have In, Out and Loop animations like text.
- Sources: [GK]
- Status: FULL
- CreatorLand: Stickers are image clips with a default loop (`setLoopAnimation`). Loop, in and out presets are in `EffectsProperties` and `AnimationSection`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered.

### TP-020 Drag library items onto the timeline or preview
- Completion: **FULL** in batch 1: drag library items onto timeline
- CapCut: Drag any sticker, text template, effect, filter or transition onto a timeline position or a clip. The "+" button adds at the playhead.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Sounds can be dragged (`SoundsTab.tsx` `draggable`, `soundDrag.ts`). Text cards, text templates, stickers, effects and filters are click-only (`LibraryGrid` `Card` has no drag; template cards are buttons).
- Approach: Generalise `soundDrag.ts` into a typed library drag payload (`{kind, id}`). In `TimelinePanel`, drop handling resolves the time and track (use the existing insert-hint logic). Dropping an effect or filter onto a clip applies it to that clip.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: Dragging a sticker to 0:05 on V2 creates it there. Dragging a filter onto a clip applies it to that clip only.

### TP-021 Copy and paste attributes
- Completion: **FULL** in batch 1: copy/paste incl. text style
- CapCut: Right-click > Copy attributes / Paste attributes (choose which: adjust, filter, effects, animation, text style, speed, volume) onto one or many clips.
- Sources: [GK]
- Status: MISSING
- CreatorLand: The clip context menu (`TimelinePanel.tsx` l.465+) has Copy, Cut and Duplicate but no attribute paste. Only the subtitle "Apply style to all" exists.
- Approach: Add a clipboard `attributes` snapshot (the `visual` sub-objects, `text` style without content, `audio`, `speedCurve`) and a "Paste attributes…" dialog with checkboxes. Apply it with a core op `pasteAttributes(p, ids, snapshot, parts)` (unit-testable). Add the shortcut Cmd+Alt+V.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: Pasting "Filter + Adjust" from clip A onto clips B and C makes their adjustments equal A's, with transforms untouched, in one undo step.

### TP-022 Apply to all clips
- Completion: **FULL** in batch 1: Apply to all per section
- CapCut: "Apply to all" buttons for transitions, filters, animations and canvas background, which copy the setting to every main-track clip.
- Sources: [GK]
- Status: MISSING
- CreatorLand: A grep finds no "apply to all" outside subtitles. (Transitions may have their own; check with the effects category.)
- Approach: A core op that copies a property path from the source clip to every clip on the same track (or the main track). Add buttons in the Filter, Animation and Transition sections.
- Deps: TP-021 | Complexity: S | Priority: P1
- Acceptance: "Apply to all" on a filter sets the same filter on all 12 main-track clips.

### TP-023 Share and import templates or presets as files
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Templates are shared through the CapCut cloud and links.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Edit templates are `.cltemplate` files (copying the file into the folder works). Text templates live in one JSON in userData. There is no Import or Export button, and media isn't bundled (absolute paths).
- Approach: Add "Export template…" that packs the JSON and its media into a zip (`.cltemplatepack`) and "Import…" that unpacks it into the Library folder and rewrites paths. Do the same for text and style presets.
- Deps: TP-006, TP-012 | Complexity: M | Priority: P3
- Acceptance: A template exported on one machine imports on another with its media present.

### TP-024 Live preview of templates and animations on hover
- Completion: **FULL** in batch 2: hover preview of animations/templates in the player
- CapCut: Hovering a template, sticker or animation plays it in the thumbnail. Clicking an animation previews it on the selected clip.
- Sources: [GK]
- Status: PARTIAL
- CreatorLand: Effects, filters and transitions have hover previews (`effects/hoverPreview.ts`, `liveThumbs.ts`). Text templates use a static `TemplateThumb`. The text animation selects are `<select>` lists with no preview.
- Approach: Render `TemplateThumb` frames over time on hover using `resolveFrame` on a mini project. Replace the animation selects with a card grid that plays the preset on hover.
- Deps: TX-026 | Complexity: M | Priority: P2
- Acceptance: Hovering the "Pop" card animates a sample word inside the card.

### TP-025 Defaults for new text and clips
- Completion: **FULL** in batch 2: default text style and length
- CapCut: Settings set the default duration for images and text, the default transition duration, and a "Set as default" text style for new texts.
- Sources: [GK]
- Status: MISSING
- CreatorLand: There is no settings screen apart from shortcuts (`features/settings/ShortcutsDialog.tsx`). `createTextClip` defaults are hard-coded.
- Approach: Add a prefs store with `defaultTextStyle` (from TP-012, with a "Set as default" button), default text and photo durations, and the default transition length. Read it in the add-text and add-media paths.
- Deps: TP-012 | Complexity: S | Priority: P2
- Acceptance: After "Set as default", a new "Default text" uses that font and colour.

## Transitions and animations

### TR-001 Transition library panel (categories, animated thumbnails)
- CapCut: The Transitions tab lists hundreds of transitions in categories (Trending, Basic, Camera, Blur, Light, Glitch, Slide, Wipe, Mask, Split, 3D, Social…), with an animated preview on hover and a download-on-first-use model.
- Sources: https://www.capcut.com/help/transitions-in-capcut ; https://www.tourboxtech.com/en/news/capcut-transitions.html
- Status: FULL
- CreatorLand: `src/renderer/src/features/effects/TransitionsTab.tsx` with 8 categories (`core/effects/transitions.ts` TRANSITION_CATEGORIES), 45 transitions, cards animate on hover using frames from the user's two clips at the cut (`liveThumbs.ts useTransitionFrames`). All local, no download.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Hovering a card animates it with the real cut frames; clicking applies it (e2e effects).

### TR-002 Basic transitions (dissolve, dip to black/white, flash, blur)
- CapCut: The Basic category includes Mix/Dissolve, Black fade, White flash, Blur and Flash.
- Sources: general knowledge; https://www.capcut.com/help/transitions-in-capcut
- Status: FULL
- CreatorLand: `cross-dissolve`, `fade-black`, `fade-white`, `flash`, `blur` in `core/effects/transitions.ts` and `composition/resolve.ts transitionStyle`. Unit and e2e tested (CHECKLIST §9–11).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: At the transition midpoint the frame is a blend of A and B; at the endpoints only A or only B shows.

### TR-003 Slide, push, wipe and whip transitions
- CapCut: Slide and Wipe categories have directional pushes, slides, wipes and whip pans in four directions.
- Sources: general knowledge
- Status: FULL
- CreatorLand: slide ×4, push ×4, wipe ×4, whip ×2, diagonal, blinds and clock in `extendedTransitionStyle` (`core/effects/transitions.ts`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Push-left moves A out to the left while B enters from the right.

### TR-004 Zoom and camera-move transitions (zoom in/out, pull in, spin, zoom punch)
- Completion: **FULL** in batch 2: zoom/camera transitions
- CapCut: Camera/Zoom transitions (Pull in, Pull out, Zoom, Rotate, Spin, Shake zoom) are the most-used social transitions.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: zoom, zoom-in, zoom-out, dissolve-zoom, spin and zoom-punch (shader) are present. Missing: camera-shake transition, "pull in/out" with motion blur, rotation-with-blur (twist), 3D swing.
- Approach: Add styles to `extendedTransitionStyle` that combine `scaleMul`, `rotation` and the existing `motion-blur` and `zoom-blur` effects in `effects[]` (as whip does). Add a `shake` transition that reuses `effectMotion` maths.
- Deps: TR-001 | Complexity: S | Priority: P1
- Acceptance: Each new transition gives only A at p=0 and only B at p=1 (existing unit-test pattern), and GPU and CPU renders agree.

### TR-005 Light, glitch and distort shader transitions
- CapCut: Light (light leak, flash, film burn), Glitch (block, RGB, scan), Distort (ripple, liquid, swirl).
- Sources: general knowledge
- Status: FULL
- CreatorLand: 15 shader transitions in `core/effects/shaderTransitions.ts` (film burn, light leak, ink, luma fade, wind, liquid, ripple, swirl, morph, chromatic split, block glitch, mosaic…), with WebGL2 and CPU twins in `preview/render/transitionBlender.ts`. Tested by e2e on SwiftShader only.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: An exported transition matches the paused preview at ≥39 dB (existing e2e).

### TR-006 Shape and mask transitions (heart, star, circle, split screens)
- Completion: **FULL** in batch 2: shape/mask transitions
- CapCut: The Mask category reveals clip B through animated shapes (circle, heart, star, rectangle, stripes), and Split transitions break the frame into panels.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Circle (`iris`), clock, diagonal, blinds and ink are available. There is no heart, star or rectangle iris and no split/strip panel transition, although the mask system already rasterises star, heart and polygon shapes (`core/mask/shapes.ts`).
- Approach: Extend `TransitionStyle.shape.kind` with `mask-shape` and reuse `shapes.ts` coverage through `maskRaster.ts`, scaling the shape by p. For split, use N rectangular reveals with staggered offsets.
- Deps: mask system | Complexity: M | Priority: P2
- Acceptance: In "Heart reveal" at p=0.5, a heart-shaped region shows B and the rest shows A, on both GPU and CPU.

### TR-007 3D transitions (cube, page curl, flip, door)
- Completion: **FULL** in batch 2: 3D transitions (cube, page curl, flip, door)
- CapCut: The 3D category includes Cube, Flip, Page turn and Door open.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The compositor draws 2D affine Canvas2D layers only. There is no perspective transform.
- Approach: Add shader transitions in `shaderTransitions.ts`, where both textures are already bound, that do the 3D projection per pixel (cube, flip and page curl are standard GLSL transitions), each with a CPU twin.
- Deps: TR-005 | Complexity: M | Priority: P2
- Acceptance: Cube at p=0.5 shows two faces in perspective, and GPU equals CPU within the existing tolerance.

### TR-008 Transition duration control
- Completion: **FULL** in batch 1: drag badge edges / duration field
- CapCut: The transition properties panel has a Duration slider (about 0.1 s up to the clip-length limit). The duration can be changed after the transition is applied by selecting it on the timeline.
- Sources: https://www.capcut.com/help/transitions-not-working
- Status: PARTIAL
- CreatorLand: There is a global slider before applying (0.2–3 s, `TransitionsTab.tsx`). `setTransition` clamps to the shorter clip. To change the duration you must set the slider again and re-click the same transition. There is no per-transition editor.
- Approach: Add a Transition properties panel (see TR-009) with a NumberField bound to `transition.duration` through a new `updateTransition` op in `core/timeline/operations.ts`.
- Deps: TR-009 | Complexity: S | Priority: P0
- Acceptance: Selecting a transition and typing 1.5 s changes only that transition, as one undo step.

### TR-009 Transition shown on the timeline (select, edit, delete)
- Completion: **FULL** in batch 1: transitions on the timeline
- CapCut: A transition appears as a small icon/box over the cut on the timeline. Clicking it selects it and opens its properties. Delete removes it, and its edges can be dragged to change the duration.
- Sources: https://www.capcut.com/help/transitions-in-capcut
- Status: MISSING
- CreatorLand: `project.transitions` is never drawn in `features/timeline/*`; a grep for "transition" there finds nothing. **No op or UI removes a transition.** `pruneTransitions` only drops transitions whose clips stop touching. Undo is the only way to remove one, which makes this a functional gap rather than polish.
- Approach: In `ClipView`/`TimelinePanel`, render an overlay chip at each `p.transitions` cut, centred on the cut with its width equal to the duration. Selection state `selection.transitionId` opens the properties panel. Add a `removeTransition(p, id)` op and wire the Delete key and context menu to it. Edge drag calls `updateTransition` with a mergeKey.
- Deps: none | Complexity: M | Priority: P0
- Acceptance: After a transition is applied, a chip is visible on the cut; selecting it and pressing Delete removes it with one undo step; dragging its edge changes the duration.

### TR-010 Apply transition to all cuts
- Completion: **FULL** in batch 1: apply transition to all cuts
- CapCut: The "Apply to all" button in the transition panel puts the same transition and duration on every cut of the main track.
- Sources: https://filmora.wondershare.com/basic-video-editing/how-to-add-transitions-in-capcut.html
- Status: MISSING
- CreatorLand: Only one cut at a time (`applyTransitionNear`).
- Approach: Add `applyTransitionToAll(p, trackId, type, duration)` that iterates adjacent clip pairs (`setTransition` for each, skipping adjustment and audio clips) as one undo step. Add a button in the transition panel.
- Deps: TR-009 | Complexity: S | Priority: P1
- Acceptance: A track with 5 touching clips gets 4 transitions in one undo step.

### TR-011 Drag a transition from the library onto a cut
- Completion: **FULL** in batch 1: drag a transition onto a cut
- CapCut: Transitions can be dragged from the panel and dropped on a cut. The cut highlights while hovering.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Click only. The click uses the selected clip or the playhead to find the cut (`core/effects/operations.ts cutNear`).
- Approach: Make the cards draggable (the `soundDrag.ts` pattern already exists). The timeline drop handler finds the nearest cut to the pointer within a few pixels and calls `setTransition`.
- Deps: TR-009 | Complexity: S | Priority: P1
- Acceptance: Dropping "Dissolve" near the cut at 5 s adds it there regardless of the playhead.

### TR-012 Transition live preview in the player
- Completion: **FULL** in batch 2: transition preview loops in the player on hover
- CapCut: Clicking or hovering a transition previews it in the player around the cut.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Hover previews run on the card only. CHECKLIST says "Transitions preview on the card only, not in the player". Effects and filters do preview in the player (`hoverPreview.ts`).
- Approach: In the hover preview, temporarily add the transition to a draft project (as `liveThumbs.ts` does) and loop playback over [cut−d/2, cut+d/2] in the player.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Hovering a card loops the cut window in the player, and leaving restores the exact pixels with no undo entry.

### TR-013 Transitions on overlay / PiP tracks
- CapCut: Transitions work between adjacent clips on any video track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `setTransition` accepts any two touching clips on the same track. Audio and adjustment clips are rejected.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Two touching clips on an overlay track blend through the transition.

### TR-014 Transitions keep both clips moving (handles)
- Completion: **FULL** in batch 4: transitions use handle footage; A/V in sync
- CapCut: The transition uses media beyond the cut when available, so the picture keeps playing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Clip time eases through the window instead of freezing (`composition/resolve.ts` around line 422). e2e `transitions.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Frames advance through the transition window in export.

### TR-015 Transition favourites
- Completion: **FULL** in batch 4: re-audit: favourites already done
- CapCut: A star on a card adds it to Favorites, and a Favorites category lists them.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No favourites anywhere in the effects, filters or transitions tabs.
- Approach: Add a shared `favorites` set in app settings (renderer localStorage or a main settings file), a star on `Card`/`TransitionCard`, and a "Favorites" category chip. Reuse it for FX-020.
- Deps: FX-020 | Complexity: S | Priority: P3
- Acceptance: A starred transition appears under Favorites after an app restart.

### TR-016 Transition parameters (direction, colour, softness)
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Some transitions expose options, for example the dip colour or feather. Most only expose duration.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The `Transition` model is `{type, duration}` only. Directions are separate types.
- Approach: Add optional `params?: Record<string, number|string>` to `Transition` (an optional field, so no schema bump), read it in `extendedTransitionStyle` and the shader uniforms, and show it in the TR-009 panel.
- Deps: TR-009 | Complexity: S | Priority: P3
- Acceptance: "Dip to colour" with red gives a red midpoint frame.

### TR-017 Transition easing / speed curve
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Newer desktop versions let some transitions use an easing curve. Most transitions are fixed.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: Progress p is linear (or the style's own ease).
- Approach: Add optional `easing` to `Transition` and map p through `core/animation/bezier.ts` before computing the style.
- Deps: TR-016 | Complexity: S | Priority: P3
- Acceptance: With "Snap" easing, p(0.25) is much less than 0.25.

### TR-018 Clip In animations (video/photo)
- Completion: **FULL** in batch 1: clip In animations
- CapCut: The Animation tab has an In category with about 60–100 presets (fade, zoom in/out, slide ×4, rotate, swing, bounce, blur in, shake, flip, wipe…), each with a duration slider and animated thumbnails.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut ; general knowledge
- Status: PARTIAL
- CreatorLand: `AnimationSection.tsx` has a select with 7 In presets (fade, slide ×4, zoom in/out) and a Length field. Presets are procedural in resolve and follow trims. The text-only presets pop, rise and typewriter exist but are not offered for video. Missing: rotate, swing, bounce, blur-in, shake-in, flip, wipe/reveal, the pop/rise presets for visuals, and animated preset thumbnails.
- Approach: Extend `AnimationPreset` with rotate-in, spin-in, swing, bounce-in, blur-in (resolve can set `blur` on the layer style), shake-in, flip-x, wipe-left/right (reuse transition `reveal`), and expose pop/rise. Replace the select with a card grid that reuses the `LibraryGrid`/`PreviewCard` hover preview.
- Deps: TR-019 | Complexity: M | Priority: P1
- Acceptance: Each new preset is invisible or offset at local t=0 and exactly at rest after its duration (unit test), and hovering a card previews it on the clip.

### TR-019 Clip Out animations
- Completion: **FULL** in batch 1: clip Out animations
- CapCut: An Out category mirrors In, with a duration slider.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The same 7 presets are available as Out (`AnimRow which="animationOut"`).
- Approach: Same as TR-018.
- Deps: TR-018 | Complexity: S | Priority: P1
- Acceptance: The clip is at rest until clipEnd − duration and fully gone at the end.

### TR-020 Combo animations
- Completion: **FULL** in batch 1: combo animations
- CapCut: The Combo category has whole-clip animations combining motions (for example "Rotate down", "Zoom in and out", "Swing left/right", "Shake 1–3"). They replace In/Out while active, and a slider sets the speed.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The Loop animation select in `EffectsProperties.tsx` offers 9 sticker-style loops (pulse, bounce, spin, wiggle, float, swing, heartbeat, flicker) with a cycle slider, plus a Ken Burns checkbox. There are no one-shot combo presets, and loops and in/out live in two different panels.
- Approach: Add combo presets to `animations.ts` that use the clip's full duration (not a period). Group In/Out/Combo/Loop under one Animation section with tabs like CapCut's, so all animation lives in one panel.
- Deps: TR-018 | Complexity: M | Priority: P2
- Acceptance: "Zoom in-out" combo scales 1→1.2→1 across the clip, and choosing a combo clears In/Out.

### TR-021 Keyframe animation presets (editable)
- CapCut: Not a CapCut feature as such (CapCut has preset animations plus manual keyframes). CreatorLand adds editable keyframe presets.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `core/animation/presets.ts` (fade, slide, zoom, pan ×4, Ken Burns ×4) writes ordinary keys. Unit and e2e tested.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Applying Ken Burns push-in writes scale/x/y keys that can be edited.

### TR-022 Ken Burns / photo auto-motion
- CapCut: Photos get optional slow zoom presets (Combo/In), and some versions auto-apply "Ken Burns" to photos.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `ken-burns` loop checkbox plus 4 keyframe variants.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A photo with Ken Burns scales over the clip in export.

### TR-023 Animation duration handles on the timeline
- Completion: **FULL** in batch 3: stream 3A
- CapCut: When a clip has In/Out animations, the clip shows a shaded bar for each one's length. The length can be adjusted by dragging in the panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The timeline shows no indicator of in/out animation spans (`ClipView.tsx`).
- Approach: In `ClipView`, draw translucent ramps at the clip head and tail with widths `animationIn.duration` and `animationOut.duration`. Optionally make them draggable, calling the same set op with a mergeKey.
- Deps: TR-018 | Complexity: S | Priority: P3
- Acceptance: A clip with a 1 s In animation shows a ramp 1 s wide at its start.

### TR-024 Apply animation to multiple clips
- Completion: **FULL** in batch 1: animation to multiple clips via attributes/multi-edit
- CapCut: Desktop applies to the selected clip. Batch apply is common via copy/paste attributes.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `AnimRow` writes to one clip.
- Approach: Iterate `selection.clipIds` in the set recipe, or provide this through CO-020 Paste attributes.
- Deps: CO-020 | Complexity: S | Priority: P2
- Acceptance: With 3 photos selected, choosing Fade In sets it on all 3 in one undo step.

### TR-025 Transition and animation preview at the edit (play around)
- CapCut: After adding a transition, CapCut plays a short preview of the region.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Applying only shows a toast.
- Approach: After `applyTransitionHere`, seek to the cut minus d and play for 2d (setting-controlled).
- Deps: TR-012 | Complexity: S | Priority: P3
- Acceptance: Applying a transition with auto-preview on plays the window once and stops.

## Keyframes and motion controls

### KF-001 Keyframe add/remove per property (diamond button)
- CapCut: Each property in the inspector has a diamond that adds or removes a keyframe at the playhead, with prev/next arrows. Changing a value adds a key automatically once the property is animated.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut ; https://www.capcut.com/help/keyframes-in-capcut-pc
- Status: FULL
- CreatorLand: `features/keyframes/AnimatedField.tsx`, `KeyframeButton.tsx`, `core/timeline/keyframeOps.ts toggleKeyframes` (position x+y and scale w+h toggle together). e2e tested.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Clicking ◇ at 2 s then changing X at 4 s animates X between those times.

### KF-002 Keyframable transform, opacity, crop, mask, volume
- CapCut: Position, scale, rotation, opacity, mask, volume and adjustments are keyframable.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: `core/animation/properties.ts ANIMATABLE_PROPERTIES`, and the resolver evaluates any numeric path.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Export equals the live preview for keyed position, opacity, scale and brightness (existing e2e).

### KF-003 Keyframable colour adjustments, HSL, wheels, effect params
- CapCut: Adjust sliders and effect parameters are keyframable.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Adjust sliders, HSL and wheels (`COLOR_ANIMATABLE_PATHS`), and `visual.effects.<id>.<param>`. Curves points are not keyframable (CapCut doesn't keyframe curves either).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Keyed HSL animates in export (existing e2e).

### KF-004 Keyframable text properties (font size, colour, letter spacing, outline)
- Completion: **FULL** in batch 2: keyframable text properties
- CapCut: Text clips can keyframe position, scale, rotation and opacity, and in newer versions also colour, font size, stroke and shadow.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Text clips use visual transform and opacity keys. The Text section in `features/text/*` has no `AnimatedField`. Colour values can't be keyed at all because keyframes are numeric only.
- Approach: Add numeric text paths (`text.fontSize`, `text.letterSpacing`, `text.outline.width`, …) to `ANIMATABLE_PROPERTIES` and evaluate them in resolve before `layoutText`. Store colours as keys of a packed RGB channel triple (`text.color.r/g/b`) and recompose them, or add `valueType: 'color'` to keyframes with lerp in linear RGB.
- Deps: text system | Complexity: M | Priority: P2
- Acceptance: Font size keyed 40→80 is 60 at the midpoint, and text colour keyed red→blue is purple at the midpoint.

### KF-005 Keyframable filter intensity and chroma-key params
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Filter intensity can be keyframed on filter segments.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The `Filter intensity` slider in `EffectsProperties.tsx` is a plain Slider. `visual.filter.intensity` is not in the catalog or read through keyframes in resolve.
- Approach: Use `AnimatedField` for `visual.filter.intensity`. In resolve, evaluate it like adjustments. Do the same for `visual.chromaKey.similarity` and `smoothness`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Intensity keyed 0→1 fades the filter in, and export matches the preview.

### KF-006 Keyframe interpolation (linear/ease/hold)
- CapCut: Right-click a keyframe for interpolation types, or use the keyframe graph.
- Sources: https://www.capcut.com/resource/how-to-add-keyframes-in-capcut
- Status: FULL
- CreatorLand: easing linear / ease-in / ease-out / ease-in-out / hold / bezier, via `setKeyframeEasing` and the timeline diamond right-click (`ClipKeyframes.tsx`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Hold keeps the value until the next key (existing e2e pixels).

### KF-007 Keyframe graph / custom easing curves with presets
- CapCut: Keyframe "Graphs" offer preset ease curves (Custom, Ease in/out, Bounce…) and editable handles.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `CurveEditor.tsx` and `core/animation/bezier.ts` provide 10 presets and two draggable handles with overshoot allowed. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: The Snap preset changes the motion timing in export (existing e2e).

### KF-008 Keyframe diamonds on the timeline clip (select, drag, delete)
- CapCut: Diamonds show on the selected clip. They can be clicked to seek, dragged to retime and deleted.
- Sources: https://www.capcut.com/help/keyframes-in-capcut-pc
- Status: FULL
- CreatorLand: `features/timeline/ClipKeyframes.tsx`. Diamonds show only on the selected clip, as in CapCut.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Dragging a diamond moves the key, frame-snapped, in one undo step.

### KF-009 Multi-select keyframes and move together
- Completion: **FULL** in batch 2: box-select keyframes, move together
- CapCut: Diamonds can be shift-selected or box-selected and dragged together.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `moveKeyframes` takes `refs[]`, and "Move selected keys to playhead" exists but is not e2e tested. The ability to marquee diamonds was not confirmed.
- Approach: Add shift-click and box selection of diamonds in `ClipKeyframes.tsx` that feed `moveKeyframes` with all refs.
- Deps: KF-008 | Complexity: S | Priority: P2
- Acceptance: Shift-selecting 3 diamonds and dragging moves all 3 by the same delta.

### KF-010 Copy / paste keyframes
- Completion: **FULL** in batch 2: copy/paste keyframes
- CapCut: Keyframes can be copied and pasted (Ctrl+C / Ctrl+V on selected diamonds) to another time or another clip.
- Sources: general knowledge (unconfirmed for desktop)
- Status: MISSING
- CreatorLand: No keyframe clipboard. Clip copy carries keys only as part of the whole clip.
- Approach: Add a keyframe clipboard in the editor store holding `{path, relTime, value, easing}[]`. Paste at the playhead on the selected clip with `addKeyframes` and values. Route through `commands.ts` copy/paste when diamonds are selected.
- Deps: KF-009 | Complexity: S | Priority: P2
- Acceptance: Copying 2 scale keys and pasting on another clip at 3 s creates the same relative animation.

### KF-011 Keyframe shortcut (add at playhead)
- Completion: **FULL** in batch 2: add keyframe at playhead ⌥K
- CapCut: A shortcut adds a keyframe to the active property group. Prev/next keyframe navigation is in the panel.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `commands.ts` has no keyframe command.
- Approach: Add `addKeyframeAll` (toggles keys on the transform group of the selection) and `prevKeyframe`/`nextKeyframe` commands, bindable in the customizable shortcuts.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Pressing the bound key adds position+scale+rotation keys at the playhead.

### KF-012 Keyframe list panel (value, time, interpolation)
- CapCut: No equivalent list. CreatorLand extra.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `KeyframeSection.tsx` lets you edit a key's value and interpolation, delete it, and clear a property.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Editing a value in the list updates the render.

### KF-013 Motion path visualisation / spatial bezier on canvas
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Not shown in CapCut. Pro editors draw the position path on the canvas.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The canvas overlay (`CanvasOverlay.tsx`) draws no path.
- Approach: Sample `visual.transform.x/y` keys in resolve and draw a polyline with dots in `CanvasOverlay`. Later, allow dragging dots to edit key values.
- Deps: KF-001 | Complexity: M | Priority: P3
- Acceptance: A clip with 3 position keys shows a path through 3 dots on the canvas.

### KF-014 Constant speed change (0.1×–100×) with duration field
- Completion: **FULL** in batch 1: speed 0.1–100x + duration
- CapCut: The Speed tab → Normal has a 0.1×–100× slider and a Duration field. A "Change pitch" toggle goes with it.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `SpeedSection.tsx` allows 0.1–10×, with a pitch field and keep-pitch. There is no duration input and no speed above 10×.
- Approach: Raise the `max` to 100 (check `setClipSpeed` and the audio WSOLA limits; mute audio above about 10× as CapCut does). Add a Duration NumberField that computes speed = source span / duration.
- Deps: audio stretch | Complexity: S | Priority: P1
- Acceptance: Typing a duration of 2.0 s on a 10 s clip sets the speed to 5×; 50× is accepted.

### KF-015 Speed curve presets
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Curve presets are Montage, Hero, Bullet, Jump cut, Flash in, Flash out, plus Custom.
- Sources: https://www.capcut.com/resource/optical-flow-in-capcut ; general knowledge
- Status: PARTIAL
- CreatorLand: `core/speed/speedCurve.ts` has 8 presets (Hero, Montage, Bullet, Flash in/out, Ramp up/down, Pulse). Missing: Jump cut (fast–slow–fast steps).
- Approach: Add a `jump-cut` preset to `SPEED_PRESETS`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Jump cut maps monotonically with exact ends (existing unit pattern).

### KF-016 Custom speed curve editor
- Completion: **FULL** in batch 3: stream 3D
- CapCut: Drag beats (points) up and down, add or delete points, Reset.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `SpeedSection` and `CurveEditor` support dragging and double-click/Alt editing, but point dragging isn't e2e tested (CHECKLIST §19).
- Approach: Add an e2e test for point drag. Also add an explicit "Add/Delete point at playhead" button as CapCut has.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Dragging a point to 0.5× changes the clip duration and frames, with one undo step.

### KF-017 Smooth slow-mo (optical flow / AI frame interpolation)
- Completion: **FULL** in batch 2: optical-flow slow-mo
- CapCut: The "Smooth slow-mo" toggle on clips slowed below 1× uses optical flow (frame interpolation).
- Sources: https://www.capcut.com/resource/optical-flow-in-capcut
- Status: PARTIAL
- CreatorLand: Frame blending only (`SmoothMotionSection.tsx`, CHECKLIST §19 "Frame blending, not optical flow"). Fast objects ghost.
- Approach: Add an "Optical flow" mode computed in main as a cached pre-render: FFmpeg `minterpolate=mi_mode=mci` (offline, slow) or the RIFE ONNX model through the existing AI worker (`src/main/ai/worker.ts`). Write an intermediate file and use it as a source variant like proxies.
- Deps: AI worker, media cache | Complexity: L | Priority: P2
- Acceptance: On a 0.25× moving-ball clip, the in-between frames show one ball (not a double image), and export uses the cached file.
- EXTERNAL note: a local open model exists (RIFE v4 ONNX, MIT). FFmpeg minterpolate works with no model.

### KF-018 Reverse and freeze frame
- CapCut: Reverse button; Freeze inserts a 3 s held frame.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Reverse in the model and `sourceTimeAt`. Freeze is e2e tested (`tests/e2e/freeze.e2e.cjs`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Freeze frame export holds the exact frame (existing e2e).

### KF-019 Motion tracking (box track, attach text/sticker)
- CapCut: Tracking → draw a box → Track. Other layers (text, stickers) can follow, optionally with size.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `core/tracking/tracker.ts`, `attach.ts`, and `features/motion/TrackingDialog.tsx` / `TrackingSection.tsx`, with followScale. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A sticker attached to a tracked ball follows it in export (existing e2e).

### KF-020 Tracking with rotation
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Some versions of tracking follow rotation as well as position and scale.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: Links write x/y and optional scale only (`TRACKED_PATHS`, `TRACKED_SCALE_PATHS`).
- Approach: Estimate in-plane rotation per frame in `tracker.ts` (for example, two-patch or log-polar matching) and write `visual.transform.rotation` keys when "follow rotation" is on.
- Deps: KF-019 | Complexity: M | Priority: P3
- Acceptance: On a synthetic rotating target, the follower's rotation is within 3° of the truth.

### KF-021 Auto person / face tracking (no box)
- CapCut: "Auto reframe" and camera tracking can lock onto the main subject or face automatically.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Follow-cam selects a player by a click (`core/ai/followCam.ts`, `playerTracker.ts`). Auto reframe exists. There is no face lock.
- Approach: Add an optional face detector (BlazeFace or YuNet ONNX, both small and open) in the AI worker to seed the tracker.
- Deps: AI worker | Complexity: M | Priority: P3
- Acceptance: "Follow face" keeps the detected face centred within 10% of canvas width.

### KF-022 Motion blur
- CapCut: The Motion blur toggle or effect blurs movement from keyframed motion, with blur amount and direction settings.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Per-clip shutter-based motion blur that follows keys, animations, shake and transitions, plus speed blur (`MotionBlur`, `preview/render/temporalDraw.ts`). e2e tested. It is not checked on Apple GPUs (CHECKLIST).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A keyframed box smears in proportion to its speed (existing e2e).

### KF-023 Stabilization
- CapCut: Stabilize with Recommended / Minimal crop / Most stable levels.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `core/stabilize/*` and `features/motion/StabilizeSection.tsx`, including rolling-shutter correction. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Measured jitter drops from 22 px to 0.2 px per frame (existing e2e).

### KF-024 Beat sync / beat markers for animation timing
- Completion: **FULL** in batch 2: beats as snap points for keyframes/edits
- CapCut: Auto beat marks on music. Clips and animations snap to beats.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Beat detection, markers and cut-to-beat are FULL. Snapping to beats while dragging is not e2e tested, and beat ticks are not drawn on audio clips (CHECKLIST §19).
- Approach: Draw beat ticks in `ClipView` from `media.beats`, and add e2e coverage of the beat snap.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A dragged clip snaps to a beat time within one frame.

### KF-025 Ease presets on in/out animations
- CapCut: In/Out animations have a fixed internal easing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Procedural presets carry their own eases.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: n/a

## Visual effects and filters

### FX-001 Video effects library with categories and search
- CapCut: The Effects tab has Video effects in many categories (Trending, Basic, Party, Retro, Lens, Light, Glitch, Distortion, Bling, Nature, Comic, Frame, Split…) and search.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `EffectsTab.tsx` offers 33 effects plus 3 body effects (`core/effects/catalog.ts`) in 8 categories, with search and live hover preview in the player. CapCut has thousands, and whole families are missing (see FX-008 to FX-014).
- Approach: Grow the catalog in the families below. Each effect needs a GLSL kernel and a CPU twin in `kernels.ts`.
- Deps: none | Complexity: L | Priority: P1
- Acceptance: Each new effect gives GPU = CPU within the existing tolerance.

### FX-002 Stack, reorder, enable/disable and remove effects on a clip
- CapCut: Effects stack. Each can be hidden or deleted, and the order follows the tracks.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `EffectsProperties.tsx` (checkbox, up/down, remove) and `core/effects/operations.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Disabling an effect restores the original pixels.

### FX-003 Effect parameters (intensity, speed, etc.) and keyframes
- CapCut: Each effect exposes 1–4 sliders (Intensity, Speed, Range…).
- Sources: general knowledge
- Status: FULL
- CreatorLand: Parameters come from `EffectParamDef` and are keyframable.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Keyed pixelate size changes over time (existing e2e).

### FX-004 Effects as independent timeline segments (effect track) with "Apply to"
- Completion: **FULL** in batch 2: effect/filter segments with Apply to (e2e 2e-effects)
- CapCut: A video effect is added as its own segment on an effect track with its own start and length. "Apply to" targets the Main track, all clips (Global) or a specific clip.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Effects attach to a clip for the clip's full length. An adjustment layer (`tests/e2e/adjustment.e2e.cjs`) carries effects over all layers below for any span, which equals "Global". There is no way to drop an effect straight from the library onto the timeline as a timed segment, and no "Apply to: main track only".
- Approach: When an effect is added with nothing selected, or dragged onto empty timeline, create an adjustment clip holding that effect (reuse adjustment placement). Add an "Apply to" option on adjustment clips limiting them to the main track by z-order.
- Deps: adjustment layers | Complexity: M | Priority: P1
- Acceptance: Dragging "VHS" to 3–5 s on empty timeline creates a 2 s adjustment segment that affects only 3–5 s.

### FX-005 Effect live hover preview in the player
- CapCut: Hovering or clicking an effect previews it on the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `hoverPreview.ts`, e2e `livepreview.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Pixels return exactly after the pointer leaves.

### FX-006 Colour, retro and film effects (B&W, sepia, VHS, old film, grain, scanlines)
- CapCut: The Retro and Film categories.
- Sources: general knowledge
- Status: FULL
- CreatorLand: grayscale, sepia, invert, posterize, threshold, duotone, solarize, hue cycle, film grain, scanlines, VHS, old film, TV static, halftone.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e (GPU = CPU).

### FX-007 Light and glow effects (light leak, glow, strobe, vignette)
- CapCut: The Light category.
- Sources: general knowledge
- Status: FULL
- CreatorLand: light-leak, strobe, glow (bloom), vignette.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-008 Lens flare, bokeh, light rays, sparkle particles
- Completion: **FULL** in batch 2: lens flare, light leak, bokeh, rays
- CapCut: The Lens/Bling categories include lens flare, bokeh lights, star sparkle, glitter and light rays.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: There are no particle or flare effects.
- Approach: Add procedural GLSL kernels (seeded hash-based particles and flare ghosts along a line), animated by `t` like `tv-static`, with CPU twins.
- Deps: FX-001 | Complexity: M | Priority: P2
- Acceptance: Sparkle is deterministic for a given t (same pixels on preview and export).

### FX-009 Nature / weather particles (snow, rain, confetti, hearts, fire)
- Completion: **FULL** in batch 2: snow, rain, confetti, hearts, sparkles
- CapCut: Nature and Party effects (snow, rain, confetti, falling hearts, fireworks).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None. Stickers (60 vector) can partly substitute.
- Approach: Add procedural particle kernels (grid-cell hashed sprites falling with t) in `kernels.ts`, with density, speed and size params.
- Deps: FX-001 | Complexity: M | Priority: P2
- Acceptance: Snow falls downward between t and t+1 s, and the output is deterministic.

### FX-010 Distortion and lens effects (fisheye, swirl, wave, mirror, kaleidoscope)
- CapCut: The Lens and Distortion categories.
- Sources: general knowledge
- Status: FULL
- CreatorLand: bulge (fisheye), swirl, wave, mirror, kaleidoscope, pixelate.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing e2e.

### FX-011 Glitch effects (RGB split, block glitch, chromatic)
- CapCut: The Glitch category with many variants.
- Sources: general knowledge
- Status: FULL
- CreatorLand: glitch, rgb-split, plus block-glitch and chromatic-split transitions.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-012 Split-screen / multi-screen effects (2, 3, 4, 9 panels)
- Completion: **FULL** in batch 2: split-screen layouts 2/3/4/9
- CapCut: Split effects tile the clip into 2, 3, 4, 6 or 9 copies, and Layout splits combine clips.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Mirror and kaleidoscope exist. There is no N-way tile effect and no layout template; a grep for "split screen" finds nothing.
- Approach: Add a `tile` effect kernel (uv = fract(uv × n), params rows/cols/gap). For multi-clip layouts, use a template that places N clips with crop and transform (`core/templates`).
- Deps: FX-001 | Complexity: S | Priority: P2
- Acceptance: A 2×2 tile shows 4 identical quarter-size copies.

### FX-013 Frame and border effects (cinematic bars, film frame, letterbox open/close)
- Completion: **FULL** in batch 2: frame effects
- CapCut: Frame effects include cinematic letterbox bars that open and close, film frames and vintage borders.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No letterbox effect. A rectangle shape or mask can approximate it by hand.
- Approach: Add a `letterbox` kernel (bar height, colour, open/close animation param) and an "Opening/Closing bars" In/Out animation.
- Deps: FX-001 | Complexity: S | Priority: P2
- Acceptance: At 2.35:1 on a 16:9 canvas, the bars cover the expected rows exactly.

### FX-014 Camera shake, zoom pulse and other motion effects
- CapCut: Shake (several variants) and zoom pulse (beat-style "Zoom lens").
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `shake` and `zoom-pulse` motion effects (`animations.ts effectMotion`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-015 Blur effects (Gaussian, zoom, directional)
- CapCut: Blur, radial/zoom blur, motion blur.
- Sources: general knowledge
- Status: FULL
- CreatorLand: gaussian-blur, zoom-blur, motion-blur in `core/effects/blur.ts`. e2e `blur.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-016 Stylize (sketch/edge, emboss, comic, cartoon, oil paint)
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Comic and Art effects (cartoon, sketch, oil paint, watercolour).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: edge-detect (sketch), emboss and threshold (comic B&W) exist. Missing: cartoon/toon (posterize plus edges), oil paint (Kuwahara) and watercolour.
- Approach: Add a Kuwahara kernel and a toon kernel combining existing posterize and edge passes in `passes.ts`.
- Deps: FX-001 | Complexity: M | Priority: P3
- Acceptance: GPU = CPU on a test frame.

### FX-017 Body effects (outline, aura, silhouette, afterimage)
- Completion: **FULL** in batch 3: body effects
- CapCut: The Body effects category (body outline, neon edge, afterimage, clone, flame body), which uses person segmentation.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Effects → Body (Outline, Aura, Silhouette) for layers with alpha, plus the AI tab's Player outline/aura/spotlight/background blur/trail using MODNet (`core/effects/bodyEffects.ts`). Real-model quality has only been checked on a couple of clips. Clone and flame are missing.
- Approach: Add Clone (offset cutout copies) and Flame (noise-advected aura) as body presets that reuse the cutout layer builder.
- Deps: MODNet cutout | Complexity: M | Priority: P2
- Acceptance: "Clone ×3" creates 3 grouped cutout layers trailing the subject.

### FX-018 Face retouch / beauty (smooth skin, whiten teeth, eye brighten, face reshape)
- CapCut: The Retouch panel has Smooth, Whiten, Sharpen, Teeth, Eye bags and reshape sliders (slim face, eyes, nose, jaw), plus Makeup presets. All are face-landmark driven.
- Sources: https://www.capcut.com/tools/face-retouching ; https://www.capcut.com/resource/face-editor-for-video
- Status: EXTERNAL
- CreatorLand: None. CHECKLIST §18 lists it as out of scope.
- Approach: Smooth skin needs only a skin mask, so start there: an HSV/YCbCr skin-tone mask combined with a bilateral or surface blur kernel (no model). For reshape and makeup, add MediaPipe Face Mesh/FaceLandmarker (Apache-2.0, small ONNX/TFLite) in the AI worker, cache landmarks per frame, and apply a mesh warp kernel.
- Deps: AI worker | Complexity: L | Priority: P1
- Acceptance: Smooth at 50% lowers the high-frequency energy inside the face region by at least 30% and leaves the background unchanged.

### FX-019 Body reshape (slim body, longer legs)
- CapCut: Body retouch sliders driven by pose detection.
- Sources: https://www.capcut.com/resource/face-slimming-filters
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Run MoveNet or MediaPipe Pose (open, local) for keypoints, then apply a liquify warp kernel. Low value for the tennis/creator use case.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: With "Longer legs" at 30%, the ankle keypoint moves down and the head stays fixed.

### FX-020 Effect favourites / recently used
- Completion: **FULL** in batch 4: re-audit: favourites already done
- CapCut: A star marks favourites, and a Favorites tab lists them in Effects, Filters and Transitions.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Same mechanism as TR-015 (a shared settings set plus a category chip).
- Deps: TR-015 | Complexity: S | Priority: P3
- Acceptance: Favourites persist across restarts.

### FX-021 Filters library with intensity
- CapCut: The Filters tab has categories and an Intensity slider. A filter can be its own segment or applied to a clip.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: FULL
- CreatorLand: 48 looks in 9 categories (`core/effects/filters.ts`), intensity slider, search, hover preview.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Existing e2e (5 filters via the UI, GPU = CPU).

### FX-022 Filter as a timeline segment / applied to multiple clips
- Completion: **FULL** in batch 2: filter segments
- CapCut: Dragging a filter to the timeline creates a filter segment covering the clips below.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: A filter applies to all selected clips (`setFilterOnSelection`), and adjustment layers take filters. There is no direct drag-to-timeline creation.
- Approach: Same as FX-004 (dropping a filter creates an adjustment clip with that filter).
- Deps: FX-004 | Complexity: S | Priority: P2
- Acceptance: Dropping "Warm Stock" over empty timeline creates an adjustment segment with that filter.

### FX-023 Video denoise / image enhance (quality)
- Completion: **FULL** in batch 2: denoise
- CapCut: "Enhance image quality" / "Reduce image noise" toggles on video clips, plus AI upscaling.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No video denoise. Audio denoise exists.
- Approach: Pre-render a denoised cached variant with FFmpeg `hqdn3d` or `nlmeans` (no model) as a source variant, like proxies, and use it in preview and export. Real-ESRGAN ONNX (BSD) could do upscaling.
- Deps: media cache | Complexity: M | Priority: P2
- Acceptance: Noise std on a flat patch drops by at least 40% and export uses the cached variant.

### FX-024 Remove flicker (deflicker)
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Desktop "Remove flicker" for lights and timelapse.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: MISSING
- CreatorLand: None.
- Approach: Use a cached pre-render with FFmpeg `deflicker` (mode pm, size 5), or a per-frame gain computed from luma means written as brightness keyframes (fully parametric, keeps parity).
- Deps: FX-023 | Complexity: S | Priority: P3
- Acceptance: The frame-to-frame std of mean luma on a 50 Hz flicker clip drops by at least 70%.

### FX-025 Relight (AI lighting)
- CapCut: Desktop "Relight" adds a virtual light source or relights a face.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: EXTERNAL
- CreatorLand: None.
- Approach: For a cheap version without a model, use a radial gradient light (masked exposure/colour lift) with the subject matte as a multiplier. True relighting needs depth or normals (Depth-Anything ONNX, Apache-2.0).
- Deps: MODNet, mask | Complexity: M | Priority: P3
- Acceptance: The light position and intensity are keyframable and export matches the preview.

### FX-026 AI style effects (anime, cartoonize, AI art)
- CapCut: AI effects (AI anime, style transfer) run in the cloud.
- Sources: general knowledge
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Run AnimeGANv2 ONNX (MIT, about 8 MB) per frame in the AI worker into a cached rendered file. It is slow but local.
- Deps: AI worker | Complexity: L | Priority: P3
- Acceptance: A 5 s clip converts and plays back from the cache.

### FX-027 Chroma key
- CapCut: Chroma key with a colour picker, intensity, shadow and edge; also Remove background.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `ChromaKey` (colour, similarity, smoothness, spill). e2e pixel tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### FX-028 Background removal (auto cutout)
- Completion: **PARTIAL** in batch 2: no manual refine brush
- CapCut: "Remove background" (auto) and "Custom removal" with a brush.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: MODNet people only (CHECKLIST §5–6 and §18). There is no brush refine and no non-person objects.
- Approach: Add a refine brush that paints add/subtract strokes into a per-clip matte overlay. Add an optional general-object model (u2net or BiRefNet-lite ONNX).
- Deps: AI worker | Complexity: L | Priority: P2
- Acceptance: A brush stroke restores a dropped region across the frames where it is applied.

### FX-029 Effects on Mac GPU parity
- CapCut: n/a (CapCut runs natively).
- Sources: n/a
- Status: PARTIAL
- CreatorLand: All shader effects, transitions and half-float blur were verified on SwiftShader only (CHECKLIST "Effects/transitions checked on a real Mac GPU 🟡").
- Approach: Run the effects e2e on the macOS CI runner (Metal via ANGLE) and compare GPU against CPU.
- Deps: CI | Complexity: S | Priority: P1
- Acceptance: The effects e2e passes on the macOS runner.

### FX-030 Effect applied to text/stickers
- CapCut: Effects can apply to text and sticker clips through "Apply to".
- Sources: general knowledge
- Status: FULL
- CreatorLand: `needSelection` accepts video, photo, sticker or text clips.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Glitch applied to a title distorts the title.

## Color correction and grading

### CO-001 Basic Adjust: exposure, brightness, contrast, saturation, temperature, tint, highlights, shadows
- CapCut: The Adjust → Basic sliders.
- Sources: https://www.capcut.com/resource/capcut-color-grading ; https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: FULL
- CreatorLand: `ColorAdjustments` and `features/keyframes/AdjustSection.tsx`, all keyframable. Only brightness is individually pixel-tested (CHECKLIST 🟡 note); the rest share the same pass.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Existing e2e brightness. Recommended: one pixel test per slider.

### CO-002 Vibrance
- Completion: **FULL** in batch 1: vibrance (GPU = CPU, e2e colortools)
- CapCut: Adjust has a Vibrance slider (saturation weighted toward muted colours).
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: The internal filter `Grade` supports `vibrance` (`core/effects/filters.ts`), but it is not exposed in `ADJUSTMENTS`.
- Approach: Add `vibrance` to `ColorAdjustments` (optional, filled by migrations `fillOptionalDefaults`) and to `ADJUSTMENTS`, reusing the filter grade's maths in the pixel pass (GLSL plus CPU).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Vibrance +50% raises a low-saturation pixel's saturation more than a high-saturation pixel's; GPU = CPU.

### CO-003 Whites and Blacks
- Completion: **FULL** in batch 1: whites/blacks
- CapCut: Adjust → Lightness has Whites and Blacks sliders.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Add two optional adjustment fields that apply a soft-knee remap of the top and bottom luma ranges in the same shader pass.
- Deps: CO-002 | Complexity: S | Priority: P2
- Acceptance: Blacks −50% maps luma 0.1 to below 0.07 and leaves luma 0.5 within 0.01.

### CO-004 Brilliance / Light sensation and Clarity
- Completion: **FULL** in batch 2: clarity + brilliance (GPU = CPU)
- CapCut: The "Light sensation" (brilliance) and Clarity (local contrast) sliders.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Sharpen exists. There is no clarity or local contrast.
- Approach: Clarity = an unsharp mask with a large radius on luma, reusing the Gaussian pass from `blur.ts`. Brilliance = adaptive midtone lift.
- Deps: blur pass | Complexity: M | Priority: P2
- Acceptance: Clarity +50% raises local contrast in an edge region without shifting mean luma by more than 1%.

### CO-005 Fade and Grain in Adjust
- Completion: **FULL** in batch 3: stream 3C
- CapCut: Adjust → Effects has Fade (lifts blacks) and Grain/Particles.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Grain exists as the `film-grain` effect. Fade exists only inside filter grades and is not exposed in Adjust.
- Approach: Expose `fade` as an adjustment, reusing the filter grade maths.
- Deps: CO-002 | Complexity: S | Priority: P3
- Acceptance: Fade 30% raises pure black to about 0.1.

### CO-006 Blur, sharpen, vignette in Adjust
- CapCut: Sharpen and Vignette appear under Adjust → Effects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The `blur`, `sharpen` and `vignette` adjustments.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing (blur e2e).

### CO-007 HSL (8 colours × hue/saturation/luminance)
- CapCut: The HSL tab has 8 colour swatches with H, S and L sliders.
- Sources: https://www.capcut.com/resource/capcut-color-grading
- Status: FULL
- CreatorLand: `ColorSection.tsx` and `core/effects/colorGrade.ts HSL_HUES`, keyframable. e2e `color.e2e.cjs`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### CO-008 Curves (luma + R/G/B)
- CapCut: The Curves tab with a point editor.
- Sources: https://www.capcut.com/create/curves-adjustment-tone-contrast-video-editing
- Status: FULL
- CreatorLand: Master and RGB curves with a point editor and per-channel reset. e2e tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### CO-009 Colour wheels (shadows/midtones/highlights + offset)
- Completion: **FULL** in batch 3: stream 3C
- CapCut: The Color wheels tab has Lift/Gamma/Gain-style wheels with a brightness slider each. Desktop also shows a global Offset wheel.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: PARTIAL
- CreatorLand: Lift, gamma and gain wheels with luma, keyframable (`WHEELS`). There is no Offset wheel.
- Approach: Add `offset` to `ColorWheels` (optional), add one to the coefficients in `wheelCoefficients`, and add a fourth wheel to the UI.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Offset toward blue adds the same delta to all luma levels.

### CO-010 LUT import (.cube, .3dl) with intensity
- Completion: **FULL** in batch 1: separate LUT slot, .3dl + 1D .cube
- CapCut: Adjust → LUT imports .cube and .3dl files and has an intensity slider. It is separate from Filters, so both can be applied.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: PARTIAL
- CreatorLand: .cube 3D import (`core/effects/lut.ts`). 1D .cube is rejected and .3dl is unsupported. The LUT shares the single `visual.filter` slot with built-in filters, so a clip can't have a LUT and a filter at the same time without an adjustment layer.
- Approach: Add a `.3dl` parser and 1D .cube support (expand to 3D). Add `visual.lut?: FilterRef` as a second slot, applied before the filter in the pixel pass (the LUT texture path already exists).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A clip with a LogC→709 .3dl LUT and the "Warm Stock" filter renders both, and GPU = CPU.

### CO-011 LUT management (list, rename, delete imported LUTs)
- Completion: **FULL** in batch 4: stable LUT ids; compound preload; cache keys hash LUT/font files
- CapCut: Imported LUTs are listed and can be deleted.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Imported LUTs show as user packs in `FiltersTab.tsx`/`lutStore.ts`. No rename or delete UI was found.
- Approach: Add a context menu on user LUT cards (Delete/Rename) through library IPC.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Deleting a LUT removes it from the list, and clips using it show "LUT unavailable".

### CO-012 Auto adjust (one-click auto colour/exposure)
- Completion: **FULL** in batch 1: auto adjust (strong casts >20% only partly removed)
- CapCut: "Auto adjust" (an AI toggle with intensity) corrects exposure, white balance and contrast automatically.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: None.
- Approach: Analysis only, no model. Sample N frames through the existing frame grab, compute the luma histogram percentiles (0.5% and 99.5%) and gray-world means, and write exposure, contrast, temperature and tint (and whites/blacks) into the adjustment fields with an intensity factor. The result is ordinary editable sliders, so parity is automatic.
- Deps: CO-003 | Complexity: M | Priority: P1
- Acceptance: On an underexposed, blue-cast test clip, Auto brings mean luma to 0.45±0.05 and R/B means within 5%.

### CO-013 Colour match (match clip to reference clip/frame)
- Completion: **FULL** in batch 1: colour match (Lab mean/std onto Adjust sliders)
- CapCut: "Color match" picks a reference clip or frame and matches the colour and tone of the selected clip to it.
- Sources: https://capcut.com/tools/match-color-with-ai ; https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: None.
- Approach: Reinhard-style statistics transfer in Lab: compute the mean and std per channel of the source and reference frames, solve for lift, gamma, gain and saturation (or bake a 33³ LUT into the `visual.lut` slot from CO-010). Add the UI in ColorSection: "Match to… (pick clip at playhead)", with intensity.
- Deps: CO-010 | Complexity: M | Priority: P1
- Acceptance: After matching, the Lab channel means of the source frame are within 3 units of the reference's.

### CO-014 Video scopes (waveform, RGB parade, vectorscope, histogram)
- Completion: **FULL** in batch 2: scopes: histogram, waveform, parade, vectorscope
- CapCut: Newer desktop builds offer scopes in the viewer. Unconfirmed for CapCut; standard in pro editors.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: None.
- Approach: A panel that reads the preview canvas (or a downscaled `renderExact` frame) at about 10 Hz and computes histogram, waveform, parade and vectorscope in a worker on a ≤256 px image, drawn with Canvas2D.
- Deps: preview renderer | Complexity: M | Priority: P2
- Acceptance: A pure red frame puts the vectorscope dot at the red target and the parade shows R=1 and G=B=0.

### CO-015 Save adjustment preset / My presets
- Completion: **FULL** in batch 1: saved colour presets
- CapCut: "Save preset" in Adjust stores the current adjust, HSL, curves and wheels to My presets for reuse.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: Serialise `{adjustments, color, filter, lut}` to the app data folder (pattern from the templates store in `src/main/templates`). Add a "Presets" list in ColorSection that applies one through an op.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A saved preset applied to a clip in another project reproduces identical pixels.

### CO-016 Apply adjustments to all clips
- Completion: **FULL** in batch 1: Adjust Apply to all (batch 1 attributes)
- CapCut: The "Apply to all" button in the Adjust panel copies the current settings to every clip on the main track.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: MISSING
- CreatorLand: Workaround: an adjustment layer with "Cover whole video". Nothing copies per-clip settings.
- Approach: Add a button that copies `visual.adjustments`/`color` (without keyframes, or rebased) to all video clips on the track in one undo step.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: After Apply to all, every main-track clip has identical adjustments.

### CO-017 Reset per section and per slider
- CapCut: Each tab has Reset, and double-clicking a slider resets it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Reset adjustments, Reset colour, per-curve reset, and double-click to reset a wheel (`ColorSection.tsx`, `AdjustSection.tsx`).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Reset restores neutral pixels.

### CO-018 Before/after compare toggle
- Completion: **FULL** in batch 2: before/after split compare
- CapCut: A toggle (eye icon) switches adjust effects on and off to compare.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No bypass or compare control for colour.
- Approach: A preview-only flag in previewSettings that skips adjustments, colour, filter and LUT in `layerLook` for the selected clip (no project change). Optionally add a split-screen wipe.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Holding the compare button shows the ungraded pixels, and releasing it restores them with no undo entry.

### CO-019 Adjustment layer (grade multiple clips)
- CapCut: The "Adjustment" track, where Adjust applies to everything below it.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Adjustment layers (`tests/e2e/adjustment.e2e.cjs`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Existing e2e.

### CO-020 Copy / paste attributes (adjust, filter, effects, animation)
- Completion: **FULL** in batch 1: copy/paste adjust, filter, effects, animation
- CapCut: Right-click → Copy attributes, then Paste attributes with a checklist (Adjust, Filter, Effects, Animation, Speed, Volume…).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No attribute clipboard (`commands.ts` has only clip copy/paste).
- Approach: Add `copyAttributes` (snapshot of the selected clip's visual and audio groups) and `pasteAttributes(groups[])` op applied to all selected clips, with a dialog of checkboxes. Add context menu items and shortcuts (⌘⌥C / ⌘⌥V).
- Deps: none | Complexity: M | Priority: P0
- Acceptance: Pasting only "Adjust + Filter" onto 3 clips changes those fields and keeps their transforms, in one undo step.

### CO-021 Masked / selective grading
- CapCut: Grading applies to a masked region using an adjustment layer plus a mask.
- Sources: https://filmora.wondershare.com/advanced-video-editing/how-to-color-grade-video-in-capcut.html
- Status: FULL
- CreatorLand: Adjustment layers take masks (e2e covers the mask).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing e2e.

### CO-022 Skin tone protection
- Completion: **FULL** in batch 3: stream 3C
- CapCut: A toggle in Adjust/HSL keeps skin hues stable while saturation or HSL changes. Unconfirmed.
- Sources: general knowledge (unconfirmed)
- Status: MISSING
- CreatorLand: None.
- Approach: Weight saturation, vibrance and HSL deltas by (1 − skinMask(hue≈20–50°, moderate saturation)) in the shader.
- Deps: CO-002 | Complexity: S | Priority: P3
- Acceptance: With protection on, saturation +100% leaves a skin-tone pixel within 5% of its original saturation.

### CO-023 White balance eyedropper
- Completion: **FULL** in batch 2: white balance eyedropper
- CapCut: Pick a neutral point to set temperature and tint. Unconfirmed in CapCut; common in editors.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No eyedropper. The chroma key colour picker is a plain colour input.
- Approach: Click on the preview to sample the frame pixel and solve for temperature and tint so that R≈G≈B. Reuse the same sampler for the chroma key colour pick.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Clicking a grey card in a warm frame makes the sampled pixel neutral within 2%.

### CO-024 HDR / colour-managed grading
- CapCut: The HDR toggle and HDR export on supported Macs.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: HLG and PQ input are tone-mapped to SDR (export HLG probe LUT, ARCHITECTURE §5.2). There is no HDR timeline or HDR output.
- Approach: Requires a float canvas pipeline and 10-bit HEVC HLG export. This is architectural work.
- Deps: compositor, export | Complexity: L | Priority: P3
- Acceptance: An HLG source exported as HLG keeps code values within tolerance.

### CO-025 Filter + adjust stacking order and intensity per clip
- Completion: **FULL** in batch 2: adjust/filter order and intensity
- CapCut: Filter, then Adjust, then LUT applied in a fixed order, each with its own intensity.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: A fixed order exists in the pixel pass (adjustments → colour grade → filter), but only one LUT/filter slot (see CO-010).
- Approach: Covered by CO-010.
- Deps: CO-010 | Complexity: S | Priority: P2
- Acceptance: See CO-010.

### CO-026 Colour keyframes in the timeline (graded transitions over time)
- CapCut: Keyframes on adjustments.
- Sources: general knowledge
- Status: FULL
- CreatorLand: All Adjust, HSL and wheel values are keyframable.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Existing e2e (keyed HSL animates).

## AI-powered editing tools

### AI-001 Auto captions (speech to caption track)
- Completion: **FULL** in batch 4: real Whisper (GitHub sherpa-onnx export) with DTW word timing; speed-ramp timing fixed
- CapCut: Text > Auto captions: pick the spoken language (or auto-detect), choose the source (all clips, selected clip, voice-over track), and optionally filter filler words. The result is an editable caption track with one text clip per phrase.
- Sources: https://capcut.com/desktop/captions-for-video , https://www.capcut.com/tools/desktop-ai-power
- Status: FULL
- CreatorLand: The AI tab runs Whisper tiny/base/small (MIT, 75/140/510 MB, optional download) in a utility-process worker: `src/main/ai/worker.ts`, `src/main/ai/tasks.ts`, `src/core/ai/captions.ts` (`segmentsToCues`, `cuesForClip`, `insertCaptionTrack`), UI in `src/renderer/src/features/ai/AiPanel.tsx`. Cues become subtitle text clips, so SRT export and styling apply. The pipeline is e2e-tested with a stand-in model only. Whisper's real accuracy and the model download are MAC-TEST items.
- Deps: Whisper model download (AI-040) | Complexity: S | Priority: P0
- Acceptance: On a Mac with whisper-base installed, a 60 s talking clip gives a caption track whose cue times are within 0.3 s of the speech. The track exports to SRT.

### AI-002 Animated word-by-word caption styles (karaoke / highlight)
- CapCut: Caption presets highlight the current word, pop or bounce it, or show one word at a time. Hundreds of caption templates; styles apply to the whole caption track.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: PARTIAL
- CreatorLand: 7 styles (highlight, pop, boxed word, karaoke, word by word, bounce, one word) driven by Whisper `_timestamped` word times (`src/core/ai/captions.ts`, `src/renderer/src/features/text/drawText.ts`), and an editable per-word In/Out list. Missing: a larger preset library (fonts + colours + animation bundles), emoji/keyword emphasis, and per-word colour overrides. Real Whisper word timing is not verified yet.
- Approach: Add a preset catalog to `core/text` that bundles the text style, the caption animation id and the highlight colour (data only). Show it as a grid in the Captions section, reusing the live-preview hover from the Effects tab.
- Deps: AI-001, text system | Complexity: M | Priority: P1
- Acceptance: At least 30 caption presets. Hovering previews the style on the selected caption track with no undo step, and clicking applies it to every cue in one undo step.

### AI-003 Caption translation / bilingual captions
- Completion: **PARTIAL** in batch 3: translation engine + UI; real Opus-MT weights untested (huggingface blocked)
- CapCut: Auto captions offers "Bilingual captions": it translates into a second language and stacks both lines. Captions can also be translated into many target languages.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: PARTIAL
- CreatorLand: Whisper's built-in translate-to-English only (`translate` flag in `src/shared/ai.ts` captions job). There is no other target language and no bilingual layout.
- Approach: Add an optional local MT model to `src/main/ai/models.ts`: opus-mt Marian per language pair (CC-BY-4.0, ~75–300 MB each, transformers.js supported) or M2M100-418M (MIT, ~1 GB, many-to-many). NLLB-200-distilled-600M is CC-BY-NC, so avoid it for a commercial build. Translate cue text in the worker, then insert a second subtitle track styled below the first.
- Deps: AI-001, AI-040 | Complexity: M | Priority: P2
- Acceptance: An English caption track translated to Spanish produces a second track with the same cue times. Both tracks show and export.

### AI-004 Auto lyrics (song lyric recognition)
- CapCut: Text > Auto lyrics transcribes sung lyrics from music into timed lyric captions.
- Sources: general knowledge (CapCut desktop Text panel "Auto lyrics")
- Status: EXTERNAL
- CreatorLand: None. Whisper on full mixes is unreliable.
- Approach: Separate the vocals first (AI-012, Demucs, MIT), then run Whisper on the vocal stem and reuse the caption insertion path with a "Lyrics" track name and a lyric style.
- Deps: AI-012, AI-001 | Complexity: M | Priority: P3
- Acceptance: A song with clear vocals yields a lyric track whose lines start within 0.5 s of the sung line.

### AI-005 Remove silences / pauses (auto jump-cut)
- Completion: **FULL** in batch 1: remove pauses (Smart cut tab; e2e speech incl. export)
- CapCut: "Remove pauses" / smart cut detects silent gaps in talking-head footage and ripple-deletes them, with a threshold and padding. It can be reviewed before applying.
- Sources: https://www.capcut.com/tools/filler-words , https://www.capcut.com/tools/desktop-ai-power
- Status: MISSING
- CreatorLand: The speech/pause detector already exists for speech-driven ducking (`src/core/audio/speech.ts`, `src/main/media/audioTools.ts`). Ripple delete exists in timeline ops. Nothing turns pauses into cuts.
- Approach: Add a core op `removePauses(project, clipId, spans, {minPause, padding})`. It maps source-time pauses through `sourceTimeAt`, splits the clip and ripple-deletes the gaps on the clip's track, plus linked separated audio and followers, in one undo step. UI: AI tab button with threshold sliders and a preview list of the cuts. Optional: Silero VAD (MIT, ~2 MB ONNX) for robustness on noisy audio.
- Deps: TL ripple ops, speech detector | Complexity: M | Priority: P0
- Acceptance: A clip with three 2 s silences becomes 6 s shorter (± padding), with no cut inside speech. One undo restores it.

### AI-006 Remove filler words ("um", "uh", repeated words)
- Completion: **FULL** in batch 4: real Whisper filler words
- CapCut: One click finds filler words and repeated words in the transcript, lists them, and removes them from the video.
- Sources: https://www.capcut.com/tools/filler-words
- Status: MISSING
- CreatorLand: Word timestamps exist (Whisper `_timestamped`, `src/main/ai/tasks.ts`), but standard Whisper tends to drop disfluencies from its transcript.
- Approach: Run Whisper with a prompt that keeps fillers ("Umm, let me think like, hmm…") and match words against a filler list plus immediate repeats. Feed the spans into AI-005's cut op. A verbatim model (CrisperWhisper) is CC-BY-NC, so prefer prompting.
- Deps: AI-005, AI-007 | Complexity: M | Priority: P1
- Acceptance: In a test recording with 5 spoken "um"s, at least 4 are found, listed with times, and removed in one undo step without clipping neighbouring words (≥ 60 ms padding).

### AI-007 Transcript-based editing (edit video by editing text)
- Completion: **FULL** in batch 4: real word timing + speed-curve mapping
- CapCut: A transcript panel shows the speech as text. Selecting and deleting words or sentences cuts the matching video; clicking a word seeks.
- Sources: https://www.capcut.com/resource/edit-video-with-text , https://www.capcut.com/resource/ai-video-editor-guide
- Status: MISSING
- CreatorLand: Word times are stored on caption clips (`src/core/ai/captions.ts`). There is no transcript store bound to media source time and no text-to-cut UI.
- Approach: Store the transcript per media asset (source-time words, cached like waveforms). Build a Transcript panel that maps the selection to source ranges and then to timeline ranges through `cuesForClip`'s inverse, and calls the AI-005 cut op. Highlight the word under the playhead.
- Deps: AI-001, AI-005 | Complexity: L | Priority: P1
- Acceptance: Deleting a sentence in the transcript removes exactly that span from the timeline (±1 frame). Undo restores it, and clicking a word seeks to it.

### AI-008 Long video to shorts (auto highlights)
- CapCut: Upload a long video and the AI picks the most engaging segments, then creates several 9:16 shorts with reframe, captions and a virality score.
- Sources: https://capcut.com/desktop/long-video-to-shorts
- Status: EXTERNAL
- CreatorLand: Building blocks exist: captions, auto reframe/follow-cam (`src/core/ai/reframe.ts`, `followCam.ts`) and edit templates. Highlight selection is missing.
- Approach: Transcribe, then score windows (30–60 s) with a local LLM via llama.cpp / node-llama-cpp. Qwen3-4B (Apache-2.0, ~2.5 GB Q4) or Phi-3.5-mini (MIT, ~2.2 GB Q4) work; Qwen2.5-3B is non-commercial. A heuristic fallback can use loudness/motion/beat energy. Create one new project per pick: 9:16 canvas, reframe, caption preset.
- Deps: AI-001, AI-017, PM-001 | Complexity: L | Priority: P2
- Acceptance: A 20 min talk yields 3–5 candidate shorts of 20–60 s, each starting and ending on sentence boundaries, each openable as a 9:16 project.

### AI-009 Auto reframe
- Completion: **PARTIAL** in batch 3: reframe falls back to object model when MODNet missing
- CapCut: Auto reframe to 9:16 / 1:1 / 4:3 / 16:9 with a camera-movement speed option. The subject is tracked and the crop animates.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: PARTIAL
- CreatorLand: `src/core/ai/reframe.ts` (`planReframe`) plus follow-cam (`src/core/ai/followCam.ts`) write editable `visual.transform` keyframes, and preview/export follow them (export keeps the fast-path crop). It uses the MODNet person path if that is installed, otherwise frame-difference motion. Person tracking with the real MODNet model is untested. There is no face/object choice and no per-clip "re-run on trimmed footage" prompt.
- Approach: Verify with MODNet on a Mac. Add a "Motion speed: slow/default/fast" option mapped to the smoothing in `planReframe`, and an optional face detector (MediaPipe BlazeFace, Apache-2.0, <1 MB) for talking heads.
- Deps: AI-040 | Complexity: S | Priority: P1
- Acceptance: A 16:9 talking-head clip reframed to 9:16 keeps the face inside the centre third on ≥ 95 % of sampled frames.

### AI-010 Remove background (auto cutout)
- Completion: **FULL** in batch 2: any-object cutout with optional ISNet / u2netp models (real models tested)
- CapCut: Video > Remove BG > Auto removal for any subject (people and objects), plus chroma key and custom removal.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: PARTIAL
- CreatorLand: People only, via MODNet (Apache-2.0, 26 MB) with person-focused crops for small subjects (`src/main/ai/personMatte.ts`). Output is a VP9-alpha WebM / PNG swapped into the clip. Known misses: dark hair on dark backgrounds, far players. There is no general-object mode.
- Approach: Add an optional general salient-object model: BiRefNet-lite (MIT, ~200 MB fp16 ONNX) or ISNet/u2net (Apache-2.0, ~170 MB). RMBG-1.4/2.0 are non-commercial and RVM is GPL-3.0, so avoid them. Add a "Subject: person / any object" choice in the AI tab that feeds the same cutout task.
- Deps: AI-040 | Complexity: M | Priority: P1
- Acceptance: A product shot (no person) gets a clean alpha with IoU ≥ 0.9 against a hand mask. Video cutouts stay flicker-stabilized.

### AI-011 Custom cutout (click or brush to select an object)
- CapCut: Remove BG > Custom removal: brush over or click the object, and the mask propagates through the video.
- Sources: general knowledge (CapCut desktop Remove BG panel)
- Status: EXTERNAL
- CreatorLand: None. The pen-mask tool exists but is not AI-driven (`src/core/mask`).
- Approach: SAM 2 tiny/small (Apache-2.0, ~150–180 MB ONNX) gives image segmentation from clicks, and its video predictor propagates the mask. Render to the same alpha WebM as AI-010. EfficientTAM (Apache-2.0) is a lighter option.
- Deps: AI-010 | Complexity: L | Priority: P2
- Acceptance: Two positive clicks on a dog in a 5 s clip yield a cutout that follows the dog on every frame (IoU ≥ 0.85 against a reference).

### AI-012 Vocal isolation / remove vocals
- CapCut: Audio > "Vocal isolation" (keep voice / remove voice) separates speech or vocals from music and noise.
- Sources: general knowledge (CapCut desktop audio panel), https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: None. The denoiser is FFT-based (`src/main/media/audioTools.ts`) and does not separate sources.
- Approach: Demucs htdemucs (MIT, ~80 MB, ONNX ports exist) run in the AI worker on the clip span. It writes vocals/accompaniment FLAC as generated media, and the clip swaps to it like the voice changer does (`src/main/ai/voice.ts` flow).
- Deps: AI-040 | Complexity: M | Priority: P2
- Acceptance: On a mix of a voice plus music, "remove vocals" lowers the voice band energy by ≥ 15 dB while the music RMS stays within 3 dB.

### AI-013 Enhance voice (AI speech enhancement)
- Completion: **FULL** in batch 3: neural voice enhance (DeepFilterNet)
- CapCut: Audio > Enhance voice cleans and brightens speech toward studio quality, with a strength slider.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: PARTIAL
- CreatorLand: DSP chain voice enhance plus the one-click "Clean up voice" (noise reduction + EQ/compression + -14 LUFS + ducking) in `src/main/media/audioTools.ts` and `src/core/audio/cleanup.ts`. Nobody has listened to it on a real voice, and no neural model is used.
- Approach: Optionally add DeepFilterNet3 (MIT/Apache-2.0, ~8 MB ONNX, real time on CPU) as the "AI" denoise stage before the existing chain, keeping afftdn as fallback.
- Deps: AU denoise | Complexity: M | Priority: P2
- Acceptance: On a noisy speech sample (SNR 5 dB) the output SNR improves by ≥ 10 dB with no onset shift over 5 ms.

### AI-014 Reduce noise (audio)
- CapCut: Audio > Reduce noise toggle.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Local FFT denoiser with latency compensation (`src/main/media/audioTools.ts`, Audio properties).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests (noise -31 dB at full strength).

### AI-015 Text to speech
- Completion: **FULL** in batch 3: Kokoro TTS optional model, licence-clean
- CapCut: Text > Text to speech with dozens of character voices, languages and emotions. It can also read every caption and update when the text changes.
- Sources: https://www.capcut.com/tools/text-to-speech
- Status: PARTIAL
- CreatorLand: macOS `say` voices (`src/main/ai/tts.ts`): at the playhead, or reading selected text/caption clips. It is untested with real voices, sounds robotic compared with CapCut, has no emotion choice, and does not re-generate when the text is edited.
- Approach: Add optional neural TTS: Kokoro-82M (Apache-2.0, ~90 MB q8 / 330 MB fp32, ONNX, many English voices plus some other languages) or Piper (the voices carry their own licenses; the newest Piper runtime is GPL-3.0, the older rhasspy/piper is MIT). Keep `say` as the zero-download default. Add a "linked TTS" flag on the audio clip so editing the text re-generates it.
- Deps: AI-040 | Complexity: M | Priority: P1
- Acceptance: With Kokoro installed, reading 10 caption clips makes 10 audio clips aligned to each caption start. Editing one caption's text and clicking Update re-generates only that clip.

### AI-016 Voice clone / custom voice
- CapCut: "Custom voice": record or upload ~10 s of your voice, then TTS speaks in that voice.
- Sources: https://www.capcut.com/tools/custom-ai-voice , https://www.capcut.com/resource/can-capcut-clone-my-voice-how-to-make-a-custom-voice
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Zero-shot cloning TTS, local: OpenVoice v2 (MIT, ~200 MB plus a base TTS) or Chatterbox (MIT, ~0.5B params, ~1–2 GB). XTTS-v2 (Coqui Public Model License) and F5-TTS weights (CC-BY-NC) are non-commercial. Add a consent checkbox ("this is my voice") and store the speaker embedding in the app data, not in the project.
- Deps: AI-015 | Complexity: L | Priority: P3
- Acceptance: From a 15 s reference, generated speech is rated "same speaker" by a speaker-verification model (cosine ≥ 0.6) and is intelligible (Whisper WER < 10 %).

### AI-017 Voice changer / AI voice characters
- CapCut: Voice changer with effect presets (chipmunk, robot, echo…) and AI "voice characters" that convert your voice into another timbre.
- Sources: general knowledge (CapCut desktop Audio > Voice changer)
- Status: PARTIAL
- CreatorLand: 11 FFmpeg filter presets (`src/main/ai/voice.ts`), applied as generated media, with undo. There is no neural voice conversion.
- Approach: For AI characters, use RVC-style conversion (code MIT; ship only voices whose licenses allow it) or OpenVoice's tone-color converter (MIT). Both are optional downloads in the AI worker.
- Deps: AI-040 | Complexity: L | Priority: P3
- Acceptance: Converting a 10 s line to a "female narrator" voice keeps timing (length within 1 %) and words (WER < 10 %).

### AI-018 Script to video
- Completion: **EXTERNAL** in batch 4: re-audit: generative, needs an LLM/video model
- CapCut: Enter a topic or script and it generates a video: AI-written script, stock footage, TTS voice-over, captions and music.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: INFEASIBLE
- CreatorLand: None. The checklist marks it out of scope.
- Approach: Fully offline, the stock footage library is not available (licensing). A reduced "script to rough cut" is possible: a local LLM (AI-019) splits the script into scenes, TTS (AI-015) voices them, caption clips are added, and the user's own imported media is placed per scene, optionally matched by CLIP (AI-024).
- Deps: AI-015, AI-019, AI-024 | Complexity: L | Priority: P3
- Acceptance: A 5-paragraph script makes a timeline with 5 voice-over clips, matching captions and a placeholder or best-match clip per paragraph.

### AI-019 AI writer (script / title / caption copy generation)
- CapCut: AI writer produces scripts, hooks, titles and descriptions from a prompt.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Optional local LLM through node-llama-cpp (MIT) with Qwen3-4B (Apache-2.0, ~2.5 GB Q4_K_M) or Phi-3.5-mini (MIT). Use it in a small "Write" panel that inserts text clips. Reuse the AI job queue and model manager.
- Deps: AI-040 | Complexity: M | Priority: P3
- Acceptance: Offline on an M1, a prompt returns 3 title ideas in under 20 s, and clicking one inserts it as a text clip.

### AI-020 AutoCut (auto-edit clips to music with a style)
- Completion: **FULL** in batch 3: stream 3D
- CapCut: AutoCut / "Auto edit": pick clips and a style template, and it cuts them to the beat of a track with transitions and effects.
- Sources: https://www.capcut.com/help/auto-cut-in-capcut
- Status: PARTIAL
- CreatorLand: Beat detection plus "Cut clips to the beat (n beats each)" (`src/core/beats`, `src/renderer/src/features/motion/BeatSection.tsx`), and edit templates with placeholders (`src/core/templates/editTemplates.ts`). There is no one-click style: no automatic transitions/effects on beats, and no best-moment selection inside clips.
- Approach: An "Auto edit" dialog: choose clips, a music clip and a style (a preset list of transition id, effect id and beats per cut). Run the beat cut, apply the transitions at the cuts and add a zoom-pulse effect on downbeats. Optionally choose in-points by motion energy (frame difference, already used by reframe).
- Deps: beat sync, transitions, effects | Complexity: M | Priority: P2
- Acceptance: 6 clips plus a 120 BPM track with the "Energetic" style give cuts on every 2nd beat (±1 frame) with a transition on each cut, in one undo step.

### AI-021 Scene detection / split by scene
- Completion: **FULL** in batch 1: FFmpeg scene detection, cancellable, cached; split clip + linked audio
- CapCut: Right-click a clip > "Split scene" (scene detection) cuts a long clip at shot changes automatically.
- Sources: general knowledge (CapCut desktop clip context menu)
- Status: MISSING
- CreatorLand: Stabilization notices scene cuts internally (`src/core/stabilize/motion.ts`), but nothing splits clips.
- Approach: Main-process job: FFmpeg `scdet` (or `select='gt(scene,0.3)'`) on the clip span returns cut times, cached per media. The renderer splits the clip at those times (existing split op) in one undo step. No model needed; TransNetV2 (MIT, ~30 MB) is an optional upgrade.
- Deps: media job queue | Complexity: S | Priority: P1
- Acceptance: A file made of 4 concatenated different shots splits into 4 clips at the right frames (±1).

### AI-022 Smart search (find media by content)
- CapCut: Search media by objects, speech, people or environments.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: Library search is by name only (`src/core/media/library.ts` `queryMedia`).
- Approach: Optional CLIP ViT-B/32 (MIT, ~150 MB quantized) or SigLIP-base (Apache-2.0) image embeddings of sampled frames, plus transcripts from AI-007, indexed in the media cache. The search box matches text embeddings and returns media with time offsets.
- Deps: AI-007, AI-040 | Complexity: M | Priority: P2
- Acceptance: Searching "dog" in a library of 50 clips returns the 3 clips with dogs in the top 5, each opening at the matching moment.

### AI-023 AI video enhancer / upscale
- Completion: **FULL** in batch 4: AI upscale
- CapCut: "Enhance quality" / AI upscale sharpens and upscales low-resolution video (to 1080p/4K).
- Sources: https://www.capcut.com/tools/ai-video-enhancer
- Status: EXTERNAL
- CreatorLand: None (only the sharpen adjustment).
- Approach: Real-ESRGAN (BSD-3-Clause; realesr-general-x4v3 ~5 MB, x4plus ~64 MB) through onnxruntime-node in the AI worker. Write a generated, upscaled ProRes/H.264 media file and swap the clip like a cutout. Warn that it is slow on CPU; try the CoreML execution provider on Mac.
- Deps: AI-040 | Complexity: M | Priority: P2
- Acceptance: A 480p clip becomes a 1080p generated file of the same duration and frame count, replacing the clip in one undo step.

### AI-024 Video denoise ("Reduce image noise")
- Completion: **FULL** in batch 2: denoise (classical filters)
- CapCut: Video > "Reduce image noise" toggle with strength, for grainy low-light footage.
- Sources: general knowledge (CapCut desktop Video panel), https://www.capcut.com/tools/ai-video-enhancer
- Status: MISSING
- CreatorLand: None.
- Approach: No model needed to start: an FFmpeg `hqdn3d` (fast) or `nlmeans` (quality) pre-render to generated media, like the conversion jobs in `src/main/media/jobs.ts`. Optional AI version: FastDVDnet (MIT, ~10 MB). A live shader version (temporal denoise) would need frame history, so pre-render instead.
- Deps: media jobs | Complexity: S | Priority: P2
- Acceptance: On synthetic noise (σ = 10), the result's PSNR against clean improves by ≥ 4 dB. Export uses the denoised media.

### AI-025 Auto adjust / one-click color enhancement
- Completion: **FULL** in batch 1: auto adjust
- CapCut: "Auto adjust" and "Color correction" (AI) fix exposure, contrast and white balance in one click, with a strength slider.
- Sources: general knowledge (CapCut desktop Adjust panel "Auto adjust")
- Status: MISSING
- CreatorLand: All the manual sliders exist (`src/renderer/src/features/color`). There is no automatic analysis.
- Approach: Sample frames, compute a histogram and gray-world estimate, set exposure/contrast/temperature/tint in the existing Adjust model, and add a strength value that scales them. No model needed.
- Deps: color adjustments | Complexity: S | Priority: P1
- Acceptance: A clip darkened by 1.5 EV and tinted blue gets mean luma within 10 % and a neutral gray patch within ΔE 5 after Auto adjust.

### AI-026 Color match between clips
- Completion: **FULL** in batch 1: same as CO-013 colour match
- CapCut: "Color match" copies the look of a reference clip or image onto the selected clip.
- Sources: general knowledge (CapCut desktop Adjust > Color match)
- Status: MISSING
- CreatorLand: None.
- Approach: Reinhard-style mean/std transfer in Lab, or fit a 3D LUT from both clips' sampled frames. Store it as a per-clip generated .cube using the existing LUT import path (`core/effects/lut.ts`), with an intensity slider.
- Deps: LUT system | Complexity: M | Priority: P2
- Acceptance: After matching, the average Lab mean of clip B is within ΔE 5 of reference clip A.

### AI-027 Retouch / beauty (face smoothing, teeth, reshape, makeup)
- CapCut: Retouch: smooth skin, even tone, whiten teeth, slim face, enlarge eyes and makeup presets, tracked to faces automatically.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: EXTERNAL
- CreatorLand: None. The checklist calls it out of scope.
- Approach: MediaPipe Face Landmarker (Apache-2.0, ~3.7 MB) run per frame in the AI worker and cached as landmark tracks. Shader passes in the compositor: a skin mask from landmarks plus bilateral smoothing, a teeth whitening mask, and mesh-warp reshape. Keep it keyframable like the other effects.
- Deps: effects pipeline, GPU/CPU parity | Complexity: L | Priority: P2
- Acceptance: Smoothing 50 % reduces high-frequency energy inside the face mask by ≥ 30 % while the background is pixel-identical. GPU and CPU paths agree.

### AI-028 Body effects (AI-driven outline, aura, spotlight, trail)
- Completion: **FULL** in batch 3: body effects on object matte fallback
- CapCut: Body effects that follow the person (outline, glow, clone, afterimage).
- Sources: general knowledge (CapCut Effects > Body effects)
- Status: PARTIAL
- CreatorLand: Player outline, aura, spotlight, background blur and afterimage trail built from MODNet cutouts (`src/core/effects/bodyEffects.ts`). It inherits the MODNet misses (AI-010).
- Approach: Improves automatically with a better matte (AI-010) and SAM 2 (AI-011).
- Deps: AI-010 | Complexity: S | Priority: P2
- Acceptance: With a real MODNet cutout, the outline hugs the subject on ≥ 95 % of frames of a test clip.

### AI-029 AI frame interpolation (smooth slow motion / optical flow)
- Completion: **FULL** in batch 2: motion-compensated interpolation (classical, not neural)
- CapCut: Speed > "Smooth slow-mo" uses AI frame interpolation for fluid slow motion.
- Sources: general knowledge (CapCut desktop Speed panel)
- Status: PARTIAL
- CreatorLand: Frame blending (not optical flow), in preview and export (`src/renderer/src/features/preview/render/temporalDraw.ts`, `SmoothMotionSection.tsx`). Fast objects ghost.
- Approach: Optional RIFE v4.x (MIT, ~10–25 MB ONNX) pre-render of slowed ranges into generated media. The clip uses it where speed < 1, and the existing blend stays as the no-model fallback.
- Deps: AI-040, speed system | Complexity: L | Priority: P2
- Acceptance: At 0.25× on a moving ball, intermediate frames show one ball at interpolated positions, not two ghosted copies.

### AI-030 Object removal (video inpainting)
- Completion: **PARTIAL** in batch 4: video object removal only for a fixed area
- CapCut: Brush over an unwanted object or person and it is erased from the video.
- Sources: https://www.capcut.com/tools/desktop-ai-power ("Auto Cutout" removes unwanted objects)
- Status: EXTERNAL
- CreatorLand: None (only the blur/pixelate region tool).
- Approach: LaMa (Apache-2.0, ~200 MB ONNX) per frame with a SAM 2-propagated mask (AI-011). Temporal flicker is acceptable for small objects. ProPainter is better but non-commercial (S-Lab license).
- Deps: AI-011 | Complexity: L | Priority: P3
- Acceptance: Removing a static logo from a 10 s clip leaves no logo edges, with low flicker (mean frame-to-frame change in the region < 3/255).

### AI-031 Relight (AI lighting)
- CapCut: "Relight" adds virtual light sources onto subjects (direction, colour, intensity).
- Sources: general knowledge (CapCut desktop Video > Relight, 2024+)
- Status: EXTERNAL
- CreatorLand: None.
- Approach: A cheap version without a model: a normal-free 2D light effect masked by the person matte (MODNet) as a new body effect. A full version would need IC-Light (Apache-2.0 but SD1.5-based, ~2 GB, slow).
- Deps: AI-010 | Complexity: M | Priority: P3
- Acceptance: A "key light left" preset brightens the left half of the subject matte by ≥ 20 % and leaves the background untouched.

### AI-032 Deflicker
- Completion: **FULL** in batch 3: stream 3C
- CapCut: "Remove flicker" for timelapse and LED-lit footage.
- Sources: general knowledge (CapCut desktop Video panel "Remove flicker")
- Status: MISSING
- CreatorLand: None.
- Approach: FFmpeg `deflicker` pre-render job to generated media (no model).
- Deps: media jobs | Complexity: S | Priority: P3
- Acceptance: A clip with ±10 % frame-luma oscillation shows under ±2 % after processing.

### AI-033 AI image generation (text to image, AI stickers)
- CapCut: AI image / AI stickers generate images or stickers from a prompt inside the editor.
- Sources: https://www.capcut.com/resource/capcut-ai
- Status: EXTERNAL
- CreatorLand: None.
- Approach: Optional heavy model: SD 1.5 (CreativeML OpenRAIL-M, ~2 GB fp16) via Core ML or onnxruntime, or FLUX.1-schnell (Apache-2.0, 12B, ~6–7 GB at 4-bit; heavy for 16 GB Macs). SDXL-Turbo is non-commercial. Output PNG into the library, with sticker background removal via AI-010.
- Deps: AI-040, AI-010 | Complexity: L | Priority: P3
- Acceptance: A prompt makes a 512×512 PNG in under 60 s on an M1 that imports as a sticker.

### AI-034 AI video generation (text/image to video)
- CapCut: AI video generation from a prompt or image (cloud models).
- Sources: https://www.capcut.com/resource/capcut-ai
- Status: INFEASIBLE
- CreatorLand: None.
- Approach: Local options are too heavy for a laptop editor: Wan2.1-T2V-1.3B (Apache-2.0) needs ~8 GB VRAM and minutes per clip, and LTX-Video has its own open-weights license. Revisit later.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### AI-035 AI avatars / presenter / lip-sync dubbing (video translator)
- Completion: **EXTERNAL** in batch 4: re-audit: dubbing needs translation + voice cloning
- CapCut: AI avatars read a script, and the video translator dubs speech into other languages with lip sync.
- Sources: https://www.capcut.com/tools/desktop-ai-power
- Status: INFEASIBLE
- CreatorLand: None.
- Approach: Licensed avatars are not available offline. Dubbing could chain Whisper, MT (AI-003) and TTS (AI-015). Lip sync: LatentSync (Apache-2.0, multi-GB, GPU-heavy); Wav2Lip is non-commercial. Treat it as a future optional pack.
- Deps: AI-003, AI-015, AI-016 | Complexity: L | Priority: P3
- Acceptance: n/a

### AI-036 AI music / sound effect generation
- CapCut: Generate background music or SFX from a text prompt.
- Sources: general knowledge (CapCut AI music)
- Status: EXTERNAL
- CreatorLand: 6 locally synthesized music loops and a bundled SFX library. No generation.
- Approach: MusicGen-small weights are CC-BY-NC, and Stable Audio Open Small has a Stability community license with revenue limits. Check the licensing before shipping. Otherwise expand the procedural loop generator.
- Deps: AI-040 | Complexity: L | Priority: P3
- Acceptance: A prompt produces a 30 s loudness-normalized WAV added at the playhead.

### AI-037 Keyword highlight / emoji in captions
- Completion: **PARTIAL** in batch 2: keyword highlight done; emoji in captions not built
- CapCut: The auto caption option "Highlight keywords" colours important words and can add emojis.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: MISSING
- CreatorLand: Per-word timing exists, but there are no per-word style overrides.
- Approach: A heuristic first (nouns/numbers via a small stopword list, or user-tapped words), then optional LLM scoring (AI-019). Store a `emphasis` flag per word and render it with the caption style's accent colour in `drawText.ts`.
- Deps: AI-002 | Complexity: M | Priority: P2
- Acceptance: Toggling emphasis on a word changes its colour in preview and export, and the flag survives text edits that keep the word.

### AI-038 Motion tracking (AI tracking of objects)
- CapCut: Tracking: draw a box, track, and attach text or stickers to the subject.
- Sources: general knowledge (CapCut desktop Video > Tracking)
- Status: FULL
- CreatorLand: `src/core/tracking`, `TrackingDialog.tsx`, follow-cam. Tested on real H.264.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests.

### AI-039 Auto beat detection
- CapCut: Audio > Beats > Auto generate marks beats on music.
- Sources: https://www.capcut.com/tools/desktop-ai-power (Auto Beat)
- Status: FULL
- CreatorLand: `src/core/beats`, beat/bar markers, snapping to beats.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests.

### AI-040 AI model manager (download, size, license, delete)
- Completion: **FULL** in batch 4: install from folder with checksum verify
- CapCut: Cloud-based, with no model management. For an offline app this is the gate for every AI tool.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `src/main/ai/models.ts` (Whisper tiny/base/small, MODNet), with download, cancel, delete and size/license shown. The real download from huggingface.co is untested. There is no checksum check, no resume of interrupted downloads, no "import model from file" for air-gapped Macs, and the model catalog is hard-coded to two purposes.
- Approach: Add SHA-256 verification, an import from a local folder, and generalize `purpose` so new models (AI-010/012/013/015/021…) plug in. Show disk use per model.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: A corrupted model file is detected and reported. A model folder picked from disk installs without network.

### AI-041 Auto-generate captions from imported SRT / clean existing captions
- CapCut: Import captions, and "Clear" or "Replace" existing caption tracks when re-running auto captions.
- Sources: https://capcut.com/desktop/captions-for-video
- Status: FULL
- CreatorLand: SRT import/export and caption track replace (`src/core/ai/captions.ts` `insertCaptionTrack`, text subtitle tools).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by existing tests.

## Media importing and organization

### MI-001 Import via file picker (multi-select)
- CapCut: Media > Import, or ⌘I, opens a picker that allows many files.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: FULL
- CreatorLand: `src/main/ipc/register.ts` (`dialogOpenMedia`), `src/renderer/src/features/library/importMedia.ts`, menu ⌘I.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### MI-002 Drag and drop import (library, preview, timeline)
- CapCut: Drag files from Finder into the media panel or straight onto the timeline.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: FULL
- CreatorLand: dropseek e2e covers drops on the library, preview and timeline. A real Finder drag is a MAC-TEST item.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### MI-003 Import a whole folder
- Completion: **FULL** in batch 2: import a folder
- CapCut: Folders can be dropped or chosen during import, and their media is imported (CapCut desktop accepts folder drops).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The media picker is `openFile` only (`src/main/ipc/register.ts`). `registerPaths` has no directory walk. Packs (stickers/sounds/LUTs) do accept folders (`src/main/library/ipc.ts`).
- Approach: Add `openDirectory` to the media dialog. In main, walk directories (depth limit, `mediaKindForPath` filter, skip hidden files) before `registerPaths`, and optionally recreate the subfolders as media folders (`core/media/library.ts` folder ops).
- Deps: MI-014 | Complexity: S | Priority: P2
- Acceptance: Dropping a folder with 2 subfolders and 10 media files imports all 10 into matching media folders, ignoring non-media files.

### MI-004 Broad format support (AVI, MPG/MPEG-TS, MTS/AVCHD, 3GP, MXF, FLV, WMV; TIFF, SVG, PSD; Opus, WMA, AIFF)
- Completion: **PARTIAL** in batch 1: AVI/MPG/3GP/MXF/FLV/WMV/VOB/OGV imported via conversion; MPEG-TS (.ts/.mts/.m2ts) untested (Linux ffmpeg crashes on TS)
- CapCut: Imports most common camera and web formats (MP4, MOV, AVI, MKV, FLV, MTS, WMV…).
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb , general knowledge
- Status: PARTIAL
- CreatorLand: The extension allowlist `src/shared/mediaFormats.ts` has video mp4/mov/m4v/webm/mkv; image png/jpg/jpeg/webp/heic/heif/gif/bmp; audio mp3/wav/aac/m4a/flac/ogg/aif/aiff. An unplayable codec is converted to H.264 (`src/shared/mediaSupport.ts`). AVI, MPG, TS, MTS/M2TS, 3GP, MXF, FLV, WMV, TIFF, SVG and Opus are rejected at import even though FFmpeg could decode them.
- Approach: Extend `MEDIA_EXTENSIONS`. The existing conversion path (`conversionReason`) already handles non-Chromium codecs (MPEG-2, DV, WMV, etc.). For TIFF, use the FFmpeg-to-PNG conversion as with HEIC.
- Deps: media convert jobs | Complexity: S | Priority: P1
- Acceptance: An .mts AVCHD file and an .avi (MJPEG) import, convert in the background and play. An exported video matches the source frames.

### MI-005 HEIC / HEIF photos
- CapCut: iPhone photos import directly.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Converted to PNG with macOS `sips` during import. Unverified on a Mac (MAC-TEST).
- Approach: Run MAC-TEST. Add an FFmpeg fallback if `sips` fails.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: An iPhone HEIC imports with correct orientation and colour on a Mac.

### MI-006 Animated GIF / animated WebP as moving media
- Completion: **PARTIAL** in batch 1: animated GIF plays (tested); animated WebP same code, untested
- CapCut: GIFs play as animated clips on the timeline (with trim and loop).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `gif` is accepted as `image` kind (`src/shared/mediaFormats.ts`). No path was found that maps GIF frames to timeline time, so it shows as a still image (or browser-driven animation not synced to the timeline/export). Imported sticker packs accept GIFs.
- Approach: Treat animated GIF/WebP as video: at import, detect frame count > 1 with ffprobe and convert to a lossless/alpha WebM (VP9 alpha) through the conversion job, with kind `video`.
- Deps: media convert jobs | Complexity: S | Priority: P2
- Acceptance: A 10-frame GIF plays frame-accurately in preview and the exported MP4 shows the same frame sequence.

### MI-007 Library thumbnails and posters
- CapCut: Grid of thumbnails with duration badges.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/renderer/src/features/library/posters.ts`, `src/main/media/derived.ts`, cached.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by tests.

### MI-008 Hover-scrub (skim) on media thumbnails
- Completion: **FULL** in batch 2: hover-scrub media thumbnails
- CapCut: Moving the mouse across a video card scrubs through it, and you can press space to play it in the player.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `MediaBrowser.tsx` cards show a static poster only.
- Approach: On pointermove, map x to time and show the nearest tile from the existing timeline thumbnail strip (`media.thumbnails`). No decoding needed.
- Deps: thumbnail strips | Complexity: S | Priority: P2
- Acceptance: Moving across a card shows at least 10 distinct frames left to right. Leaving restores the poster.

### MI-009 Mark a sub-range (In/Out) in the source preview and add only that part
- Completion: **FULL** in batch 2: source In/Out
- CapCut: In the media preview/player, set In/Out or drag the trim handles on the media thumbnail, then add the selected range to the timeline.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `MediaPreviewDialog.tsx` plays the media and shows info, but has no In/Out. `addMediaToTimeline` always adds the whole file.
- Approach: Add I/O keys and range handles to the preview dialog, and pass `{sourceIn, duration}` to `addMediaToTimeline` / drag payload (`addMedia.ts`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Setting In 2 s / Out 5 s on a 10 s clip and adding it creates a 3 s clip whose first frame is the source frame at 2 s.

### MI-010 Media info / metadata
- CapCut: Hover or info panel shows resolution, fps, duration and size.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Cards plus `MediaPreviewDialog.tsx` show codecs, fps, audio, size and usage.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

### MI-011 Search, sort and filter media
- CapCut: Search box, sort by name/date/duration, filter by type.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/core/media/library.ts` `queryMedia` (newest/name/duration/size/type; kind/missing filter).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### MI-012 "Added" badge for media used on the timeline and a used/unused filter
- Completion: **FULL** in batch 2: used badge + used/unused filter
- CapCut: Cards used in the project show an "Added" check mark, and the media panel can filter to show unused media.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Usage count is shown only inside the preview dialog (`MediaPreviewDialog.tsx`, "Used on timeline").
- Approach: Compute the set of used media ids once per project change (a memo over clips). Draw a badge in `MediaCard` and add `used` / `unused` to `MediaFilter`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Adding a clip shows the badge immediately. The "Unused" filter lists only media without clips.

### MI-013 Remove all unused media
- Completion: **FULL** in batch 3: stream 3B
- CapCut: A cleanup option to delete unused media from the project.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Per-item "Remove from project" only (refused if used).
- Approach: A library menu action using MI-012's set, applied in one undo step.
- Deps: MI-012 | Complexity: S | Priority: P3
- Acceptance: With 5 unused and 3 used items, the action removes 5. Undo restores them.

### MI-014 Media folders / bins
- CapCut: Folders in the media panel.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Create, nest, rename, delete, move by drag or menu, breadcrumbs (`src/core/media/library.ts`, `MediaBrowser.tsx`). Drag-to-folder is not e2e-tested.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### MI-015 Multi-select in the media library (batch add / move / delete / proxy)
- Completion: **FULL** in batch 1: library multi-select + batch add/proxy/move/remove (multi-card drag not built)
- CapCut: Shift/⌘-click selects several media, then they can be dragged to the timeline together or deleted.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: `MediaBrowser.tsx` keeps a single `selected: Id | null`. Several dropped files go back to back, but library items cannot be multi-selected.
- Approach: Change the selection to a Set with shift/⌘ semantics. Context menu actions then apply to all selected items (add to timeline in order, move to folder, create proxies, remove).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: ⌘-click 3 clips and choose "Add to timeline": they land back to back in selection order in one undo step.

### MI-016 Add to timeline (+ button / at playhead)
- CapCut: The "+" on a card adds it at the playhead on the main track.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Context menu "Add to timeline at playhead" (`MediaBrowser.tsx`, `addMedia.ts`). Drag to timeline is tested in dropseek e2e.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### MI-017 Relink missing media
- CapCut: Missing media shows a red badge, with Relink / locate.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/relink.ts`, folder search, `relink.ts` in the renderer.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### MI-018 Replace media / replace clip
- CapCut: Right-click a clip > Replace keeps its position and effects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: "Replace file…" in the library and "Replace clip…" on the timeline (`src/core/timeline/replaceMedia.ts`).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### MI-019 Background conversion of unsupported codecs
- CapCut: Transcodes some formats on import silently.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/jobs.ts`, `src/shared/mediaSupport.ts`. Conversions of real ProRes/ALAC files have not been run.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### MI-020 Media list view and thumbnail size
- CapCut: Toggle between grid and list view, with a thumbnail size slider.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Grid only, fixed size.
- Approach: A UI-only toggle in `MediaBrowser.tsx`, persisted in `state/ui.ts`. The list view shows name, duration, resolution, fps and size columns, sortable by click.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Switching to list view shows all metadata columns. The choice persists across restarts.

### MI-021 Favorites / starred media
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Star items (stickers, effects, media) to find them under Favorites.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: A `favorite?: boolean` on `MediaAsset`, a star toggle on the card and a "Favorites" filter.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: A starred item appears under the Favorites filter after save and reopen.

### MI-022 Copy media into the project folder on import
- Completion: **FULL** in batch 2: copy media into project
- CapCut: Option to copy imported media into the draft folder so projects stay self-contained.
- Sources: general knowledge (CapCut desktop Settings > "Copy media to draft")
- Status: PARTIAL
- CreatorLand: Media is referenced in place. "Package project with media" copies everything on demand (`src/main/ipc/project.ts`).
- Approach: A setting "Copy imported media into the project's Media folder" that reuses the package-copy code per file at import time.
- Deps: PM-020 settings | Complexity: S | Priority: P2
- Acceptance: With the setting on, importing from a USB drive leaves the project working after the drive is ejected.

### MI-023 Record screen
- Completion: **PARTIAL** in batch 4: not yet run on macOS (MAC-TEST rows added)
- CapCut: Desktop "Record screen" captures the screen/window plus mic/webcam straight into the project.
- Sources: general knowledge (CapCut desktop Media > Record screen)
- Status: MISSING
- CreatorLand: Only microphone voice-over recording exists.
- Approach: Electron `desktopCapturer` plus `getDisplayMedia` → MediaRecorder (VP9/H.264) → a FFmpeg remux into the Recordings folder (same as voice-over), then import. This needs the macOS screen-recording permission string.
- Deps: voice-over recorder | Complexity: M | Priority: P2
- Acceptance: A 10 s screen recording with mic lands in the library with audio in sync (±2 frames).

### MI-024 Record from webcam
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Record camera video directly into the project.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: `getUserMedia({video, audio})` → MediaRecorder, the same pipeline as MI-023 and voice-over. Add a camera usage string to Info.plist.
- Deps: MI-023 | Complexity: S | Priority: P3
- Acceptance: A webcam take is placed at the playhead on a new track with audio.

### MI-025 Extract audio from a video file into the library
- Completion: **FULL** in batch 2: extract audio
- CapCut: Audio > "Extract audio" imports only the soundtrack of a video file as an audio asset.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Clip-level "Separate audio" exists. There is no library-level extract to a standalone audio asset.
- Approach: A library context action that runs an FFmpeg `-vn` copy/FLAC into `Generated/Audio` and imports it (reuse the voice job plumbing).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Extracting from an MP4 adds an audio asset of equal duration that plays in sync when aligned.

### MI-026 Cloud space / phone import / sync
- CapCut: CapCut Spaces cloud storage and importing from the phone app or other devices.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: INFEASIBLE
- CreatorLand: Offline by design.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### MI-027 Stock library (videos, photos, music, GIFs)
- CapCut: A built-in licensed stock media library.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: Local bundled SFX/music loops and user packs only (licensing).
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### MI-028 Solid colour / blank placeholder clips (library "Basics")
- Completion: **FULL** in batch 3: stream 3E
- CapCut: The library offers black, white and colour backgrounds plus transparent placeholders.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Shape clips (rectangle) and the canvas background colour can stand in. There is no dedicated full-frame colour matte clip.
- Approach: A "Color" library item that inserts a full-canvas rectangle shape with a fill colour and the default photo duration.
- Deps: shapes | Complexity: S | Priority: P3
- Acceptance: Adding a colour matte makes a clip covering the full canvas at any aspect ratio.

### MI-029 Show in Finder / remove from project
- CapCut: Context menu items.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `MediaBrowser.tsx` context menu, `api.media.reveal`.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Covered by tests.

### MI-030 Import progress and analysis status
- CapCut: The card shows a loading spinner until thumbnails and waveforms are ready.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `mediaJobs.ts` progress for conversions/proxies, and poster placeholders.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

## Exporting, rendering and encoding

### EX-001 Video export MP4 / MOV / WebM
- CapCut: Export dialog: Video checkbox, format MP4 or MOV.
- Sources: https://www.capcut.com/help/export-videos-in-capcut , https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb
- Status: FULL
- CreatorLand: `src/shared/export.ts`, `src/main/export/ffmpegArgs.ts`, `ExportDialog.tsx`.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-002 Codec choice H.264 / HEVC / ProRes / VP9
- CapCut: Codec: H.264, HEVC, AV1.
- Sources: https://www.capcut.com/help/video-quality-change-after-exporting
- Status: FULL
- CreatorLand: h264/hevc/prores (5 profiles)/vp9.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-003 AV1 export
- Completion: **FULL** in batch 3: stream 3E
- CapCut: AV1 codec option in export.
- Sources: general knowledge (CapCut desktop export codec list)
- Status: MISSING
- CreatorLand: `VideoCodec` has no 'av1'.
- Approach: Add `av1` for MP4/WebM using `libsvtav1` or `libaom-av1` if the bundled FFmpeg lists it (`src/main/export/encoders.ts` already parses `-encoders`). Hide it otherwise. Apple Silicon M3+ has AV1 decode only, so encoding is software.
- Deps: encoder detection | Complexity: S | Priority: P3
- Acceptance: When the encoder exists, an AV1 MP4 export probes as `av1` with correct fps and plays in the preview.

### EX-004 Resolution presets and custom size
- CapCut: 480p, 720p, 1080p, 2K, 4K (8K on some builds).
- Sources: https://www.capcut.com/help/export-videos-in-capcut
- Status: FULL
- CreatorLand: 480p–4K plus custom with letterbox.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-005 Frame rate (24/25/30/50/60 + exact NTSC)
- CapCut: Frame rate dropdown 24–60 fps.
- Sources: https://www.capcut.com/help/export-videos-in-capcut
- Status: FULL
- CreatorLand: Presets including 23.976/29.97/59.94, custom, and "Match source".
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### EX-006 Bitrate (Lower / Recommended / Higher / Custom)
- CapCut: Bitrate presets or a custom Mbps value.
- Sources: https://www.capcut.com/help/video-quality-change-after-exporting
- Status: FULL
- CreatorLand: Quality presets (CRF / -q:v) or target bitrate, plus encoder speed.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-007 Hardware encoding (VideoToolbox)
- CapCut: Uses hardware encoding when available (setting under Performance).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The encoder is picked after a test encode, with software fallback mid-export (`src/main/export/encoders.ts`, `manager.ts`). The GPU export path uses WebCodecs `prefer-hardware` (`gpuEncode.ts`). Not run on a real Mac yet.
- Approach: Run MAC-TEST and log the chosen encoders in job notes (already done). No code needed if it passes.
- Deps: PF-007 | Complexity: S | Priority: P1
- Acceptance: On an M-series Mac a 1080p H.264 export shows `h264_videotoolbox` in the job summary and is faster than libx264.

### EX-008 Color space / HDR export (Rec.709 SDR, Rec.2020 HLG/PQ, 10-bit)
- CapCut: The export dialog's "Color space" offers SDR Rec.709 or HDR Rec.2020 HLG/PQ (10-bit HEVC).
- Sources: general knowledge (CapCut desktop export "Color space")
- Status: ARCH
- CreatorLand: Everything is rendered in 8-bit sRGB canvases and tagged BT.709. HLG input is tone-mapped to SDR. The only 10-bit output is ProRes (yuv422p10le), and it is still SDR.
- Approach: A float16 linear render path already exists for blur/motion (half-float GPU buffers). It would need an HDR working space (canvas `colorSpace: 'rec2100-hlg'` or float textures), HLG/PQ output transforms, 10-bit readback (rgba16f) into FFmpeg (`-pix_fmt yuv420p10le`, `-color_primaries bt2020 -color_trc arib-std-b67`), and HDR-aware effects. The direct fast path could copy HLG footage without tone mapping when there are no overlays.
- Deps: compositor, PF-019 | Complexity: L | Priority: P2
- Acceptance: An iPhone HLG clip exported as HDR HEVC probes as bt2020/arib-std-b67 10-bit and keeps highlights above SDR white.

### EX-009 Smart HDR (SDR to HDR conversion on export)
- CapCut: The "Smart HDR" toggle boosts SDR footage into an HDR output.
- Sources: general knowledge
- Status: ARCH
- CreatorLand: None.
- Approach: After EX-008, add an inverse tone map (BT.2446 method A) pass.
- Deps: EX-008 | Complexity: M | Priority: P3
- Acceptance: SDR input exported with Smart HDR is tagged HLG and its peak luminance exceeds 203 nits in a probe tool.

### EX-010 Audio-only export (MP3, WAV, AAC/M4A, FLAC)
- Completion: **FULL** in batch 2: audio-only export WAV/M4A/MP3/FLAC
- CapCut: "Audio" checkbox in export with format MP3 / WAV / AAC / FLAC.
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb , general knowledge
- Status: PARTIAL
- CreatorLand: MP3 and WAV 16/24-bit, mono/stereo (`src/shared/export.ts`). No AAC/M4A or FLAC.
- Approach: Add `m4a` (aac) and `flac` formats to `EXPORT_FORMATS`, `AUDIO_CODECS_FOR` and `ffmpegArgs.ts`.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: An M4A export probes as AAC at the chosen bitrate. A FLAC export is bit-identical to the WAV export after decode.

### EX-011 Export video and audio files together in one go
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Tick both Video and Audio in the dialog to get an MP4 plus a separate MP3/WAV from one export.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Possible only as two separate queued jobs.
- Approach: An "Also export audio as…" option that queues a second job with the same range. The audio mix is computed once if cached.
- Deps: EX-010 | Complexity: S | Priority: P3
- Acceptance: One click yields both files with equal duration.

### EX-012 GIF export
- Completion: **FULL** in batch 2: GIF export (e2e 2f-export)
- CapCut: Export > "Export GIF" with a resolution choice (240p/320p/480p).
- Sources: general knowledge (CapCut desktop export dialog)
- Status: MISSING
- CreatorLand: No GIF format.
- Approach: A `gif` format: run the frame renderer, then FFmpeg `split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=sierra2_4a` with fps/scale options (default 15 fps, 480 px wide) and no audio.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: A 3 s range exports a looping GIF at the chosen fps and width with the right number of frames.

### EX-013 Export captions file (SRT / TXT) from the export dialog
- Completion: **FULL** in batch 2: captions file from the export dialog
- CapCut: The "Captions" checkbox in export writes SRT or TXT next to the video.
- Sources: general knowledge (CapCut desktop export dialog)
- Status: PARTIAL
- CreatorLand: SRT export exists from the subtitle tools. It is not offered in the export dialog, and there is no TXT (plain transcript).
- Approach: An export-dialog checkbox that calls the existing SRT serializer for the caption track(s) inside the range (times rebased to range start), and a TXT variant that joins cue text.
- Deps: text SRT | Complexity: S | Priority: P2
- Acceptance: Exporting 10–20 s with captions writes `name.srt` whose first cue starts at time 0 + offset within the range.

### EX-014 Still frame export (current frame PNG/JPG)
- CapCut: Export still frame / snapshot from the player.
- Sources: general knowledge
- Status: FULL
- CreatorLand: PNG/JPG "Current frame (playhead)" plus image sequence.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-015 Quick snapshot button in the player
- Completion: **FULL** in batch 3: stream 3A
- CapCut: A camera icon in the player saves the current frame without opening export.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Only through the export dialog.
- Approach: A player button that calls the export render API at the playhead and opens a save dialog. Optionally "Copy frame" to the clipboard (`clipboard.writeImage`).
- Deps: EX-014 | Complexity: S | Priority: P3
- Acceptance: Clicking saves a PNG bit-identical to the PNG export of that frame.

### EX-016 Range export: selection and In/Out marks
- Completion: **FULL** in batch 1: export dialog defaults to the In/Out range; exact frame count (e2e timeline1a)
- CapCut: Export only selected clips or a marked range.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Whole / selection / playhead frame / custom seconds (`ExportDialog.tsx`). "Selection" is untested. There are no timeline In/Out marks (I/O keys) to define the range, and the custom range is typed in seconds rather than timecode.
- Approach: Add I/O work-area marks to the timeline (a model field `project.workArea`) shown on the ruler. The export dialog defaults to it, and the custom fields become timecode inputs.
- Deps: timeline ruler | Complexity: S | Priority: P1
- Acceptance: Pressing I at 2 s and O at 5 s and exporting gives exactly 3 s (frame-exact).

### EX-017 Export queue, progress, ETA, cancel, history
- CapCut: Progress bar plus cancel. CapCut has no real queue.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/export/manager.ts`, `history.ts`, `eta.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-018 Keep editing during export
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Export runs while you continue editing (newer builds), or blocks with a progress modal.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Snapshot plus a hidden worker window by design. No test edits during an export.
- Approach: Add an e2e that edits the project mid-export and asserts the output matches the snapshot.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Changing a title mid-export does not change the exported frames.

### EX-019 Export presets (saved, platform presets)
- Completion: **FULL** in batch 1: export presets: 5 built-in + user presets
- CapCut: Save custom export settings as presets, with platform-oriented defaults (TikTok/YouTube/Instagram).
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb
- Status: PARTIAL
- CreatorLand: The dialog remembers the last non-size settings (`ExportDialog.tsx`, localStorage). There are no named presets and no platform presets.
- Approach: A preset dropdown with built-ins (YouTube 1080p/4K, Shorts/Reels/TikTok 1080×1920 H.264 ~16 Mbps, ProRes master, Audio podcast) plus "Save current as preset…", stored in app state.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Choosing "TikTok" sets 1080×1920 / 30 fps / H.264 / AAC. A saved preset reappears after restart.

### EX-020 File size estimate
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Shows an estimated file size in the export dialog.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Estimate shown only in bitrate mode (`estMb` in `ExportDialog.tsx`).
- Approach: For quality mode, estimate from a per-preset bits-per-pixel table times resolution, fps and duration, labelled "≈".
- Deps: none | Complexity: S | Priority: P3
- Acceptance: The estimate in quality mode is within 2× of the actual size on test exports.

### EX-021 Transparent (alpha) video / image export
- Completion: **FULL** in batch 2: alpha export PNG / ProRes 4444 / WebM VP9
- CapCut: Not core in CapCut (PNG stills only), but common for overlays. ProRes 4444 with alpha is expected by pros.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The ProRes 4444 profile exists but uses `yuv444p10le` (no alpha) (`src/main/export/ffmpegArgs.ts`). PNG frames are written as `rgb24`. Frames are rendered over the canvas background.
- Approach: A "Transparent background" option: skip the background fill in the export renderer, pipe RGBA, and use `yuva444p10le` for ProRes 4444, `yuva420p` VP9 WebM, and `rgba` PNG. The fast path is disabled for it.
- Deps: compositor background option | Complexity: M | Priority: P2
- Acceptance: Exporting a title over an empty background as ProRes 4444 gives alpha 0 outside the text when probed and decoded.

### EX-022 Cover / thumbnail selection embedded in the file
- Completion: **PARTIAL** in batch 2: cover embedded in MP4; MOV/WebM get a sidecar JPEG
- CapCut: "Cover" (edit cover): pick a frame or image, add text, and it is used as the video thumbnail and exported.
- Sources: general knowledge (CapCut desktop Cover button on the timeline)
- Status: MISSING
- CreatorLand: The project card cover is the first visual clip only. Exports carry no cover.
- Approach: A project `cover` (time or image path, plus an optional text overlay rendered by the compositor). Export attaches it in MP4/MOV with `-disposition:v:1 attached_pic` and can also write `name-cover.jpg`. The dashboard uses it.
- Deps: PM-002 | Complexity: M | Priority: P2
- Acceptance: The exported MP4 shows the chosen cover in Finder's Quick Look. The dashboard card shows the same image.

### EX-023 Completion notification / dock progress
- Completion: **PARTIAL** in batch 2: notification + Dock progress; not seen on a real Mac
- CapCut: Notifies when export completes and shows a progress indicator.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The in-app export chip only. No `Notification`, `app.dock.setBadge` or `setProgressBar` calls found in `src/main`.
- Approach: In `ExportManager`, call `win.setProgressBar(progress)` while running and send a macOS `Notification` on done/failed (click reveals in Finder). Dock bounce if the app is unfocused.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: With the app in the background, a finished export posts a system notification. The dock icon shows progress while rendering.

### EX-024 Pre-export check for missing media / offline files
- Completion: **FULL** in batch 1: offline media check before export with relink
- CapCut: Warns when media is missing before exporting.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: No missing-media check in `ExportDialog.tsx`. Missing media renders silent/black.
- Approach: Before start, check `project.media` for `missing` assets used in the range, then warn with "Relink…" / "Export anyway".
- Deps: MI-017 | Complexity: S | Priority: P1
- Acceptance: Exporting with a missing clip in range shows the warning listing that file.

### EX-025 Chapters from markers / metadata
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Not in CapCut, but useful for YouTube (chapters list in the description).
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Markers exist on the timeline. No chapter export.
- Approach: Write markers as MP4 chapters (FFmpeg ffmetadata `[CHAPTER]`) and copy a "0:00 Title" list to the clipboard. Also set the title metadata to the project name.
- Deps: markers | Complexity: S | Priority: P3
- Acceptance: The exported MP4 shows chapters in QuickTime. The copied text lists the markers with timestamps.

### EX-026 Share / upload to TikTok, YouTube, etc.
- CapCut: Export dialog "Share to" platforms with direct upload, plus "Check copyright".
- Sources: https://dev.to/gaokehe/how-to-export-and-share-videos-from-capcut-desktop-version-3ojb
- Status: INFEASIBLE
- CreatorLand: Offline by design (no network code, CSP). The macOS Share sheet would be an offline-compatible option.
- Approach: Optional: a "Share…" button using the macOS share sheet (`shell` / a native module) that only hands the file to the OS.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: n/a

### EX-027 Copyright check
- CapCut: Scans music against a licensed catalog before posting.
- Sources: general knowledge
- Status: INFEASIBLE
- CreatorLand: n/a (offline, no catalog).
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### EX-028 No watermark / no ending clip
- CapCut: The free tier adds an ending clip / watermark on some templates.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Nothing is added. PNG export is bit-identical to the render.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-029 Export render speed (smart render / fast path / GPU encode)
- Completion: **FULL** in batch 3: stream 3F render cache
- CapCut: Fast hardware-accelerated export.
- Sources: https://www.capcut.com/help/video-quality-change-after-exporting
- Status: PARTIAL
- CreatorLand: The FFmpeg direct path with spliced rendered windows (`src/core/export/directPlan.ts`, `src/main/export/direct.ts`), the GPU WebCodecs path (`gpuEncode.ts`), and a sequential decode frame renderer. Neither is measured on the target Mac yet.
- Approach: Benchmark on the Mac (MAC-TEST). Consider removing the remaining fallbacks (speed changes on the fast path through FFmpeg `setpts` for constant speeds).
- Deps: PF-007 | Complexity: M | Priority: P1
- Acceptance: A 1080p60 1-minute cuts-plus-titles timeline exports faster than real time on an M1.

### EX-030 Export safety (never overwrite originals, user-chosen paths)
- CapCut: n/a (implicit).
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/export/manager.ts` path checks. Partial files are deleted on cancel.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### EX-031 Export single clips / batch export of multiple ranges
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Not standard in CapCut, but often requested: export each selected clip or each marker range as a separate file.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The queue supports many jobs, but the dialog makes one range per job.
- Approach: "Export each selected clip separately" queues one job per clip with name suffixes.
- Deps: EX-016 | Complexity: S | Priority: P3
- Acceptance: 3 selected clips give 3 files, each with the right duration.

## Project management and autosaving

### PM-001 New project with aspect presets
- CapCut: "Create project". The ratio is set in the player (16:9, 9:16, 1:1, 4:3, 3:4, 2.35:1, 2:1, 1.85:1, 4:5, custom).
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: FULL
- CreatorLand: `HomeScreen.tsx` presets (Landscape/Portrait/Square/Classic/Cinema).
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### PM-002 Project dashboard (covers, search, recent)
- CapCut: The home screen lists drafts with cover, duration, size and modified date, plus search.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `HomeScreen.tsx` with grid, covers, search and a templates tab.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### PM-003 Dashboard sort, list view and details (duration, size, modified)
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Drafts show duration and size, and can be sorted or switched to a list view.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The grid has no sort control or list view. Card details are minimal.
- Approach: Add sort (modified/name/created) and grid/list toggles. Project file summaries (`src/main/persistence/projectFiles.ts`) can carry duration and media size.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Sorting by name orders the cards alphabetically. List view shows duration and modified date.

### PM-004 Batch manage drafts (multi-select delete/duplicate)
- Completion: **FULL** in batch 3: stream 3B
- CapCut: "Manage" mode to select several drafts and delete them.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Per-card menu only.
- Approach: Multi-select cards and a "Move to Trash" action that reuses the existing IPC per item.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Selecting 3 projects and trashing them removes all three (recoverable from Trash).

### PM-005 Save / Save As / open
- CapCut: Drafts save automatically. There is no Save As, but "Export draft" exists.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Atomic write plus .bak (`src/main/persistence/projectFiles.ts`). The Save As dialog is not e2e-tested.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by tests.

### PM-006 Auto-save (on by default, toggle)
- CapCut: Continuous auto-save of drafts.
- Sources: general knowledge
- Status: FULL
- CreatorLand: 30 s plus on leave/close (`src/renderer/src/state/session.ts` `AUTOSAVE_FILE_MS`), and a toggle on the dashboard.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e.

### PM-007 Auto-save interval setting
- Completion: **FULL** in batch 3: stream 3B
- CapCut: No interval setting (always on). Pro editors offer one.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: The interval is fixed at 30 s.
- Approach: A preferences field (PM-020) feeding `AUTOSAVE_FILE_MS`.
- Deps: PM-020 | Complexity: S | Priority: P3
- Acceptance: Setting 10 s makes the file save within 10 s of an edit.

### PM-008 Crash recovery
- CapCut: Reopens the last draft state after a crash.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/persistence/autosave.ts` snapshots plus the dashboard Recover banner.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by e2e (SIGKILL test).

### PM-009 Version history / restore earlier versions
- Completion: **FULL** in batch 2: version history
- CapCut: Cloud drafts keep previous versions. Desktop drafts can be duplicated.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: A single `.bak` of the previous save only.
- Approach: Keep rolling snapshots (`<project>.cland.history/<timestamp>.json`, e.g. every 10 min of editing, keep 20, gzip). A "Versions…" dialog previews the timeline summary and restores (as a copy or in place, undoable).
- Deps: PM-005 | Complexity: M | Priority: P2
- Acceptance: After 3 sessions, three versions are listed. Restoring one brings back its clips exactly.

### PM-010 Rename / duplicate / move to Trash
- CapCut: Draft context menu: rename, duplicate, delete.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `HomeScreen.tsx`, `src/main/ipc/project.ts` (Trash, never a hard delete).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### PM-011 Project templates and edit templates
- CapCut: Templates (online) plus "Save as template" on some builds.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Save as template, new from template, placeholder edit templates (`src/core/templates/editTemplates.ts`).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

### PM-012 Package project with media (move to another Mac)
- CapCut: "Export draft" / import draft with media.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Package with media (dedupe, missing skipped).
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by e2e.

### PM-013 Undo/redo
- CapCut: ⌘Z/⇧⌘Z with deep history.
- Sources: general knowledge
- Status: FULL
- CreatorLand: zustand/immer store, 300 steps, one step per gesture.
- Deps: none | Complexity: S | Priority: P0
- Acceptance: Covered by tests.

### PM-014 Undo history panel
- Completion: **FULL** in batch 3: stream 3A
- CapCut: None. A history list is a common QoL feature in pro editors.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Undo labels exist (each `apply` has a label). There is no list UI.
- Approach: A popover from the undo button listing past/future labels. Clicking jumps N steps.
- Deps: none | Complexity: S | Priority: P3
- Acceptance: Clicking the 5th entry undoes 5 steps. Redo works after that.

### PM-015 Dirty indicator and unsaved-changes prompt
- Completion: **FULL** in batch 2: unsaved prompt e2e
- CapCut: Not needed (auto-save).
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: The dirty dot plus `setDocumentEdited`, and `UnsavedDialog.tsx` when auto-save is off. Neither is e2e-tested.
- Approach: Add e2e coverage: auto-save off, edit, close, and the prompt appears.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: With auto-save off, closing an edited project shows Save / Don't Save / Cancel, and each behaves correctly.

### PM-016 Project resolution: custom size and more aspect presets
- Completion: **FULL** in batch 1: custom resolution + presets
- CapCut: Ratio menu includes 16:9, 4:3, 2.35:1, 2:1, 1.85:1, 9:16, 3:4, 5.8-inch, 1:1, 4:5 and Custom (any W×H). Project settings set the resolution.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: 5 aspect presets. The Project panel shows resolution read-only (`PropertiesPanel.tsx` `ProjectProperties`). The checklist lists custom resolution as ⬜.
- Approach: Make resolution editable (W/H fields plus a preset list including 4:5, 3:4, 2.35:1, 2:1, 1.85:1). Normalized coordinates already make layouts survive aspect changes (`ARCHITECTURE.md` §3).
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Setting 1080×1350 (4:5) updates preview and export defaults, and existing layers stay in place relative to the canvas.

### PM-017 Project frame rate
- CapCut: Project settings frame rate.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Frame rate select plus "Use N fps (footage)".
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### PM-018 Open recent (File menu) and open from Finder
- Completion: **FULL** in batch 2: File > Open Recent
- CapCut: The home screen lists recent drafts. Mac apps also have File > Open Recent.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `.cland` files open from Finder/argv (Finder double-click needs MAC-TEST). `RecentList` exists in `src/main/persistence/autosave.ts`, but `src/main/menu.ts` has no Open Recent submenu.
- Approach: Build the menu's Open Recent submenu from `RecentList` and call `app.addRecentDocument` for the Dock menu.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: After opening two projects, File > Open Recent lists both and opens each.

### PM-019 Default project location setting
- Completion: **FULL** in batch 2: default projects folder
- CapCut: Settings > Draft location.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed `~/Movies/CreatorLand` (`src/main/services/appPaths.ts`). Only an env var overrides it.
- Approach: A preference (PM-020) stored in the app state dir. `projectsDir()` reads it. Validate that it is writable.
- Deps: PM-020 | Complexity: S | Priority: P2
- Acceptance: Changing the location to an external drive makes new projects save there and the dashboard list them.

### PM-020 Preferences / settings window (general, editing defaults)
- Completion: **FULL** in batch 1: preferences
- CapCut: Settings tabs: General (draft location, import options), Edit (default photo duration, transition duration, frame rate, "free layer"), Performance (proxy, hardware acceleration, cache), plus shortcuts.
- Sources: https://capcutguide.com/capcut-proxy-editing/ , general knowledge
- Status: PARTIAL
- CreatorLand: Only the shortcuts editor exists (`src/renderer/src/features/settings/ShortcutsDialog.tsx`). The checklist notes the toolbar Settings button "still shows a phase notice". The autosave toggle lives on the dashboard.
- Approach: A Settings window with tabs General / Editing / Performance / Shortcuts. Fields: projects folder, auto-save and interval, copy media on import, default photo/text duration, default transition length, auto-proxy rules, cache location/size/clear, hardware encode default. Persist in main state JSON.
- Deps: none | Complexity: M | Priority: P1
- Acceptance: Each setting persists across restarts and changes the behaviour it names (e.g. a 3 s default photo duration makes a dropped photo 3 s).

### PM-021 Cloud drafts / collaboration / team spaces
- CapCut: Cloud space, team collaboration and comments.
- Sources: https://www.capcut.com/resource/how-to-use-capcut-on-pc
- Status: INFEASIBLE
- CreatorLand: Offline app. The user can store `.cland` plus media in their own synced folder.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: n/a

### PM-022 Schema versioning and migration
- Completion: **FULL** in batch 4: schema v2, newer projects refused
- CapCut: n/a.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/core/model/migrations.ts`, `validate.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### PM-023 Multiple projects open at once
- CapCut: One draft at a time.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: One project per window.
- Approach: Multi-window support would need main-process state per window (the export and AI queues are already global). Low value.
- Deps: none | Complexity: L | Priority: P3
- Acceptance: Two windows edit two projects independently and both save.

## Performance and optimization

### PF-001 Proxy generation and toggle
- CapCut: Settings > Performance > Proxy. Creates lower-resolution working copies, with "Save proxies to". Export uses the originals.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: FULL
- CreatorLand: ≤540p H.264 proxy job with progress/cancel (`src/main/media/jobs.ts`), library toggle (`MediaBrowser.tsx`, `state/ui.ts useProxies`) read by `previewSourcePath` (`src/core/model/mediaPaths.ts`), originals in export (`exportSourcePath`). Preview use of proxies is not e2e-tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests. Add an e2e asserting the preview `<video>` src is the proxy when toggled.

### PF-002 Automatic proxies for heavy media
- Completion: **FULL** in batch 1: auto proxies by rule
- CapCut: With proxy on, proxies are created automatically for imported 4K/high-bitrate media.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: MISSING
- CreatorLand: Proxies are created per item by hand from the context menu.
- Approach: After probe, if width > 1920 or the codec is HEVC 10-bit/ProRes, queue a proxy job (setting in PM-020: Off / >1080p / always). Batch "Create proxies for all" in the library menu.
- Deps: PM-020, MI-015 | Complexity: S | Priority: P1
- Acceptance: Importing a 4K file with auto-proxy on starts a proxy job automatically, and the preview switches to it when done.

### PF-003 Proxy resolution and location options
- Completion: **FULL** in batch 3: stream 3B
- CapCut: Proxy storage location setting. Some builds allow a proxy resolution choice.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: MISSING
- CreatorLand: Fixed ≤540p in the cache dir.
- Approach: Settings for 540p/720p/1080p (and ProRes Proxy for smooth scrubbing) and a folder. The job args in `src/main/media/jobs.ts` take them.
- Deps: PM-020 | Complexity: S | Priority: P3
- Acceptance: Choosing 720p makes new proxies 1280 px wide.

### PF-004 Preview quality (Full / 1/2 / 1/4)
- Completion: **FULL** in batch 2: preview quality e2e
- CapCut: Player menu > preview quality ("Performance first" / "Quality first").
- Sources: https://capcutguide.com/capcut-proxy-editing/ , https://www.capcut.com/create/4k-video-editing-low-spec-computer
- Status: PARTIAL
- CreatorLand: `src/renderer/src/features/preview/previewSettings.ts` (quality 1/0.5/0.25, persisted), used in `PreviewPanel.tsx` renderScale. Untested.
- Approach: Add e2e: set 1/4 and assert the canvas backing size drops to 25 %.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: At 1/4 the canvas backing store is a quarter of full width, and export is unaffected.

### PF-005 Adaptive preview (auto-lower quality when frames drop)
- Completion: **FULL** in batch 2: adaptive preview
- CapCut: "Smooth" preview mode keeps playback real time by lowering quality.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: Fixed quality. The A/V clock is master, so frames are skipped rather than slowed.
- Approach: Measure render time per frame in the playback loop. If it exceeds the frame budget for N frames, step quality down (and back up when paused). Show a small indicator.
- Deps: PF-004 | Complexity: S | Priority: P2
- Acceptance: With heavy effects on a 4K clip, the auto mode drops to 1/2 and the dropped-frame rate falls below 5 %.

### PF-006 Render preview / render cache for heavy segments
- Completion: **FULL** in batch 3: stream 3F render cache
- CapCut: Heavy sections (effects, AI) are pre-rendered in the background so playback is smooth. Settings has a render cache location.
- Sources: https://capcutguide.com/capcut-proxy-editing/ , general knowledge
- Status: ARCH
- CreatorLand: Nothing found (no render cache, prerender or frame cache in `src`). Every preview frame is composited live.
- Approach: Reuse the export frame renderer to render timeline ranges marked "heavy" (stacked effects, motion blur, smooth slow-mo) into cached intermediate files (ProRes LT or FFV1 at preview resolution), keyed by a hash of the resolved layers for those frames. Playback swaps in the cached file when the hash matches. Invalidate on edit. Mark rendered ranges green on the ruler.
- Deps: export renderer, resolver hashing | Complexity: L | Priority: P2
- Acceptance: A 10 s section with motion blur that drops frames live plays at full fps after "Render preview". Editing a clip in it turns the range red again.

### PF-007 Hardware video decoding
- CapCut: Settings > Performance > Hardware-accelerated decoding toggle.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Chromium `<video>` pool (`videoPool.ts`) and WebCodecs `VideoDecoder` (`sequentialVideo.ts`) use VideoToolbox on macOS by default. Not verified on a Mac, and there is no user toggle (for buggy GPUs).
- Approach: MAC-TEST. Add a Performance setting that sets `hardwareAcceleration: 'prefer-software'` in the WebCodecs config and the `--disable-accelerated-video-decode` switch on the next launch.
- Deps: PM-020 | Complexity: S | Priority: P2
- Acceptance: Toggling software decode changes `VideoDecoder` config. Playback still works.

### PF-008 Hardware encoding toggle
- CapCut: Settings > Performance > Hardware-accelerated encoding.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The "Hardware encoding" checkbox in the export dialog, with automatic fallback.
- Deps: EX-007 | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### PF-009 Cache management (size, location, clear)
- Completion: **FULL** in batch 1: same as PR-003 cache management
- CapCut: Settings shows cache size with a "Clear cache" button and cache location.
- Sources: https://capcutguide.com/capcut-proxy-editing/ , https://www.capcut.com/create/4k-video-editing-low-spec-computer
- Status: MISSING
- CreatorLand: Caches (thumbnails, waveforms, PCM, proxies, conversions, export temp, HLG probes) live under `cacheDir()` (`src/main/services/appPaths.ts`). There is no UI to see their size or clear them, and no size limit or LRU eviction.
- Approach: A Settings > Storage section with per-category sizes (`dirSize` like `models.ts`). "Clear" deletes regenerable caches not used by open projects (never models or generated media in use). Optional LRU cap.
- Deps: PM-020 | Complexity: S | Priority: P2
- Acceptance: The storage panel shows sizes. Clearing thumbnails frees space, and the thumbnails are regenerated on next view.

### PF-010 Thumbnail / waveform / PCM caches
- CapCut: Internal caches.
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/cache.ts`, `audioPcm.ts`, keyed by file version.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by tests.

### PF-011 Long timeline virtualization
- CapCut: Handles long projects.
- Sources: general knowledge
- Status: FULL
- CreatorLand: Only clips near the viewport are in the DOM. 3,072 clips over 2 h was tested.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### PF-012 Large-file streaming (Range)
- CapCut: n/a (native).
- Sources: general knowledge
- Status: FULL
- CreatorLand: `src/main/media/protocol.ts`, `rangeParse.ts`.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: Covered by e2e.

### PF-013 GPU compositor (WebGL2) with CPU fallback
- CapCut: GPU rendering.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: `src/renderer/src/features/preview/render/compositor.ts`, `layerProcessor.ts`, `cpuProcessor.ts`. Parity is tested on SwiftShader only, not on an Apple GPU (Metal via ANGLE).
- Approach: Run MAC-TEST on real Apple GPUs and add a startup self-test that compares GPU and CPU on a fixture and logs it.
- Deps: none | Complexity: S | Priority: P1
- Acceptance: GPU and CPU render the effect fixtures within mean 0.5/255 on an M-series Mac.

### PF-014 Background workers for heavy analysis
- CapCut: Background processing.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The AI utility process (`src/main/ai/worker.ts`), the media job queue and the export worker window. The checklist row "Workers, virtualization ⬜ Phase 8" is stale for these parts.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### PF-015 Undo memory bound (structural sharing)
- CapCut: n/a.
- Sources: general knowledge
- Status: FULL
- CreatorLand: The store bounds history at 300 steps.
- Deps: none | Complexity: S | Priority: P2
- Acceptance: Covered by tests.

### PF-016 Playback performance indicator (dropped frames / fps)
- Completion: **FULL** in batch 3: stream 3A
- CapCut: None visible. Pro editors show dropped frames.
- Sources: general knowledge
- Status: MISSING
- CreatorLand: None.
- Approach: A small optional overlay in `PreviewPanel.tsx` showing render fps and dropped frames, fed from the playback loop timings (also used by PF-005).
- Deps: PF-005 | Complexity: S | Priority: P3
- Acceptance: The overlay shows ≥ 29 fps on a simple 30 fps timeline and reports drops when the preview is overloaded.

### PF-017 Optimized media for multicam / smooth scrubbing (intra-frame proxies)
- Completion: **FULL** in batch 3: stream 3E
- CapCut: Proxies help multi-layer playback.
- Sources: https://capcutguide.com/capcut-proxy-editing/
- Status: PARTIAL
- CreatorLand: Proxies are long-GOP H.264. Seeks on long-GOP sources are slower for scrubbing and multicam tiles (`MulticamSection.tsx` live tiles are screenshot-verified only).
- Approach: Offer an "intra-frame" proxy (`-g 1` H.264 or ProRes Proxy) via PF-003, used automatically for multicam angles.
- Deps: PF-003 | Complexity: S | Priority: P3
- Acceptance: Scrubbing a 4-angle multicam with intra proxies updates every tile within 100 ms of the playhead.

### PF-018 Low-memory / long-session robustness
- Completion: **FULL** in batch 3: stream 3F render cache
- CapCut: n/a.
- Sources: general knowledge
- Status: PARTIAL
- CreatorLand: Video element pool and decoder reuse exist. No measured soak test of memory over long sessions was found.
- Approach: Add an e2e soak test (scrub and play for 10 min across 50 clips) asserting renderer memory growth under a threshold. Add closing of unused `VideoFrame`s and decoders.
- Deps: none | Complexity: M | Priority: P2
- Acceptance: Renderer memory after 10 min stays within 1.5× of its value after 1 min.
