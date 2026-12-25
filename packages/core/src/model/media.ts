/**
 * 媒体资产模型（数据契约 §1.3/§1.4/§5.1）。
 * 纯数据；File/Blob/ObjectURL 在类型中不存在（红线 §2.5/§3.3）。
 */
import type { MediaId } from './ids';

/** probeState 四态定稿（G0 P2）：区分 Infinity（时长未知但可解码）与解码失败。 */
export type ProbeState = 'pending' | 'ready' | 'unknown-duration' | 'failed';

export type BlobStorageState = 'pending' | 'persisted' | 'failed';

/** 可序列化资产描述符（保存 DTO media[] 清单元素；不进导出 DTO）。 */
export interface MediaRef {
  readonly mediaId: MediaId;
  readonly name: string;
  readonly mime: string;
  /** 字节，非负整数。 */
  readonly size: number;
  /** 小写无点扩展名；无法解析时 ''。 */
  readonly ext: string;
  readonly probeState: ProbeState;
  /** ready: ≥1 整数毫秒；pending/unknown-duration/failed 恒 null（绝不存 Infinity/NaN/0）。 */
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  /** epoch ms。 */
  readonly createdAt: number;
}

/**
 * 媒体运行时态（core 侧纯数据）。
 * blob/objectUrl 由 @hrvs/media 在包内私有持有，不进入本类型（契约 §1.4）。
 */
export interface RuntimeMedia extends MediaRef {
  readonly blobStorageState: BlobStorageState;
  /** 探测代际令牌；旧任务迟到结果丢弃（ADR-0003 §2.7-5）。 */
  readonly probeGeneration: number;
}

/**
 * MediaProbeDriver seam 的探测结果（ports/seams 引用）。
 * 取整/归类规则见数据契约 §5.4（QA-1 Q2）：
 * - ready.durationMs 必须是驱动边界 Math.round(seconds*1000) 后的非零正整数；
 * - +Infinity（可解码但时长未知）→ unknown-duration（不是 failed）；
 * - NaN / 有限但 ≤0 / 取整为 0 → failed('invalid-duration')。
 */
export type ProbeResult =
  | {
      readonly outcome: 'ready';
      /** 已取整正整数毫秒（roundToMs；禁止浮点秒/截断值）。 */
      readonly durationMs: number;
      readonly width: number | null;
      readonly height: number | null;
    }
  | {
      readonly outcome: 'unknown-duration';
      readonly width: number | null;
      readonly height: number | null;
    }
  | {
      readonly outcome: 'failed';
      readonly reason:
        'timeout' | 'decode-error' | 'invalid-duration' | 'unknown';
    };
