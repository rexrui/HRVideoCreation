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

export {
  ClipLayer,
  ClipBlock,
  clipDisplayName,
  CLIP_EDGE_HIT_ZONE_PX,
} from './ClipLayer';
export type {
  ClipLayerProps,
  ClipBlockProps,
  ClipTrimBinding,
} from './ClipLayer';

export { BlockLayer } from './BlockLayer';
export type {
  BlockLayerProps,
  BlockMoveRequest,
  BlockResizeRequest,
} from './BlockLayer';
export { AudioTrack, VideoTrack, MusicTrack, CaptionTrack } from './TrackRows';
export type {
  AudioTrackProps,
  VideoTrackProps,
  BlockTrackProps,
} from './TrackRows';

export { PlayheadLayer, KernelPlayhead } from './PlayheadLayer';
export type { PlayheadLayerProps } from './PlayheadLayer';

export { PlayheadFollowScroll } from './PlayheadFollowScroll';
export type { PlayheadFollowScrollProps } from './PlayheadFollowScroll';

export {
  blockSelectionExists,
  deleteBlockSelection,
  seekTimeline,
} from './timelineActions';

export {
  FOLLOW_REST_RATIO,
  FOLLOW_SCROLL_EPSILON_PX,
  FOLLOW_TRIGGER_RATIO,
  followScrollLeftPx,
  isFollowTriggered,
  isUserScroll,
  playheadOffsetPx,
  shouldFollowPlayhead,
} from './playheadFollow';

export { clampTimelineZoom, zoomAtTime } from './timelineZoom';
export type { ZoomAtTimeInput, ZoomAtTimeResult } from './timelineZoom';

export { createTimelineLabels, IDENTITY_TIMELINE_LABELS } from './labels';
export type { TimelineLabelDictionary, LabelTableEntry } from './labels';

export { useTimelineViewport } from './useTimelineViewport';
export type {
  TimelineViewportHandle,
  TimelineViewportPixels,
} from './useTimelineViewport';

export {
  BlockSelectionProvider,
  useBlockSelection,
  useBlockSelectionStore,
} from './BlockSelectionContext';
export { BlockSelectionStore } from './blockSelection';
export type { BlockSelection } from './blockSelection';

export {
  formatRulerLabel,
  formatClipDuration,
  formatBlockBubble,
  formatBubbleTime,
} from './timeFormat';

export {
  projectTrimmedDoc,
  projectTrimmedClips,
  resolveTrimEdge,
  resolveTrimEdgePreview,
  TRIM_GESTURE_MIN_SOURCE_MS,
} from './clipTrimPreview';
