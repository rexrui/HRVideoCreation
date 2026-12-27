/**
 * features/panels/audio 公共出口（DEV3-04(1/2)）。
 * DEV5-04 组合根只从本 barrel 引入 AudioPanel 与类型，不深引内部文件。
 *
 * 组合根接线提示（bootstrap 归 DEV5-04；本任务不改 apps/web/package.json）：
 * 1. apps/web/package.json 增加 "@hrvs/audio": "workspace:*" 依赖后 pnpm install；
 * 2. 以冻结枚举表与端口构造面板 props：
 *
 * ```ts
 * import { MUSIC_TRACKS } from '@hrvs/constants';
 * import {
 *   BrowserAudioContextFactory,
 *   WebAudioPreview,
 * } from '@hrvs/audio';
 *
 * const audio = new WebAudioPreview({
 *   volume: 35, // M1.5 起为配乐块音量（MUSIC_DEFAULT_VOLUME/DEFAULT_VOLUME=35）
 *   factory: new BrowserAudioContextFactory(), // AudioContext 唯一 seam（TSR-6）
 *   onUnavailable: () => toast.error('当前浏览器无法播放合成音乐'),
 * });
 *
 * <AudioPanel
 *   kernel={kernel}
 *   audio={audio}
 *   tracks={MUSIC_TRACKS}
 *   active={activeTab === 'music'}
 * />;
 * ```
 *
 * 切工程时以 key={projectId} 重挂载面板（卸载清理会 audio.stop()）。
 */
export { AudioPanel, AUDIO_UNAVAILABLE_TOAST } from './AudioPanel';
export type { AudioPanelProps, AudioTrackView } from './AudioPanel';
