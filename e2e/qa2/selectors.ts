/**
 * QA2-02 选择器字典——与 docs/qa/Q1-03-data-testid选择器契约清单.md v1.0 同源。
 *
 * 纪律（Q1-03 §1）：
 * - 用例只允许使用本字典的 testid/定位工厂，禁止散落裸字符串；
 * - 实体身份走 data-clip-id/data-media-id/data-music-id/data-style-id，禁止 nth 贯穿；
 * - 状态等待走 data-* 属性（§1.4），禁止 sleep；
 * - 拖拽过程的鼠标坐标序列是操作输入（允许由 boundingBox 计算），元素解析仍走 testid。
 *
 * 合并后核对：本字典按最终装配工作树（DEV5-04 ctx_6191375b21b4）实现校对，
 * 装配 PR 合并后以 origin/m0-baseline 实际代码为最终准，差异走 QA1-03 清单变更流程。
 */
import type { Locator, Page } from '@playwright/test';

/* ── 区域根 / 应用壳（Q1-03 §2.1） ─────────────────────────────── */
export const S = {
  editor: 'studio-editor',
  topbar: 'studio-topbar',
  backButton: 'studio-back-button',
  projectName: 'studio-project-name',
  projectNameInput: 'studio-project-name-input',
  projectNameError: 'studio-project-name-error',
  merchantContext: 'studio-merchant-context',
  batchButton: 'studio-batch-button',
  saveButton: 'studio-save-button',
  exportButton: 'studio-export-button',
  toolRail: 'studio-tool-rail',
  tab: 'studio-tab', // 身份属性 data-studio-tab=<id>
  fileInput: 'studio-file-input',

  /* Toast / 横幅（§2.2） */
  toastRegion: 'studio-toast-region',
  toastItem: 'studio-toast-item',
  toastMessage: 'studio-toast-message',
  storageBanner: 'studio-storage-banner',
  storageRetryButton: 'studio-storage-retry-button',
  storageSaveState: 'studio-storage-save-state',

  /* 素材库（§2.3） */
  library: 'studio-library',
  materialView: 'studio-material-view',
  libraryTitle: 'studio-library-title',
  importButton: 'studio-import-button',
  importZone: 'studio-import-zone',
  materialGrid: 'studio-material-grid',
  libraryEmpty: 'studio-library-empty',
  mediaCard: 'studio-media-card',
  mediaThumb: 'studio-media-thumb',
  mediaDuration: 'studio-media-duration',
  mediaName: 'studio-media-name',
  mediaAddButton: 'studio-media-add-button',
  mediaStatePending: 'studio-media-state-pending',
  mediaStateUnknown: 'studio-media-state-unknown',
  mediaStateFailed: 'studio-media-state-failed',
  mediaReimportButton: 'studio-media-reimport-button',

  /* 时间轴（§2.4） */
  timeline: 'studio-timeline',
  timelineBar: 'studio-timeline-bar',
  timelineBody: 'studio-timeline-body',
  timelineNote: 'studio-timeline-note',
  ruler: 'studio-ruler',
  rulerTick: 'studio-ruler-tick',
  playhead: 'studio-playhead',
  videoTrack: 'studio-video-track',
  clip: 'studio-clip',
  clipName: 'studio-clip-name',
  clipDuration: 'studio-clip-duration',
  clipMissingHint: 'studio-clip-missing-hint',
  dropHint: 'studio-drop-hint',
  dropIndicator: 'studio-drop-indicator',
  musicTrack: 'studio-music-track',
  audioTrack: 'studio-audio-track',
  openMusic: 'studio-open-music',
  captionTrack: 'studio-caption-track',
  openCaption: 'studio-open-caption',
  trackSummary: 'studio-track-summary',
  block: 'studio-block',
  blockSummary: 'studio-block-summary',
  blockDeleteButton: 'studio-block-delete-button',
  blockMuteButton: 'studio-block-mute-button',
  blockResize: 'studio-block-resize',
  snapIndicator: 'studio-snap-indicator',
  clipEdge: 'studio-clip-edge',
  addButton: 'studio-add-button',
  splitButton: 'studio-split-button',
  deleteButton: 'studio-delete-button',
  movePrevButton: 'studio-move-prev-button',
  moveNextButton: 'studio-move-next-button',
  zoomOutButton: 'studio-zoom-out-button',
  zoomInButton: 'studio-zoom-in-button',
  zoomSlider: 'studio-zoom-slider',
  undoButton: 'studio-undo-button',
  redoButton: 'studio-redo-button',

  /* Inspector（§2.5） */
  inspector: 'studio-inspector',
  inspectorEmpty: 'studio-inspector-empty',
  inspectorFoot: 'studio-inspector-foot',
  trimForm: 'studio-trim-form',
  inspectorClipName: 'studio-inspector-clip-name',
  trimStartInput: 'studio-trim-start-input',
  trimEndInput: 'studio-trim-end-input',
  trimApplyButton: 'studio-trim-apply-button',
  trimFieldError: 'studio-trim-field-error',
  trimAdjustedHint: 'studio-trim-adjusted-hint',
  // M1.5-A2 音量三件套/分离音频（testid 待 QA-1 契约 v2 冻结）
  clipAudioSection: 'studio-clip-audio-section',
  clipVolumeSlider: 'studio-clip-volume-slider',
  clipMutedCheckbox: 'studio-clip-muted-checkbox',
  detachAudioButton: 'studio-detach-audio-button',
  clipDetachedBadge: 'studio-clip-detached-badge',
  audioInspectorTitle: 'studio-audio-inspector-title',
  audioBlockVolumeSlider: 'studio-audio-block-volume-slider',
  audioBlockMutedCheckbox: 'studio-audio-block-muted-checkbox',
  blockUnlinkedBadge: 'studio-block-unlinked-badge',

  /* 播放器 / 花字（§2.6） */
  player: 'studio-player',
  playerStage: 'studio-player-stage',
  playerFrame: 'studio-player-frame',
  playerVideo: 'studio-player-video',
  playerEmpty: 'studio-player-empty',
  previewImport: 'studio-preview-import',
  captionOverlay: 'studio-caption-overlay',
  transport: 'studio-transport',
  time: 'studio-time',
  prevButton: 'studio-prev-button',
  nextButton: 'studio-next-button',
  playButton: 'studio-play-button',
  fullscreenButton: 'studio-fullscreen-button',
  ratioSelect: 'studio-ratio-select',

  /* 面板（§2.7） */
  editPanel: 'studio-edit-panel',
  splitClipButton: 'studio-split-clip-button',
  editHint: 'studio-edit-hint',
  // M1.5-A3（B5.2 拼接心智迁移，testid 待 QA-1 契约 v2 冻结）
  editJoinHint: 'studio-edit-join-hint',
  audioPanel: 'studio-audio-panel',
  musicRow: 'studio-music-row',
  musicPreviewButton: 'studio-music-preview-button',
  volumeSlider: 'studio-volume-slider',
  volumeValue: 'studio-volume-value',
  audioDisclaimer: 'studio-audio-disclaimer',
  musicAddButton: 'studio-music-add-button',
  musicSelectHint: 'studio-music-select-hint',
  captionPanel: 'studio-caption-panel',
  captionInput: 'studio-caption-input',
  captionAddButton: 'studio-caption-add-button',
  captionSelectHint: 'studio-caption-select-hint',
  fxGrid: 'studio-fx-grid',
  fxButton: 'studio-fx-button',
  aiPanel: 'studio-ai-panel',
  aiPromptInput: 'studio-ai-prompt-input',
  aiInsertButton: 'studio-ai-insert-button',
  aiUnconnectedBadge: 'studio-ai-unconnected-badge',

  /* M1.5-C3 视频导出对话框（PRD §B1.2 五态；QA-1 v2 契约） */
  exportVideoButton: 'studio-export-video-button',
  exportDialog: 'studio-export-dialog',
  exportSettings: 'studio-export-settings',
  exportSummary: 'studio-export-summary',
  exportResolution: 'studio-export-resolution',
  exportFormat: 'studio-export-format',
  exportPreflight: 'studio-export-preflight',
  exportStartButton: 'studio-export-start-button',
  exportProgress: 'studio-export-progress',
  exportCancelButton: 'studio-export-cancel-button',
  exportBgWarning: 'studio-export-bg-warning',
  exportSuccess: 'studio-export-success',
  exportAnotherButton: 'studio-export-another-button',
  exportDoneButton: 'studio-export-done-button',
  exportCancelled: 'studio-export-cancelled',
  exportRestartButton: 'studio-export-restart-button',
  exportError: 'studio-export-error',
  exportRetryButton: 'studio-export-retry-button',
  exportCompatRetryButton: 'studio-export-compat-retry-button',
  exportBackButton: 'studio-export-back-button',
  exportIssueAction: 'studio-export-issue-action',

  /* M0 别名（PLY-005 冻结别名，迁移完成前保留） */
  editorEmptyStateAlias: 'editor-empty-state',
} as const;

