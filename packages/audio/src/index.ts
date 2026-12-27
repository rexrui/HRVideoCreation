/**
 * @hrvs/audio —— WebAudio 合成试听（FR-10-3 / 契约 §9.6 / ADR-0011 §3.6）。
 * AudioContext 唯一收口在 browserAudioContextFactory；引擎只依赖最小结构化 seam。
 */
export { WebAudioPreview } from './webAudioPreview';
export type { WebAudioPreviewOptions } from './webAudioPreview';
export { BrowserAudioContextFactory } from './browserAudioContextFactory';

export {
  MASTER_BUS_SPEC,
  MASTER_COMPRESSOR_SPEC,
  MUSIC_GAIN_FACTOR,
  AUDIO_GAIN_FACTOR,
} from './masterBusSpec';
export type { CompressorSpec } from './masterBusSpec';
export { scheduleNote, schedulePlannedNote } from './noteScheduler';
export type { NoteScheduleTiming, ScheduledNoteHandle } from './noteScheduler';
export {
  planMusicBlockEvents,
  musicCycleDurationMs,
} from './musicBlockSchedule';
export type {
  MusicBlockScheduleInput,
  BlockMusicEvent,
} from './musicBlockSchedule';

export type {
  AudioGraphFactory,
  AudioGraphContext,
  AudioNodeLike,
  AudioParamLike,
  GainNodeLike,
  OscillatorNodeLike,
} from './audioGraph';

export {
  PREVIEW_BEATS,
  FORMULA_BASE_NOTES,
  NOTE_ATTACK_PEAK,
  NOTE_ATTACK_SECONDS,
  NOTE_RELEASE_LEVEL,
  NOTE_RELEASE_LEAD_SECONDS,
  MASTER_GAIN_FACTOR,
  beatSeconds,
  buildPlaybackPlan,
  clampVolume,
  findTrack,
  formulaNotes,
  midiToFreq,
  toMasterGain,
  trackNotes,
} from './synthesis';
export type { PlannedNote, PlaybackPlan } from './synthesis';

// 端口类型原产 @hrvs/core（ADR-0011 §2.2），此处再导出便于装配侧一站式引用。
export type { AudioPreviewPort, AudioPreviewState } from '@hrvs/core';
