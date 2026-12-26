/**
 * 播放器传输条（DEV3-01；FR-05-4/FR-05-8；Q1-03 PLY-08～13）。
 * 时间码与播放态是高频/低频两类订阅，拆成叶子组件，避免 60fps 重渲染整条。
 */
import type { JSX } from 'react';

import type { RatioId } from '@hrvs/core';

import { IconButton } from '../../components/ui/IconButton';
import type { PlaybackController } from './PlaybackController';
import { formatTimecode } from './playerTime';
import { usePlayerSelector } from './usePlayerPlayback';
import styles from './Player.module.css';

export interface PlayerTransportProps {
  readonly controller: PlaybackController;
  readonly totalMs: number;
  readonly canPrev: boolean;
  readonly canNext: boolean;
  readonly canPlay: boolean;
  readonly ratio: RatioId;
  readonly onRatioChange: (ratio: RatioId) => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onTogglePlay: () => void;
  readonly onToggleFullscreen: () => void;
}

/** PLY-09 v2（B7-8）：`当前 / 总时长` MM:SS.s，data-current-ms/data-total-ms 整数毫秒只读投影。 */
function PlayerTime({
  controller,
  totalMs,
}: {
  readonly controller: PlaybackController;
  readonly totalMs: number;
}): JSX.Element {
  const currentMs = usePlayerSelector(controller, (s) => s.globalMs);
  return (
    <span
      className={styles.time}
      data-testid="studio-time"
      data-current-ms={currentMs}
      data-total-ms={totalMs}
    >
      {formatTimecode(currentMs)} / {formatTimecode(totalMs)}
    </span>
  );
}

/** PLY-11：主播放/暂停按钮；data-play-state 以 FSM 派生为准，图形仅辅助。 */
function PlayButton({
  controller,
  disabled,
  onToggle,
}: {
  readonly controller: PlaybackController;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}): JSX.Element {
  const playState = usePlayerSelector(controller, (s) => s.playState);
  return (
    <IconButton
      label="播放 / 暂停"
      icon={playState === 'playing' ? 'Ⅱ' : '▶'}
      size="md"
      disabled={disabled}
      data-testid="studio-play-button"
      data-play-state={playState}
      onClick={onToggle}
    />
  );
}

export function PlayerTransport({
  controller,
  totalMs,
  canPrev,
  canNext,
  canPlay,
  ratio,
  onRatioChange,
  onPrev,
  onNext,
  onTogglePlay,
  onToggleFullscreen,
}: PlayerTransportProps): JSX.Element {
  return (
    <div className={styles.transport} data-testid="studio-transport">
      <PlayerTime controller={controller} totalMs={totalMs} />

      <div className={styles.play}>
        <IconButton
          label="上一段"
          icon="|◀"
          size="sm"
          disabled={!canPrev}
          data-testid="studio-prev-button"
          onClick={onPrev}
        />
        <PlayButton
          controller={controller}
          disabled={!canPlay}
          onToggle={onTogglePlay}
        />
        <IconButton
          label="下一段"
          icon="▶|"
          size="sm"
          disabled={!canNext}
          data-testid="studio-next-button"
          onClick={onNext}
        />
      </div>

      <div className={styles.view}>
        <IconButton
          label="全屏预览"
          icon="⛶"
          size="sm"
          data-testid="studio-fullscreen-button"
          onClick={onToggleFullscreen}
        />
        <select
          className={styles.ratioSelect}
          aria-label="画面比例"
          data-testid="studio-ratio-select"
          value={ratio}
          onChange={(event) => onRatioChange(event.target.value as RatioId)}
        >
          <option value="9:16">画面比例 9:16</option>
          <option value="16:9">16:9</option>
          <option value="1:1">1:1</option>
          <option value="source">原画比例</option>
        </select>
      </div>
    </div>
  );
}
