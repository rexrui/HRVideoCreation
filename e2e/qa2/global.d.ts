/**
 * QA2 测试侧注入到页面的 window 字段统一声明（桩页/故障注入/音频 spy 写入）。
 * 仅测试侧使用，产品代码不读这些键；e2e tsconfig 以通配 include 自动纳入本声明。
 */
export {};

declare global {
  interface Window {
    __qaInputResult?: Array<{ name: string; size: number; type: string }>;
    __qaDropResult?: {
      types: string[];
      files: Array<{ name: string; size: number; type: string }>;
    };
    __qaIdbFaultState?: {
      mode: 'reject' | 'hang';
      stores: string[];
      remaining: number;
      matched: number;
      released: boolean;
    };
    __qaReleasePutFaults?: () => void;
    __qaIdbFlush?: Array<() => void>;
  }
}
