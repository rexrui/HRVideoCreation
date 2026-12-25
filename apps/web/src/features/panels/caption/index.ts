/**
 * features/panels/caption 公共出口（DEV3-04(2/2)）。
 * DEV5-04 组合根只从本 barrel 引入字幕面板/叠加层与类型，不深引内部文件。
 *
 * 组合根接线提示（bootstrap/PlayerStage 归 DEV5-04）：
 *
 * ```tsx
 * import { FX_STYLES } from '@hrvs/constants';
 * import { CaptionPanel, KernelCaptionOverlay } from './features/panels/caption';
 *
 * // Tab=caption 的 SHELL-14 studio-panel-caption 容器内：
 * <CaptionPanel kernel={kernel} fxStyles={FX_STYLES} />
 *
 * // PlayerStage 的 .edframe（studio-player-frame）内末尾：
 * <KernelCaptionOverlay kernel={kernel} fxStyles={FX_STYLES} />
 * ```
 *
 * fx0–fx14 的花字视觉 CSS 由 DEV3-02 全局样式提供；未合入前按钮/叠加层
 * 仍带冻结类名与枚举内联色，结构与交互可独立验收。
 */
export { CaptionPanel } from './CaptionPanel';
export type { CaptionPanelProps, FxStyleView } from './CaptionPanel';
export { CaptionOverlay, KernelCaptionOverlay } from './CaptionOverlay';
export type {
  CaptionOverlayProps,
  KernelCaptionOverlayProps,
} from './CaptionOverlay';
