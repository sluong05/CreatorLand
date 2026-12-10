/** Mount point for speed curves, stabilization, beats, motion tracking and multi-camera in the properties panel. */
import type { Clip, Project } from '@core/model/types'
import { BeatSection } from './BeatSection'
import { FollowCamSection } from './FollowCamSection'
import { MulticamSection } from './MulticamSection'
import { SmoothMotionSection } from './SmoothMotionSection'
import { SpeedSection } from './SpeedSection'
import { StabilizeSection } from './StabilizeSection'
import { DeflickerSection, NoiseReductionSection } from './NoiseReductionSection'
import { FollowSection, TrackingSection } from './TrackingSection'
import './motion.css'
import './testHooks'
import { PropSection } from '../properties/propTabs'

export { MultiSelectionTools } from './MulticamSection'
export { TrackingDialog } from './TrackingDialog'
export { FollowCamDialog, openFollowCam } from './FollowCamDialog'

export function MotionSections({ clip, project }: { clip: Clip; project: Project }) {
  return (
    <>
      <PropSection id="multicam">{clip.type === 'video' && <MulticamSection clip={clip} project={project} />}</PropSection>
      <PropSection id="speed">{(clip.type === 'video' || clip.type === 'audio') && <SpeedSection key={clip.id} clip={clip} project={project} />}</PropSection>
      <PropSection id="smooth">{clip.type !== 'audio' && clip.type !== 'adjustment' && <SmoothMotionSection clip={clip} project={project} />}{clip.type === 'video' && <NoiseReductionSection clip={clip} project={project} />}{clip.type === 'video' && <DeflickerSection clip={clip} project={project} />}</PropSection>
      <PropSection id="stabilize">{clip.type === 'video' && <StabilizeSection clip={clip} project={project} />}</PropSection>
      <PropSection id="followcam">{clip.type === 'video' && <FollowCamSection clip={clip} />}</PropSection>
      <PropSection id="tracking">{clip.type === 'video' && <TrackingSection clip={clip} project={project} />}</PropSection>
      <PropSection id="follow">{clip.type !== 'audio' && <FollowSection clip={clip} project={project} />}</PropSection>
      <PropSection id="beat">{(clip.type === 'audio' || clip.type === 'video') && <BeatSection clip={clip} project={project} />}</PropSection>
    </>
  )
}
