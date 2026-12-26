/**
 * 片段层（DEV2-01 渲染 + DEV2-02 排序交互；Q1-03 TL-09/TL-10；ADR-0004 §2.4/§2.5；
 * R-P1-008/ADR-0005）。
 *
 * 挂载集合来自 core selectVisibleClips（相交片段 + 两侧 overscan 2 个），
 * 视口外片段不创建 DOM；位置/宽度全部取选择器投影（offsetMs/durationMs ×
 * pxPerMs），组件不私算坐标。稳定 key = clip.id（Q1-03 §1.5，禁止下标）。
 *
 * 拖拽排序红线（R-P1-008）：
 * - PointerSensor 6px 激活阈值（轻点仍走 onClick 选中）+ KeyboardSensor；
 * - 拖拽期只写本层 React 视觉态（activeId/overIndex）与 dnd-kit transform，
 *   **不改 doc、不派发命令**，被拖节点因 key 稳定不重建（E2E 句柄相等取证）；
 * - 仅 onDragEnd 且 from!==to 时调用一次 onReorder（工厂 no-op 返回 ok:false，
 *   不入 undo 栈）；Esc/松手在自身 → 零命令；
 * - 拖拽开始时冻结虚拟化视窗，拖拽中边缘自动滚动也不卸载被拖/可见节点。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { memo } from 'react';
import type {
  CSSProperties,
  JSX,
  MouseEvent,
  PointerEvent as ReactPointerEvent,
  Ref,
} from 'react';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type {
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { offsetMs, pxPerMs, selectVisibleClips } from '@hrvs/core';
import type {
  Clip,
  ClipId,
  MediaId,
  MediaRef,
  ProbeState,
  Project,
  Trim,
} from '@hrvs/core';

import { cx } from '../../lib/cx';
import {
  projectTrimmedDoc,
  resolveTrimEdge,
  resolveTrimEdgePreview,
} from './clipTrimPreview';
import { TIMELINE_DND_ACTIVATION_DISTANCE_PX } from './dndModel';
import { formatClipDuration } from './timeFormat';
import styles from './Timeline.module.css';

/** 片段左右缘 8px 热区（PRD §B2.4；与块缘同宽）。 */
export const CLIP_EDGE_HIT_ZONE_PX = 8;

/**
 * TL-11 冻结提示文案（Q1-03 §2.4；契约 §11.6-3）。Q1-03 v1.1 增补的
 * studio-clip-missing 黄标锚点与 v1.0 studio-clip-missing-hint 共用本文案，
 * 最终文案/命名以 QA1 v1.1 会签稿为准（P1-missing 先按建议实现）。
 */
export const CLIP_MISSING_HINT_TEXT = '素材未完成本地保存，请重新导入';

/** TL-10：AI 片段显示 aiPrompt trim 后名称，空串回退「AI生成示例」。 */
export function clipDisplayName(clip: Clip): string {
  if (clip.kind === 'ai-placeholder') {
    const promptName = clip.aiPrompt?.trim();
    return promptName !== undefined && promptName !== ''
      ? promptName
      : 'AI生成示例';
  }
  return clip.name;
}

/** useSortable 返回的绑定面（属性/监听/ref/位移），由 SortableClipBlock 构造。 */
export interface ClipSortableBinding {
  readonly setNodeRef: (node: HTMLButtonElement | null) => void;
  readonly attributes: ReturnType<typeof useSortable>['attributes'];
  readonly listeners: ReturnType<typeof useSortable>['listeners'];
  readonly transform: ReturnType<typeof useSortable>['transform'];
  readonly transition: string | undefined;
  readonly dragging: boolean;
}

