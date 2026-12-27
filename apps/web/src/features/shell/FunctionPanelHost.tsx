/**
 * FunctionPanelHost —— 左侧素材库非素材 Tab 的功能面板装配（DEV5-04；M1.5-A3）。
 *
 * 由 features/library 的 <LibraryPanel functionPanel> 在 `studio-panel-<id>`
 * 容器内渲染；LibraryView 只对当前激活的非素材 Tab 挂载本节点，切走即卸载，
 * AudioPanel 的卸载清理因此会停止试听（TC-AUD-006 卸载路径）。
 *
 * 面板全部来自 DEV3-04 业务组件（features/panels/**），本文件只做注入：
 * - music   → AudioPanel（@hrvs/audio WebAudioPreview 经 ServicesContext）；
 * - caption → CaptionPanel（FX_STYLE_VIEWS 15 花字）；
 * - ai      → AiPanel（LocalAiGeneration 占位端口）；
 * - cut     → CutPanel（分割入口与时间轴工具条/快捷键同一 splitClip 通道；
 *             FR-M15-05 起承载「多段导入首尾相接」拼接心智迁移说明）。
 */
import type { JSX } from 'react';

import { selectCanDelete } from '@hrvs/core';
import type { KernelInstance } from '@hrvs/core';

import { useServices } from '../../servicesContext';
import { AiPanel } from '../panels/ai';
import { AudioPanel } from '../panels/audio';
import { CaptionPanel } from '../panels/caption';
import { CutPanel } from '../timeline/CutPanel';
import {
  useKernelDocumentSelector,
  useKernelSessionSelector,
} from '../timeline/TimelineKernel';
import { AUDIO_TRACK_VIEWS, FX_STYLE_VIEWS } from './panelViews';
import type { ShellTabId } from './shellTabs';

export interface FunctionPanelHostProps {
  readonly activeTab: ShellTabId;
  readonly kernel: KernelInstance;
  /** 与时间轴工具条/快捷键同一分割通道（services.splitAtPlayhead）。 */
  readonly onSplit?: (() => void) | undefined;
}

export function FunctionPanelHost({
  activeTab,
  kernel,
  onSplit,
}: FunctionPanelHostProps): JSX.Element | null {
  const services = useServices();

  if (activeTab === 'music') {
    return (
      <AudioPanel
        kernel={kernel}
        audio={services.audio}
        tracks={AUDIO_TRACK_VIEWS}
        active
      />
    );
  }
  if (activeTab === 'caption') {
    return <CaptionPanel kernel={kernel} fxStyles={FX_STYLE_VIEWS} />;
  }
  if (activeTab === 'ai') {
    return <AiPanel kernel={kernel} ai={services.ai} />;
  }
  if (activeTab === 'cut') {
    return <CutPanelHost kernel={kernel} onSplit={onSplit} />;
  }
  // materials 走素材网格。
  return null;
}

/** CutPanel 禁用态与时间轴工具条同源（selectCanDelete + 有选中片段）。 */
function CutPanelHost({
  kernel,
  onSplit,
}: {
  readonly kernel: KernelInstance;
  readonly onSplit?: (() => void) | undefined;
}): JSX.Element {
  const selectedClipId = useKernelSessionSelector(
    kernel,
    (session) => session.selectedClipId,
  );
  const canDelete = useKernelDocumentSelector(kernel, (doc) =>
    selectCanDelete(doc, selectedClipId),
  );
  return (
    <CutPanel
      canSplit={selectedClipId !== null && canDelete}
      onSplit={onSplit}
    />
  );
}
