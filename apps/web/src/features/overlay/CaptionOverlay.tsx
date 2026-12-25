/**
 * DEV3-02 花字字幕叠加层（FR-06 / FR-11-5；Q1-03 PLY-07；TC-AUD-010/011/013；TSR-11）。
 *
 * 边界（任务书 / WBS DEV3-02）：
 * - 仅 apps/web/src/features/overlay/**；不改 packages、bootstrap、panels/player；
 * - 只读订阅内核文档态 caption.{text,styleId}（setCaptionText/setCaptionStyle 的
 *   落库状态），组件零 kernel.dispatch、零命令构造、零 <video>/播放器直连；
 * - 15 组花字视觉全部在 Overlay.module.css（原型 L5 + L1818–1819）；
 * - 本组件不挂 bootstrap：DEV5-04 在 PlayerStage 的 .edframe 内、videoHost 之后
 *   挂载 <KernelCaptionOverlay kernel={kernel} fxStyles={FX_STYLES} />。
 *
 * 契约要点：
 * - text==='' 返回 null，节点整体移出 DOM（TC-AUD-011，非 visibility/opacity）；
 * - 非空挂 data-testid=studio-caption-overlay、data-style-id 与字面量类 fx0–fx14
 *   （类为 Q1-03/TC-AUD-010 被断言对象），CSS Module 哈希类同挂承载真实样式；
 * - 定位相对 .edframe（absolute bottom:22% left/right:5% 居中、pointer-events:none），
 *   不随原画 object-fit 内容区；字号/圆角/内边距按画框实测宽度相对原型 190px 缩放，
 *   ResizeObserver 覆盖窗口/全屏尺寸变化（FR-06-5）。
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, JSX, RefCallback } from 'react';

import type { Caption, KernelInstance, Project } from '@hrvs/core';

import { cx } from '../../lib/cx';
import styles from './Overlay.module.css';

/** Q1-03 PLY-07 冻结 testid（非列表元素，全页唯一）。 */
export const CAPTION_OVERLAY_TESTID = 'studio-caption-overlay';

/** 原型 .edframe 基准内容宽（原型 L5 .edframe width:190px；font-size:20px）。 */
export const PROTOTYPE_FRAME_WIDTH_PX = 190;

/** 面板/组合根注入的花字样式视图（结构子集，兼容 @hrvs/constants 的 FX_STYLES 行）。 */
export interface FxStyleView {
  /** 冻结枚举 id（fx-explosive-pop … fx-neon-trend）。 */
  readonly id: string;
  /** 样式中文名（枚举字段，叠加层不直接渲染，保留一一对应供接线/测试）。 */
  readonly label: string;
  /** 文字色（冻结小写 hex；以 inline color 落地，等价原型 caption28 的 colors 表）。 */
  readonly color: string;
  /** 原型 CSS 类名 fx0–fx14（Q1-03 类断言对象，同时映射 CSS Module 同名类）。 */
  readonly fxClassName: string;
}

export interface CaptionOverlayProps {
  /** 字幕文本；空串=无字幕，组件返回 null（FR-11-6）。 */
  readonly text: string;
  /** 当前样式；null=未选样式（不挂 data-style-id/fx 类，走 CSS 基础兜底外观）。 */
  readonly style?: FxStyleView | null | undefined;
  /**
   * 画框缩放比（相对 190px 基准）。缺省时由 ResizeObserver 测量父节点（.edframe）
   * 宽度自动得到；测试/故事态可显式传入。
   */
  readonly frameScale?: number | undefined;
}

export interface KernelCaptionOverlayProps {
  readonly kernel: KernelInstance;
  /** 15 组冻结花字样式（DEV5-04 以 @hrvs/constants FX_STYLES 注入，顺序/数量由常量包单测冻结）。 */
  readonly fxStyles: readonly FxStyleView[];
}

/** 细粒度选择器：只取 caption 切片；无变更时 core 保持同一 caption 引用（Object.is 命中）。 */
export function selectCaptionSnapshot(doc: Project): Caption {
  return doc.caption;
}

/** 订阅文档态的 caption 切片（useSyncExternalStore；无关文档变更不触发重渲染）。 */
export function useCaptionSnapshot(kernel: KernelInstance): Caption {
  return useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => selectCaptionSnapshot(kernel.getDocument()),
  );
}