/** M1.5-A1 边缘修剪手势绑定（8px 热区；AI 占位片段热区 not-allowed 不可拖）。 */
export interface ClipTrimBinding {
  /** 当前片段是否处于修剪手势（视觉态）。 */
  readonly active: boolean;
  readonly gestureEdge: 'start' | 'end' | null;
  onEdgePointerDown(
    edge: 'start' | 'end',
    event: ReactPointerEvent<HTMLElement>,
  ): void;
  onEdgePointerMove(event: ReactPointerEvent<HTMLElement>): void;
  onEdgePointerUp(event: ReactPointerEvent<HTMLElement>): void;
  /**
   * 指针被浏览器手势接管（触摸板/触屏 pointercancel）：仅清视觉态，
   * **零命令**——cancel 不能按松手路径提交 trimClip（G1 重要项）。
   */
  onEdgePointerCancel(): void;
}

export interface ClipBlockProps {
  readonly clip: Clip;
  readonly offsetMs: number;
  readonly durationMs: number;
  readonly zoom: number;
  readonly selected: boolean;
  readonly probeState?: ProbeState | undefined;
  /**
   * TL-11/P1-missing：clip.mediaId 命中启动恢复 missingMediaIds（§11.6/§11.8
   * reconcile 产出）→ 黄标缺失态。与 trimAdjustedByProbe 的 adjusted 态正交：
   * 后者只经 data-trim-adjusted + Inspector 提示承载，不使用黄色缺失样式。
   */
  readonly missing?: boolean | undefined;
  readonly onSelect?: ((clipId: ClipId) => void) | undefined;
  /** DEV2-02：dnd-kit 排序绑定；缺省 = 纯展示（独立单测/非排序宿主）。 */
  readonly sortable?: ClipSortableBinding | undefined;
  /** M1.5-A1：边缘修剪绑定；缺省（独立单测）不渲染热区。 */
  readonly trim?: ClipTrimBinding | undefined;
  /**
   * B7-6 双击片段：选中 + seek 到全局起点 + 播放。
   * 参数为片段 id 与全局起点毫秒（本块 offsetMs）。
   */
  readonly onActivate?:
    ((clipId: ClipId, globalStartMs: number) => void) | undefined;
  /** M1.5-A2 B6.2：该片段存在 linked 分离音频块 → 显示「原音已分离」角标。 */
  readonly detached?: boolean | undefined;
}

/**
 * 单片段块。memo：探测回写/播放头高频更新只影响对应片段或播放头层，
 * 父层同值 props 时跳过本块 reconcile（ADR-0004 §2.4/§2.5 细粒度渲染）。
 */
