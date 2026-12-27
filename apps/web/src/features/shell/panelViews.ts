/**
 * 常量枚举 → DEV3-04 面板视图结构适配（DEV5-04 集成胶水）。
 *
 * - MUSIC_TRACKS 行本身是 AudioTrackView 的结构超集（id/label/mood），直接复用；
 * - FX_STYLES 行只有 id/label/color，CaptionPanel 另需冻结类名 fx0–fx14，
 *   类序号按常量包枚举顺序（15 条顺序由 constants 单测冻结）。
 *
 * fx0–fx14 的花字视觉 CSS 由 DEV3-02 全局样式提供；未合入前面板/叠加层
 * 仍携带正确冻结类名与内联色，结构与交互可独立验收。
 */
import { FX_STYLES, MUSIC_TRACKS } from '@hrvs/constants';

import type { AudioTrackView } from '../panels/audio';
import type { FxStyleView } from '../panels/caption';

export const AUDIO_TRACK_VIEWS: readonly AudioTrackView[] = MUSIC_TRACKS;

export const FX_STYLE_VIEWS: readonly FxStyleView[] = FX_STYLES.map(
  (style, index) => ({
    id: style.id,
    label: style.label,
    color: style.color,
    fxClassName: `fx${index}`,
  }),
);
