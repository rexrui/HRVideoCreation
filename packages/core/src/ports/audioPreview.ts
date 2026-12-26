/**
 * AudioPreviewPort（数据契约 §9.6；实现 @hrvs/audio：WebAudioPreview）。
 * 按 constants 的 BPM/waveform/pattern 合成，16 拍自停；不做真实曲库/混音/降噪/下载。
 */
import type { MusicId } from '@hrvs/constants';

export type AudioPreviewState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'playing'; readonly trackId: MusicId };

export interface AudioPreviewPort {
  /** 必须在用户手势栈内调用（创建/resume AudioContext，FR-10-3）。 */
  play(trackId: MusicId, opts: { readonly volume: number }): Promise<void>;
  stop(): void;
  /** 0–100；内部增益 volume/100*0.12 在 audio 包换算。 */
  setVolume(volume: number): void;
  onState(cb: (state: AudioPreviewState) => void): () => void;
}