export const ClipBlock = memo(function ClipBlock({
  clip,
  offsetMs,
  durationMs,
  zoom,
  selected,
  probeState,
  missing = false,
  onSelect,
  sortable,
  trim,
  onActivate,
  detached = false,
}: ClipBlockProps): JSX.Element {
  const scale = pxPerMs(zoom);
  // FR-08-4：宽度 = 时长 × pxPerMs，最小 2px。
  const widthPx = Math.max(2, durationMs * scale);
  const dndTransform =
    sortable?.transform === null || sortable?.transform === undefined
      ? ''
      : ` translate3d(${sortable.transform.x}px, ${sortable.transform.y}px, 0)` +
        ` scale(${sortable.transform.scaleX}, ${sortable.transform.scaleY})`;
  const blockStyle = {
    left: `${offsetMs * scale}px`,
    width: `${widthPx}px`,
    // 基线 CSS 用 translateY(-50%) 垂直居中；dnd-kit 位移必须在其后合成，
    // 否则内联 transform 覆盖类变换导致拖拽时纵向跳位。
    transform: `translateY(-50%)${dndTransform}`,
    ...(sortable?.transition !== undefined
      ? { transition: sortable.transition }
      : {}),
  } as CSSProperties;

  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    onSelect?.(clip.id);
  };

  // B7-6：双击片段=选中+定位起点+播放（两次 click 已完成选中，这里再显式保证）。
  const handleDoubleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (onActivate === undefined) return;
    event.stopPropagation();
    onActivate(clip.id, offsetMs);
  };

  return (
    <button
      ref={sortable?.setNodeRef as Ref<HTMLButtonElement> | undefined}
      type="button"
      data-testid="studio-clip"
      data-clip-id={clip.id}
      {...(clip.mediaId !== null ? { 'data-media-id': clip.mediaId } : {})}
      data-selected={selected ? 'true' : 'false'}
      data-kind={clip.kind}
      data-dnd-state={sortable?.dragging ? 'dragging' : 'idle'}
      data-trim-gesture={trim?.active ? (trim.gestureEdge ?? 'active') : 'idle'}
      data-start-ms={clip.trim.sourceStartMs}
      data-end-ms={clip.trim.sourceEndMs}
      data-trim-state={clip.trimState}
      data-trim-adjusted={clip.trimAdjustedByProbe ? 'true' : 'false'}
      data-asset-state={missing ? 'missing' : 'present'}
      {...(probeState !== undefined ? { 'data-probe-state': probeState } : {})}
      {...(sortable?.attributes ?? {})}
      {...(sortable?.listeners ?? {})}
      aria-pressed={selected}
      className={cx(
        styles.clip,
        selected && styles.clipSelected,
        clip.kind === 'ai-placeholder' && styles.clipAi,
        missing && styles.clipMissing,
        sortable?.dragging && styles.clipDragging,
      )}
      style={blockStyle}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      {/* M1.5-A1 左右缘 8px 修剪热区：pointerdown 阻止冒泡到 dnd-kit 排序；
          AI 占位片段渲染 not-allowed 不可拖热区。 */}
      {trim !== undefined ? (
        clip.kind === 'ai-placeholder' ? (
          <>
            <span
              className={cx(
                styles.clipEdge,
                styles.clipEdgeStart,
                styles.clipEdgeDisabled,
              )}
              data-testid="studio-clip-edge"
              data-edge="start"
              aria-hidden="true"
            />
            <span
              className={cx(
                styles.clipEdge,
                styles.clipEdgeEnd,
                styles.clipEdgeDisabled,
              )}
              data-testid="studio-clip-edge"
              data-edge="end"
              aria-hidden="true"
            />
          </>
        ) : (
          <>
            <span
              className={cx(styles.clipEdge, styles.clipEdgeStart)}
              data-testid="studio-clip-edge"
              data-edge="start"
              onPointerDown={(event) => trim.onEdgePointerDown('start', event)}
              onPointerMove={trim.onEdgePointerMove}
              onPointerUp={trim.onEdgePointerUp}
              onPointerCancel={trim.onEdgePointerCancel}
              onClick={(event) => event.stopPropagation()}
            />
            <span
              className={cx(styles.clipEdge, styles.clipEdgeEnd)}
              data-testid="studio-clip-edge"
              data-edge="end"
              onPointerDown={(event) => trim.onEdgePointerDown('end', event)}
              onPointerMove={trim.onEdgePointerMove}
              onPointerUp={trim.onEdgePointerUp}
              onPointerCancel={trim.onEdgePointerCancel}
              onClick={(event) => event.stopPropagation()}
            />
          </>
        )
      ) : null}
      <span className={styles.clipName} data-testid="studio-clip-name">
        {clipDisplayName(clip)}
      </span>
      <span className={styles.clipDuration} data-testid="studio-clip-duration">
        {formatClipDuration(durationMs)}
      </span>
      {detached ? (
        <span
          className={styles.clipDetachedBadge}
          data-testid="studio-clip-detached-badge"
          title="原音已分离到音频轨"
        >
          原音已分离
        </span>
      ) : null}
      {missing ? (
        <span
          className={styles.clipMissingFlag}
          data-testid="studio-clip-missing"
          title={CLIP_MISSING_HINT_TEXT}
        >
          <span className={styles.clipMissingDot} aria-hidden="true">
            !
          </span>
          {/* Q1-03 v1.0 TL-11 锚点；v1.1 主锚点为外层 studio-clip-missing。 */}
          <span
            className={styles.clipMissingHint}
            data-testid="studio-clip-missing-hint"
          >
            {CLIP_MISSING_HINT_TEXT}
          </span>
        </span>
      ) : null}
    </button>
  );
});

