/**
 * 计划音符 → WebAudio 节点调度适配器（M1.5-A2 从 WebAudioPreview 抽出；
 * PRD §B4.5 TimelineAudioDriver 与试听共用同一套 ADSR/节点口径）。
 *
 * 纯节点装配（不持有 AudioContext 生命周期）：给定 ctx、下游节点与绝对
 * ctx 时间域的时序，建 osc + noteGain（0 → peak@+25ms → 0.001@尾−10ms），
 * 连接并 start/stop。调用方负责块级 Gain/总线与节点清理。
 */
import type { Waveform } from '@hrvs/constants';

import {
  NOTE_ATTACK_PEAK,
  NOTE_RELEASE_LEVEL,
  type PlannedNote,
} from './synthesis';
import type {
  AudioGraphContext,
  AudioNodeLike,
  GainNodeLike,
  OscillatorNodeLike,
} from './audioGraph';

/** 绝对 ctx 秒域的一个音符调度时序（已含循环展开/块余数截断）。 */
export interface NoteScheduleTiming {
  readonly freq: number;
  readonly waveform: Waveform;
  /** 发声起点（AudioContext.currentTime 时间轴，秒）。 */
  readonly startSeconds: number;
  /** 发声终点（osc.stop；已按块尾截断）。 */
  readonly stopSeconds: number;
  /** ADSR 起音峰值时刻（通常 = start + 25ms）。 */
  readonly attackSeconds: number;
  /** 收束到 0.001 的时刻（通常 = stop − 10ms）。 */
  readonly releaseSeconds: number;
  /** 起音峰值（缺省 NOTE_ATTACK_PEAK=0.7，与冻结原型一致）。 */
  readonly peak?: number | undefined;
}

export interface ScheduledNoteHandle {
  readonly oscillator: OscillatorNodeLike;
  readonly gain: GainNodeLike;
}

/**
 * 按既定时序调度一个音符：osc → noteGain → destination。
 * 逐字沿用 WebAudioPreview L105-126 的 ADSR 包络（SA-02 D3 复核口径）。
 */
export function scheduleNote(
  ctx: AudioGraphContext,
  destination: AudioNodeLike,
  timing: NoteScheduleTiming,
): ScheduledNoteHandle {
  const peak = timing.peak ?? NOTE_ATTACK_PEAK;
  const noteGain = ctx.createGain();
  noteGain.gain.setValueAtTime(0, timing.startSeconds);
  noteGain.gain.linearRampToValueAtTime(peak, timing.attackSeconds);
  noteGain.gain.exponentialRampToValueAtTime(
    NOTE_RELEASE_LEVEL,
    Math.max(timing.releaseSeconds, timing.attackSeconds + 0.001),
  );

  const oscillator = ctx.createOscillator();
  oscillator.type = timing.waveform;
  oscillator.frequency.setValueAtTime(timing.freq, timing.startSeconds);
  oscillator.connect(noteGain);
  noteGain.connect(destination);
  oscillator.start(timing.startSeconds);
  oscillator.stop(timing.stopSeconds);
  return { oscillator, gain: noteGain };
}

/**
 * 试听计划（{@link PlannedNote}，origin 相对秒）→ 绝对 ctx 时间调度。
 * waveform 属于 {@link PlaybackPlan}（不在单音符上），由调用方传入；
 * WebAudioPreview 16 拍循环与 TimelineAudioDriver 单块循环共用本适配。
 */
export function schedulePlannedNote(
  ctx: AudioGraphContext,
  destination: AudioNodeLike,
  note: PlannedNote,
  originSeconds: number,
  waveform: Waveform,
): ScheduledNoteHandle {
  const start = originSeconds + note.startSeconds;
  return scheduleNote(ctx, destination, {
    freq: note.freq,
    waveform,
    startSeconds: start,
    stopSeconds: originSeconds + note.stopSeconds,
    attackSeconds: originSeconds + note.attackSeconds,
    releaseSeconds: originSeconds + note.releaseSeconds,
  });
}
