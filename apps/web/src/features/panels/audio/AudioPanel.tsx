/**
 * DEV3-04(1/2) 音频面板（FR-10；Q1-03 v1.0 §2.7.2 AUD-01～07）。
 *
 * 边界与接线（任务书 / WBS DEV3-04 / 乙SA TSR-5 会签）：
 * - 仅 apps/web/src/features/panels/audio/**；不改 bootstrap 与 package.json：
 *   15 首枚举表与 AudioPreviewPort 实现均由 DEV5-04 组合根注入
 *   （MUSIC_TRACKS 在 @hrvs/constants；WebAudioPreview + BrowserAudioContextFactory
 *   在 @hrvs/audio，AudioContext 唯一收口于该 factory seam，本组件零 AudioContext）。
 * - 面板不直接操作 <video> / 播放 FSM；选中曲目唯一写路径是
 *   createSetMusicCommand → kernel.dispatch（FR-10-4，可撤销）。
 * - 试听/停止/切歌唯一音频出口是 AudioPreviewPort；同曲再点按 toggle 停止
 *   （#17 G1 挂账 P2：引擎 play 为启动/重启语义，toggle 由本组件按 onState 实现）。
 * - 音量拖动会话以同一 `volume:<gestureId>` 连续派发，core 合并为栈顶一条
 *   （TC-UND-007）；键盘步进每次独立 gestureId，不合并。
 * - 切走面板（active=false）/卸载（切 Tab 宿主卸载、离开编辑器、切工程重挂载）
 *   均调 audio.stop()（TC-AUD-006 三路径中的 UI 侧两路径；切工程由 DEV5-04
 *   以 key=projectId 重挂载覆盖）。
 * - 禁建：#duck 人声闪避勾选与任何降噪控件（FR-10-7，TC-AUD-009 负向契约）。
 */
import { useEffect, useId, useRef, useState } from 'react';
import type {
  ChangeEvent,
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';

import {
  createSetMusicCommand,
  createSetVolumeCommand,
  getLegacyMusicSelection,
} from '@hrvs/core';
import type {
  AudioPreviewPort,
  AudioPreviewState,
  KernelInstance,
} from '@hrvs/core';

import { useToast } from '../../../components/ui';
import { useServices } from '../../../servicesContext';
import { useKernelDocument } from '../../../bootstrap/kernelBinding';
import { cx } from '../../../lib/cx';
import styles from './AudioPanel.module.css';

/** 冻结 Toast 文案（Q1-03 FB-03 / TC-AUD-005）：无 AudioContext/端口未装配同口径降级。 */
export const AUDIO_UNAVAILABLE_TOAST = '当前浏览器无法播放合成音乐';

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
  /** 真实编辑器内核（DEV5-04 组合根创建；组件测试直接构造 createEditorKernel）。 */
  readonly kernel: KernelInstance;
  /**
   * 试听端口（DEV5-04 装配 @hrvs/audio 的 WebAudioPreview）。
   * null=组合根尚未接线：面板仍可选择曲目/调音量，点试听走降级 Toast。
   */
  readonly audio: AudioPreviewPort | null;
  /** 15 首冻结曲目表（DEV5-04 以 MUSIC_TRACKS 注入；顺序/数量由常量包单测冻结）。 */
  readonly tracks: readonly AudioTrackView[];
  /**
   * 面板是否处于激活 Tab。false（切到其他 Tab 且宿主保活隐藏）时立即停止试听；
   * 缺省 true。宿主直接卸载面板时由卸载清理停止（两条保活/卸载路径都覆盖）。
   */
  readonly active?: boolean | undefined;
}

type MusicIdValue = NonNullable<
  ReturnType<typeof getLegacyMusicSelection>['musicId']
>;

interface VolumeGesture {
  readonly id: string;
  /** 手势起点音量（合并命令始终保留该 prev，TC-UND-007 一次 undo 回起点）。 */
  readonly start: number;
}

const IDLE_PREVIEW_STATE: AudioPreviewState = { phase: 'idle' };

/** 订阅 AudioPreviewPort 播放状态（按钮 ▶/Ⅱ 与 data-playing 的唯一来源）。 */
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

/**
 * 广告配乐面板（Q1-03 AUD-01～07）。
 * 根 testid=studio-audio-panel；标题、15 行、音量、说明均在本组件内自绘，
 * DEV5-04 直接挂载到 SHELL-14 studio-panel-music 容器。
 */