interface SortableClipBlockProps {
  readonly clip: Clip;
  readonly offsetMs: number;
  readonly durationMs: number;
  readonly zoom: number;
  readonly selected: boolean;
  readonly probeState?: ProbeState | undefined;
  readonly missing?: boolean | undefined;
  readonly onSelect?: ((clipId: ClipId) => void) | undefined;
  readonly trim?: ClipTrimBinding | undefined;
  readonly onActivate?:
    ((clipId: ClipId, globalStartMs: number) => void) | undefined;
  /** M1.5-A2：存在 linked 分离音频块（透传 ClipBlock 角标）。 */
  readonly detached?: boolean | undefined;
}

/** 排序容器内的片段块：把 useSortable 绑定注入纯展示 ClipBlock。 */
function SortableClipBlock(props: SortableClipBlockProps): JSX.Element {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.clip.id });

  return (
    <ClipBlock
      {...props}
      sortable={{
        setNodeRef,
        attributes,
        listeners,
        transform,
        transition,
        dragging: isDragging,
      }}
    />
  );
}

/** 边缘修剪手势状态（纯视觉；松手才派一条 trimClip）。 */
interface TrimGesture {
  readonly clipId: ClipId;
  readonly edge: 'start' | 'end';
  readonly pointerId: number;
  readonly startX: number;
  readonly origin: Trim;
  readonly asset: MediaRef | null;
  preview: Trim;
}

export interface ClipLayerProps {
  readonly doc: Project;
  readonly zoom: number;
  readonly scrollLeftMs: number;
  readonly viewportWidthMs: number;
  readonly selectedClipId: ClipId | null;
  readonly probeStateByClip?: ReadonlyMap<ClipId, ProbeState> | undefined;
  /** TL-11：启动恢复缺失的 mediaId 集合（来自 restore.missingMediaIds）。 */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
  readonly onSelectClip?: ((clipId: ClipId) => void) | undefined;
  /**
   * 落点提交：仅在一次真实拖拽结束且目标下标变化时调用一次。
   * 工厂对 from===to/越界返回 ok:false，调用方不得预派命令。
   */
  readonly onReorder?: ((clipId: ClipId, toIndex: number) => void) | undefined;
  /** B7-6 双击片段：选中 + seek 全局起点 + 播放。 */
  readonly onActivateClip?:
    ((clipId: ClipId, globalStartMs: number) => void) | undefined;
  /** 修剪手势期读取片段资产描述符（ready 上界/占位 5000ms）。 */
  readonly getClipAsset?: ((clipId: ClipId) => MediaRef | null) | undefined;
  /** M1.5-A1：松手提交一次 trimClip（整数毫秒；调用方工厂最终裁决）。 */
  readonly onTrimClip?:
    | ((
        clipId: ClipId,
        nextSourceStartMs: number,
        nextSourceEndMs: number,
      ) => void)
    | undefined;
}

