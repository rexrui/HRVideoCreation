/**
 * M1.5-A1 广告配乐面板（FR-10；PRD §B2.5「添加块」语义）。
 *
 * - ▶ 试听 16 拍自停（AudioPreviewPort）；试听增益=当前选中配乐块音量，
 *   未选块为默认 35（「试听即所得」曲目×滑杆现值）；
 * - 点行主体/行尾 ＋：当前选中配乐块=换曲（createSetMusicBlockTrack），
 *   未选块=在播放头位置 addMusicBlock（start 钳 [0,total]，duration 铺到片尾，
 *   volume=35），并选中新块；空工程 Toast「请先导入视频」不插入；
 * - 音量滑杆只编辑选中配乐块（createSetBlockVolume，手势合并 blkvol:music:），
 *   未选块 disabled + 提示；不再有选曲前暂存音量（M1 pendingVolume 已删除）。
 * 组件零 AudioContext、零 <video>；切走/卸载停止试听（TC-AUD-006）。
 */
import { useEffect, useId, useRef, useState } from 'react';
import type {
  ChangeEvent,
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';

import {
  clampPlayheadMs,
  createAddMusicBlockCommand,
  createSetBlockVolumeCommand,
  createSetMusicBlockTrackCommand,
  totalMs,
} from '@hrvs/core';
import type {
  AudioPreviewPort,
  AudioPreviewState,
  BlockId,
  KernelInstance,
  Project,
} from '@hrvs/core';
import { MIN_BLOCK_DURATION_MS } from '@hrvs/constants';
import type { MusicId } from '@hrvs/constants';

import { useToast } from '../../../components/ui';
import { useServices } from '../../../servicesContext';
import { useKernelDocument } from '../../../bootstrap/kernelBinding';
import {
  useBlockSelection,
  useBlockSelectionStore,
} from '../../timeline/BlockSelectionContext';
import { cx } from '../../../lib/cx';
import styles from './AudioPanel.module.css';

/** 冻结 Toast：无 AudioContext/端口未装配同口径降级（TC-AUD-005）。 */
export const AUDIO_UNAVAILABLE_TOAST = '当前浏览器无法播放合成音乐';
/** 空工程添加配乐块拦截（PRD §B2.5，TC-M15-025）。 */
export const EMPTY_PROJECT_TOAST = '请先导入视频';
/** 未选配乐块时滑杆下方提示。 */
export const SELECT_BLOCK_HINT = '选择配乐块后调整其音量';
/** 新配乐块默认音量（DEFAULT_VOLUME，PRD §B2.5）。 */
const NEW_BLOCK_VOLUME = 35;

/** 面板渲染所需的曲目视图（结构子集，兼容 @hrvs/constants 的 MUSIC_TRACKS 行）。 */
export interface AudioTrackView {
  /** 稳定枚举 id（生产为 MusicId：music-upbeat-commerce … music-shining-moment）。 */
  readonly id: string;
  /** 曲目中文名（面板行主文案）。 */
  readonly label: string;
  /** 情绪标签（行 title 悬浮；可选）。 */
  readonly mood?: string | undefined;
}

export interface AudioPanelProps {
  /** 真实编辑器内核（组件测试直接构造 createEditorKernel）。 */
  readonly kernel: KernelInstance;
  /** 试听端口；null=未接线：选曲/加块可用，点试听走降级 Toast。 */
  readonly audio: AudioPreviewPort | null;
  /** 15 首冻结曲目表（DEV5-04 以 MUSIC_TRACKS 注入）。 */
  readonly tracks: readonly AudioTrackView[];
  /** 是否激活 Tab；false 立即停止试听，缺省 true。 */
  readonly active?: boolean | undefined;
}

interface VolumeGesture {
  readonly id: string;
  /** 手势起点音量（合并命令始终保留该 prev，一次 undo 回起点）。 */
  readonly start: number;
}

const IDLE_PREVIEW_STATE: AudioPreviewState = { phase: 'idle' };

function useAudioPreviewState(
  audio: AudioPreviewPort | null,
): AudioPreviewState {
  const [state, setState] = useState<AudioPreviewState>(IDLE_PREVIEW_STATE);
  useEffect(() => {
    setState(IDLE_PREVIEW_STATE);
    if (audio === null) return undefined;
    return audio.onState((next) => setState(next));
  }, [audio]);
  return state;
}

/** range 值归一为 0–100 整数；非法（NaN/Infinity）返回 null 不派发。 */
function normalizeVolumeInput(valueAsNumber: number): number | null {
  if (!Number.isFinite(valueAsNumber)) return null;
  return Math.min(100, Math.max(0, Math.round(valueAsNumber)));
}

/** 当前选中的配乐块（未选/块消失为 null）。 */
function selectMusicBlock(
  doc: Project,
  selection: { kind: string; id: BlockId } | null,
) {
  if (selection === null || selection.kind !== 'music') return null;
  return doc.musicBlocks.find((block) => block.id === selection.id) ?? null;
}

export function AudioPanel({
  kernel,
  audio,
  tracks,
  active = true,
}: AudioPanelProps): JSX.Element {
  const doc = useKernelDocument(kernel);
  const blockSelectionStore = useBlockSelectionStore();
  const selection = useBlockSelection();
  const { ids } = useServices();
  const toast = useToast();
  const preview = useAudioPreviewState(audio);
  const sliderId = useId();

  const gestureRef = useRef<VolumeGesture | null>(null);
  const gestureSeq = useRef(0);

  const selectedBlock = selectMusicBlock(doc, selection);
  const volume = selectedBlock?.volume ?? NEW_BLOCK_VOLUME;

  // TC-AUD-006①：保活场景切走 Tab（active=false）立即停。
  useEffect(() => {
    if (!active) audio?.stop();
  }, [active, audio]);

  // TC-AUD-006③/切工程重挂载：卸载即停。
  useEffect(() => {
    return () => {
      audio?.stop();
    };
  }, [audio]);

  const addBlockAtPlayhead = (trackId: string): void => {
    const current = kernel.getDocument();
    const total = totalMs(current);
    // 空工程（片尾外）不插入（PRD §B2.5）。
    if (total < MIN_BLOCK_DURATION_MS) {
      toast.warning(EMPTY_PROJECT_TOAST);
      return;
    }
    const start = clampPlayheadMs(current, kernel.getSession().playheadMs);
    const startMs = Math.min(start, total - MIN_BLOCK_DURATION_MS);
    const block = {
      id: `blk_${ids.next()}` as BlockId,
      kind: 'music' as const,
      musicId: trackId as MusicId,
      startMs,
      durationMs: Math.max(MIN_BLOCK_DURATION_MS, total - startMs),
      volume: NEW_BLOCK_VOLUME,
    };
    const result = createAddMusicBlockCommand(current, block);
    if (!result.ok) {
      toast.error('当前操作无法完成');
      return;
    }
    kernel.dispatch(result.command);
    blockSelectionStore.select({ kind: 'music', id: block.id });
  };

  const handleSelectTrack = (track: AudioTrackView): void => {
    const current = kernel.getDocument();
    if (selectedBlock !== null) {
      // 选中配乐块=换曲；再点同曲 no-op（不产生空历史）。
      if (selectedBlock.musicId === track.id) return;
      const result = createSetMusicBlockTrackCommand(current, {
        blockId: selectedBlock.id,
        prev: selectedBlock.musicId,
        next: track.id as MusicId,
      });
      if (result.ok) kernel.dispatch(result.command);
      return;
    }
    addBlockAtPlayhead(track.id);
  };

  const handleRowKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    track: AudioTrackView,
  ): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleSelectTrack(track);
    }
  };

  const handlePreview = (track: AudioTrackView): void => {
    if (audio === null) {
      toast.error(AUDIO_UNAVAILABLE_TOAST);
      return;
    }
    const isPlayingThis =
      preview.phase === 'playing' && preview.trackId === track.id;
    if (isPlayingThis) {
      audio.stop();
      return;
    }
    // 试听增益=该行曲目×滑杆现值（选中块为块音量，未选默认 35）。
    void audio.play(track.id as MusicId, { volume });
  };

  const dispatchVolume = (
    next: number,
    prev: number,
    gestureId: string,
  ): void => {
    if (selectedBlock === null) return;
    const result = createSetBlockVolumeCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: selectedBlock.id,
      next,
      prev,
      gestureId,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleVolumeChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (selectedBlock === null) return;
    const next = normalizeVolumeInput(event.target.valueAsNumber);
    if (next === null) return;
    // 拖动过程实时改变合成试听增益（端口内部换算 /100×0.12）。
    audio?.setVolume(next);

    const gesture = gestureRef.current;
    if (gesture !== null) {
      dispatchVolume(next, gesture.start, gesture.id);
      return;
    }
    // 键盘 ←/→/Home/End 步进：每次独立 gestureId，逐条可撤销。
    dispatchVolume(
      next,
      kernel
        .getDocument()
        .musicBlocks.find((block) => block.id === selectedBlock.id)?.volume ??
        NEW_BLOCK_VOLUME,
      `volume-key-${String(++gestureSeq.current)}`,
    );
  };

  const handleSliderPointerDown = (): void => {
    if (selectedBlock === null) return;
    gestureRef.current = {
      id: `volume-drag-${String(++gestureSeq.current)}`,
      start: selectedBlock.volume,
    };
  };

  const endVolumeGesture = (): void => {
    gestureRef.current = null;
  };

  return (
    <section
      className={styles.panel}
      data-testid="studio-audio-panel"
      aria-label="广告配乐"
    >
      <h2 className={styles.title} data-testid="studio-panel-title">
        {`广告配乐 · ${tracks.length}首`}
      </h2>

      <div className={styles.list}>
        {tracks.map((track) => {
          const selected =
            selectedBlock !== null && selectedBlock.musicId === track.id;
          const playingThis =
            preview.phase === 'playing' && preview.trackId === track.id;
          return (
            <div
              key={track.id}
              className={cx(
                styles.row,
                selected && styles.rowSelected,
                selected && 'on',
              )}
              data-testid="studio-music-row"
              data-music-id={track.id}
              data-selected={selected ? 'true' : 'false'}
              aria-pressed={selected}
              role="button"
              tabIndex={0}
              title={track.mood}
              onClick={() => handleSelectTrack(track)}
              onKeyDown={(event) => handleRowKeyDown(event, track)}
            >
              <button
                type="button"
                className={cx(
                  styles.previewButton,
                  playingThis && styles.previewButtonPlaying,
                )}
                data-testid="studio-music-preview-button"
                data-playing={playingThis ? 'true' : 'false'}
                aria-pressed={playingThis}
                aria-label={
                  playingThis
                    ? `停止试听：${track.label}`
                    : `试听：${track.label}`
                }
                onClick={(event) => {
                  event.stopPropagation();
                  handlePreview(track);
                }}
              >
                {playingThis ? 'Ⅱ' : '▶'}
              </button>
              <span className={styles.trackName}>{track.label}</span>
              <button
                type="button"
                className={styles.addButton}
                data-testid="studio-music-add-button"
                data-music-id={track.id}
                aria-label={`添加配乐块：${track.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  handleSelectTrack(track);
                }}
              >
                ＋
              </button>
            </div>
          );
        })}
      </div>

      <div className={styles.volume}>
        <label className={styles.volumeCaption} htmlFor={sliderId}>
          音量
        </label>
        <input
          id={sliderId}
          type="range"
          className={styles.slider}
          data-testid="studio-volume-slider"
          min={0}
          max={100}
          step={1}
          value={volume}
          disabled={selectedBlock === null}
          aria-disabled={selectedBlock === null}
          onPointerDown={handleSliderPointerDown}
          onPointerUp={endVolumeGesture}
          onPointerCancel={endVolumeGesture}
          onChange={handleVolumeChange}
        />
        <span className={styles.volumeValue} data-testid="studio-volume-value">
          {`音量 ${volume}%`}
        </span>
      </div>
      {selectedBlock === null ? (
        <p className={styles.selectHint} data-testid="studio-music-select-hint">
          {SELECT_BLOCK_HINT}
        </p>
      ) : null}

      <p className={styles.disclaimer} data-testid="studio-audio-disclaimer">
        合成试听示例，非正式商用曲库；点击 ＋
        在播放头位置添加配乐块，可在时间轴拖动与裁剪
      </p>
    </section>
  );
}
