/**
 * musicBlockSchedule 纯函数单测（M1.5-A2；TimelineAudioDriver/C2 共用的
 * 循环展开/余数截断/窗口相交口径）。
 */
import { MUSIC_TRACKS } from '@hrvs/constants';
import { describe, expect, it } from 'vitest';

import {
  musicCycleDurationMs,
  planMusicBlockEvents,
} from './musicBlockSchedule';

const TRACK = MUSIC_TRACKS[0]!;
const CYCLE_MS = musicCycleDurationMs(TRACK.id);
const BEAT_MS = (60 / TRACK.bpm) * 1000;

describe('planMusicBlockEvents — 窗口与块区间', () => {
  it('窗口不相交/非法时长 → 空数组', () => {
    const block = {
      id: 'b1',
      musicId: TRACK.id,
      startMs: 1000,
      durationMs: 500,
    };
    expect(planMusicBlockEvents(block, 0, 500)).toEqual([]);
    expect(planMusicBlockEvents(block, 2000, 3000)).toEqual([]);
    expect(
      planMusicBlockEvents({ ...block, durationMs: 0 }, 1000, 2000),
    ).toEqual([]);
  });

  it('小块（短于一拍）只产出与窗口相交且被块尾截断的音符', () => {
    // 块 [0, 120ms)：只覆盖第 0 拍（beat 通常 > 120ms）。
    const events = planMusicBlockEvents(
      { id: 'b1', musicId: TRACK.id, startMs: 0, durationMs: 120 },
      0,
      120,
    );
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.startMs >= 0 && e.endMs <= 120)).toBe(true);
    expect(events[0]?.startMs).toBe(0);
    // 第一个音符的终点被块尾截断到 120（原 stop=beat）。
    expect(events[0]?.endMs).toBe(120);
  });
});

describe('planMusicBlockEvents — 循环与余数', () => {
  it('块长 > 单曲周期：循环展开，每个周期 16 个音符，余数在块尾截断', () => {
    // 16 拍完整周期 + 1000ms 余数（< 2 拍 BEAT_MS≈545ms）：第二周期只容纳
    // j=0（cycle）与 j=1（cycle+545），j=2 起点 cycle+1091 已在块尾之后。
    const duration = CYCLE_MS + 1000;
    const events = planMusicBlockEvents(
      { id: 'loop', musicId: TRACK.id, startMs: 0, durationMs: duration },
      0,
      duration,
    );
    // 完整第一周期 16 + 余数内 2 个音符。
    expect(events).toHaveLength(18);
    // 第二周期首音起点 = CYCLE_MS（循环，而非停在 16 拍）。
    const secondCycleFirst = events.find((e) => e.startMs >= CYCLE_MS);
    expect(secondCycleFirst?.startMs).toBeCloseTo(CYCLE_MS, 6);
    // 最后一个事件（第二周期 j=1）终点被块尾截断到 duration。
    const last = events[events.length - 1]!;
    expect(last.startMs).toBeCloseTo(CYCLE_MS + BEAT_MS, 6);
    expect(last.endMs).toBe(duration);
  });

  it('块起点非零：事件全局时间 = block.startMs + 循环偏移', () => {
    const events = planMusicBlockEvents(
      { id: 'offset', musicId: TRACK.id, startMs: 5000, durationMs: BEAT_MS },
      5000,
      5000 + BEAT_MS,
    );
    expect(events[0]?.startMs).toBe(5000);
  });

  it('调度窗口只取前瞻切片：窗口 [beat, 3beat) 仅含对应拍', () => {
    const events = planMusicBlockEvents(
      { id: 'win', musicId: TRACK.id, startMs: 0, durationMs: CYCLE_MS },
      BEAT_MS,
      BEAT_MS * 3,
    );
    expect(events).toHaveLength(2);
    expect(events[0]?.startMs).toBeCloseTo(BEAT_MS, 6);
    expect(events[1]?.startMs).toBeCloseTo(BEAT_MS * 2, 6);
  });

  it('每个事件携带 blockId/musicId/频率/波形（供驱动建 osc）', () => {
    const events = planMusicBlockEvents(
      { id: 'b9', musicId: TRACK.id, startMs: 0, durationMs: BEAT_MS },
      0,
      BEAT_MS,
    );
    expect(events[0]).toMatchObject({
      blockId: 'b9',
      musicId: TRACK.id,
      waveform: TRACK.waveform,
    });
    expect(events[0]?.freq).toBeGreaterThan(0);
  });
});