export function ClipLayer({
  doc,
  zoom,
  scrollLeftMs,
  viewportWidthMs,
  selectedClipId,
  probeStateByClip,
  missingMediaIds,
  onSelectClip,
  onReorder,
  getClipAsset,
  onTrimClip,
  onActivateClip,
}: ClipLayerProps): JSX.Element {
  // 拖拽进行中的纯视觉态（不进 doc/undo；R-P1-008）。
  const [activeId, setActiveId] = useState<ClipId | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  // 拖拽起点冻结的视窗入参：拖拽中不重算虚拟化集合，保证被拖节点不卸载。
  const frozenWindowRef = useRef<{
    scrollLeftMs: number;
    viewportWidthMs: number;
  } | null>(null);
  // 边缘修剪手势（纯视觉；松手一条 trimClip；Esc 零命令）。
  const [trimGesture, setTrimGesture] = useState<TrimGesture | null>(null);

  // Esc 取消修剪手势（文档从未改变）。
  useEffect(() => {
    if (trimGesture === null) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setTrimGesture(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [trimGesture]);

  const sensors = useSensors(
    // ADR-0005/R-P1-008：6px 激活阈值，点击不误触发排序。
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: TIMELINE_DND_ACTIVATION_DISTANCE_PX,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const scale = pxPerMs(zoom);
  // M1.5-A2 B6.2：linked 分离块 → 片段「原音已分离」角标（随 doc 引用重算）。
  const detachedClipIds = useMemo(
    () =>
      new Set(
        doc.audioBlocks
          .map((block) => block.linkedClipId)
          .filter((id): id is ClipId => id !== null),
      ),
    [doc],
  );
  const handleTrimPointerDown = (
    edge: 'start' | 'end',
    event: ReactPointerEvent<HTMLElement>,
  ): void => {
    if (onTrimClip === undefined || event.button !== 0) return;
    const clipId = (
      event.currentTarget.closest(
        '[data-testid="studio-clip"]',
      ) as HTMLElement | null
    )?.dataset?.clipId as ClipId | undefined;
    if (clipId === undefined) return;
    const clip = doc.clips.find((item) => item.id === clipId);
    if (clip === undefined || clip.kind === 'ai-placeholder') return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setTrimGesture({
      clipId,
      edge,
      pointerId: event.pointerId,
      startX: event.clientX,
      origin: clip.trim,
      asset: getClipAsset?.(clipId) ?? null,
      preview: clip.trim,
    });
  };

  const handleTrimPointerMove = (
    event: ReactPointerEvent<HTMLElement>,
  ): void => {
    const gesture = trimGesture;
    if (gesture === null || event.pointerId !== gesture.pointerId) return;
    const clip = doc.clips.find((item) => item.id === gesture.clipId);
    if (clip === undefined) return;
    const deltaMs = (event.clientX - gesture.startX) / scale;
    gesture.preview = resolveTrimEdgePreview(
      clip,
      gesture.edge,
      deltaMs,
      gesture.asset,
    );
    setTrimGesture({ ...gesture });
  };

  const handleTrimPointerUp = (event: ReactPointerEvent<HTMLElement>): void => {
    const gesture = trimGesture;
    if (gesture === null || event.pointerId !== gesture.pointerId) return;
    const clip = doc.clips.find((item) => item.id === gesture.clipId);
    setTrimGesture(null);
    if (clip === undefined || onTrimClip === undefined) return;
    const deltaMs = (event.clientX - gesture.startX) / scale;
    // 提交钳 ≥200ms（边缘手势 UX 值；内核 1ms 红线/Inspector 100ms 栅格不变）。
    const committed = resolveTrimEdge(
      clip,
      gesture.edge,
      deltaMs,
      gesture.asset,
    );
    if (
      committed.sourceStartMs !== gesture.origin.sourceStartMs ||
      committed.sourceEndMs !== gesture.origin.sourceEndMs
    ) {
      onTrimClip(
        gesture.clipId,
        committed.sourceStartMs,
        committed.sourceEndMs,
      );
    }
  };

  // 修剪手势中的预览文档（trim 投影 + ripple 偏移，视窗化按预览表计算）。
  const renderDoc =
    trimGesture !== null
      ? projectTrimmedDoc(doc, trimGesture.clipId, trimGesture.preview)
      : doc;

  const frozen = frozenWindowRef.current;
  const visibleClips = selectVisibleClips(
    renderDoc,
    frozen?.scrollLeftMs ?? scrollLeftMs,
    frozen?.viewportWidthMs ?? viewportWidthMs,
  );
  const visibleIds = visibleClips
    .map((visible) => renderDoc.clips[visible.index]?.id)
    .filter((id): id is ClipId => id !== undefined);

  const trimBinding: ClipTrimBinding | undefined =
    onTrimClip === undefined
      ? undefined
      : {
          active: trimGesture !== null,
          gestureEdge: trimGesture?.edge ?? null,
          onEdgePointerDown: handleTrimPointerDown,
          onEdgePointerMove: handleTrimPointerMove,
          onEdgePointerUp: handleTrimPointerUp,
          onEdgePointerCancel: () => setTrimGesture(null),
        };

  const resetDrag = (): void => {
    frozenWindowRef.current = null;
    setActiveId(null);
    setOverIndex(null);
  };

  const handleDragStart = (event: DragStartEvent): void => {
    frozenWindowRef.current = { scrollLeftMs, viewportWidthMs };
    setActiveId(event.active.id as ClipId);
    setOverIndex(null);
  };

  const handleDragOver = (event: DragOverEvent): void => {
    const overId = event.over?.id;
    if (overId === undefined) {
      return;
    }
    const nextIndex = doc.clips.findIndex((clip) => clip.id === overId);
    setOverIndex((prev) => (prev === nextIndex ? prev : nextIndex));
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const activeClipId = event.active.id as ClipId;
    const overId = event.over?.id;
    const fromIndex = doc.clips.findIndex((clip) => clip.id === activeClipId);
    const toIndex =
      overId === undefined
        ? -1
        : doc.clips.findIndex((clip) => clip.id === overId);

    // 落点才提交唯一一条 reorder；no-op（自身/无 over）零命令。
    if (
      overId !== undefined &&
      fromIndex >= 0 &&
      toIndex >= 0 &&
      fromIndex !== toIndex
    ) {
      onReorder?.(activeClipId, toIndex);
      // TC-TL-006：选中跟随被拖片段（命令 selectionAfter 同 id，这里即时反馈）。
      onSelectClip?.(activeClipId);
    }
    resetDrag();
  };

  const handleDragCancel = (): void => {
    // Esc 取消：文档从未改变（拖拽期不派命令），仅清视觉态。
    resetDrag();
  };

  // 插入指示线位置取 over 片段的模型偏移（独立节点；TSR-5 §3.1 studio-drop-indicator）。
  const indicatorClipId =
    activeId !== null && overIndex !== null
      ? (doc.clips[overIndex]?.id ?? null)
      : null;
  const indicatorOffsetMs =
    indicatorClipId !== null ? offsetMs(doc, indicatorClipId) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext
        items={visibleIds}
        strategy={horizontalListSortingStrategy}
      >
        <div className={styles.clipLayer}>
          {visibleClips.map((visible) => {
            // 修剪手势中 index 来自预览 clips（含 ripple 投影）；否则来自 doc。
            const clip = renderDoc.clips[visible.index];
            if (clip === undefined) {
              return null;
            }
            return (
              <SortableClipBlock
                key={clip.id}
                clip={clip}
                offsetMs={visible.offsetMs}
                durationMs={visible.durationMs}
                zoom={zoom}
                selected={clip.id === selectedClipId}
                probeState={probeStateByClip?.get(clip.id)}
                missing={
                  clip.mediaId !== null &&
                  missingMediaIds?.has(clip.mediaId) === true
                }
                onSelect={onSelectClip}
                onActivate={onActivateClip}
                detached={detachedClipIds.has(clip.id)}
                trim={
                  trimBinding === undefined
                    ? undefined
                    : {
                        ...trimBinding,
                        active: trimGesture?.clipId === clip.id,
                        gestureEdge:
                          trimGesture?.clipId === clip.id
                            ? trimGesture.edge
                            : null,
                      }
                }
              />
            );
          })}
          {indicatorOffsetMs !== null ? (
            <div
              className={styles.dropIndicator}
              data-testid="studio-drop-indicator"
              data-target-index={overIndex ?? -1}
              style={{
                left: `${indicatorOffsetMs * pxPerMs(zoom)}px`,
              }}
              aria-hidden="true"
            />
          ) : null}
        </div>
      </SortableContext>
    </DndContext>
  );
}
