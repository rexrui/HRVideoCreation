/**
 * DEV3-02 花字字幕叠加层（FR-06 / FR-11-3；Q1-03 v2.7；M1.5-A1 多块；M1.5-B1 画布拖动）。
 *
 * M1.5-B1（PRD §B3.1–B3.3；TC-M15-026～028 / TC-AUD-013 v2）：
 * - 渲染播放头命中的**全部非空字幕块**（z 序=数组序）；空文本块不出 DOM；
 * - 仅「选中且播放头命中」的块挂 data-draggable="true" 与 .overlayDraggable
 *   （pointer-events:auto）；未选中块保持 pointer-events:none 穿透到舞台播放/暂停；
 * - 首次点未选中文字：画框 capture click 几何命中 → 仅选中+聚焦并拦截舞台 click
 *   （不移动、不播放）；再次按下才进入拖拽；
 * - posX/posY=块中心归一化锚点；拖拽中只写本地视觉态（data-pos-* 同步），
 *   松手经 useCaptionPositionCommit 提交一条 moveCaptionPosition
 *   （coalesce `capos:${gestureId}`）；Esc 回原位；双击重置 (0.5,0.78)；
 *   聚焦块方向键 1px / Shift 10px，每键一条命令；
 * - 组件本身零 kernel.dispatch（命令收口在 useCaptionPositionCommit）、零 <video> 直连。
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type {
  CSSProperties,
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  Ref,
} from 'react';
import {
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  FX_STYLES,
} from '@hrvs/constants';
import { activeCaptionBlocks } from '@hrvs/core';
import type { BlockId, CaptionBlock, KernelInstance } from '@hrvs/core';

import {
  useBlockSelection,
  useBlockSelectionStore,
} from '../timeline/BlockSelectionContext';
import {
  dragCaptionPosition,
  formatPos,
  hitTestCaptionRects,
  measuredHalfSize,
  nudgeCaptionPosition,
} from './captionGeometry';
import type {
  AxisRect,
  CaptionHalfSize,
  CaptionNudgeDirection,
  FrameRect,
  NormalizedPoint,
} from './captionGeometry';
import { useCaptionPositionCommit } from './useCaptionPositionCommit';
import styles from './Overlay.module.css';

/** Q1-03 PLY-07 容器/块 testid（M1.5-B1 v2：每块各挂一个，允许多实例）。 */
export const CAPTION_OVERLAY_TESTID = 'studio-caption-overlay';
/** 吸附参考线 testid（PRD §B3.3）。 */
export const CAPTION_GUIDE_TESTID = 'studio-caption-guide';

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

/** 一次拖拽手势的本地视觉态（不落文档；松手才提交）。 */
interface CaptionDragState {
  readonly blockId: BlockId;
  readonly pointerId: number;
  readonly gestureId: string;
  /** 手势起点的文档坐标（Esc/undo 口径的原位）。 */
  readonly base: NormalizedPoint;
  /** 指针起点客户端坐标。 */
  readonly originClient: { readonly x: number; readonly y: number };
  /** 当前视觉中心（已钳制/吸附、三位小数）。 */
  readonly pos: NormalizedPoint;
  readonly guideX: number | null;
  readonly guideY: number | null;
  readonly half: CaptionHalfSize;
  readonly frame: FrameRect;
}

