/** Mount point for speed curves, stabilization, beats, motion tracking and multi-camera in the properties panel. */
import type { Clip, Project } from '@core/model/types'
import { BeatSection } from './BeatSection'
import { FollowCamSection } from './FollowCamSection'
import { MulticamSection } from './MulticamSection'
import { SmoothMotionSection } from './SmoothMotionSection'
import { SpeedSection } from './SpeedSection'
import { StabilizeSection } from './StabilizeSection'
import { NoiseReductionSection } from './NoiseReductionSection'
import { FollowSection, TrackingSection } from './TrackingSection'
import './motion.css'
import './testHooks'

export { MultiSelectionTools } from './MulticamSection'
export { TrackingDialog } from './TrackingDialog'
export { FollowCamDialog, openFollowCam } from './FollowCamDialog'

export function MotionSections({ clip, project }: { clip: Clip; project: Project }) {
  return (
    <>
      {clip.type === 'video' && <MulticamSection clip={clip} project={project} />}
      {(clip.type === 'video' || clip.type === 'audio') && <SpeedSection key={clip.id} clip={clip} project={project} />}
      {clip.type !== 'audio' && clip.type !== 'adjustment' && <SmoothMotionSection clip={clip} project={project} />}
      {clip.type === 'video' && <NoiseReductionSection clip={clip} project={project} />}
      {clip.type === 'video' && <StabilizeSection clip={clip} project={project} />}
      {clip.type === 'video' && <FollowCamSection clip={clip} />}
      {clip.type === 'video' && <TrackingSection clip={clip} project={project} />}
      {clip.type !== 'audio' && <FollowSection clip={clip} project={project} />}
      {(clip.type === 'audio' || clip.type === 'video') && <BeatSection clip={clip} project={project} />}
    </>
  )
}
