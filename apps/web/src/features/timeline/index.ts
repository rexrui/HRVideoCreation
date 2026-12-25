/**
 * features/timeline 公共出口（DEV2-01）。
 * DEV5-04 组合根只从本 barrel 引入时间轴组件/工厂，不深引内部文件。
 */
export { TimelineView } from './Timeline';
export type {
  TimelineViewProps,
  TimelineCommandSeams,
  TimelineOpenTab,
} from './Timeline';

export { CutPanel } from './CutPanel';
export type { CutPanelProps } from './CutPanel';

export type { TimelinePlaybackSeam } from './playbackSeam';

export {
  STUDIO_CLIP_MIME,
  STUDIO_MATERIAL_MIME,
  TIMELINE_DND_ACTIVATION_DISTANCE_PX,
  classifyTrackDrop,
  resolveInsertIndexByX,
  rulerClientXToMs,
} from './dndModel';
export type { TrackDropKind, HorizontalRect } from './dndModel';

export {
  resolveSplitRequestedSourceMs,
  defaultCreateTimelineClipId,
} from './timelineCommands';

export {
  TimelineKernel,
  useKernelSessionSelector,
  useKernelDocumentSelector,
} from './TimelineKernel';
export type { TimelineKernelProps } from './TimelineKernel';

export {
  TimelineToolbar,
  TIMELINE_ZOOM_MIN,
  TIMELINE_ZOOM_MAX,
  TIMELINE_ZOOM_STEP,
} from './TimelineToolbar';
export type { TimelineToolbarProps } from './TimelineToolbar';

export { RulerLayer } from './RulerLayer';
export type { RulerLayerProps } from './RulerLayer';

export { ClipLayer, ClipBlock, clipDisplayName } from './ClipLayer';
export type { ClipLayerProps, ClipBlockProps } from './ClipLayer';

export { VideoTrack, MusicTrack, CaptionTrack } from './TrackRows';
export type { VideoTrackProps, SideTrackProps } from './TrackRows';

export { PlayheadLayer, KernelPlayhead } from './PlayheadLayer';
export type { PlayheadLayerProps } from './PlayheadLayer';

export { createTimelineLabels, IDENTITY_TIMELINE_LABELS } from './labels';
export type { TimelineLabelDictionary, LabelTableEntry } from './labels';

export { useTimelineViewport } from './useTimelineViewport';
export type {
  TimelineViewportHandle,
  TimelineViewportPixels,
} from './useTimelineViewport';

export { formatRulerLabel, formatClipDuration } from './timeFormat';