const ARROW_DIRECTIONS: Record<string, CaptionNudgeDirection> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/** 花字叠加层（forwardRef：无命中块时容器隐藏但 ref 不断，ResizeObserver 保活）。 */
export const CaptionOverlay = forwardRef<HTMLDivElement, CaptionOverlayProps>(
  function CaptionOverlay(
    { kernel, frameScale: frameScaleProp }: CaptionOverlayProps,
    forwardedRef: Ref<HTMLDivElement>,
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
    const selectionStore = useBlockSelectionStore();
    const commitPosition = useCaptionPositionCommit(kernel);

    const rootRef = useRef<HTMLDivElement | null>(null);
    const gestureSeq = useRef(0);
    const [frameRect, setFrameRect] = useState<FrameRect | null>(null);
    const [measuredScale, setMeasuredScale] = useState(1);
    const [drag, setDrag] = useState<CaptionDragState | null>(null);

    const hidden = blocks.length === 0;

    const setRootRef = useCallback(
      (node: HTMLDivElement | null): void => {
        rootRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef !== null) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    // 画框几何 + 缩放：ResizeObserver 覆盖窗口/全屏/比例档变化（TC-PLY-004）。
    useLayoutEffect(() => {
      const root = rootRef.current;
      const frame = root?.parentElement;
      if (!frame) return undefined;
      const measure = (): void => {
        const rect = frame.getBoundingClientRect();
        setFrameRect({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        });
        setMeasuredScale(computeFrameScale(frame.clientWidth));
      };
      measure();
      let observer: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        observer.observe(frame);
      }
      window.addEventListener('resize', measure);
      document.addEventListener('fullscreenchange', measure);
      return () => {
        observer?.disconnect();
        window.removeEventListener('resize', measure);
        document.removeEventListener('fullscreenchange', measure);
      };
    }, [hidden]);

    // 首次点未选中文字：画框 capture click 几何命中 → 仅选中（拦截舞台播放）。
    // 未选中块自身 pointer-events:none，事件目标是其下方 video/stage，故必须在
    // 共同祖先 .edframe 的捕获阶段收口（PRD §B3.1；TC-M15-028）。
    useLayoutEffect(() => {
      const root = rootRef.current;
      const frame = root?.parentElement;
      if (!frame) return undefined;
      const onCaptureClick = (event: MouseEvent): void => {
        if (event.button !== 0) return;
        if (root === null) return;
        const nodes = Array.from(
          root.querySelectorAll<HTMLElement>('[data-block-id]'),
        );
        if (nodes.length === 0) return;
        const rects: AxisRect[] = nodes.map((node) => {
          const rect = node.getBoundingClientRect();
          return {
            id: node.dataset.blockId ?? '',
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
          };
        });
        const hitId = hitTestCaptionRects(rects, event.clientX, event.clientY);
        if (hitId === null) return;
        const current = selectionStore.getSelection();
        // 已选中块的点击交给块自身（stopPropagation 防舞台播放），不在这里重复处理。
        if (
          current !== null &&
          current.kind === 'caption' &&
          current.id === hitId
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        selectionStore.select({ kind: 'caption', id: hitId as BlockId });
        // 选中后块才进入 tab 序；节点本身已存在（tabIndex=-1 也可程序化聚焦）。
        const node = root.querySelector<HTMLElement>(
          `[data-block-id="${hitId}"]`,
        );
        node?.focus({ preventScroll: true });
      };
      frame.addEventListener('click', onCaptureClick, true);
      return () => frame.removeEventListener('click', onCaptureClick, true);
    }, [hidden, selectionStore]);

    // Esc 取消拖拽：丢弃本地视觉态，pointerup 时 drag 已 null → 不提交。
    const dragging = drag !== null;
    useEffect(() => {
      if (!dragging) return undefined;
      const onKeyDown = (event: globalThis.KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setDrag(null);
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [dragging]);

    const nextGestureId = useCallback((prefix: string): string => {
      gestureSeq.current += 1;
      return `${prefix}-${Date.now().toString(36)}-${gestureSeq.current}`;
    }, []);

    const handlePointerDown = useCallback(
      (
        event: ReactPointerEvent<HTMLDivElement>,
        block: CaptionBlock,
        draggable: boolean,
      ): void => {
        if (!draggable || event.button !== 0) return;
        const node = event.currentTarget;
        const frameEl = rootRef.current?.parentElement ?? null;
        const frameDomRect = frameEl?.getBoundingClientRect();
        if (
          frameDomRect === undefined ||
          frameDomRect === null ||
          frameDomRect.width <= 0 ||
          frameDomRect.height <= 0
        ) {
          return;
        }
        // 聚焦以承接随后的方向键微调（pointerdown 默认聚焦被 CSS user-select 保留）。
        node.focus({ preventScroll: true });
        try {
          node.setPointerCapture(event.pointerId);
        } catch {
          // 某些测试环境无活动指针：move/up 仍可经 React 节点派发。
        }
        const frame: FrameRect = {
          left: frameDomRect.left,
          top: frameDomRect.top,
          width: frameDomRect.width,
          height: frameDomRect.height,
        };
        const half = measuredHalfSize(node, frame);
        const base = { posX: block.posX, posY: block.posY };
        setDrag({
          blockId: block.id,
          pointerId: event.pointerId,
          gestureId: nextGestureId(`cap-${block.id}`),
          base,
          originClient: { x: event.clientX, y: event.clientY },
          pos: { ...base },
          guideX: null,
          guideY: null,
          half,
          frame,
        });
      },
      [nextGestureId],
    );

    const handlePointerMove = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>, block: CaptionBlock): void => {
        setDrag((current) => {
          if (
            current === null ||
            current.blockId !== block.id ||
            current.pointerId !== event.pointerId
          ) {
            return current;
          }
          const result = dragCaptionPosition(
            current.base,
            current.originClient,
            event.clientX,
            event.clientY,
            current.half,
            current.frame,
          );
          return {
            ...current,
            pos: { posX: result.posX, posY: result.posY },
            guideX: result.guideX,
            guideY: result.guideY,
          };
        });
      },
      [],
    );

    const handlePointerUp = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>, block: CaptionBlock): void => {
        if (
          drag === null ||
          drag.blockId !== block.id ||
          drag.pointerId !== event.pointerId
        ) {
          return;
        }
        const finalPos = drag.pos;
        const baseRounded = {
          posX: Math.round(drag.base.posX * 1000) / 1000,
          posY: Math.round(drag.base.posY * 1000) / 1000,
        };
        if (
          finalPos.posX !== baseRounded.posX ||
          finalPos.posY !== baseRounded.posY
        ) {
          commitPosition({
            blockId: block.id,
            prev: { ...drag.base },
            next: { ...finalPos },
            gestureId: drag.gestureId,
          });
        }
        setDrag(null);
      },
      [commitPosition, drag],
    );

    // pointercancel（浏览器手势接管等）= 与 Esc 同口径：丢弃视觉态，不提交。
    const handlePointerCancel = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>, block: CaptionBlock): void => {
        setDrag((current) =>
          current !== null &&
          current.blockId === block.id &&
          current.pointerId === event.pointerId
            ? null
            : current,
        );
      },
      [],
    );

    const handleDoubleClick = useCallback(
      (
        event: ReactMouseEvent<HTMLDivElement>,
        block: CaptionBlock,
        draggable: boolean,
      ): void => {
        if (!draggable) return;
        event.stopPropagation();
        const next = {
          posX: CAPTION_DEFAULT_POS_X,
          posY: CAPTION_DEFAULT_POS_Y,
        };
        if (block.posX === next.posX && block.posY === next.posY) return;
        commitPosition({
          blockId: block.id,
          prev: { posX: block.posX, posY: block.posY },
          next,
          gestureId: nextGestureId(`dbl-${block.id}`),
        });
      },
      [commitPosition, nextGestureId],
    );

    const handleKeyDown = useCallback(
      (
        event: ReactKeyboardEvent<HTMLDivElement>,
        block: CaptionBlock,
        draggable: boolean,
      ): void => {
        if (!draggable) return;
        const direction = ARROW_DIRECTIONS[event.key];
        if (direction === undefined) return;
        // 阻断 B7 全局方向键播放头步进（焦点在可拖花字块上时让位给块微调）。
        event.preventDefault();
        event.stopPropagation();
        const frameEl = rootRef.current?.parentElement ?? null;
        const rect = frameRect ?? frameEl?.getBoundingClientRect();
        if (
          rect === undefined ||
          rect === null ||
          rect.width <= 0 ||
          rect.height <= 0
        ) {
          return;
        }
        const frame: FrameRect = {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        };
        const half = measuredHalfSize(event.currentTarget, frame);
        const next = nudgeCaptionPosition(
          { posX: block.posX, posY: block.posY },
          direction,
          event.shiftKey,
          frame,
          half,
        );
        if (next === null) return;
        commitPosition({
          blockId: block.id,
          prev: { posX: block.posX, posY: block.posY },
          next,
          gestureId: nextGestureId(`key-${block.id}`),
        });
      },
      [commitPosition, frameRect, nextGestureId],
    );

    // FR-11-3：无任何非空命中块 → 隐藏占位（TC-AUD-011 count=0 口径）。
    if (hidden) {
      return (
        <div
          ref={setRootRef}
          className={styles.overlayRootHidden}
          style={{ display: 'none' }}
          aria-hidden
        />
      );
    }

    const cssVars = {
      '--caption-scale': String(frameScaleProp ?? measuredScale),
    } as CSSProperties;

    return (
      <div
        ref={setRootRef}
        className={styles.overlayRoot}
        data-block-count={blocks.length}
        style={cssVars}
      >
        {drag?.guideX !== null && drag?.guideX !== undefined ? (
          <div
            data-testid={CAPTION_GUIDE_TESTID}
            data-axis="x"
            data-ratio={String(drag.guideX)}
            className={`${styles.guide} ${styles.guideVertical}`}
            style={{ left: `${drag.guideX * 100}%` }}
          />
        ) : null}
        {drag?.guideY !== null && drag?.guideY !== undefined ? (
          <div
            data-testid={CAPTION_GUIDE_TESTID}
            data-axis="y"
            data-ratio={String(drag.guideY)}
            className={`${styles.guide} ${styles.guideHorizontal}`}
            style={{ top: `${drag.guideY * 100}%` }}
          />
        ) : null}
        {blocks.map((block) => {
          const fxView = resolveFxStyle(FX_VIEWS, block.styleId);
          const fxLiteral = fxView?.fxClassName ?? '';
          const fxHashed = fxView
            ? (styles[fxView.fxClassName as keyof typeof styles] ?? '')
            : '';
          const selected =
            selection?.kind === 'caption' && selection.id === block.id;
          // B3.1：blocks 全部播放头命中，故选中即「选中且命中」可拖。
          const draggable = selected;
          const isDragging = drag?.blockId === block.id;
          const visual: NormalizedPoint = isDragging
            ? drag.pos
            : { posX: block.posX, posY: block.posY };
          const className = [
            styles.overlay,
            fxLiteral,
            fxHashed,
            draggable ? styles.overlayDraggable : '',
            isDragging ? styles.overlayDragging : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={block.id}
              className={className}
              data-testid={CAPTION_OVERLAY_TESTID}
              data-block-id={block.id}
              data-block-kind="caption"
              data-selected={selected ? 'true' : 'false'}
              data-draggable={draggable ? 'true' : 'false'}
              data-pos-x={formatPos(visual.posX)}
              data-pos-y={formatPos(visual.posY)}
              tabIndex={draggable ? 0 : -1}
              style={{
                left: `${visual.posX * 100}%`,
                top: `${visual.posY * 100}%`,
                ...(fxView ? { color: fxView.color } : {}),
              }}
              onPointerDown={(event) =>
                handlePointerDown(event, block, draggable)
              }
              onPointerMove={(event) => handlePointerMove(event, block)}
              onPointerUp={(event) => handlePointerUp(event, block)}
              onPointerCancel={(event) => handlePointerCancel(event, block)}
              onClick={(event) => {
                // 可拖块自身的点击（含拖拽后补发的 click）不冒泡到舞台=不切换播放。
                if (draggable) event.stopPropagation();
              }}
              onDoubleClick={(event) =>
                handleDoubleClick(event, block, draggable)
              }
              onKeyDown={(event) => handleKeyDown(event, block, draggable)}
            >
              {block.text}
            </div>
          );
        })}
      </div>
    );
  },
);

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
