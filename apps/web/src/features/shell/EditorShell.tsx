import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';

import {
  clipDurationMs,
  createSetProjectNameCommand,
  totalMs,
} from '@hrvs/core';
import type { MediaId } from '@hrvs/core';
import { FX_STYLES, MUSIC_TRACKS } from '@hrvs/constants';

import { useToast } from '../../components/ui/Toast';
import type { AppServices } from '../../bootstrap';
import { useServices } from '../../servicesContext';
import { ExportVideoDialog } from '../export/ExportVideoDialog';
import type { PreflightIssue } from '../export';
import { ClipInspector } from '../inspector';
import { LibraryPanel } from '../library';
import {
  SaveStatusPill,
  StorageBanner,
  usePersistenceOptional,
} from '../persistence';
import {
  BlockSelectionProvider,
  BlockSelectionStore,
  blockSelectionExists,
  createTimelineLabels,
  deleteBlockSelection,
  seekTimeline,
  TimelineKernel,
  useKernelDocumentSelector,
} from '../timeline';
import { FunctionPanelHost } from './FunctionPanelHost';
import { PlayerKernelHost, useStudioPlayback } from './PlayerKernelHost';
import { useTimelineAudioDriver } from '../player/useTimelineAudioDriver';
import type { ShellTabId } from './shellTabs';
import { ToolRail } from './ToolRail';
import { TopBar } from './TopBar';
import { useEditorShortcuts } from './useEditorShortcuts';
import { useGlobalUndoRedo } from './useGlobalUndoRedo';
import shellStyles from './EditorShell.module.css';

export interface EditorShellProps {
  /** 测试/DEV5-04 注入服务；默认取 ServicesContext（再兜底默认装配）。 */
  services?: AppServices;
  initialTab?: ShellTabId;
  /**
   * 文件选择回调：注入时文件完全交由外部处理（测试/定制入口）；
   * 缺省走组合根 importFiles 真实导入编排（addClips + 探测回写）。
   */
  onImportFiles?: (files: File[]) => void;
}

/** core 命令拒绝 reason → 用户可见提示（未知 reason 给通用文案，不外露错误码）。 */
function commandRejectionMessage(reason: string): string {
  if (reason.includes('segment-too-short')) {
    return '片段过短，无法在当前播放位置分割';
  }
  if (reason.includes('empty-selection') || reason.includes('no-selection')) {
    return '请先在时间轴选择一个片段';
  }
  if (reason.includes('index-out-of-bounds') || reason.includes('no-op')) {
    return '片段已在边界位置';
  }
  return '当前操作无法完成';
}

/**
 * Studio 应用壳（DEV5-03 骨架；DEV5-04 集成宿主）：
 * 顶栏 + 三列栅格（工具轨/素材库/右侧 2×2 工作区）+ 隐藏文件选择器。
 *
 * DEV5-04 起本组件只持有壳状态（激活 Tab）；作品名/片段数/选中/缩放/播放头
 * 全部来自真实 EditorKernel 订阅（F-1 细粒度选择器，见 bootstrap/kernelBinding
 * 与 TimelineKernel），业务组件（TimelineKernel/ClipInspector）内部不再由壳传态。
 */
