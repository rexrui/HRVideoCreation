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
