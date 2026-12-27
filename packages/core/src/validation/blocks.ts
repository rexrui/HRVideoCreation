/**
 * 多轨块不变量校验（M1.5 schema v2；PRD §B2.2）。
 *
 * 文档态（v2）约束：
 * - 时间为非负整数毫秒；用户提交块 durationMs ≥ MIN_BLOCK_DURATION_MS(200)；
 * - 块尾命令层钳到 totalMs（{@link clampBlockInterval}），文档态校验拒绝越界块；
 * - posX/posY ∈ [0,1]（UI 另按外接矩形 + CAPTION_EDGE_MARGIN 钳安全边）；
 * - 同一 clip 至多一个 linked audioBlock；
 * - audio 块 durationMs === sourceEndMs − sourceStartMs。
 *
 * linked 投影例外：trim/split 联动产出的音频块随片段长度，允许 <200ms
 * （片段合法长度 ≥1ms；投影一致性优先，见 command/structural.ts）。
 */
import { CAPTION_EDGE_MARGIN, MIN_BLOCK_DURATION_MS } from '@hrvs/constants';
import type { ClipId } from '../model/ids';
import type { Project } from '../model/project';

export type BlockValidationCode =
  | 'non-integer'
  | 'negative-start'
  | 'duration-too-short'
  | 'interval-mismatch'
  | 'out-of-total'
  | 'bad-volume'
  | 'bad-position'
  | 'duplicate-linked-block';

export interface BlockValidationResult {
  readonly ok: boolean;
  readonly code?: BlockValidationCode;
  readonly message?: string;
}

function invalid(
  code: BlockValidationCode,
  message: string,
): BlockValidationResult {
  return { ok: false, code, message };
}

export const BLOCK_VALID: BlockValidationResult = { ok: true };

/** 0..100 整数音量。 */
export function normalizeVolumeInteger(value: number): number | null {
  if (!Number.isInteger(value)) return null;
  if (value < 0 || value > 100) return null;
  return value;
}

/**
 * 用户块命令提交的通用时间校验（不含 totalMs 越界；越界由 clamp 先行钳制）。
 */
export function validateBlockInterval(
  startMs: number,
  durationMs: number,
): BlockValidationResult {
  if (!Number.isInteger(startMs) || !Number.isInteger(durationMs)) {
    return invalid(
      'non-integer',
      `块时间必须为整数毫秒，收到 start=${String(startMs)} duration=${String(durationMs)}`,
    );
  }
  if (startMs < 0) {
    return invalid('negative-start', `块起点不能为负：${String(startMs)}`);
  }
  if (durationMs < MIN_BLOCK_DURATION_MS) {
    return invalid(
      'duration-too-short',
      `块时长不得短于 ${String(MIN_BLOCK_DURATION_MS)}ms，收到 ${String(durationMs)}`,
    );
  }
  return BLOCK_VALID;
}

/**
 * 命令层钳制（PRD §B2.2「提交时钳到视频总时长」），用于 add/resize：
 * 起点尊重期望值并钳到 [0,totalMs−MIN]，块尾不超出 totalMs（可能缩短
 * durationMs，但不短于 MIN——空工程 totalMs<MIN 由工厂在调用前拒绝插入）。
 * 移动（保持时长）的起点钳制见 selectors.clampBlockMove。
 */
export function clampBlockInterval(
  startMs: number,
  durationMs: number,
  totalMs: number,
): { readonly startMs: number; readonly durationMs: number } {
  const duration = Math.max(MIN_BLOCK_DURATION_MS, Math.round(durationMs));
  const start = Math.min(
    Math.max(0, Math.round(startMs)),
    Math.max(0, totalMs - MIN_BLOCK_DURATION_MS),
  );
  const end = Math.min(start + duration, totalMs);
  return { startMs: start, durationMs: end - start };
}

/** audio 块源区间：非负整数、sourceStart<sourceEnd、长度与 durationMs 一致。 */
export function validateAudioSource(
  sourceStartMs: number,
  sourceEndMs: number,
  durationMs: number,
): BlockValidationResult {
  if (
    !Number.isInteger(sourceStartMs) ||
    !Number.isInteger(sourceEndMs) ||
    sourceStartMs < 0 ||
    sourceEndMs <= sourceStartMs
  ) {
    return invalid(
      'interval-mismatch',
      `非法源区间 [${String(sourceStartMs)},${String(sourceEndMs)})`,
    );
  }
  if (sourceEndMs - sourceStartMs !== durationMs) {
    return invalid(
      'interval-mismatch',
      `audio 块源区间长度 ${String(sourceEndMs - sourceStartMs)} 必须等于块时长 ${String(durationMs)}`,
    );
  }
  return BLOCK_VALID;
}

/** 字幕归一化坐标 [0,1]（文档存原值；UI 安全边另钳）。 */
export function validateCaptionPosition(
  posX: number,
  posY: number,
): BlockValidationResult {
  if (
    typeof posX !== 'number' ||
    typeof posY !== 'number' ||
    !Number.isFinite(posX) ||
    !Number.isFinite(posY) ||
    posX < 0 ||
    posX > 1 ||
    posY < 0 ||
    posY > 1
  ) {
    return invalid(
      'bad-position',
      `字幕坐标必须在 [0,1]，收到 posX=${String(posX)} posY=${String(posY)}`,
    );
  }
  return BLOCK_VALID;
}

/**
 * UI 安全边钳制（PRD §B3.3：外接矩形不出画、最少留 4% 安全边）。
 * 纯函数供画布手势调用；内核命令只校验 [0,1]，posX/posY 原值持久化。
 */
export function clampCaptionPosition(
  posX: number,
  posY: number,
  edgeMargin: number = CAPTION_EDGE_MARGIN,
): { readonly posX: number; readonly posY: number } {
  const clamp = (v: number): number =>
    Math.min(1 - edgeMargin, Math.max(edgeMargin, v));
  return { posX: clamp(posX), posY: clamp(posY) };
}

/**
 * 同一 clip 至多一个 linked audioBlock（PRD §B2.2）。
 * @param exceptBlockId 允许已存在的块自身（编辑/投影路径用）。
 */
export function findDuplicateLinkedBlock(
  doc: Project,
  clipId: ClipId,
  exceptBlockId?: string,
): boolean {
  return doc.audioBlocks.some(
    (block) =>
      block.linkedClipId === clipId &&
      (exceptBlockId === undefined || block.id !== exceptBlockId),
  );
}
