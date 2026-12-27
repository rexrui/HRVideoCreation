/**
 * 预览/导出共用的主总线规格（M1.5-A2；PRD §B4.5「混音规格（预览与导出共用）」）。
 *
 * - 配乐增益 = volume/100 × 0.12（{@link MUSIC_GAIN_FACTOR}，冻结现口径）；
 * - 原音/分离音频块增益 = volume/100 线性（{@link AUDIO_GAIN_FACTOR}=1）；
 * - 所有 WebAudio 源 → 各自 Gain → DynamicsCompressorNode（本规格）→ destination，
 *   防 100+100 叠加削波；C2 离线导出（OfflineAudioContext）必须复用同一组常量，
 *   保证预览/成片同规格（ADR-0012 混音契约）。
 *
 * 参数为预览先行定值（threshold/ratio 由 M1.5-A2 按工程经验给默认），
 * 若甲SA/QA 在 TC-M15-031 人工听感验收中要求调整，只改本文件常量，预览与 C2 同改。
 */

/** 配乐增益因子（与 synthesis.MASTER_GAIN_FACTOR 同值，总线规格单一出处）。 */
export const MUSIC_GAIN_FACTOR = 0.12;

/** 原音/分离音频块线性增益因子（volume/100 × 1）。 */
export const AUDIO_GAIN_FACTOR = 1;

export interface CompressorSpec {
  readonly threshold: number;
  readonly knee: number;
  readonly ratio: number;
  readonly attack: number;
  readonly release: number;
}

/**
 * 总线压缩器参数（DynamicsCompressorNode 标准单位：dB / dB / 比率 / 秒 / 秒）。
 * 中等强度总线压限：默认 100 原音 + 35 配乐保持通透，极端 100+100 组合不爆音。
 */
export const MASTER_COMPRESSOR_SPEC: CompressorSpec = {
  threshold: -14,
  knee: 20,
  ratio: 8,
  attack: 0.003,
  release: 0.25,
};

/** 主总线完整规格（C2 OfflineAudioContext 建总线时整体读取）。 */
export const MASTER_BUS_SPEC = {
  musicGainFactor: MUSIC_GAIN_FACTOR,
  audioGainFactor: AUDIO_GAIN_FACTOR,
  compressor: MASTER_COMPRESSOR_SPEC,
} as const;
