/**
 * 全局数值常量单一事实源（ADR-0003/0008、PRD v1.3、会签 P1-2、Owner 裁决）。
 * 零运行时依赖；禁止在业务代码中另写同义魔数。
 */

// ── 探测（ADR-0003 §2.7，会签 P1-2 固化值，非建议值）─────────────────────
/** 媒体探测并发上限（元素池大小 = 该值）。 */
export const PROBE_CONCURRENCY = 4;
/** 探测超时（毫秒）。生产值不可由 UI 改变；测试构建可注入覆盖。 */
export const PROBE_TIMEOUT_MS = 10_000;
/** 探测 pending / AI 占位片段的临时裁剪时长（毫秒）。 */
export const PROVISIONAL_DURATION_MS = 5_000;

// ── 批量（PRD FR-15-4；原型 .01s 魔数废止）──────────────────────────────
/** 批量槽位时长业务余量（毫秒）：actual + MARGIN >= required。 */
export const BATCH_DURATION_MARGIN_MS = 10;

// ── 自动保存 / 快照（FR-13-2/13-3，Owner 2026-12-25 裁决）──────────────
/** 自动保存 trailing 节流（毫秒）。 */
export const AUTOSAVE_DEBOUNCE_MS = 1_000;
/** 显式保存快照 LRU 上限（__current__ 与 quarantine 不计数不淘汰）。 */
export const SAVED_PROJECT_LRU = 20;

// ── 其他默认值/硬编码收口（PRD/ADR 明确值）──────────────────────────────
/** 配乐音量默认值（FR-10-5）。 */
export const DEFAULT_VOLUME = 35;
/** 全内核唯一时间比较容差（毫秒，裁决 1）。 */
export const TIME_TOLERANCE_MS = 1;
/** 作品名最大字符数（NFR-QUALITY，顶栏内联改名）。 */
export const MAX_PROJECT_NAME_CHARS = 50;
/** 时间轴刻度节点硬上限（ADR-0004 §2.3）。 */
export const TICK_HARD_LIMIT = 3000;
/** 空文本点花字样式时自动填入的默认字幕文案（FR-11-4）。 */
export const DEFAULT_CAPTION_TEXT = '好生意 · 看得见';
/** 空 AI prompt 时的占位片段名（FR-12-2）。 */
export const DEFAULT_AI_CLIP_NAME = 'AI生成示例';

// ── M1.5 多轨块模型（PRD M1.5 §B2.2；schema v2）─────────────────────────
/** 块最小时长（毫秒）：移动/resize 提交钳制下沿（配乐/音频/字幕三轨通用）。 */
export const MIN_BLOCK_DURATION_MS = 200;
/** 磁吸距离阈值（像素；经 pxPerMs 折算为毫秒，PRD §B2.6）。 */
export const SNAP_DISTANCE_PX = 8;
/** 新建字幕块默认时长（毫秒）。 */
export const DEFAULT_CAPTION_DURATION_MS = 3_000;
/** 字幕块默认归一化中心 X（块中心锚点，0..1；PRD §B3.2）。 */
export const CAPTION_DEFAULT_POS_X = 0.5;
/** 字幕块默认归一化中心 Y（对齐 v1 bottom:22% 观感，PRD §B3.2）。 */
export const CAPTION_DEFAULT_POS_Y = 0.78;
/** 字幕画布拖动安全边（归一化，外接矩形不出画最少留边，PRD §B3.3）。 */
export const CAPTION_EDGE_MARGIN = 0.04;
/** 片段原音/分离音频块默认音量（0..100；配乐默认仍用 DEFAULT_VOLUME=35，PRD §B4）。 */
export const DEFAULT_CLIP_VOLUME = 100;
