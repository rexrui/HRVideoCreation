/**
 * 配乐块 → 全局时间轴音符事件的纯调度计划（M1.5-A2；PRD §B4.5）。
 *
 * 零 DOM / 零 AudioContext：把曲目的 16 拍 {@link PlaybackPlan} 按块区间
 * 循环展开（块长 > 单曲周期时重复），余数在块尾截断；只输出与调用方给定
 * 调度窗口 [windowStartMs, windowEndMs) 相交的音符。TimelineAudioDriver
 * 据此做前瞻调度，C2 离线导出可复用同一展开逻辑（同一循环/余数口径）。
 *
 * 多块重叠不在本函数合并：调用方逐块生成、各自 Gain 进总线，天然混音。
 */
import type { MusicId, Waveform } from '@hrvs/constants';

import { buildPlaybackPlan, type PlaybackPlan } from './synthesis';

export interface MusicBlockScheduleInput {
  readonly id: string;
  readonly musicId: MusicId;
  /** 块在全局时间轴上的起点（毫秒）。 */
  readonly startMs: number;
  /** 块时长（毫秒，>0）。 */
  readonly durationMs: number;
}

export interface BlockMusicEvent {
  readonly blockId: string;
  readonly musicId: MusicId;
  readonly freq: number;
  readonly waveform: Waveform;
  /** 全局毫秒：音符起点（循环展开后）。 */
  readonly startMs: number;
  /** 全局毫秒：音符终点（已按块尾余数截断）。 */
  readonly endMs: number;
}

/** 计划按曲目 id 缓存（冻结曲目表，构造确定性且廉价；避免每帧重建）。 */
const planCache = new Map<MusicId, PlaybackPlan>();

function planFor(musicId: MusicId): PlaybackPlan {
  const cached = planCache.get(musicId);
  if (cached !== undefined) return cached;
  const plan = buildPlaybackPlan(musicId);
  planCache.set(musicId, plan);
  return plan;
}

/** 单曲完整循环时长（毫秒）= 音符数 × 拍长。 */
export function musicCycleDurationMs(musicId: MusicId): number {
  const plan = planFor(musicId);
  return plan.notes.length * plan.beatSeconds * 1000;
}

/**
 * 展开一个配乐块在调度窗口内的全部音符事件。
 * 窗口/块边界均为半开区间；块时长 ≤0 或窗口不相交返回空数组。
 */
export function planMusicBlockEvents(
  block: MusicBlockScheduleInput,
  windowStartMs: number,
  windowEndMs: number,
): BlockMusicEvent[] {
  if (!(block.durationMs > 0) || windowEndMs <= windowStartMs) return [];
  const blockEndMs = block.startMs + block.durationMs;
  const winStart = Math.max(windowStartMs, block.startMs);
  const winEnd = Math.min(windowEndMs, blockEndMs);
  if (winEnd <= winStart) return [];

  const plan = planFor(block.musicId);
  const cycleMs = plan.notes.length * plan.beatSeconds * 1000;
  if (!(cycleMs > 0)) return [];

  const firstCycle = Math.floor((winStart - block.startMs) / cycleMs);
  // 减 1e-9 避免窗口端点恰为循环边界时多展开一个空周期。
  const lastCycle = Math.floor((winEnd - block.startMs - 1e-9) / cycleMs);

  const events: BlockMusicEvent[] = [];
  for (let cycle = firstCycle; cycle <= lastCycle; cycle += 1) {
    const cycleStartMs = block.startMs + cycle * cycleMs;
    for (const note of plan.notes) {
      const noteStartMs = cycleStartMs + note.startSeconds * 1000;
      const noteEndMs = Math.min(
        blockEndMs,
        cycleStartMs + note.stopSeconds * 1000,
      );
      // 1e-6ms 端点容差：消除 beat 浮点累乘在精确边界（如余数=整拍）的噪声。
      if (noteEndMs <= winStart || noteStartMs >= winEnd - 1e-6) continue;
      events.push({
        blockId: block.id,
        musicId: block.musicId,
        freq: note.freq,
        waveform: plan.waveform,
        startMs: noteStartMs,
        endMs: noteEndMs,
      });
    }
  }
  return events;
}