/** 画框宽度 → 相对原型 190px 的缩放比；非法/0 宽（happy-dom、隐藏）回退 1，避免缩成 0。 */
export function computeFrameScale(frameWidthPx: number): number {
  if (!Number.isFinite(frameWidthPx) || frameWidthPx <= 0) return 1;
  return frameWidthPx / PROTOTYPE_FRAME_WIDTH_PX;
}

/**
 * 测量挂载父节点（DEV5-04 即 .edframe）宽度，返回缩放比；不支持 RO 时静默回退 1。
 * 用 callback-ref + node 状态：组件常以空文本首挂载（返回 null、ref 缺席），
 * 文本到达后 div 才挂载，node 变化触发 effect 订阅，避免漏接 ResizeObserver。
 */
function useParentFrameScale(): {
  readonly ref: RefCallback<HTMLDivElement>;
  readonly scale: number;
} {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const ref = useCallback<RefCallback<HTMLDivElement>>((el) => {
    setNode(el);
  }, []);

  useEffect(() => {
    const frame = node?.parentElement ?? null;
    if (frame === null || typeof ResizeObserver === 'undefined')
      return undefined;
    const update = (): void => {
      const width = frame.clientWidth;
      if (width <= 0) return; // 隐藏/测试布局为 0：保留当前缩放（初始 1）。
      const next = Math.round(computeFrameScale(width) * 1000) / 1000;
      setScale((prev) => (prev === next ? prev : next));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [node]);

  return { ref, scale };
}

/** 未知枚举 id 安全降级到首项（FR-13-4）；styleId=null 透传 null（未选样式态）。 */
export function resolveFxStyle(
  fxStyles: readonly FxStyleView[],
  styleId: string | null,
): FxStyleView | null {
  if (styleId === null) return null;
  return fxStyles.find((item) => item.id === styleId) ?? fxStyles[0] ?? null;
}

/**
 * 纯展示叠加层（可直接传 props 做组件测试/故事态）。
 * 结构与类名稳定，供 TSR-11 golden 与 QA computed-style 选择器锁版。
 */
export function CaptionOverlay({
  text,
  style = null,
  frameScale,
}: CaptionOverlayProps): JSX.Element | null {
  const { ref, scale: measuredScale } = useParentFrameScale();

  // FR-06-4 / TC-AUD-011：空文本节点整体移除（必须在所有 Hook 之后）。
  if (text === '') return null;

  const scale = frameScale ?? measuredScale;
  const fxClassName = style?.fxClassName;
  const className = cx(
    styles.overlay,
    fxClassName !== undefined ? styles[fxClassName] : undefined,
    // Q1-03 PLY-07/TC-AUD-010：字面量 fx0–fx14 类是被断言对象（样式由上面的哈希类承载）。
    fxClassName,
  );
  const cssVars = {
    '--caption-scale': String(scale),
    ...(style?.color !== undefined ? { color: style.color } : {}),
  } as CSSProperties;

  return (
    <div
      ref={ref}
      className={className}
      data-testid={CAPTION_OVERLAY_TESTID}
      {...(style !== null ? { 'data-style-id': style.id } : {})}
      style={cssVars}
    >
      {text}
    </div>
  );
}

/**
 * 订阅内核文档态的花字叠加层（DEV5-04 挂载目标；EditSession provisional 写入
 * 与 setCaptionStyle 命令均经文档订阅实时刷新，FR-11-3）。
 */
export function KernelCaptionOverlay({
  kernel,
  fxStyles,
}: KernelCaptionOverlayProps): JSX.Element | null {
  const caption = useCaptionSnapshot(kernel);
  const style = resolveFxStyle(fxStyles, caption.styleId);
  return <CaptionOverlay text={caption.text} style={style} />;
}

/**
 * 组合根元素工厂（「组件+工厂」交付的工厂面）：DEV5-04 在 .edframe 内一行挂载——
 * `{createCaptionOverlay(kernel, FX_STYLES)}`；需先在 apps/web/package.json 声明
 * @hrvs/constants 依赖（ADR-0001 允许边）并 pnpm install，本任务不改 package.json。
 */
export function createCaptionOverlay(
  kernel: KernelInstance,
  fxStyles: readonly FxStyleView[],
): JSX.Element {
  return <KernelCaptionOverlay kernel={kernel} fxStyles={fxStyles} />;
}
