/**
 * 六个技术 seam（数据契约 §9.7；纯测试确定性/故障注入用途，非业务端口）。
 */
import type { ProbeResult } from '../model/media';

/** 探测驱动：唯一一套探测实现经此注入（normal/infinity/error/slow/never 五 fake）。 */
export interface MediaProbeDriver {
  /** handle 在 media 包为 Blob/File；core 只见 unknown。 */
  probe(handle: unknown, signal: AbortSignal): Promise<ProbeResult>;
}

/** ObjectURL 收口（唯一 createObjectURL 白名单实现在 @hrvs/media）。 */
export interface ObjectUrlFactory {
  create(blob: unknown): string;
  revoke(url: string): void;
}

export interface AudioContextLike {
  resume(): Promise<void>;
  close(): Promise<void>;
}
export interface AudioContextFactory {
  create(): AudioContextLike | null; // null=浏览器不支持
}

export interface IdbFactory {
  open(
    name: string,
    version: number,
    onUpgrade: (oldVersion: number, tx: unknown) => void,
  ): Promise<unknown>;
}

/** uuid 生成（裸 uuid，无前缀；前缀由调用方按 ids.ts 拼接）。单测注入顺序 id。 */
export interface IdGenerator {
  next(): string;
}

export interface Clock {
  /** epoch ms。 */
  now(): number;
}