export type TestId = (typeof S)[keyof typeof S];

/* ── Tab 身份（SHELL-13 v2：FR-M15-05 后五枚举，join 已退役、edTool=1 不复用） ── */
export const TAB_IDS = ['materials', 'cut', 'ai', 'music', 'caption'] as const;
export type TabId = (typeof TAB_IDS)[number];

/* ── 冻结枚举 id（FR-10-2 / FR-11-5；与 @hrvs/constants 同源） ──── */
export const MUSIC_IDS = [
  'music-upbeat-commerce',
  'music-industrial-beat',
  'music-soft-ambient',
  'music-vibrant-newarrival',
  'music-brand-prelude',
  'music-tech-pulse',
  'music-chic-texture',
  'music-sourcing-march',
  'music-future-manufacturing',
  'music-warm-daily',
  'music-lively-newproduct',
  'music-global-business',
  'music-trendy-beat',
  'music-smart-factory',
  'music-shining-moment',
] as const;
export type MusicId = (typeof MUSIC_IDS)[number];

export const FX_IDS = [
  'fx-explosive-pop',
  'fx-bouncy-variety',
  'fx-golden-headline',
  'fx-neon-outline',
  'fx-bubble-tip',
  'fx-handwritten-accent',
  'fx-bluewhite-tech',
  'fx-red-impact',
  'fx-duotone-clash',
  'fx-cute-candy',
  'fx-hot-bestseller',
  'fx-flowing-gilt',
  'fx-minimal-business',
  'fx-energetic-bounce',
  'fx-neon-trend',
] as const;
export type FxId = (typeof FX_IDS)[number];

