/**
 * 块轨层（M1.5-A1；PRD §B2.5/§B2.6）：配乐/音频/字幕三类块共用一套渲染与手势。
 *
 * 纯投影组件：文档态/选中态/命令回调全部 props 注入，不直接接触内核
 * （组合根在 TimelineKernel 收口；组件测试可直接构造 Project）。
 *
 * 手势红线（与 ClipLayer 同口径）：
 * - Pointer 6px 激活阈值（ADR-0005），未过阈值的轻点走 onClick（选中+seek 起点）；
 * - 拖拽中只写本层视觉态（preview 起/止经 core 钳制/吸附函数计算），**不派命令**；
 * - 松手恰提交一条 moveBlock/resizeBlock（gestureId coalesce）；Esc 取消零命令；
 * - 左右缘 8px 热区走 resize（ew-resize；linked 音频块是投影，不渲染缘热区）；
 * - 键盘聚焦块：←/→ 移 100ms、Shift+←/→ 移 10ms，每键一条 moveBlock，
 *   stopPropagation 保证 A3 播放头快捷键在块聚焦时不触发。
 */
import { useEffect, useRef, useState } from 'react';
import type {
  JSX,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';

import { clampBlockMove, resolveBlockResize, snapBlockEdge } from '@hrvs/core';
import type {
  AudioBlock,
  BlockId,
  BlockTrackKind,
  CaptionBlock,
  MediaId,
  MusicBlock,
  Project,
} from '@hrvs/core';

import { cx } from '../../lib/cx';
import type { BlockSelection } from './blockSelection';
import type { TimelineLabelDictionary } from './labels';
import { formatBlockBubble } from './timeFormat';
import styles from './Timeline.module.css';

/** Pointer 激活阈值（ADR-0005，与 ClipLayer 排序同值）。 */
const ACTIVATION_DISTANCE_PX = 6;
/** 块键盘移动步进（PRD §B2.6）。 */
const KEYBOARD_MOVE_STEP_MS = 100;
const KEYBOARD_MOVE_FINE_STEP_MS = 10;

const CAPTION_EMPTY_PLACEHOLDER = '双击编辑字幕';

export interface BlockMoveRequest {
  readonly kind: BlockTrackKind;
  readonly blockId: BlockId;
  readonly desiredStartMs: number;
  readonly gestureId: string;
  /** linked 音频块独立移动：移动即解链（PRD §B6.3）。 */
  readonly detachLinked: boolean;
}

export interface BlockResizeRequest {
  readonly kind: BlockTrackKind;
  readonly blockId: BlockId;
  readonly edge: 'start' | 'end';
  readonly desiredEdgeMs: number;
  readonly gestureId: string;
}

export interface BlockLayerProps {
  readonly kind: BlockTrackKind;
  readonly doc: Project;
  /** pxPerMs(zoom)。 */
  readonly scale: number;
  /** 手势期间读取播放头（磁吸候选）；避免高频播放头订阅重渲块层。 */
  readonly getPlayheadMs: () => number;
  readonly selection: BlockSelection | null;
  readonly labels: TimelineLabelDictionary;
  /** audio 块摘要文件名：mediaId → 描述符名；拿不到用「分离音频」。 */
  readonly mediaName?: ((mediaId: MediaId) => string | null) | undefined;
  readonly onSelect: (selection: BlockSelection) => void;
  readonly onSeek: (globalMs: number) => void;
  readonly onMove: (request: BlockMoveRequest) => void;
  readonly onResize: (request: BlockResizeRequest) => void;
  readonly onDelete: (kind: BlockTrackKind, blockId: BlockId) => void;
  /**
   * 静音切换：audio 块切 muted；music 块无 muted 字段，BlockLayer 记录
   * 非零音量并显式给出目标音量（0 或恢复值，缺省 35）。
   */
  readonly onToggleMute: (
    kind: BlockTrackKind,
    blockId: BlockId,
    restoredVolume?: number,
  ) => void;
  /** caption 块双击（占位/文本）→ 打开字幕面板并聚焦输入。 */
  readonly onCaptionActivate?: (() => void) | undefined;
  /**
   * B7-6 配乐/音频块双击：选中 + seek 到块起点 + 播放
   * （字幕块双击沿用 onCaptionActivate 编辑语义，不播放）。
   */
  readonly onActivate?:
    ((selection: BlockSelection, globalStartMs: number) => void) | undefined;
}

type TimedBlock = MusicBlock | AudioBlock | CaptionBlock;

interface MoveGesture {
  readonly mode: 'move';
  readonly blockId: BlockId;
  readonly pointerId: number;
  readonly startX: number;
  readonly originStartMs: number;
  readonly durationMs: number;
  readonly gestureId: string;
  /** 已越过 6px 阈值：拖拽中（压制后续 click）。 */
  active: boolean;
  previewStartMs: number;
  snapMs: number | null;
}

interface ResizeGesture {
  readonly mode: 'resize';
  readonly blockId: BlockId;
  readonly edge: 'start' | 'end';
  readonly pointerId: number;
  readonly startX: number;
  readonly gestureId: string;
  active: boolean;
  previewStartMs: number;
  readonly originDurationMs: number;
  previewDurationMs: number;
  snapMs: number | null;
}

type Gesture = MoveGesture | ResizeGesture;

let gestureSequence = 0;
function nextGestureId(prefix: string): string {
  gestureSequence += 1;
  return `${prefix}-${String(gestureSequence)}`;
}

function blocksOfKind(
  doc: Project,
  kind: BlockTrackKind,
): readonly TimedBlock[] {
  if (kind === 'music') return doc.musicBlocks;
  if (kind === 'audio') return doc.audioBlocks;
  return doc.captionBlocks;
}

function musicSummary(
  block: MusicBlock,
  labels: TimelineLabelDictionary,
): string {
  return `♫ ${labels.musicLabel(block.musicId)} · ${block.volume}%`;
}

function audioSummary(
  block: AudioBlock,
  mediaName: ((mediaId: MediaId) => string | null) | undefined,
): string {
  const name = mediaName?.(block.mediaId) ?? null;
  return `🔊 ${name ?? '分离音频'} · ${block.volume}%`;
}

function isMuted(kind: BlockTrackKind, block: TimedBlock): boolean {
  if (kind === 'audio') return (block as AudioBlock).muted;
  if (kind === 'music') return (block as MusicBlock).volume === 0;
  return false;
}

export function BlockLayer({
  kind,
  doc,
  scale,
  getPlayheadMs,
  selection,
  labels,
  mediaName,
  onSelect,
  onSeek,
  onMove,
  onResize,
  onDelete,
  onToggleMute,
  onCaptionActivate,
  onActivate,
}: BlockLayerProps): JSX.Element {
  const [gesture, setGesture] = useState<Gesture | null>(null);
  // 拖拽后压制合成 click（pointer 过阈值后浏览器仍会补发 click）。
  const suppressClickRef = useRef(false);
  // music 块静音前的非零音量（纯 UI 记忆；缺省恢复 35）。
  const musicVolumeMemoryRef = useRef<Map<string, number>>(new Map());

  // Esc 取消拖拽（文档从未改变，松手也不派命令）。
  useEffect(() => {
    if (gesture === null) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') setGesture(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [gesture]);

  const blocks = blocksOfKind(doc, kind);

  const rememberMusicVolume = (block: TimedBlock): void => {
    if (kind !== 'music') return;
    const volume = (block as MusicBlock).volume;
    if (volume > 0) musicVolumeMemoryRef.current.set(block.id, volume);
  };

  const computeSnap = (
    desiredMs: number,
    blockId: BlockId,
  ): { ms: number; target: number } | null => {
    const candidates = snapBlockEdge(doc, desiredMs, scale, {
      playheadMs: getPlayheadMs(),
      selfBlockId: blockId,
    });
    if (candidates === null) return null;
    return { ms: candidates.ms, target: desiredMs + candidates.distanceMs };
  };

  const startMove = (
    event: ReactPointerEvent<HTMLElement>,
    block: TimedBlock,
  ): void => {
    if (event.button !== 0) return;
    // 删除/静音按钮的 pointerdown 冒泡到这里时不启用拖拽/捕获指针：
    // 否则 setPointerCapture 会把随后的 click 重定向到块根，按钮 onClick 丢失。
    if ((event.target as HTMLElement).closest('button') !== null) return;
    rememberMusicVolume(block);
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({
      mode: 'move',
      blockId: block.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      originStartMs: block.startMs,
      durationMs: block.durationMs,
      gestureId: nextGestureId(`blk-move-${block.id}`),
      active: false,
      previewStartMs: block.startMs,
      snapMs: null,
    });
  };

  const startResize = (
    event: ReactPointerEvent<HTMLElement>,
    block: TimedBlock,
    edge: 'start' | 'end',
  ): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({
      mode: 'resize',
      blockId: block.id,
      edge,
      pointerId: event.pointerId,
      startX: event.clientX,
      gestureId: nextGestureId(`blk-resize-${block.id}`),
      active: false,
      previewStartMs: block.startMs,
      originDurationMs: block.durationMs,
      previewDurationMs: block.durationMs,
      snapMs: null,
    });
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>): void => {
    const current = gesture;
    if (current === null || event.pointerId !== current.pointerId) return;
    const deltaPx = event.clientX - current.startX;
    if (!current.active && Math.abs(deltaPx) < ACTIVATION_DISTANCE_PX) return;

    const deltaMs = Math.round(deltaPx / scale);
    const block = blocks.find((item) => item.id === current.blockId);
    if (block === undefined) return;

    if (current.mode === 'move') {
      if (!current.active) current.active = true;
      const rawStart = current.originStartMs + deltaMs;
      // 起止两缘各试一次吸附，取距离更近者；终缘吸附时换算回起点。
      const snapStart = computeSnap(rawStart, block.id);
      const snapEnd = computeSnap(rawStart + current.durationMs, block.id);
      let snappedStart: number | null = null;
      let snapTarget: number | null = null;
      if (
        snapStart !== null &&
        (snapEnd === null ||
          Math.abs(snapStart.target - rawStart) <=
            Math.abs(snapEnd.target - (rawStart + current.durationMs)))
      ) {
        snappedStart = snapStart.ms;
        snapTarget = snapStart.ms;
      } else if (snapEnd !== null) {
        snappedStart = snapEnd.ms - current.durationMs;
        snapTarget = snapEnd.ms;
      }
      const clamped = clampBlockMove(
        doc,
        kind,
        block.id,
        snappedStart ?? rawStart,
      );
      current.previewStartMs = clamped ?? current.originStartMs;
      current.snapMs = snapTarget;
      setGesture({ ...current });
      return;
    }

    if (!current.active) current.active = true;
    const rawEdge =
      current.edge === 'end'
        ? block.startMs + block.durationMs + deltaMs
        : block.startMs + deltaMs;
    const snap = computeSnap(rawEdge, block.id);
    const desired = snap?.ms ?? rawEdge;
    const preview = resolveBlockResize(
      doc,
      kind,
      block.id,
      current.edge,
      desired,
    );
    if (preview === null) return;
    current.previewStartMs = preview.startMs;
    current.previewDurationMs = preview.durationMs;
    current.snapMs = snap?.ms ?? null;
    setGesture({ ...current });
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLElement>): void => {
    const current = gesture;
    if (current === null || event.pointerId !== current.pointerId) return;
    if (current.active) {
      suppressClickRef.current = true;
      if (current.mode === 'move') {
        const block = blocks.find((item) => item.id === current.blockId);
        if (
          block !== undefined &&
          current.previewStartMs !== current.originStartMs
        ) {
          onMove({
            kind,
            blockId: current.blockId,
            desiredStartMs: current.previewStartMs,
            gestureId: current.gestureId,
            detachLinked:
              kind === 'audio' && (block as AudioBlock).linkedClipId !== null,
          });
        }
      } else {
        const block = blocks.find((item) => item.id === current.blockId);
        if (block === undefined) {
          setGesture(null);
          return;
        }
        const movedEdge =
          current.edge === 'end'
            ? current.previewStartMs + current.previewDurationMs
            : current.previewStartMs;
        const originEdge =
          current.edge === 'end'
            ? block.startMs + block.durationMs
            : block.startMs;
        if (movedEdge !== originEdge) {
          onResize({
            kind,
            blockId: current.blockId,
            edge: current.edge,
            desiredEdgeMs: movedEdge,
            gestureId: current.gestureId,
          });
        }
      }
    }
    setGesture(null);
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    block: TimedBlock,
  ): void => {
    // 焦点在块上时四向键都归块上下文（A3 播放头方向键让位，PRD §B2.6/B7-4）：
    // 块只能水平移动，↑/↓ 不派生命令但拦截，不触发全局上一段/下一段。
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown'
    ) {
      return;
    }
    event.preventDefault();
    // 不冒泡：A3 全局播放头方向键在块聚焦时让位（PRD §B2.6）。
    event.stopPropagation();
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') return;
    const step = event.shiftKey
      ? KEYBOARD_MOVE_FINE_STEP_MS
      : KEYBOARD_MOVE_STEP_MS;
    const delta = event.key === 'ArrowRight' ? step : -step;
    const desiredStartMs = block.startMs + delta;
    // PM 裁决 N3：钳制后起点不变（边界按键）时不派发——不产生「只解链不移位」
    // 历史；clampBlockMove 是提交钳制的同源口径。
    const clampedStart = clampBlockMove(doc, kind, block.id, desiredStartMs);
    if (clampedStart === null || clampedStart === block.startMs) return;
    onMove({
      kind,
      blockId: block.id,
      desiredStartMs,
      gestureId: nextGestureId(`blk-key-${block.id}`),
      detachLinked:
        kind === 'audio' && (block as AudioBlock).linkedClipId !== null,
    });
  };

  return (
    <div className={styles.blockLayer}>
      {blocks.map((block) => {
        const isGesturing = gesture?.blockId === block.id;
        const previewStart =
          isGesturing && gesture !== null
            ? gesture.previewStartMs
            : block.startMs;
        const previewDuration =
          isGesturing && gesture !== null && gesture.mode === 'resize'
            ? gesture.previewDurationMs
            : block.durationMs;
        const selected = selection?.kind === kind && selection.id === block.id;
        const muted = isMuted(kind, block);
        const gestureMode =
          !isGesturing || gesture === null || !gesture.active
            ? 'idle'
            : gesture.mode === 'move'
              ? 'move'
              : `resize-${gesture.edge}`;

        const captionText =
          kind === 'caption' ? (block as CaptionBlock).text : '';
        const summary =
          kind === 'music'
            ? musicSummary(block as MusicBlock, labels)
            : kind === 'audio'
              ? audioSummary(block as AudioBlock, mediaName)
              : captionText.trim() === ''
                ? CAPTION_EMPTY_PLACEHOLDER
                : captionText;

        const canResizeEdges =
          kind !== 'audio' || (block as AudioBlock).linkedClipId === null;

        const kindClass =
          kind === 'music'
            ? styles.blockMusic
            : kind === 'audio'
              ? styles.blockAudio
              : styles.blockCaption;

        return (
          <div
            key={block.id}
            role="button"
            tabIndex={0}
            className={cx(
              styles.block,
              kindClass,
              selected && styles.blockSelected,
              isGesturing && gesture?.active && styles.blockDragging,
              kind === 'caption' &&
                captionText.trim() === '' &&
                styles.blockEmpty,
            )}
            data-testid="studio-block"
            data-block-id={block.id}
            data-block-kind={kind}
            data-selected={selected ? 'true' : 'false'}
            data-muted={muted ? 'true' : 'false'}
            {...(kind === 'audio'
              ? {
                  'data-linked':
                    (block as AudioBlock).linkedClipId !== null
                      ? 'true'
                      : 'false',
                }
              : {})}
            data-gesture={gestureMode}
            data-start-ms={block.startMs}
            data-end-ms={block.startMs + block.durationMs}
            {...(kind === 'music'
              ? { 'data-music-id': (block as MusicBlock).musicId }
              : {})}
            aria-label={summary}
            style={{
              left: `${previewStart * scale}px`,
              width: `${Math.max(2, previewDuration * scale)}px`,
              // B7-8：块体 grab；拖拽激活中 grabbing（内联样式优先于类，需随态切换）。
              cursor:
                isGesturing && gesture !== null && gesture.active
                  ? 'grabbing'
                  : 'grab',
            }}
            onPointerDown={(event) => startMove(event, block)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => setGesture(null)}
            onClick={(event) => {
              event.stopPropagation();
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              onSelect({ kind, id: block.id });
              // PRD §B2.6：单击块=选中+播放头 seek 到块起点（不自动播放）。
              onSeek(block.startMs);
            }}
            onKeyDown={(event) => handleKeyDown(event, block)}
            onDoubleClick={(event) => {
              // caption 块双击=编辑字幕（A1 语义优先）；其余块=选中+起点播放。
              if (kind === 'caption') {
                onCaptionActivate?.();
                return;
              }
              event.stopPropagation();
              onActivate?.({ kind, id: block.id }, block.startMs);
            }}
          >
            {canResizeEdges ? (
              <>
                <span
                  className={cx(styles.blockEdge, styles.blockEdgeStart)}
                  data-testid="studio-block-resize"
                  data-edge="start"
                  onPointerDown={(event) => startResize(event, block, 'start')}
                  onPointerMove={(event) => {
                    event.stopPropagation();
                    handlePointerMove(event);
                  }}
                  onPointerUp={(event) => {
                    event.stopPropagation();
                    handlePointerUp(event);
                  }}
                  onPointerCancel={() => setGesture(null)}
                />
                <span
                  className={cx(styles.blockEdge, styles.blockEdgeEnd)}
                  data-testid="studio-block-resize"
                  data-edge="end"
                  onPointerDown={(event) => startResize(event, block, 'end')}
                  onPointerMove={(event) => {
                    event.stopPropagation();
                    handlePointerMove(event);
                  }}
                  onPointerUp={(event) => {
                    event.stopPropagation();
                    handlePointerUp(event);
                  }}
                  onPointerCancel={() => setGesture(null)}
                />
              </>
            ) : null}

            <span
              className={styles.blockSummary}
              data-testid="studio-block-summary"
            >
              {summary}
            </span>

            <button
              type="button"
              className={styles.blockMute}
              data-testid="studio-block-mute-button"
              data-muted={muted ? 'true' : 'false'}
              tabIndex={-1}
              title={muted ? '取消静音' : '静音'}
              aria-label={muted ? '取消静音' : '静音'}
              onClick={(event) => {
                event.stopPropagation();
                rememberMusicVolume(block);
                const restored =
                  kind === 'music'
                    ? (musicVolumeMemoryRef.current.get(block.id) ?? 35)
                    : undefined;
                onToggleMute(kind, block.id, restored);
              }}
            >
              {muted ? '🔇' : kind === 'audio' ? '🔊' : '🔈'}
            </button>
            <button
              type="button"
              className={styles.blockDelete}
              data-testid="studio-block-delete-button"
              tabIndex={-1}
              title="删除块"
              aria-label="删除块"
              onClick={(event) => {
                event.stopPropagation();
                onDelete(kind, block.id);
              }}
            >
              ×
            </button>

            {kind === 'audio' && (block as AudioBlock).linkedClipId === null ? (
              <span
                className={styles.blockUnlinkedFlag}
                data-testid="studio-block-unlinked-badge"
                title="已与原视频解链：此后独立移动/修剪不再跟随片段"
                aria-label="已与原视频解链"
              >
                ↗
              </span>
            ) : null}

            {isGesturing && gesture?.active ? (
              <span
                className={styles.blockBubble}
                data-testid="studio-block-bubble"
              >
                {formatBlockBubble(
                  gesture.previewStartMs,
                  gesture.mode === 'resize'
                    ? gesture.previewDurationMs
                    : (blocks.find((b) => b.id === gesture.blockId)
                        ?.durationMs ?? 0),
                )}
              </span>
            ) : null}
          </div>
        );
      })}
      {gesture?.active && gesture.snapMs !== null ? (
        <div
          className={styles.snapIndicator}
          data-testid="studio-snap-indicator"
          style={{ left: `${gesture.snapMs * scale}px` }}
          aria-hidden="true"
        />
      ) : null}
    </div>
  );
}
