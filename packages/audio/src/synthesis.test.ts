import { MUSIC_TRACKS, type MusicId, type MusicTrack } from '@hrvs/constants';
import { describe, expect, it } from 'vitest';
import {
  FORMULA_BASE_NOTES,
  MASTER_GAIN_FACTOR,
  NOTE_ATTACK_PEAK,
  NOTE_ATTACK_SECONDS,
  NOTE_RELEASE_LEAD_SECONDS,
  NOTE_RELEASE_LEVEL,
  PREVIEW_BEATS,
  beatSeconds,
  buildPlaybackPlan,
  clampVolume,
  findTrack,
  formulaNotes,
  midiToFreq,
  toMasterGain,
  trackNotes,
} from './synthesis';

/** clean 原型 playMusic() L1093 八音频数组（Hz），PM 2026-12-25 逐字给出。 */
const PROTOTYPE_BASE_FREQS_HZ = [
  261.63, 329.63, 392, 440, 392, 329.63, 293.66, 329.63,
] as const;

const id = (index: number): MusicId => {
  const track = MUSIC_TRACKS[index];
  if (!track) throw new Error(`测试下标越界 ${index}`);
  return track.id;
};

describe('midiToFreq —— freq = 440*2^((n−69)/12)', () => {
  it('A4=69 → 440Hz', () => {
    expect(midiToFreq(69)).toBe(440);
  });

  it('八音频数组频率与原型 261.63/329.63/392/440/392/329.63/293.66/329.63 在 0.01Hz 内一致', () => {
    FORMULA_BASE_NOTES.forEach((midi, i) => {
      expect(midiToFreq(midi)).toBeCloseTo(PROTOTYPE_BASE_FREQS_HZ[i] ?? 0, 1);
    });
  });

  it('固定音符数组恰 8 个 MIDI 编号且为 C4/E4/G4/A4/G4/E4/D4/E4', () => {
    expect([...FORMULA_BASE_NOTES]).toEqual([60, 64, 67, 69, 67, 64, 62, 64]);
  });
});

describe('formulaNotes —— #0–9 固定数组 + (j + i*2) % 8 偏移', () => {
  it('0–9 每轨生成恰 16 拍，第 j 拍 = BASE[(j+i*2)%8]（逐 i/j 枚举）', () => {
    for (let i = 0; i < 10; i += 1) {
      const notes = formulaNotes(i);
      expect(notes).toHaveLength(PREVIEW_BEATS);
      notes.forEach((midi, j) => {
        const expected =
          FORMULA_BASE_NOTES[(j + i * 2) % FORMULA_BASE_NOTES.length];
        expect(midi).toBe(expected);
      });
    }
  });

  it('#0 与 #1 序列差 2 个偏移位（公式而非全相同）', () => {
    const n0 = formulaNotes(0);
    const n1 = formulaNotes(1);
    for (let j = 0; j < PREVIEW_BEATS; j += 1) {
      expect(n1[j]).toBe(n0[(j + 2) % FORMULA_BASE_NOTES.length]);
    }
  });
});

describe('trackNotes —— independent 五轨逐字消费 constants（不复制）', () => {
  it('#10–14 各返回 16 拍且引用 constants 冻结数组本身', () => {
    MUSIC_TRACKS.slice(10, 15).forEach((track, k) => {
      const notes = trackNotes(track, 10 + k);
      expect(notes).toHaveLength(16);
      expect(notes).toBe(track.pattern); // 消费侧直读，不复制数值
      expect(notes).toEqual(track.pattern);
    });
  });

  it('formula 轨返回公式序列', () => {
    expect(trackNotes(MUSIC_TRACKS[0]!, 0)).toEqual(formulaNotes(0));
  });

  it('independent pattern 长度不为 16 抛错（契约防御）', () => {
    const malformed = {
      ...MUSIC_TRACKS[10]!,
      pattern: [60, 64],
    } as MusicTrack;
    expect(() => trackNotes(malformed, 10)).toThrow(/16/);
  });

  it('pattern 缺失抛错（契约防御）', () => {
    const malformed = {
      ...MUSIC_TRACKS[10]!,
      pattern: null,
    } as MusicTrack;
    expect(() => trackNotes(malformed, 10)).toThrow();
  });
});

