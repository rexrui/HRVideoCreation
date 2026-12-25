/**
 * 花字字幕叠加层（FR-06；Q1-03 PLY-07 / TC-AUD-011/013）。
 *
 * 归属说明：组件目录随 DEV3-04 放在 features/panels/caption（任务书「实时预览
 * 叠加层」），物理挂载点在播放器 .edframe 内——DEV5-04 集成时把
 * <KernelCaptionOverlay kernel={kernel} fxStyles={FX_STYLES} /> 作为
 * PlayerStage frame 的最后一个子节点（absolute 定位相对 .edframe）。
 *
 * 契约：
 * - 字幕文本为空时组件返回 null，节点从 DOM 移除（TC-AUD-011，非仅 visibility）；
 * - 非空挂 data-style-id（当前冻结枚举 id）与 fx0–fx14 类（DEV3-02 花字 CSS）；
 * - 结构样式固化 PLY-07 计算断言：position:absolute、bottom:22%、left/right:5%、
 *   水平居中、pointer-events:none（点击穿透到画面，TC-AUD-013）。
 */
import type { JSX } from 'react';

import type { KernelInstance } from '@hrvs/core';

import { useKernelDocument } from '../../../bootstrap/kernelBinding';
import { cx } from '../../../lib/cx';
import type { FxStyleView } from './CaptionPanel';
import styles from './CaptionOverlay.module.css';

export interface CaptionOverlayProps {
  /** 当前字幕文本（空串=无字幕，组件不挂载）。 */
  readonly text: string;
  /** 当前花字枚举 id；未选样式为 null（不挂 data-style-id/fx 类）。 */
  readonly styleId: string | null;
  /** 当前样式对应的 fx0–fx14 类名（由调用方从枚举表解析；未知为 undefined）。 */
  readonly fxClassName?: string | undefined;
}

/** 纯展示叠加层（可直接传 props 做组件测试/故事态）。 */
export function CaptionOverlay({
  text,
  styleId,
  fxClassName,
}: CaptionOverlayProps): JSX.Element | null {
  // FR-11-6：空字符串视为无字幕；节点整体移除（Q1 PLY-07 硬契约）。
  if (text === '') return null;

  return (
    <div
      className={cx(styles.overlay, fxClassName)}
      data-testid="studio-caption-overlay"
      {...(styleId !== null ? { 'data-style-id': styleId } : {})}
    >
      {text}
    </div>
  );
}

export interface KernelCaptionOverlayProps {
  readonly kernel: KernelInstance;
  /** 15 组冻结花字样式（DEV5-04 以 FX_STYLES 注入），用于解析 fx 类名。 */
  readonly fxStyles: readonly FxStyleView[];
}

/** 订阅内核文档态的叠加层：EditSession provisional 写入也会实时刷新（FR-11-3）。 */
export function KernelCaptionOverlay({
  kernel,
  fxStyles,
}: KernelCaptionOverlayProps): JSX.Element | null {
  const doc = useKernelDocument(kernel);
  const styleId = doc.caption.styleId;
  const fxClassName =
    styleId === null
      ? undefined
      : fxStyles.find((style) => style.id === styleId)?.fxClassName;

  return (
    <CaptionOverlay
      text={doc.caption.text}
      styleId={styleId}
      fxClassName={fxClassName}
    />
  );
}
