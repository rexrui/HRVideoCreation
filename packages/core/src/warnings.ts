/**
 * 契约告警通道（契约 §6.3）：未知枚举回退、素材缺失、探测失败。
 * 内核最小订阅面，不做事件总线；单次 emit 同步 fan-out。
 */
import type { MediaId } from './model/ids';

export type ContractWarning =
  | {
      readonly type: 'unknown-enum-id';
      readonly domain: 'music' | 'fx';
      readonly badId: string;
      readonly fallbackId: string;
    }
  | {
      readonly type: 'missing-asset';
      readonly mediaId: MediaId;
      readonly name: string | null;
    }
  | {
      readonly type: 'probe-failed';
      readonly mediaId: MediaId;
      readonly outcome: 'unknown-duration' | 'failed';
      readonly reason: string;
    }
  | {
      /** 信封 media[] 与 assets store 描述符冲突：assets store 为权威方（契约 §11.8）。 */
      readonly type: 'asset-descriptor-mismatch';
      readonly mediaId: MediaId;
      readonly field:
        | 'probeState'
        | 'durationMs'
        | 'width'
        | 'height'
        | 'mime'
        | 'size'
        | 'ext'
        | 'name';
    };

export interface WarningSink {
  emit(warning: ContractWarning): void;
}