describe('buildPlaybackPlan —— 16 拍确定性调度计划', () => {
  it('每轨 16 个音符，波形/BPM 取自 constants 冻结行，拍长 = 60/BPM（秒）', () => {
    MUSIC_TRACKS.forEach((track, i) => {
      const plan = buildPlaybackPlan(track.id);
      expect(plan.notes).toHaveLength(16);
      expect(plan.waveform).toBe(track.waveform);
      expect(plan.bpm).toBe(track.bpm);
      expect(plan.beatSeconds).toBeCloseTo(60 / track.bpm, 10);
      expect(plan.trackId).toBe(track.id);
      void i;
    });
  });

  it('#10（BPM=116）：beat=60/116 秒，起止时刻 j*beat → (j+1)*beat 连续无缝', () => {
    const plan = buildPlaybackPlan(id(10));
    const beat = 60 / 116;
    expect(plan.beatSeconds).toBeCloseTo(beat, 10);
    plan.notes.forEach((note, j) => {
      expect(note.beat).toBe(j);
      expect(note.startSeconds).toBeCloseTo(j * beat, 10);
      expect(note.stopSeconds).toBeCloseTo((j + 1) * beat, 10);
      expect(note.attackSeconds).toBeCloseTo(
        j * beat + NOTE_ATTACK_SECONDS,
        10,
      );
      expect(note.releaseSeconds).toBeCloseTo(
        j * beat + beat - NOTE_RELEASE_LEAD_SECONDS,
        10,
      );
    });
  });

  it('ADSR 常量逐字：峰值 0.7、起音 25ms、收束 0.001、收束提前 10ms', () => {
    expect(NOTE_ATTACK_PEAK).toBe(0.7);
    expect(NOTE_ATTACK_SECONDS).toBe(0.025);
    expect(NOTE_RELEASE_LEVEL).toBe(0.001);
    expect(NOTE_RELEASE_LEAD_SECONDS).toBe(0.01);
  });

  it('#0 频率序列 = 公式 MIDI 经 440*2^((n−69)/12) 换算（非硬编码频率）', () => {
    const plan = buildPlaybackPlan(id(0));
    plan.notes.forEach((note, j) => {
      expect(note.midi).toBe(formulaNotes(0)[j]);
      expect(note.freq).toBeCloseTo(midiToFreq(formulaNotes(0)[j]!), 10);
    });
  });

  it('#13（triangle）频率序列逐字等于 constants 第 4 组 pattern', () => {
    const track = MUSIC_TRACKS[13]!;
    const plan = buildPlaybackPlan(track.id);
    expect(plan.waveform).toBe('triangle');
    plan.notes.forEach((note, j) => {
      expect(note.midi).toBe(track.pattern![j]);
      expect(note.freq).toBeCloseTo(midiToFreq(track.pattern![j]!), 10);
    });
  });

  it('未知 id 抛编程错误', () => {
    expect(() => buildPlaybackPlan('not-a-real-id' as MusicId)).toThrow(
      /未知配乐/,
    );
    expect(() => findTrack('not-a-real-id' as MusicId)).toThrow(/未知配乐/);
  });
});

describe('音量换算 —— 原型 volume/100*0.12', () => {
  it('默认 35 → 0.042；100 → 0.12；0 → 0', () => {
    expect(toMasterGain(35)).toBeCloseTo(0.042, 10);
    expect(toMasterGain(100)).toBeCloseTo(0.12, 10);
    expect(toMasterGain(0)).toBe(0);
  });

  it('越界钳到 0–100；NaN 归 0（避免污染增益节点）', () => {
    expect(toMasterGain(150)).toBeCloseTo(0.12, 10);
    expect(toMasterGain(-5)).toBe(0);
    expect(clampVolume(Number.NaN)).toBe(0);
    expect(toMasterGain(Number.NaN)).toBe(0);
  });

  it('主增益系数 = 0.12（原型魔数收口）', () => {
    expect(MASTER_GAIN_FACTOR).toBe(0.12);
  });

  it('beatSeconds 直接换算', () => {
    expect(beatSeconds(116)).toBeCloseTo(60 / 116, 10);
  });
});
