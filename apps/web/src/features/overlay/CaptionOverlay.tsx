/**
 * DEV3-02 花字字幕叠加层（FR-06 / FR-11-3；Q1-03 v2.7；M1.5-A1 多块只读）。
 *
 * M1.5-A1（PRD §A.2/§B3.1）：渲染播放头命中的**全部非空字幕块**（z 序=数组序），
 * 空文本块不出 DOM（FR-11-3 按块保持）；当前选中块挂 data-selected 焦点样式
 * （可拖留 B1——本任务 pointer-events 全层 none，只读消费）。
 *
 * - 花字样式 id → CSS 类（fx0..fx14）经 @hrvs/constants FX_STYLES；
 * - 订阅 doc + session playhead（命中随播放头移动）；
 * - CSS 定位保持 bottom:22%（posX/posY 的 left/top 投影留 B1，PRD §B3.2）；
 * - 组件零 kernel.dispatch、零 <video> 直连。
 */
import { forwardRef, useCallback, useSyncExternalStore } from 'react';
import type { CSSProperties, JSX, Ref } from 'react';
import { FX_STYLES } from '@hrvs/constants';
import { activeCaptionBlocks } from '@hrvs/core';
import type { CaptionBlock, KernelInstance } from '@hrvs/core';

import { useBlockSelection } from '../timeline/BlockSelectionContext';
import styles from './Overlay.module.css';

/** Q1-03 PLY-07 容器 testid（全页唯一正式挂载于 PlayerStage 内）。 */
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

/** 样式 id → 视图（fx0..fx14；null 透传；未知 id 安全回退首项，FR-13-4）。 */
export function resolveFxStyle(
  fxStyles: readonly FxStyleView[],
  styleId: string | null,
): FxStyleView | null {
  if (styleId === null) return null;
  return fxStyles.find((item) => item.id === styleId) ?? fxStyles[0] ?? null;
}

/**
 * 细粒度选择器：取播放时刻命中的全部非空字幕块（z 序=数组序）。
 */
export function selectActiveCaptionBlocks(
  doc: ReturnType<KernelInstance['getDocument']>,
  playheadMs: number,
): readonly CaptionBlock[] {
  return activeCaptionBlocks(doc, playheadMs).filter(
    (block) => block.text.trim() !== '',
  );
}

/** 播放头命中块订阅 hook（测试/宿主组件共用）。 */
export function useActiveCaptionBlocks(
  kernel: KernelInstance,
): readonly CaptionBlock[] {
  const playheadMs = useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession().playheadMs,
  );
  const doc = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
  );
  return selectActiveCaptionBlocks(doc, playheadMs);
}

export interface CaptionOverlayProps {
  /** 真实编辑器内核。 */
  kernel: KernelInstance;
  /**
   * 画框缩放比（相对 190px 基准内容宽；字号/内边距缩放）。
   * 缺省时组件按父节点 .edframe 宽度 ResizeObserver 自测（190px=1）。
   */
  frameScale?: number;
  /** 兼容 M1 挂载签名（PlayerKernelHost 传 FX_STYLES）；忽略。 */
  fxStyles?: readonly FxStyleView[];
}

const FX_VIEWS: readonly FxStyleView[] = FX_STYLES.map((style) => ({
  id: style.id,
  label: style.label,
  color: style.color,
  fxClassName: style.fxClassName,
}));

/** 花字叠加层（forwardRef：无命中块时容器隐藏但 ref 不断，ResizeObserver 保活）。 */
export const CaptionOverlay = forwardRef<HTMLDivElement, CaptionOverlayProps>(
  function CaptionOverlay(
    { kernel, frameScale: frameScaleProp }: CaptionOverlayProps,
    ref: Ref<HTMLDivElement>,
  ): JSX.Element {
    const playheadMs = useSyncExternalStore(
      (listener) => kernel.subscribeSession(listener),
      () => kernel.getSession().playheadMs,
    );
    const doc = useSyncExternalStore(
      (listener) => kernel.subscribeDocument(listener),
      () => kernel.getDocument(),
    );
    const blocks = selectActiveCaptionBlocks(doc, playheadMs);
    const selection = useBlockSelection();
    const measuredScale = useParentFrameScale(ref);
    const scale = frameScaleProp ?? measuredScale;

    // FR-11-3：无任何非空命中块 → 隐藏占位（TC-AUD-011 count=0 口径）。
    if (blocks.length === 0) {
      return (
        <div
          ref={ref}
          className={styles.overlayRootHidden}
          style={{ display: 'none' }}
          aria-hidden
        />
      );
    }

    const cssVars = {
      '--caption-scale': String(scale),
    } as CSSProperties;

    return (
      <div
        ref={ref}
        className={styles.overlayRoot}
        data-testid={CAPTION_OVERLAY_TESTID}
        data-block-count={blocks.length}
        style={cssVars}
      >
        {blocks.map((block) => {
          const fxView = resolveFxStyle(FX_VIEWS, block.styleId);
          const fxLiteral = fxView?.fxClassName ?? '';
          const fxHashed = fxView
            ? (styles[fxView.fxClassName as keyof typeof styles] ?? '')
            : '';
          const className = [styles.overlay, fxLiteral, fxHashed]
            .filter(Boolean)
            .join(' ');
          const selected =
            selection?.kind === 'caption' && selection.id === block.id;
          return (
            <div
              key={block.id}
              className={className}
              data-block-id={block.id}
              data-block-kind="caption"
              data-selected={selected ? 'true' : 'false'}
              style={fxView ? { color: fxView.color } : undefined}
            >
              {block.text}
            </div>
          );
        })}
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