/** TC-PER-010 未知枚举回退默认值（验收单冻结）。 */
export const DEFAULT_MUSIC_ID: MusicId = 'music-upbeat-commerce';
export const DEFAULT_FX_ID: FxId = 'fx-explosive-pop';
/** TC-PER-001 / 演示幕 8 常用：第 5 首「品牌序章」= music-brand-prelude。 */
export const DEMO_MUSIC_ID: MusicId = 'music-brand-prelude';
/** TC-PER-001 常用：样式 3「霓虹描边」= fx-neon-outline（fx3）。 */
export const DEMO_FX_ID: FxId = 'fx-neon-outline';

/* ── 冻结文案（验收单/契约；动态部分用正则） ────────────────────── */
export const COPY = {
  // 契约冻结语义「已跳过 N 个非视频文件」；最终装配实现为合并 success Toast
  // 「已导入 N 个视频，跳过 M 个非视频文件」（少“已”、合并展示），QA2-02 按语义子串断言，
  // 文案偏差登记 PM 完整性预审（不改产品代码）。
  toastSkipNonVideo: /跳过 \d+ 个非视频文件/,
  toastInvalidTrim: '请输入有效裁剪范围',
  toastTrimAdjusted: (name: string, seconds: string): RegExp =>
    new RegExp(
      `素材「${escapeRegExp(name)}」实际时长 ${escapeRegExp(seconds)} 秒，裁剪终点已自动调整`,
    ),
  toastSaved: '已保存编辑方案至我的作品',
  toastEmptySave: '请先添加视频',
  toastBatchBlocked: '请先添加并编辑视频，再使用批量操作。',
  toastAiClipUnplayable: '示例片段无实际视频，无法播放。',
  toastAudioUnavailable: '当前浏览器无法播放合成音乐',
  toastTimelineAudioUnavailable: '当前浏览器无法播放合成音乐/分离音频',
  toastRestoreClipAudio: '已恢复原视频声音',
  libraryEmpty: '导入视频后，可预览、剪辑或拼接素材',
  inspectorEmpty: '选择时间轴片段，调整起止时间或片段顺序。',
  inspectorFoot: 'P1 演示 · AI 素材及最终渲染将在后续阶段接入',
  timelineNote:
    '支持片段裁剪、拼接、音乐试听及字幕效果预览；导出为编辑方案 JSON，非渲染成片。',
  playerEmptyCta: '点击导入素材，开启剪辑',
  audioDisclaimer: '合成试听示例，非正式商用曲库',
  emptyProjectToast: '请先导入视频',
  defaultCaption: '好生意 · 看得见',
  exportFilename: 'AI视频创作工具_编辑方案.json',
} as const;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* ── 定位工厂（身份属性联用，Q1-03 §1.1-2） ─────────────────────── */
export const byTestId = (page: Page, id: TestId): Locator =>
  page.getByTestId(id);

