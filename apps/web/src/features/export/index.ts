/**
 * 视频导出 feature（M1.5-c / ADR-0012；甲SA G1 M4：app 层承载，不新增包、
 * 不激活 RenderPort）。
 *
 * C0 出口：能力门、设置/分辨率表、预检与帧调度纯函数、debug override 白名单。
 * 本 barrel **不得**静态 import 'mp4-muxer'（ESLint 全仓禁令，仅导出管线
 * 实现文件可动态 await import；vendor-export 必须保持异步 chunk）。
 */
export {
  AAC_BITRATE,
  AAC_PROBE_CONFIG,
  clearExportCapabilitiesCache,
  detectExportCapabilities,
  EXPORT_FPS,
  getCachedExportCapabilities,
  LEVEL_PROBE_PARAMS,
  MEDIARECORDER_MIME_CANDIDATES,
} from './capabilities';
export type {
  AcceptedAudioConfig,
  AcceptedVideoConfig,
  AudioEncoderCapabilityDriver,
  CapabilityDrivers,
  DetectExportCapabilitiesOptions,
  ExportCapabilities,
  ExportCapabilitiesMediaRecorder,
  ExportCapabilitiesUnsupported,
  ExportCapabilitiesWebCodecs,
  ExportProbeLevel,
  MediaRecorderCapabilityDriver,
  MediaRecorderMime,
  VideoEncoderCapabilityDriver,
  VideoEncoderSupportResult,
} from './capabilities';

export {
  AAC_BITRATE_BPS,
  AUDIO_CHANNELS,
  AUDIO_SAMPLE_RATE,
  buildExportFileName,
  canvasSizeFor,
  DEFAULT_EXPORT_RESOLUTION,
  exportFileExtension,
  FALLBACK_EXPORT_NAME,
  isResolutionSupported,
  MAX_EXPORT_NAME_CHARS,
  maxProbedLevel,
  OPUS_BITRATE_BPS,
  resolveCanvasSize,
  resolveExportFormat,
  resolveSourceCanvasSize,
  sanitizeExportName,
  VIDEO_BITRATE_BPS,
} from './settings';
export type {
  CanvasSize,
  ExportFormat,
  ExportFormatKind,
  ExportResolution,
  ResolvedCanvas,
  SourceMediaSize,
} from './settings';

export {
  PREFLIGHT_MESSAGES,
  preflightExport,
  summarizePreflight,
} from './preflight';
export type {
  PreflightIssue,
  PreflightIssueCode,
  PreflightMediaLookup,
  PreflightOptions,
  PreflightSeverity,
  PreflightSummary,
} from './preflight';

export {
  buildExportSchedule,
  frameDurationUs,
  frameTimestampUs,
} from './schedule';
export type {
  ClipOriginalAudioSegment,
  DetachedAudioSegment,
  ExportAudioSegment,
  ExportFrame,
  ExportSchedule,
  MusicAudioSegment,
  ScheduledCaption,
} from './schedule';

export { layoutCaption, layoutScene } from './sceneLayout';
export type {
  CaptionPlacement,
  CaptionPlacementInput,
  PixelRect,
  SceneLayout,
  Size,
} from './sceneLayout';

export {
  createExportDebugBindings,
  EXPORT_CAPABILITIES_OVERRIDES,
  EXPORT_FAILURE_OVERRIDES,
  exportJobDebugRegistry,
  isExportCapabilitiesOverride,
  isExportFailureOverride,
  readExportBootstrapOverrides,
} from './debugOverrides';
export type {
  ExportBootstrapOverrides,
  ExportCapabilitiesOverride,
  ExportDebugBindings,
  ExportDebugBindingDeps,
  ExportFailureOverride,
  RenderJobSnapshot,
} from './debugOverrides';

// ── C3：作业状态机/快照租约/编排/出口/兼容录制/对话框 ──
export {
  buildErrorView,
  clampPercent,
  createInitialExportState,
  deriveFrameProgress,
  exportJobReducer,
  formatDurationClock,
  isJobActive,
  isStartAllowed,
  resolveExportRouteKind,
} from './exportJobState';
export type {
  ExportDialogStage,
  ExportJobAction,
  ExportJobState,
  ExportOutputInfo,
  ExportRenderPhase,
  ExportRouteKind,
  ExportRunMode,
} from './exportJobState';

export {
  collectExportMediaIds,
  createExportProjectSnapshot,
} from './exportSnapshot';

export { detectCompatRecorderMime, runExportJob } from './exportJobRunner';
export type {
  ExportDestination,
  ExportJobDeps,
  RunExportJobParams,
  RunExportJobResult,
} from './exportJobRunner';

export {
  chooseSaveFileTarget,
  classifyWriteError,
  closeExportWritable,
  downloadBlobWithRegistry,
  fileStreamMuxerFactory,
  guardingWritable,
  isLargeBlob,
  isSaveFilePickerSupported,
  LARGE_BLOB_WARNING_BYTES,
  WRITE_QUOTA_MESSAGE,
} from './exportOutput';
export type {
  ExportWritableFileStream,
  SaveTargetChoice,
} from './exportOutput';

export { runMediaRecorderExport } from './mediaRecorderExport';
export type {
  CompatExportOptions,
  CompatExportResult,
  CompatRecorderMime,
} from './mediaRecorderExport';

export { createResilientExportAudioContext } from './exportAudioContext';

// ── C1：WebCodecs 离线视频合成内核（video-only MP4；C2 接音频、C3 接 UI/租约）──
export { ExportError, isAbortError, toExportError } from './exportError';
export type { ExportErrorCode, ExportErrorDetails } from './exportError';

export {
  buildCaptionFont,
  CAPTION_BASE_FONT_PX,
  CAPTION_BASE_PADDING_PX,
  CAPTION_BASE_RADIUS_PX,
  CAPTION_LINE_HEIGHT_RATIO,
  CAPTION_PROTOTYPE_FRAME_WIDTH_PX,
  captionScaleForWidth,
  resolveCaptionStyle,
  wrapCaptionText,
} from './captionStyle';
export type { CaptionShadowLayer, ResolvedCaptionStyle } from './captionStyle';

export {
  buildFrameEncodeCommands,
  DEFAULT_KEYFRAME_INTERVAL,
  isKeyFrame,
  planClipSwitches,
  probeLevelForResolution,
  resolveVideoEncoderConfig,
} from './framePlan';
export type {
  ClipSwitch,
  FrameEncodeCommand,
  ResolvedVideoEncoderConfig,
} from './framePlan';

export { measureCaption, paintExportFrame } from './framePainter';
export type { PaintFrameInput, PaintableVideo } from './framePainter';

export { arrayBufferMuxerFactory } from './mp4MuxerAdapter';
export type {
  EncodedChunkMetadataShape,
  EncodedChunkShape,
  ExportMuxer,
  MuxerCreateOptions,
  MuxerFactory,
  MuxerHandle,
} from './mp4MuxerAdapter';

export {
  DEFAULT_SEEK_TIMEOUT_MS,
  defaultSeekClock,
  PingPongSourcePool,
} from './videoSource';
export type { ExportVideoElement, SeekClock, SeekLabel } from './videoSource';

export { detectRenderCapabilities, renderVideo } from './videoRenderer';
export type {
  RenderAudioChunk,
  RenderAudioOptions,
  RenderCanvas,
  RendererDeps,
  RenderPhase,
  RenderProgress,
  RenderVideoOptions,
  RenderVideoResult,
  VideoEncoderLike,
  VideoFrameLike,
} from './videoRenderer';
