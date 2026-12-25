/**
 * features/panels/caption 公共出口（DEV3-04(2/2)）。
 * DEV5-04 组合根只从本 barrel 引入字幕面板与类型，不深引内部文件。
 *
 * 花字**舞台叠加层**唯一正式件在 `features/overlay`（PR#41，
 * `KernelCaptionOverlay`/`createCaptionOverlay`），由 PlayerKernelHost 挂到
 * PlayerStage 的 `.edframe` 内；本目录不再保留临时 CaptionOverlay
 * （G1 P1 门①：全 App `studio-caption-overlay` 挂载点唯一）。
 *
 * ```tsx
 * import { FX_STYLES } from '@hrvs/constants';
 * import { CaptionPanel } from './features/panels/caption';
 * import { KernelCaptionOverlay } from './features/overlay';
 *
 * // Tab=caption 的 SHELL-14 studio-panel-caption 容器内：
 * <CaptionPanel kernel={kernel} fxStyles={FX_STYLES} />
 *
 * // PlayerStage 的 .edframe（studio-player-frame）内末尾（经 Player overlay prop）：
 * <KernelCaptionOverlay kernel={kernel} fxStyles={FX_STYLES} />
 * ```
 */
export { CaptionPanel } from './CaptionPanel';
export type { CaptionPanelProps, FxStyleView } from './CaptionPanel';
