/**
 * DEV3-02 花字字幕叠加层（FR-06 / FR-11-3；Q1-03 v1.0 §2.7）。
 *
 * M1.5 schema v2（A0 兼容投影）：
 * - 数据源从 v1 全局单例改为 {@link activeCaptionBlocks}：取播放时刻命中的
 *   第一个非空字幕块（多块渲染留 B1；z 序=数组序）；
 * - 花字样式 id → CSS 类（fx0..fx14）映射经 @hrvs/constants FX_STYLES；
 * - 空文本块不渲染（FR-11-3 移出 DOM 口径按块保持）；
 * - 订阅 doc + session playhead（命中随播放头移动）；
 * - CSS 定位在 A0 保持不动（bottom:22% 居中）；posX/posY 仅持久化，
 *   left/top 定位改造留 B1（PRD §B3.2「A0 不引入 left/top 定位改造」）。
 *
 * 边界（Q1-03 PLY-005/TC-AUD-013）：overlay 保持 pointer-events:none
 * 穿透到画面播放。组件零 kernel.dispatch、零 <video> 直连。
 */
import { forwardRef, useCallback, useSyncExternalStore } from 'react';
import type { CSSProperties, JSX, Ref } from 'react';
import { FX_STYLES } from '@hrvs/constants';
import { activeCaptionBlocks } from '@hrvs/core';
import type { CaptionBlock, KernelInstance } from '@hrvs/core';
import styles from './Overlay.module.css';

/** Q1-03 PLY-07 冻结 testid（非列表元素，全页唯一正式挂载于 PlayerStage 内）。 */
export const CAPTION_OVERLAY_TESTID = 'studio-caption-overlay';

/** 原型 .edframe 基准内容宽（DEV3-02；字号 = 20px × width/190）。 */
export const PROTOTYPE_FRAME_WIDTH_PX = 190;

/** 画框宽度 → 缩放比（非法/0/隐藏回 1，happy-dom 无布局时不影响断言）。 */
export function computeFrameScale(frameWidthPx: number | undefined): number {
  if (
    typeof frameWidthPx !== 'number' ||
    !Number.isFinite(frameWidthPx) ||
    frameWidthPx <= 0
  ) {
    return 1;
  }
  return frameWidthPx / PROTOTYPE_FRAME_WIDTH_PX;
}

export interface FxStyleView {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly fxClassName: string;
}

/** 样式 id → 视图（fx0..fx14）；null 透传；未知 id 安全回退首项（FR-13-4）。 */
export function resolveFxStyle(
  fxStyles: readonly FxStyleView[],
  styleId: string | null,
): FxStyleView | null {
  if (styleId === null) return null;
  return fxStyles.find((item) => item.id === styleId) ?? fxStyles[0] ?? null;
}

/** 细粒度选择器：只取当前播放时刻命中的首个非空字幕块（A0 行为）。 */
export function selectCaptionSnapshot(
  doc: ReturnType<KernelInstance['getDocument']>,
  playheadMs: number,
): Pick<CaptionBlock, 'text' | 'styleId'> | null {
  const hit = activeCaptionBlocks(doc, playheadMs).find(
    (block) => block.text.trim() !== '',
  );
  return hit ? { text: hit.text, styleId: hit.styleId } : null;
}

const EMPTY_SNAPSHOT = { text: '', styleId: null } as const;

/** 播放头命中块订阅 hook（测试/宿主组件共用）。 */
export function useCaptionSnapshot(
  kernel: KernelInstance,
): Pick<CaptionBlock, 'text' | 'styleId'> {
  const playheadMs = useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession().playheadMs,
  );
  const doc = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
  );
  return selectCaptionSnapshot(doc, playheadMs) ?? EMPTY_SNAPSHOT;
}

export interface CaptionOverlayProps {
  /** 真实编辑器内核（DEV5-04 组合根创建；测试构造 createEditorKernel）。 */
  kernel: KernelInstance;
  /**
   * 画框缩放比（相对 190px 基准内容宽；字号/内边距缩放）。
   * 缺省时组件按父节点 .edframe 宽度 ResizeObserver 自测（190px=1）。
   */
  frameScale?: number;
  /**
   * 兼容 M1 挂载签名（PlayerKernelHost 传 FX_STYLES）；A0 已直接从
   * @hrvs/constants 解析 fx 类名，本 prop 忽略，B1 多块渲染时再评估。
   */
  fxStyles?: readonly FxStyleView[];
}

