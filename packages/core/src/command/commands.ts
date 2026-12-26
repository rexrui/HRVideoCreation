/**
 * 文档命令 + composite 的载荷与接口（数据契约 §7.1/§7.2；M1.5 §C.3 多轨块命令）。
 * 全部字段为可 JSON 序列化纯数据（id、毫秒整数、枚举 id、短字符串）。
 */
import type { FxId, MusicId } from '@hrvs/constants';
import type {
  AudioBlock,
  CaptionBlock,
  Clip,
  MusicBlock,
  Project,
  Trim,
} from '../model/project';
import type { BlockId, ClipId } from '../model/ids';

export type CommandKind =
  // 主轨结构命令（M1）
  | 'addClips'
  | 'deleteClips'
  | 'trimClip'
  | 'splitClip'
  | 'reorderClips'
  // M1 兼容命令（@deprecated M1.5-A1 删除，内部改写为单例块操作）
  | 'setMusic'
  | 'setVolume'
  | 'setCaptionText'
  | 'setCaptionStyle'
  // 工程
  | 'setProjectName'
  // M1.5 片段原音
  | 'setClipVolume'
  | 'setClipMuted'
  // M1.5 配乐块
  | 'addMusicBlock'
  | 'deleteMusicBlock'
  | 'setMusicBlockTrack'
  | 'setBlockVolume'
  // M1.5 音频块
  | 'addAudioBlock'
  | 'deleteAudioBlock'
  | 'setAudioBlockMuted'
  // M1.5 字幕块
  | 'addCaptionBlock'
  | 'deleteCaptionBlock'
  | 'setCaptionBlockText'
  | 'setCaptionBlockStyle'
  | 'moveCaptionPosition'
  // M1.5 三类块通用
  | 'moveBlock'
  | 'resizeBlock'
  // M1.5 linked 音频块随主轨结构变化的内部投影（trim/reorder 并入 composite，
  // 非用户命令；独立 kind 避免按 kind 做撤销文案/遥测时漏网，G1 S5）
  | 'projectLinkedAudio'
  | 'composite';

/** 三类块轨判别（move/resize/volume 共用）。 */
export type BlockTrackKind = 'music' | 'audio' | 'caption';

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
  /**
   * A0 兼容：无块新建时的音量（面板音量可先于选曲调节，TC-AUD-007）；
   * 缺省 DEFAULT_VOLUME(35)。换曲（有块）时忽略，沿用块当前音量。
   */
  readonly volume?: number;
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

// ── M1.5 片段原音（PRD §B4.1/§C.3）────────────────────────────────────────
export interface SetClipVolumePayload {
  readonly clipId: ClipId;
  readonly prev: number;
  readonly next: number;
  readonly gestureId: string;
}
export interface SetClipMutedPayload {
  readonly clipId: ClipId;
  readonly prev: boolean;
  readonly next: boolean;
}

// ── M1.5 配乐块 ───────────────────────────────────────────────────────────
export interface AddMusicBlockPayload {
  readonly block: MusicBlock;
}
export interface DeleteMusicBlockPayload {
  readonly blockId: BlockId;
  readonly indexSnapshot: number;
  readonly snapshot: MusicBlock;
}
export interface SetMusicBlockTrackPayload {
  readonly blockId: BlockId;
  readonly prev: MusicId;
  readonly next: MusicId;
}
export interface SetBlockVolumePayload {
  readonly kind: 'music' | 'audio';
  readonly blockId: BlockId;
  readonly prev: number;
  readonly next: number;
  readonly gestureId: string;
}
export interface SetAudioBlockMutedPayload {
  readonly blockId: BlockId;
  readonly prev: boolean;
  readonly next: boolean;
}

// ── M1.5 音频块（分离产物）──────────────────────────────────────────────
export interface AddAudioBlockPayload {
  readonly block: AudioBlock;
}
export interface DeleteAudioBlockPayload {
  readonly blockId: BlockId;
  readonly indexSnapshot: number;
  readonly snapshot: AudioBlock;
}

// ── M1.5 字幕块 ───────────────────────────────────────────────────────────
export interface AddCaptionBlockPayload {
  readonly block: CaptionBlock;
}
export interface DeleteCaptionBlockPayload {
  readonly blockId: BlockId;
  readonly indexSnapshot: number;
  readonly snapshot: CaptionBlock;
}
export interface SetCaptionBlockTextPayload {
  readonly blockId: BlockId;
  readonly prev: string;
  readonly next: string;
}
export interface SetCaptionBlockStylePayload {
  readonly blockId: BlockId;
  readonly prev: FxId | null;
  readonly next: FxId | null;
}
export interface MoveCaptionPositionPayload {
  readonly blockId: BlockId;
  readonly prev: { readonly posX: number; readonly posY: number };
  readonly next: { readonly posX: number; readonly posY: number };
  readonly gestureId: string;
}

// ── M1.5 块通用 move/resize（PRD §B2.6）──────────────────────────────────
export interface MoveBlockPayload {
  readonly kind: BlockTrackKind;
  readonly blockId: BlockId;
  readonly prevStartMs: number;
  readonly nextStartMs: number;
  readonly gestureId: string;
  /**
   * 移动即解链（PRD §B6.3）：仅 linked 音频块用户独立移动时携带原
   * linkedClipId——apply 同时把 linkedClipId 置 null（unlinked），undo 恢复
   * 联动与原起点。其余情形缺省/恒 null。
   */
  readonly prevLinkedClipId?: ClipId;
}
export type BlockResizeEdge = 'start' | 'end';
export interface BlockTimingSnapshot {
  readonly startMs: number;
  readonly durationMs: number;
  /** 仅 audio 块：源区间随边缘联动。 */
  readonly sourceStartMs?: number;
  readonly sourceEndMs?: number;
}
export interface ResizeBlockPayload {
  readonly kind: BlockTrackKind;
  readonly blockId: BlockId;
  readonly edge: BlockResizeEdge;
  readonly prev: BlockTimingSnapshot;
  readonly next: BlockTimingSnapshot;
  readonly gestureId: string;
}

/** linked 音频块随主轨结构变化的单块投影（trim/reorder；split 走 composite）。 */
export interface LinkedBlockProjection {
  readonly blockId: BlockId;
  readonly prev: BlockTimingSnapshot;
  readonly next: BlockTimingSnapshot;
}

/** 命令工厂构造结果：非法输入返回 ok:false，不产生历史条目、文档不变。 */
export type CommandFactoryResult<T extends DocumentCommand> =
  | { readonly ok: true; readonly command: T }
  | { readonly ok: false; readonly reason: string };