// SHELL-13：身份属性 data-studio-tab 为 M0 冻结锚点；最终装配未补 data-testid="studio-tab"，
// 故直接以身份属性定位（契约允许的稳定选择器；缺 testid 已登记 PM 预审）。
export const tab = (page: Page, id: TabId): Locator =>
  page.locator(`[data-studio-tab="${id}"]`);

export const clip = (page: Page, clipId: string): Locator =>
  page.locator(`[data-testid="${S.clip}"][data-clip-id="${clipId}"]`);

export const selectedClip = (page: Page): Locator =>
  page.locator(`[data-testid="${S.clip}"][data-selected="true"]`);

export const mediaCard = (page: Page, mediaId: string): Locator =>
  page.locator(`[data-testid="${S.mediaCard}"][data-media-id="${mediaId}"]`);

export const musicRow = (page: Page, musicId: MusicId): Locator =>
  page.locator(`[data-testid="${S.musicRow}"][data-music-id="${musicId}"]`);

export const fxButton = (page: Page, styleId: FxId): Locator =>
  page.locator(`[data-testid="${S.fxButton}"][data-style-id="${styleId}"]`);

export const trackSummary = (page: Page, kind: 'music' | 'caption'): Locator =>
  page.locator(`[data-testid="${S.trackSummary}"][data-track-kind="${kind}"]`);

/* M1.5-A1 四轨块（PRD §B2.5/§B2.6 testid 表） */
export const blockByKind = (page: Page, kind: string): Locator =>
  page.locator(`[data-testid="${S.block}"][data-block-kind="${kind}"]`);

export const blockById = (page: Page, blockId: string): Locator =>
  page.locator(`[data-testid="${S.block}"][data-block-id="${blockId}"]`);

export const musicBlockByTrack = (page: Page, musicId: string): Locator =>
  page.locator(
    `[data-testid="${S.block}"][data-block-kind="music"][data-music-id="${musicId}"]`,
  );

export const captionAddButton = (page: Page): Locator =>
  page.getByTestId(S.captionAddButton);

export const musicAddButton = (page: Page, musicId: string): Locator =>
  musicRow(page, musicId as MusicId).getByTestId(S.musicAddButton);

export const toastByMessage = (page: Page, message: string | RegExp): Locator =>
  page.getByTestId(S.toastItem).filter({
    has: page.getByTestId(S.toastMessage).filter({ hasText: message }),
  });

/* ── 只读状态读取（显式等待锚点，禁 sleep；Q1-03 §1.4/HOOK-03） ─── */
export async function clipIdsInOrder(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const nodes = document.querySelectorAll<HTMLElement>(
      '[data-testid="studio-clip"][data-clip-id]',
    );
    return Array.from(nodes, (n) => n.dataset.clipId as string);
  });
}

// 注意：window.__hrvsDebug 的方法必须在浏览器内调用（evaluate 会剥掉返回对象中的函数），
// 统一使用 ./debug.ts 的 debugHistoryDepth/debugProjectCount/... 包装。
