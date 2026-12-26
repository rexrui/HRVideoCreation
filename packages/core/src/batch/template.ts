/**
 * 批量套版模板（数据契约 §10；FR-15，M1.1 能力，M1 内核两路径均具备）。
 */
import type { FxId, MusicId } from '@hrvs/constants';
import type { ClipKind } from '../model/project';

export interface BatchTemplateClip {
  readonly index: number;
  readonly name: string;
  readonly kind: ClipKind;
  /** 继承自模板 trim。 */
  readonly startMs: number;
  readonly endMs: number;
}

/** 打开对话框瞬间的不可变快照（FR-15-8；预览编辑不回写模板）。 */
export interface BatchTemplate {
  readonly name: string;
  readonly clips: readonly BatchTemplateClip[];
  readonly musicId: MusicId | null;
  readonly volume: number;
  readonly caption: string;
  readonly styleId: FxId | null;
  readonly totalMs: number;
}
