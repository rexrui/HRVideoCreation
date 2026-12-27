/**
 * 纯合成计划（FR-10-3，对照 clean 原型 playMusic() L1093）：
 * 零 DOM、零 AudioContext —— 只把 constants 中冻结的曲目枚举投影为
 * 16 拍的确定性调度计划（频率/波形/时刻/ADSR/主增益），由 WebAudioPreview 演奏。
 *
 * 原型包络逐字口径（L1093）：setValueAtTime(0, t) → linearRamp(0.7, t+0.025)
 * → exponentialRamp(0.001, t+beat−0.01)；末值点与本文件常量一一对应。
 */
import {
  MUSIC_TRACKS,
  type MusicId,
  type MusicTrack,
  type Waveform,
} from '@hrvs/constants';

/** 试听固定 16 拍循环一遍后自停（FR-10-3；原型 osc[15].onended → stopMusic）。 */
export const PREVIEW_BEATS = 16;

/**
 * #0–9 formula 轨的固定音符数组（MIDI 编号，A4=69=440Hz）。
 * 原型为八音频数组 261.63/329.63/392/440/392/329.63/293.66/329.63 Hz，
 * 即 C4/E4/G4/A4/G4/E4/D4/E4（MIDI 60/64/67/69/67/64/62/64）；统一走
 * {@link midiToFreq} 换算，与 prototype 频率在 0.01Hz 内一致。
 */
export const FORMULA_BASE_NOTES: readonly number[] = [
  60, 64, 67, 69, 67, 64, 62, 64,
];

// ── ADSR（原型 gain 包络，SA-02 D3 复核记录）─────────────────────────────
/** 起音峰值（linearRamp 0 → 0.7）。 */
export const NOTE_ATTACK_PEAK = 0.7;
/** 起音时长（秒）：拍首 +25ms 到峰值。 */
export const NOTE_ATTACK_SECONDS = 0.025;
/** 收束电平：拍尾前降到 0.001（近静音，避免爆音）。 */
export const NOTE_RELEASE_LEVEL = 0.001;
/** 收束提前量（秒）：beat − 10ms 处到达收束电平。 */
export const NOTE_RELEASE_LEAD_SECONDS = 0.01;

/** 主增益换算：volume(0–100) → volume/100*0.12（原型 L1093；FR-10-5）。 */
export const MASTER_GAIN_FACTOR = 0.12;

/** 频率换算：freq = 440 * 2^((n−69)/12)（契约 §2.1/§9.6）。 */
export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** beat 秒长：60/BPM（FR-10-3；毫秒口径为 60/BPM*1000）。 */
export function beatSeconds(bpm: number): number {
  return 60 / bpm;
}

/** 音量钳到滑杆闭区间 0–100（FR-10-5；NaN 归 0，避免污染增益节点）。 */
export function clampVolume(volume: number): number {
  if (Number.isNaN(volume)) {
    return 0;
  }
  return Math.min(100, Math.max(0, volume));
}

/** 0–100 音量 → 主增益，钳到闭区间（FR-10-5 滑杆 0–100；原型 volume/100*.12）。 */
export function toMasterGain(volume: number): number {
  return (clampVolume(volume) / 100) * MASTER_GAIN_FACTOR;
}

/** 按 id 查冻结曲目（找不到说明调用方传了非 MusicId，属编程错误）。 */
export function findTrack(trackId: MusicId): MusicTrack {
  const track = MUSIC_TRACKS.find((item) => item.id === trackId);
  if (!track) {
    throw new Error(`未知配乐 id（不在 MUSIC_TRACKS 冻结表内）：${trackId}`);
  }
  return track;
}

/**
 * #0–9 formula 轨 16 拍 MIDI 序列：
 * 第 j 拍取 FORMULA_BASE_NOTES[(j + i*2) % 8]（i=曲目序号，原型偏移公式）。
 */
export function formulaNotes(trackIndex: number): readonly number[] {
  const notes: number[] = [];
  for (let j = 0; j < PREVIEW_BEATS; j += 1) {
    const base =
      FORMULA_BASE_NOTES[(j + trackIndex * 2) % FORMULA_BASE_NOTES.length];
    if (base === undefined) {
      throw new Error('FORMULA_BASE_NOTES 下标越界（不应发生）');
    }
    notes.push(base);
  }
  return notes;
}

/** 取某曲目的 16 拍 MIDI 序列（formula 公式生成 / independent 直读 constants）。 */
export function trackNotes(
  track: MusicTrack,
  trackIndex: number,
): readonly number[] {
  if (track.patternKind === 'formula') {
    return formulaNotes(trackIndex);
  }
  // independent：constants 已逐字固化 16 值（SA-02 D3），消费侧不复制数值、不校验长度外内容。
  if (!track.pattern || track.pattern.length !== PREVIEW_BEATS) {
    throw new Error(
      `曲目 ${track.id} 的 independent pattern 必须恰为 ${PREVIEW_BEATS} 拍`,
    );
  }
  return track.pattern;
}

export interface PlannedNote {
  /** 0 起的拍序。 */
  readonly beat: number;
  /** MIDI 编号。 */
  readonly midi: number;
  /** 频率 Hz（440*2^((n−69)/12)）。 */
  readonly freq: number;
  /** 相对 AudioContext.currentTime 起点的发声时刻（秒）。 */
  readonly startSeconds: number;
  /** 停止时刻（秒）= 下一拍起点。 */
  readonly stopSeconds: number;
  /** ADSR 峰值时刻（秒，拍首 +25ms）。 */
  readonly attackSeconds: number;
  /** ADSR 收束时刻（秒，拍尾 −10ms）。 */
  readonly releaseSeconds: number;
}

export interface PlaybackPlan {
  readonly trackId: MusicId;
  readonly waveform: Waveform;
  readonly bpm: number;
  readonly beatSeconds: number;
  readonly notes: readonly PlannedNote[];
}

/**
 * 生成某曲目 16 拍的纯调度计划（不含任何 WebAudio 调用）。
 * 波形/BPM/pattern 全部来自 constants 冻结行，引擎不做二次裁决。
 */
export function buildPlaybackPlan(trackId: MusicId): PlaybackPlan {
  const trackIndex = MUSIC_TRACKS.findIndex((item) => item.id === trackId);
  const track = findTrack(trackId);
  const beat = beatSeconds(track.bpm);
  const midiSequence = trackNotes(track, trackIndex);
  const notes: PlannedNote[] = midiSequence.map((midi, j) => {
    const startSeconds = j * beat;
    return {
      beat: j,
      midi,
      freq: midiToFreq(midi),
      startSeconds,
      stopSeconds: startSeconds + beat,
      attackSeconds: startSeconds + NOTE_ATTACK_SECONDS,
      releaseSeconds: startSeconds + beat - NOTE_RELEASE_LEAD_SECONDS,
    };
  });
  return {
    // 用入参字面量联合（findTrack 返回 MusicTrack 宽化 id 为 string）。
    trackId,
    waveform: track.waveform,
    bpm: track.bpm,
    beatSeconds: beat,
    notes,
  };
}