export function AudioPanel({
  kernel,
  audio,
  tracks,
  active = true,
}: AudioPanelProps): JSX.Element {
  const doc = useKernelDocument(kernel);
  const { ids } = useServices();
  const toast = useToast();
  const preview = useAudioPreviewState(audio);
  const sliderId = useId();

  const gestureRef = useRef<VolumeGesture | null>(null);
  const gestureSeq = useRef(0);

  // M1.5 A0 兼容：选曲前拖动音量时，块尚未创建——本地暂存音量，
  // 选曲建块时带入（M1 全局音量口径，TC-AUD-007 音量先于选曲调节）。
  const [pendingVolume, setPendingVolume] = useState(35);

  // M1.5 A0 单例投影：面板读写首个配乐块（选曲无块时由兼容命令建块）。
  const legacyMusic = getLegacyMusicSelection(doc);
  const selectedMusicId = legacyMusic.musicId;
  const volume = selectedMusicId === null ? pendingVolume : legacyMusic.volume;

  // TC-AUD-006①：保活场景切走 Tab（active=false）立即停。
  useEffect(() => {
    if (!active) audio?.stop();
  }, [active, audio]);

  // TC-AUD-006③ / 切工程重挂载：卸载即停（audio 身份变化时旧端口也停一次）。
  useEffect(() => {
    return () => {
      audio?.stop();
    };
  }, [audio]);

  const handleSelectTrack = (track: AudioTrackView): void => {
    const prev = getLegacyMusicSelection(kernel.getDocument()).musicId;
    // 再点已选行：no-op，不产生空历史条目（原型仅 refreshEditor 高亮）。
    if (prev === track.id) return;
    const result = createSetMusicCommand(kernel.getDocument(), ids, {
      next: track.id as MusicIdValue,
      prev,
      // 选曲前已拖动音量时，新建块继承面板音量（TC-AUD-007）。
      volume,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleRowKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    track: AudioTrackView,
  ): void => {
    // 仅响应行自身焦点的按键；行内试听按钮的 Enter/Space 不冒泡触发选择。
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleSelectTrack(track);
    }
  };

  const handlePreview = (track: AudioTrackView): void => {
    if (audio === null) {
      // 组合根未接线 / 环境无 AudioContext 的同口径用户可见降级（TC-AUD-005）。
      toast.error(AUDIO_UNAVAILABLE_TOAST);
      return;
    }
    const isPlayingThis =
      preview.phase === 'playing' && preview.trackId === track.id;
    if (isPlayingThis) {
      // 同曲再点 → 停止并复位 ▶（TC-AUD-002②）。
      audio.stop();
      return;
    }
    // 未播→播放；他曲→端口内部先拆旧图再启新曲（TC-AUD-002①③）。
    void audio.play(track.id as MusicIdValue, { volume });
  };

  const dispatchVolume = (
    next: number,
    prev: number,
    gestureId: string,
  ): void => {
    const result = createSetVolumeCommand(kernel.getDocument(), {
      next,
      prev,
      gestureId,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleVolumeChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const next = normalizeVolumeInput(event.target.valueAsNumber);
    if (next === null) return;
    // 拖动过程实时改变合成试听增益（FR-10-5；端口内部换算 /100×0.12）。
    audio?.setVolume(next);
    // 选曲前无块：暂存面板音量，选曲建块时带入（A0 兼容，TC-AUD-007）。
    if (selectedMusicId === null) setPendingVolume(next);

    const gesture = gestureRef.current;
    if (gesture !== null) {
      // 同一拖动会话：固定 gestureId 与手势起点 prev，core 合并为一条历史。
      dispatchVolume(next, gesture.start, gesture.id);
      return;
    }
    // 无指针会话（键盘 ←/→/Home/End 步进）：每次独立 gestureId，逐条可撤销。
    dispatchVolume(
      next,
      getLegacyMusicSelection(kernel.getDocument()).volume,
      `volume-key-${String(++gestureSeq.current)}`,
    );
  };

  const handleSliderPointerDown = (): void => {
    gestureRef.current = {
      id: `volume-drag-${String(++gestureSeq.current)}`,
      start: getLegacyMusicSelection(kernel.getDocument()).volume,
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
          const selected = selectedMusicId === track.id;
          const playingThis =
            preview.phase === 'playing' && preview.trackId === track.id;
          return (
            <div
              key={track.id}
              className={cx(
                styles.row,
                selected && styles.rowSelected,
                // Q1-03 AUD-02：保留原型高亮类名 on（类为被断言对象，定位仍走 testid/id）。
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
                  // 试听按钮不触发所在行的选中（TC-AUD-002 与 TC-AUD-007 路径分离）。
                  event.stopPropagation();
                  handlePreview(track);
                }}
              >
                {playingThis ? 'Ⅱ' : '▶'}
              </button>
              <span className={styles.trackName}>{track.label}</span>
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
          onPointerDown={handleSliderPointerDown}
          onPointerUp={endVolumeGesture}
          onPointerCancel={endVolumeGesture}
          onChange={handleVolumeChange}
        />
        {/* AUD-05：文案节点精确「音量 {n}%」，与 TL-17 配乐轨摘要同源文档态。 */}
        <span className={styles.volumeValue} data-testid="studio-volume-value">
          {`音量 ${volume}%`}
        </span>
      </div>

      <p className={styles.disclaimer} data-testid="studio-audio-disclaimer">
        合成试听示例，非正式商用曲库
      </p>
    </section>
  );
}
