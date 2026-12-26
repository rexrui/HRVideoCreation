/**
 * mp4-muxer 唯一运行时入口（ADR-0012 §5.4/G1 S5）。
 *
 * 纪律：
 * - `mp4-muxer@5.2.2` 精确锁版，**只允许**在本文件经动态 `await import()`
 *   加载，Vite 据此拆出 `vendor-export` 异步 chunk，初包不含该依赖
 *   （check-bundle 正向断言 + ESLint 位置规则双保险）；
 * - 本文件以外的 export 模块只依赖这里的结构接口，单测注入 fake muxer，
 *   不加载真实库；
 * - C1 只建视频轨（video-only MP4 可独立验收）；C2 音频合流时在
 *   {@link MuxerCreateOptions.audio} 传 AAC 配置，并用 handle.addAudioChunk
 *   写入（muxer 工厂签名即给 C2 的契约）；
 * - C3 换 StreamTarget/FileSystemWritableFileStreamTarget 时新增一个工厂
 *   实现同一 {@link MuxerFactory} 即可，渲染器不改。
 */

/** EncodedVideoChunk 的最小结构面（真实 WebCodecs chunk 结构兼容）。 */
export interface EncodedChunkShape {
  readonly type: string;
  readonly timestamp: number;
  readonly duration: number | null;
  readonly byteLength: number;
}

/** WebCodecs EncodedVideoChunkMetadata 结构面（decoderConfig 透传给 muxer）。 */
export interface EncodedChunkMetadataShape {
  readonly decoderConfig?: unknown;
  readonly [key: string]: unknown;
}

export interface ExportMuxer {
  addVideoChunk(
    chunk: EncodedChunkShape,
    meta?: EncodedChunkMetadataShape,
  ): void;
  /** C2 音频合流契约：C1 的 video-only muxer 上该方法由实现提供或缺省。 */
  addAudioChunk?(
    chunk: EncodedChunkShape,
    meta?: EncodedChunkMetadataShape,
    timestampUs?: number,
  ): void;
  finalize(): void;
}

export interface MuxerCreateOptions {
  readonly width: number;
  readonly height: number;
  /** 传入即建音频轨（C2）；C1 省略 → video-only MP4。 */
  readonly audio?: {
    readonly codec: 'aac';
    readonly sampleRate: number;
    readonly numberOfChannels: number;
  };
  /**
   * fastStart 策略：默认 'in-memory'（moov 前置，ADR-0012 §8.1）。
   * C3 StreamTarget 路径可传 false 或 'fragmented'。
   */
  readonly fastStart?: 'in-memory' | 'fragmented' | false;
}

export interface MuxerHandle {
  readonly muxer: ExportMuxer;
  /** finalize 后取完整 MP4 ArrayBuffer（ArrayBufferTarget 实现）。 */
  getBuffer(): ArrayBuffer;
}

export type MuxerFactory = (
  options: MuxerCreateOptions,
) => Promise<MuxerHandle>;

/**
 * 生产工厂：动态加载 mp4-muxer + ArrayBufferTarget（短片段/兜底路径；
 * C3 主路径将提供 FileSystemWritableFileStreamTarget 工厂）。
 */
export const arrayBufferMuxerFactory: MuxerFactory = async (options) => {
  const mod = await import('mp4-muxer');
  const target = new mod.ArrayBufferTarget();
  const muxer = new mod.Muxer({
    target,
    fastStart: options.fastStart ?? 'in-memory',
    video: {
      codec: 'avc',
      width: options.width,
      height: options.height,
    },
    ...(options.audio
      ? {
          audio: {
            codec: options.audio.codec,
            sampleRate: options.audio.sampleRate,
            numberOfChannels: options.audio.numberOfChannels,
          },
        }
      : {}),
  });

  return {
    muxer: muxer as unknown as ExportMuxer,
    getBuffer: () => target.buffer,
  };
};
