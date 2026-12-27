/**
 * 播放头层（DEV2-01；Q1-03 TL-07；FR-08-3；ADR-0004 §2.5 F-1 细粒度订阅）。
 *
 * 单节点 transform 位移；data-time-ms 与 transform 消费同一整数毫秒投影。
 * 播放头是会话态、不入 undo 栈。高频（~60fps）更新只允许重渲染本组件：
 * 受控用法传 playheadMs；工厂用法传 kernel，由 useKernelSessionSelector
 * 订阅原始 number（Object.is 相等即跳过重渲染），片段层/工具条不随播放头渲染。
 */
import { useSyncExternalStore } from 'react';
import type { JSX } from 'react';

import { pxPerMs } from '@hrvs/core';
import type { EditorKernel } from '@hrvs/core';

import styles from './Timeline.module.css';

export interface PlayheadLayerProps {
  readonly playheadMs: number;
  readonly zoom: number;
}

export function PlayheadLayer({
  playheadMs,
  zoom,
}: PlayheadLayerProps): JSX.Element {
  // 契约要求整数毫秒字符串；内核调用方传整数，这里统一取整防御小数。
  const timeMs = Math.round(playheadMs);
  return (
    <div
      className={styles.playhead}
      data-testid="studio-playhead"
      data-time-ms={timeMs}
      style={{ transform: `translateX(${timeMs * pxPerMs(zoom)}px)` }}
      aria-hidden="true"
    />
  );
}

/**
 * 工厂态播放头：细粒度订阅 kernel 会话切片。selector 返回原始 number，
 * React 以 Object.is 比较快照，playheadMs 未变（如 zoom 变化通知会话）时
 * 本组件不重渲染——G1 挂账 F-1 在本接线点的 selector+equals 实证。
 */
export function KernelPlayhead({
  kernel,
  zoom,
}: {
  readonly kernel: EditorKernel;
  readonly zoom: number;
}): JSX.Element {
  const playheadMs = useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession().playheadMs,
  );
  return <PlayheadLayer playheadMs={playheadMs} zoom={zoom} />;
}