export function EditorShell({
  services: servicesProp,
  initialTab = 'materials',
  onImportFiles,
}: EditorShellProps): JSX.Element {
  const contextServices = useServices();
  const services = servicesProp ?? contextServices;
  const { kernel } = services;
  // M1.5-C3：导出视频对话框单槽开关（打开即模态锁定编辑面；必须先于
  // useGlobalUndoRedo/useEditorShortcuts 的 enabled 闸门声明）。
  const [exportVideoOpen, setExportVideoOpen] = useState(false);
  // TC-UND-018 键盘通道：全局 Cmd/Ctrl+Z、Cmd/Ctrl+Shift+Z、Ctrl+Y，
  // 与时间轴工具条按钮共用 kernel.undo/redo；编辑控件聚焦时 hook 内部让位。
  // M1.5-C3：导出模态打开期间整体禁用（TC-M15-010 historyDepth 不变）。
  useGlobalUndoRedo(kernel, { enabled: !exportVideoOpen });
  // TC-PLY-002：唯一 PlaybackController 同时供 Player 与 TimelineKernel 刻度尺 seek。
  const playback = useStudioPlayback(kernel, services.urlRegistry);
  // M1.5-A2：配乐块/分离音频块随连播时钟混音（AudioContext 懒创建于首次播放手势）。
  useTimelineAudioDriver(kernel, playback, services.urlRegistry);
  const toast = useToast();
  // 真实 App 树在 PersistenceProvider 内；隔离挂载（壳测试/harness）为 null，走本地兜底。
  const persistence = usePersistenceOptional();

  const [activeTab, setActiveTab] = useState<ShellTabId>(initialTab);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // M1.5-A1：壳显式持有块选中 store 并注入 Provider，使 B7 全局快捷键
  // （Delete 块优先）与 TimelineKernel/块层共享同一 app 层会话态。
  const blockSelectionStore = useMemo(() => new BlockSelectionStore(), []);

  // P1-missing/TC-PER-017（Q1-03 v1.1 裁决④）：唯一启动源是
  // services.bootRestore.missingMediaIds（bootDefaultServices 挂的 reconcile
  // 快照）；本地集合是其运行时可恢复副本，LIB-16 重导成功后移除对应 mediaId，
  // 时间轴黄标/素材卡 missing 态随之消失。
  const [missingMediaIds, setMissingMediaIds] = useState<ReadonlySet<MediaId>>(
    () => new Set(services.bootRestore.missingMediaIds),
  );
  // 重导不产生 doc 变更，Player 不会自行重新绑源；恢复成功后递增 key 重挂宿主。
  const [playerEpoch, setPlayerEpoch] = useState(0);
  // SHELL-15 全页唯一 input 的一次性重导目标；null = 常规多选导入。
  const reimportTargetRef = useRef<MediaId | null>(null);
  const reimportCancelTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (reimportCancelTimer.current !== null) {
        window.clearTimeout(reimportCancelTimer.current);
      }
    },
    [],
  );

  // F-1：原始值 selector + Object.is；作品名/片段数变化才重渲壳，
  // 播放头高频更新走 TimelineKernel 内部叶子订阅，不进本组件。
  const projectName = useKernelDocumentSelector(kernel, (doc) => doc.name);
  const clipCount = useKernelDocumentSelector(
    kernel,
    (doc) => doc.clips.length,
  );

  // 枚举 id → 中文标签字典在组合根壳层构造一次（DEV2-01 labels 缝）。
  const timelineLabels = useMemo(
    () =>
      createTimelineLabels({
        musicTracks: MUSIC_TRACKS.map((track) => ({
          id: track.id,
          label: track.label,
        })),
        fxStyles: FX_STYLES.map((style) => ({
          id: style.id,
          label: style.label,
        })),
      }),
    [],
  );

  const requestImport = useCallback((): void => {
    fileInputRef.current?.click();
  }, []);

  // LIB-16/P1-missing：素材卡「重新导入」复用 SHELL-15 全页唯一 input，先武装
  // 一次性 mediaId 目标再打开文件选择器；替换语义在 LibraryImportController。
  const handleReimportMedia = useCallback((mediaId: MediaId): void => {
    reimportTargetRef.current = mediaId;
    // 用户取消选择器时 change 不触发：窗口重新聚焦（真实浏览器中 change 先于
    // focus）后清掉目标，避免取消后的下一次普通导入被误路由为重导。
    const handleWindowFocus = (): void => {
      window.removeEventListener('focus', handleWindowFocus);
      reimportCancelTimer.current = window.setTimeout(() => {
        reimportTargetRef.current = null;
        reimportCancelTimer.current = null;
      }, 0);
    };
    window.addEventListener('focus', handleWindowFocus);
    fileInputRef.current?.click();
  }, []);

  // FR-M15-05：切 Tab 无副作用（「视频拼接」Tab 已退役；导入心智=多段导入
  // 即在主轨首尾相接，FR-03-1 导入路径 4→3）。
  const handleSelectTab = useCallback((id: ShellTabId): void => {
    setActiveTab(id);
  }, []);

  const handleOpenTabFromTrack = useCallback(
    (id: 'music' | 'caption'): void => {
      setActiveTab(id);
      // PRD §B2.5：空工程点空态入口仍切 Tab，但补 Toast（添加在块轨按钮拦截）。
      if (clipCount <= 0) {
        toast.warning('请先导入视频');
      }
    },
    [clipCount, toast],
  );

  const handleFilesChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
      const files = Array.from(event.target.files ?? []);
      // 允许重复选择同一文件再次触发 change。
      event.target.value = '';
      if (files.length === 0) {
        return;
      }

      // LIB-16 重导路由：目标由素材卡按钮一次性武装；同 mediaId 替换，不新增片段。
      const reimportTarget = reimportTargetRef.current;
      reimportTargetRef.current = null;
      if (reimportTarget !== null) {
        const reimportFile = files[0];
        if (reimportFile === undefined) {
          return;
        }
        try {
          const result = await services.library.reimportMedia(
            reimportTarget,
            reimportFile,
          );
          if (result.ok) {
            // 移除缺失标记：TL-11 黄标与 LIB-16 卡片态随同一 Set 重渲染消失。
            setMissingMediaIds((prev) => {
              if (!prev.has(reimportTarget)) {
                return prev;
              }
              const next = new Set(prev);
              next.delete(reimportTarget);
              return next;
            });
            // 重导不改变 doc 引用，重挂 Player 宿主让控制器以新 ObjectURL 重新绑源。
            setPlayerEpoch((epoch) => epoch + 1);
          } else {
            toast.warning('请选择有效的视频文件');
          }
        } catch {
          toast.error('导入失败，请重试');
        }
        return;
      }

      if (onImportFiles) {
        onImportFiles(files);
        return;
      }
      try {
        const outcome = await services.importFiles(files);
        if (outcome.accepted === 0) {
          toast.warning(
            '未识别到可导入的视频文件（支持 mp4/mov/webm/mkv/avi）',
          );
          return;
        }
        const details: string[] = [`已导入 ${outcome.accepted} 个视频`];
        if (outcome.skippedCount > 0) {
          details.push(`跳过 ${outcome.skippedCount} 个非视频文件`);
        }
        toast.success(details.join('，'));
        // 探测 ready 后的裁剪自动调整是逐素材警告（FR-03-4 b）。
        for (const message of outcome.adjustedMessages) {
          toast.warning(message);
        }
      } catch {
        toast.error('导入失败，请重试');
      }
    },
    [onImportFiles, services, toast],
  );

  const handleCommitName = useCallback(
    (validName: string): void => {
      // FR-01-3：名称编辑可撤销（FR-16），唯一写路径是 setProjectName 命令。
      const result = createSetProjectNameCommand({
        next: validName,
        prev: kernel.getDocument().name,
      });
      if (result.ok) {
        kernel.dispatch(result.command);
      }
    },
    [kernel],
  );

  const handleSave = useCallback((): void => {
    // DEV5-04 最终装配：PersistenceProvider 内走真实命令——显式 flush 当前槽 +
    // saveSnapshot（新 uuid/LRU-20），空工程由 saveCurrentProject 拦截并 Toast。
    if (persistence !== null) {
      void persistence.save();
      return;
    }
    // 隔离挂载（无 Provider 的壳测试）：保留 FR-01-6 本地拦截与占位反馈。
    if (clipCount <= 0) {
      toast.warning('请先添加视频');
      return;
    }
    toast.info('保存作品将在 DEV4-03（IndexedDB 持久化）接入。');
  }, [clipCount, toast, persistence]);

  const handleBatch = useCallback((): void => {
    if (clipCount <= 0) {
      toast.warning('请先添加并编辑视频，再使用批量操作。');
      return;
    }
    // TODO(FR-15/M1.1)：批量操作对话框（Modal 组件已就绪）。
    toast.info('批量操作（FR-15）将在 M1.1 接入。');
  }, [clipCount, toast]);

  const handleExport = useCallback((): void => {
    // DEV5-04 最终装配：真实导出 toExportProjectDTO 纯参数 JSON + 短租约下载 URL；
    // 空工程允许导出 clips=[] 空方案（exportProject 内部不拦截）。
    if (persistence !== null) {
      void persistence.exportJson();
      return;
    }
    toast.info('导出编辑方案将在 DEV4-03 接入；空工程导出空方案的口径已保留。');
  }, [toast, persistence]);

  // M1.5-C3：打开导出视频对话框——模态锁定前置：停止预览、播放头回 0
  // （PRD §B1.5），编辑面指针由 Modal 遮罩拦截、快捷键由 enabled 闸门禁用。
  const handleOpenExportVideo = useCallback((): void => {
    playback.pause();
    seekTimeline(kernel, playback, 0);
    setExportVideoOpen(true);
  }, [kernel, playback]);

  // S2 预检「去处理」：关框后选中对应片段（并定位到其起点）或选中音频块。
  const handleLocateExportIssue = useCallback(
    (issue: PreflightIssue): void => {
      setExportVideoOpen(false);
      const doc = kernel.getDocument();
      if (issue.segmentIndex !== undefined) {
        const clip = doc.clips[issue.segmentIndex - 1];
        if (clip) {
          blockSelectionStore.select(null);
          kernel.setSelectedClip(clip.id);
          let startMs = 0;
          for (const item of doc.clips) {
            if (item.id === clip.id) break;
            startMs += clipDurationMs(item);
          }
          seekTimeline(kernel, playback, startMs);
        }
        return;
      }
      if (issue.blockId !== undefined) {
        blockSelectionStore.select({
          kind: 'audio',
          id: issue.blockId as `blk_${string}`,
        });
      }
    },
    [kernel, playback, blockSelectionStore],
  );

  const handleSplit = useCallback((): void => {
    const result = services.splitAtPlayhead();
    if (!result.ok) {
      toast.warning(commandRejectionMessage(result.reason));
    }
  }, [services, toast]);

  const handleDelete = useCallback((): void => {
    const result = services.deleteSelected();
    if (!result.ok) {
      toast.warning(commandRejectionMessage(result.reason));
    }
  }, [services, toast]);

  const handleMovePrev = useCallback((): void => {
    const result = services.moveSelected(-1);
    if (!result.ok) {
      toast.warning(commandRejectionMessage(result.reason));
    }
  }, [services, toast]);

  const handleMoveNext = useCallback((): void => {
    const result = services.moveSelected(1);
    if (!result.ok) {
      toast.warning(commandRejectionMessage(result.reason));
    }
  }, [services, toast]);

  // ── FR-M15-07/B7 全局快捷键（useEditorShortcuts 单通道托管）───────────

  // J/L、↑/↓：与播放器 |◀/▶| 按钮同语义——切选中+定位、不自动播放、首末夹紧。
  const handleSelectAdjacentClip = useCallback(
    (direction: -1 | 1): void => {
      const doc = kernel.getDocument();
      const currentId = kernel.getSession().selectedClipId;
      const index = doc.clips.findIndex((clip) => clip.id === currentId);
      if (index < 0) return;
      const target = doc.clips[index + direction];
      if (target !== undefined) {
        // 与时间轴 clip 点击同语义：退出音频块 Inspector 上下文。
        blockSelectionStore.select(null);
        kernel.setSelectedClip(target.id);
      }
    },
    [kernel, blockSelectionStore],
  );

  // B6.4：删除 linked 分离音频块（×/Delete 同收口）= 恢复原音 composite，
  // 不弹确认；Toast 冻结文案「已恢复原视频声音」，撤销走全局 Cmd/Ctrl+Z。
  const notifyBlockDeleted = useCallback(
    (result: { restoredLinkedAudio: boolean }): void => {
      if (result.restoredLinkedAudio) {
        toast.success('已恢复原视频声音');
      }
    },
    [toast],
  );

  // Delete/Backspace：选中块优先（music/caption 普通删除、audio linked 走
  // restoreClipAudio composite），否则删选中视频片段（deleteClips 夹紧语义）。
  const handleDeleteSelection = useCallback((): void => {
    const selection = blockSelectionStore.getSelection();
    if (selection !== null && blockSelectionExists(kernel, selection)) {
      const result = deleteBlockSelection(kernel, selection);
      blockSelectionStore.select(null);
      if (result.dispatched) notifyBlockDeleted(result);
      return;
    }
    const result = services.deleteSelected();
    if (!result.ok) {
      toast.warning(commandRejectionMessage(result.reason));
    }
  }, [blockSelectionStore, kernel, services, toast, notifyBlockDeleted]);

  // ←/→ 步进播放头：整数毫秒钳 [0,totalMs]，只 seek 不改播放状态
  // （FSM seek 保持当前 phase；跨片段同步选中由 seekTimeline 收口）。
  const handleNudgePlayhead = useCallback(
    (deltaMs: number): void => {
      const doc = kernel.getDocument();
      if (doc.clips.length === 0) return;
      const next = Math.min(
        totalMs(doc),
        Math.max(0, Math.round(kernel.getSession().playheadMs + deltaMs)),
      );
      seekTimeline(kernel, playback, next);
    },
    [kernel, playback],
  );

  // Space/K：等价主播放按钮（PlaybackController.toggle；AI 片段 Toast 口径不变）。
  const handleTogglePlay = useCallback(() => playback.toggle(), [playback]);

  useEditorShortcuts(
    {
      onTogglePlay: handleTogglePlay,
      onSelectAdjacent: handleSelectAdjacentClip,
      onSplit: handleSplit,
      onDeleteSelection: handleDeleteSelection,
      onNudgePlayhead: handleNudgePlayhead,
    },
    { enabled: !exportVideoOpen },
  );

  return (
    <BlockSelectionProvider store={blockSelectionStore}>
      <div className={shellStyles.shell} data-testid="studio-editor">
        {persistence !== null ? <StorageBanner /> : null}
        <TopBar
          projectName={projectName}
          merchantName={services.merchant.getMerchant().name}
          onCommitName={handleCommitName}
          onBack={() => services.navigation.goWorkbench()}
          onBatch={handleBatch}
          onSave={handleSave}
          onExport={handleExport}
          onExportVideo={handleOpenExportVideo}
          statusSlot={persistence !== null ? <SaveStatusPill /> : null}
        />

        <div className={shellStyles.work}>
          <ToolRail active={activeTab} onSelect={handleSelectTab} />
          <LibraryPanel
            kernel={kernel}
            controller={services.library}
            activeTab={activeTab}
            missingMediaIds={missingMediaIds}
            onRequestImport={requestImport}
            onReimportMedia={handleReimportMedia}
            functionPanel={
              <FunctionPanelHost
                activeTab={activeTab}
                kernel={kernel}
                onSplit={handleSplit}
              />
            }
          />
          <div className={shellStyles.right}>
            <PlayerKernelHost
              key={playerEpoch}
              kernel={kernel}
              urlRegistry={services.urlRegistry}
              onRequestImport={requestImport}
              controller={playback}
            />
            <ClipInspector kernel={kernel} missingMediaIds={missingMediaIds} />
            <div className={shellStyles.timelineSlot}>
              <TimelineKernel
                kernel={kernel}
                labels={timelineLabels}
                playback={playback}
                missingMediaIds={missingMediaIds}
                onRequestImport={requestImport}
                onOpenTab={handleOpenTabFromTrack}
                onSplit={handleSplit}
                onDelete={handleDelete}
                onMovePrev={handleMovePrev}
                onMoveNext={handleMoveNext}
                onAfterDeleteBlock={notifyBlockDeleted}
              />
            </div>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          multiple
          hidden
          data-testid="studio-file-input"
          onChange={handleFilesChange}
        />

        <ExportVideoDialog
          open={exportVideoOpen}
          onClose={() => setExportVideoOpen(false)}
          kernel={kernel}
          registry={services.urlRegistry}
          missingMediaIds={missingMediaIds}
          storageDegraded={persistence?.banner?.state === 'unavailable'}
          onLocateIssue={handleLocateExportIssue}
        />
      </div>
    </BlockSelectionProvider>
  );
}