/** 花字叠加层（forwardRef：ref 在空文本时挂隐藏节点，ResizeObserver 不断连）。 */
export const CaptionOverlay = forwardRef<HTMLDivElement, CaptionOverlayProps>(
  function CaptionOverlay(
    { kernel, frameScale: frameScaleProp }: CaptionOverlayProps,
    ref: Ref<HTMLDivElement>,
  ): JSX.Element | null {
    const playheadMs = useSyncExternalStore(
      (listener) => kernel.subscribeSession(listener),
      () => kernel.getSession().playheadMs,
    );
    const doc = useSyncExternalStore(
      (listener) => kernel.subscribeDocument(listener),
      () => kernel.getDocument(),
    );
    const caption = selectCaptionSnapshot(doc, playheadMs) ?? EMPTY_SNAPSHOT;
    const measuredScale = useParentFrameScale(ref);
    const scale = frameScaleProp ?? measuredScale;

    // FR-11-3：空文本不渲染可见节点；隐藏占位挂 ref（TC-AUD-011 count=0）。
    if (caption.text === '') {
      return <div ref={ref} style={{ display: 'none' }} aria-hidden />;
    }

    const fxView = resolveFxStyle(
      FX_STYLES.map((style) => ({
        id: style.id,
        label: style.label,
        color: style.color,
        fxClassName: style.fxClassName,
      })),
      caption.styleId,
    );
    // Q1-03 TC-AUD-010：同时挂字面量 fx0..fx14（被断言对象）与 CSS Module 哈希类。
    const fxLiteral = fxView?.fxClassName ?? '';
    const fxHashed = fxView
      ? (styles[fxView.fxClassName as keyof typeof styles] ?? '')
      : '';
    const className = [styles.overlay, fxLiteral, fxHashed]
      .filter(Boolean)
      .join(' ');
    const cssVars = {
      '--caption-scale': String(scale),
      // 枚举色以内联 color 承载（与 M1 同口径；组件测试/happy-dom 可直接断言）。
      ...(fxView ? { color: fxView.color } : {}),
    } as CSSProperties;

    return (
      <div
        ref={ref}
        className={className}
        data-testid={CAPTION_OVERLAY_TESTID}
        data-style-id={caption.styleId ?? undefined}
        style={cssVars}
      >
        {caption.text}
      </div>
    );
  },
);

/** 按父节点 .edframe 宽度测缩放比（隐藏/无父节点/SSR 回 1）。 */
function useParentFrameScale(ref: Ref<HTMLDivElement>): number {
  const subscribe = useCallback(
    (notify: () => void): (() => void) => {
      if (typeof window === 'undefined') return () => undefined;
      const update = (): void => notify();
      window.addEventListener('resize', update);
      let observer: ResizeObserver | null = null;
      const node =
        ref && typeof ref === 'object' ? ref.current?.parentElement : null;
      if (typeof ResizeObserver !== 'undefined' && node) {
        observer = new ResizeObserver(update);
        observer.observe(node);
      }
      return () => {
        window.removeEventListener('resize', update);
        observer?.disconnect();
      };
    },
    [ref],
  );
  const getScale = useCallback((): number => {
    const node =
      ref && typeof ref === 'object' ? ref.current?.parentElement : null;
    return computeFrameScale(node?.clientWidth);
  }, [ref]);
  return useSyncExternalStore(subscribe, getScale, () => 1);
}

export type KernelCaptionOverlayProps = CaptionOverlayProps;

/** 组合根挂载入口（DEV5-04；保留 fxStyles 兼容挂载签名）。 */
export function KernelCaptionOverlay(
  props: KernelCaptionOverlayProps,
): JSX.Element {
  return <CaptionOverlay {...props} />;
}

/** 命令式挂载工厂（测试/宿主便捷入口；返回可 render 的元素）。 */
export function createCaptionOverlay(
  kernel: KernelInstance,
  fxStyles?: readonly FxStyleView[],
): JSX.Element {
  return (
    <KernelCaptionOverlay
      kernel={kernel}
      {...(fxStyles === undefined ? {} : { fxStyles })}
    />
  );
}
