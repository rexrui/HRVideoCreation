/**
 * C3 生产 OfflineAudioContext 工厂（M1.5-C3；ADR-0012 §3.3 无音轨素材口径）。
 *
 * C2 `renderAudioMix` 的纯 seam 契约把 `decodeAudioData` 失败包装为 code=decode
 * （audioMixer.test 锁定），那是混音内核的严格语义。但产品导出面对的真实素材中
 * 存在「只有视频轨、没有音频轨」的 mp4（CI 主夹具 clip-3s.mp4/demo-b.mp4 亦然），
 * 浏览器对这类容器调 `decodeAudioData` 会抛 EncodingError「Unable to decode audio
 * data」。Spike 路线 C 当时的处理是「无音轨素材 decode reject 被捕获，仅编码配乐/
 * 静音床」——本工厂在 **C3 装配层**恢复该容错：
 *
 * - 解码成功：原样返回真实 AudioBuffer（原音/分离音轨完整，默认配比不受影响）；
 * - EncodingError/NotSupportedError（容器内无可用音频轨/音频编码不支持）：返回
 *   1 秒数字静音 buffer。C2 建图对 source offset/duration 有防御性夹取，静音 buffer
 *   只贡献零样本，最终混音 = 其余有声声部（配乐/其他片段）或整段静音床；
 * - 其他错误（含 abort 语义）原样抛出，由 C2/runner 归类取消或失败。
 *
 * 不改动 C2 已 G1 评审的严格默认行为；单测注入 fake context 的路径不经过本工厂。
 */
import type {
  MixerAudioBuffer,
  MixerOfflineContext,
  OfflineContextFactory,
} from './audioMixer';

type ResilientContext = MixerOfflineContext & {
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): MixerAudioBuffer;
};

export const createResilientExportAudioContext: OfflineContextFactory = (
  channels,
  length,
  sampleRate,
): MixerOfflineContext => {
  const context = new OfflineAudioContext(
    channels,
    length,
    sampleRate,
  ) as unknown as ResilientContext;
  const originalDecode = context.decodeAudioData.bind(context);
  context.decodeAudioData = async (
    data: ArrayBuffer,
  ): Promise<MixerAudioBuffer> => {
    try {
      return await originalDecode(data);
    } catch (error) {
      const name =
        typeof error === 'object' && error !== null && 'name' in error
          ? String((error as { name: unknown }).name)
          : '';
      if (name === 'EncodingError' || name === 'NotSupportedError') {
        // 数字静音占位（1s 足够通过 C2 的 duration>0 建图与夹取；样本恒为 0）。
        return context.createBuffer(
          channels,
          Math.max(1, Math.round(sampleRate)),
          sampleRate,
        );
      }
      throw error;
    }
  };
  return context;
};
