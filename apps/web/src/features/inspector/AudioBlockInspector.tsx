/**
 * AudioBlockInspector —— 音频块音量上下文（M1.5-A2；PRD §B4.3）。
 *
 * 选中音频块（分离产物）时替换 ClipInspector 的片段表单：滑杆 0–100
 * （createSetBlockVolumeCommand kind:'audio'，手势 coalesce `blkvol:audio:*`）
 * + 静音勾选（createSetAudioBlockMutedCommand）。操作只作用于音频块，
 * 不影响来源视频片段的 clipVolume/clipMuted（TC-M15-032）。
 *
 * 配乐块音量仍由音频面板（AudioPanel）管理，本组件不承接 music 上下文。
 */
import { useRef } from 'react';
import type { ChangeEvent, JSX } from 'react';

import {
  createSetAudioBlockMutedCommand,
  createSetBlockVolumeCommand,
} from '@hrvs/core';
import type { AudioBlock, KernelInstance } from '@hrvs/core';

import { Slider } from '../../components/ui';
import styles from './ClipInspector.module.css';

export interface AudioBlockInspectorProps {
  readonly kernel: KernelInstance;
  readonly block: AudioBlock;
}

export function AudioBlockInspector({
  kernel,
  block,
}: AudioBlockInspectorProps): JSX.Element {
  const gestureRef = useRef<{ id: string; start: number } | null>(null);
  const gestureSeq = useRef(0);

  const beginVolumeGesture = (): void => {
    gestureSeq.current += 1;
    gestureRef.current = {
      id: `blkvol-audio-drag-${String(gestureSeq.current)}`,
      start: block.volume,
    };
  };
  const endVolumeGesture = (): void => {
    gestureRef.current = null;
  };

  const dispatchVolume = (
    next: number,
    prev: number,
    gestureId: string,
  ): void => {
    const result = createSetBlockVolumeCommand(kernel.getDocument(), {
      kind: 'audio',
      blockId: block.id,
      prev,
      next,
      gestureId,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleVolumeChange = (value: number): void => {
    const next = Math.round(value);
    const gesture = gestureRef.current;
    if (gesture !== null) {
      dispatchVolume(next, gesture.start, gesture.id);
      return;
    }
    gestureSeq.current += 1;
    dispatchVolume(
      next,
      block.volume,
      `blkvol-audio-key-${String(gestureSeq.current)}`,
    );
  };

  const handleMutedChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const next = event.target.checked;
    const result = createSetAudioBlockMutedCommand(kernel.getDocument(), {
      blockId: block.id,
      prev: block.muted,
      next,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleSliderPointerUp = (): void => {
    if (gestureRef.current !== null) {
      endVolumeGesture();
    }
  };

  return (
    <aside
      className={styles.inspector}
      data-testid="studio-inspector"
      aria-label="音频块属性"
      data-inspector-context="audio-block"
    >
      <div className={styles.head} data-testid="studio-audio-inspector-title">
        音频块音量
      </div>
      <div className={styles.body}>
        <div className={styles.nameBlock}>
          <span className={styles.fieldCaption}>音频块（分离自视频）</span>
          <div className={styles.clipName} title={block.id}>
            {block.linkedClipId !== null ? '分离音频' : '独立音频块'}
          </div>
        </div>

        <section className={styles.audioSection}>
          <div className={styles.sectionTitle}>
            <span>块音量</span>
          </div>
          <span
            className={styles.volumeRow}
            onPointerDown={beginVolumeGesture}
            onPointerUp={handleSliderPointerUp}
            onPointerCancel={endVolumeGesture}
          >
            <Slider
              value={block.volume}
              label="音频块音量"
              min={0}
              max={100}
              step={1}
              testId="studio-audio-block-volume-slider"
              displayValue={`${block.volume}`}
              onChange={handleVolumeChange}
            />
          </span>
          <label className={styles.muteRow}>
            <input
              type="checkbox"
              data-testid="studio-audio-block-muted-checkbox"
              checked={block.muted}
              onChange={handleMutedChange}
            />
            <span>静音该音频块</span>
          </label>
        </section>
      </div>
      <div className={styles.foot} data-testid="studio-inspector-foot">
        分离音频与原视频声音互斥；删除音频块可恢复原视频声音。
      </div>
    </aside>
  );
}
