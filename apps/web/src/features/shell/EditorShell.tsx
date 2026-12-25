import { useCallback, useRef, useState } from 'react';
import type { ChangeEvent, JSX } from 'react';

import { useToast } from '../../components/ui/Toast';
import type { AppServices } from '../../bootstrap';
import { useServices } from '../../servicesContext';
import { LibraryPanel } from './LibraryPanel';
import { InspectorPanel } from './InspectorPanel';
import { PlayerArea } from './PlayerArea';
import { PROJECT_NAME_DEFAULT } from './projectName';
import { getShellTab } from './shellTabs';
import type { ShellTabId } from './shellTabs';
import { TimelineArea } from './TimelineArea';
import { ToolRail } from './ToolRail';
import { TopBar } from './TopBar';
import shellStyles from './EditorShell.module.css';

export interface EditorShellProps {
  /** 测试/DEV5-04 注入服务；默认取 ServicesContext（再兜底默认装配）。 */
  services?: AppServices;
  initialTab?: ShellTabId;
  initialProjectName?: string;
  /**
   * 当前工程片段数：壳阶段由 props 传入（默认 0=空工程，FR-01-6）；
   * DEV5-04 接 kernel 后改由文档态订阅派生（见 bootstrap/kernelBinding）。
   */
  clipCount?: number;
  /** 文件选择回调：DEV4-01 媒体运行时接入前，默认走占位 Toast。 */
  onImportFiles?: (files: File[]) => void;
}

/**
 * Studio 应用壳（DEV5-03；M1 其他模块的宿主）：
 * 顶栏 + 三列栅格（工具轨/素材库/右侧 2×2 工作区）+ 隐藏文件选择器。
 * 本组件只持有壳状态（激活 Tab、作品名、缩放），不实现编辑业务。
 */
export function EditorShell({
  services: servicesProp,
  initialTab = 'materials',
  initialProjectName = PROJECT_NAME_DEFAULT,
  clipCount = 0,
  onImportFiles,
}: EditorShellProps): JSX.Element {
  const contextServices = useServices();
  const services = servicesProp ?? contextServices;
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<ShellTabId>(initialTab);
  const [projectName, setProjectName] = useState(initialProjectName);
  const [zoom, setZoom] = useState(1);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const requestImport = useCallback((): void => {
    fileInputRef.current?.click();
  }, []);

  const handleSelectTab = useCallback((id: ShellTabId): void => {
    setActiveTab(id);
    // FR-02-2 / TC-SHL-001：「视频拼接」切换同时打开本地文件选择器。
    if (id === 'join') {
      fileInputRef.current?.click();
    }
  }, []);

  const handleOpenTabFromTrack = useCallback(
    (id: 'music' | 'caption'): void => {
      setActiveTab(id);
    },
    [],
  );

  const handleFilesChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? []);
    // 允许重复选择同一文件再次触发 change。
    event.target.value = '';
    if (files.length === 0) {
      return;
    }
    if (onImportFiles) {
      onImportFiles(files);
      return;
    }
    // 占位：媒体导入（DEV4-01）与素材库卡片（DEV4-02）落地后替换为 MediaProvider。
    toast.info(
      `已选择 ${files.length} 个文件；素材导入链路将在 DEV4-01/DEV4-02 接入。`,
    );
  };

  const handleCommitName = useCallback((validName: string): void => {
    setProjectName(validName);
    // TODO(DEV1-02/DEV5-04)：FR-01-3 名称编辑可撤销（FR-16），kernel 接入后走 dispatch。
  }, []);

  const handleSave = useCallback((): void => {
    // FR-01-6：空工程保存阻止并给出明确提示（原型 alert → P1 Toast，D-1）。
    if (clipCount <= 0) {
      toast.warning('请先添加视频');
      return;
    }
    // TODO(DEV4-03)：saveSnapshot 经 ProjectStoragePort 落 IndexedDB。
    toast.info('保存作品将在 DEV4-03（IndexedDB 持久化）接入。');
  }, [clipCount, toast]);

  const handleBatch = useCallback((): void => {
    if (clipCount <= 0) {
      toast.warning('请先添加并编辑视频，再使用批量操作。');
      return;
    }
    // TODO(FR-15/M1.1)：批量操作对话框（Modal 组件已就绪）。
    toast.info('批量操作（FR-15）将在 M1.1 接入。');
  }, [clipCount, toast]);

  const handleExport = useCallback((): void => {
    // FR-01-6：空工程允许导出空方案（clips=[]），与原型一致；
    // 真实 JSON 导出由 DEV4-03 经 @hrvs/io 完成。
    toast.info('导出编辑方案将在 DEV4-03 接入；空工程导出空方案的口径已保留。');
  }, [toast]);

  const activeTabMeta = getShellTab(activeTab);

  return (
    <div className={shellStyles.shell} data-testid="studio-editor">
      <TopBar
        projectName={projectName}
        merchantName={services.merchant.getMerchant().name}
        onCommitName={handleCommitName}
        onBack={() => services.navigation.goWorkbench()}
        onBatch={handleBatch}
        onSave={handleSave}
        onExport={handleExport}
      />

      <div className={shellStyles.work}>
        <ToolRail active={activeTab} onSelect={handleSelectTab} />
        <LibraryPanel tab={activeTabMeta} onRequestImport={requestImport} />
        <div className={shellStyles.right}>
          <PlayerArea onRequestImport={requestImport} />
          <InspectorPanel />
          <TimelineArea
            zoom={zoom}
            onZoomChange={setZoom}
            onOpenTab={handleOpenTabFromTrack}
            onRequestImport={requestImport}
          />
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
    </div>
  );
}
