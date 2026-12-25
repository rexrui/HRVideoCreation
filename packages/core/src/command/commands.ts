/**
 * 十类文档命令 + composite 的载荷与接口（数据契约 §7.1/§7.2）。
 * 全部字段为可 JSON 序列化纯数据（id、毫秒整数、枚举 id、短字符串）。
 */
import type { FxId, MusicId } from '@hrvs/constants';
import type { Clip, Project, Trim } from '../model/project';
import type { ClipId } from '../model/ids';

export type CommandKind =
  | 'addClips'
  | 'deleteClips'
  | 'trimClip'
  | 'splitClip'
  | 'reorderClips'
  | 'setMusic'
  | 'setVolume'
  | 'setCaptionText'
  | 'setCaptionStyle'
  | 'setProjectName'
  | 'composite';

export interface DocumentCommand {
  readonly kind: CommandKind;
  /** 非 null 且与栈顶同键时替换栈顶（仅 setVolume 手势合并）；其余恒 null。 */
  readonly coalesceKey: string | null;
  /** 纯函数不可变更新。 */
  apply(doc: Project): Project;
  /** 用建命令时捕获的逆数据回退；redo === apply。 */
  undo(doc: Project): Project;
}

// ── 1 addClips：多选导入=1 条；AI 占位同模型 ──────────────────────────────
export interface AddClipsPayload {
  readonly items: readonly { readonly clip: Clip }[];
}
// ── 2 deleteClips：快照+原下标原位插回 ───────────────────────────────────
export interface DeleteClipsPayload {
  readonly items: readonly {
    readonly clipId: ClipId;
    readonly indexSnapshot: number;
    readonly snapshot: Clip;
  }[];
}
// ── 3 trimClip：仅「应用裁剪」入栈 ───────────────────────────────────────
export interface TrimClipPayload {
  readonly clipId: ClipId;
  readonly prev: Trim;
  readonly next: Trim;
}
// ── 4 splitClip：atMs 不合法时内核回退 floor 中点并写回 ──────────────────
export interface SplitClipPayload {
  readonly clipId: ClipId;
  readonly atMs: number;
  readonly leftId: ClipId;
  readonly rightId: ClipId;
}
// ── 5 reorderClips：稳定 id，不动裁剪点 ──────────────────────────────────
export interface ReorderClipsPayload {
  readonly moves: readonly {
    readonly clipId: ClipId;
    readonly fromIndex: number;
    readonly toIndex: number;
  }[];
}
// ── 6 setMusic ───────────────────────────────────────────────────────────
export interface SetMusicPayload {
  readonly next: MusicId | null;
  readonly prev: MusicId | null;
}
// ── 7 setVolume：coalesceKey=`volume:${gestureId}` ───────────────────────
export interface SetVolumePayload {
  readonly next: number;
  readonly prev: number;
  readonly gestureId: string;
}
// ── 8 setCaptionText：仅 EditSession commit 物化 ─────────────────────────
export interface SetCaptionTextPayload {
  readonly next: string;
  readonly prev: string;
}
// ── 9 setCaptionStyle ────────────────────────────────────────────────────
export interface SetCaptionStylePayload {
  readonly next: FxId | null;
  readonly prev: FxId | null;
}
// ── 10 setProjectName：trim 非空、≤50 ────────────────────────────────────
export interface SetProjectNamePayload {
  readonly next: string;
  readonly prev: string;
}

/** 命令工厂构造结果：非法输入返回 ok:false，不产生历史条目、文档不变。 */
export type CommandFactoryResult<T extends DocumentCommand> =
  | { readonly ok: true; readonly command: T }
  | { readonly ok: false; readonly reason: string };
