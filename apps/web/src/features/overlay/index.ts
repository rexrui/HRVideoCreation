/**
 * features/overlay 公共出口（DEV3-02 花字字幕叠加层；FR-06 / Q1-03 PLY-07）。
 * DEV5-04 组合根只从本 barrel 引入叠加层组件/工厂与类型，不深引内部文件。
 *
 * 接线提示（bootstrap/PlayerStage 归 DEV5-04；本任务不改 apps/web/package.json）：
 * 1. apps/web/package.json 增加 "@hrvs/constants": "workspace:*" 后 pnpm install
 *    （ADR-0001 §2.4 已允许 @hrvs/web → @hrvs/constants 边；tsconfig 已引用）；
 * 2. 在 PlayerStage 的 `.edframe`（studio-player-frame）内、videoHost 之后挂载，
 *    使其 absolute 定位相对画框而非 video 的 object-fit 内容区：
 *
 * ```tsx
 * import { FX_STYLES } from '@hrvs/constants';
 * import { KernelCaptionOverlay } from './features/overlay';
 *
 * <KernelCaptionOverlay kernel={kernel} fxStyles={FX_STYLES} />;
 * ```
 *
 * 切工程时由 DEV5-04 以 key={projectId} 重挂载（与面板同口径）。
 */
export {
  CaptionOverlay,
  KernelCaptionOverlay,
  createCaptionOverlay,
  useActiveCaptionBlocks,
  selectActiveCaptionBlocks,
  resolveFxStyle,
  computeFrameScale,
  CAPTION_OVERLAY_TESTID,
  CAPTION_GUIDE_TESTID,
  PROTOTYPE_FRAME_WIDTH_PX,
} from './CaptionOverlay';
export type {
  CaptionOverlayProps,
  KernelCaptionOverlayProps,
  FxStyleView,
} from './CaptionOverlay';
export {
  CAPTION_SNAP_DISTANCE_PX,
  CAPTION_KEYBOARD_STEP_PX,
  CAPTION_KEYBOARD_FINE_STEP_PX,
  CAPTION_SNAP_RATIOS,
  formatPos,
  roundPos,
  clientPointToNormalized,
  normalizedToClientPoint,
  measuredHalfSize,
  clampCaptionAxis,
  clampCaptionCenter,
  resolveCaptionDrag,
  dragCaptionPosition,
  nudgeCaptionPosition,
  hitTestCaptionRects,
} from './captionGeometry';
export type {
  FrameRect,
  NormalizedPoint,
  CaptionHalfSize,
  CaptionGuideState,
  CaptionDragResult,
  CaptionNudgeDirection,
  AxisRect,
} from './captionGeometry';
export { useCaptionPositionCommit } from './useCaptionPositionCommit';
export type {
  CaptionPositionCommitRequest,
  CommitCaptionPosition,
} from './useCaptionPositionCommit';
