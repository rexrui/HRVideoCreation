import type { JSX, ReactNode } from 'react';

/**
 * 左侧工具轨 6 Tab 契约（FR-02-1/2，TC-SHL-001；原型 railButton/icons L1223/1227）。
 * 顺序、key、data-edtool 映射与原型逐字对齐，QA 选择器清单（TSR-5）以此为准。
 */
export type ShellTabId =
  'materials' | 'cut' | 'join' | 'ai' | 'music' | 'caption';

export type TabPanelKind = 'material-grid' | 'function-panel';

export interface ShellTabMeta {
  readonly id: ShellTabId;
  /** 工具轨文案（FR-02-1 顺序固定）。 */
  readonly label: string;
  /** 素材库面板标题（原型 tab() 的标题映射 L1229）。 */
  readonly libraryTitle: string;
  /** 原型 data-edtool 序号（素材 Tab 无该属性）。 */
  readonly edTool?: 0 | 1 | 2 | 3 | 4 | 5;
  /** material-grid=素材网格；function-panel=#edoptions 功能面板。 */
  readonly panel: TabPanelKind;
  /** 功能面板占位说明（后续 DEV3/DEV2 任务填充真实面板）。 */
  readonly placeholder: string;
  readonly icon: ReactNode;
}

function RailIcon({ children }: { children: ReactNode }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width="23"
      height="23"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const iconMaterial = (
  <RailIcon>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="m10 8 6 4-6 4z" />
  </RailIcon>
);

const iconCut = (
  <RailIcon>
    <circle cx="6" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="m8 8 13 13M8 16 21 3M14 10l-3 3" />
  </RailIcon>
);

const iconJoin = (
  <RailIcon>
    <rect x="2" y="6" width="8" height="12" rx="2" />
    <rect x="14" y="6" width="8" height="12" rx="2" />
    <path d="M10 12h4" />
  </RailIcon>
);

const iconAi = (
  <RailIcon>
    <path d="m12 2 2.5 6.5L21 11l-6.5 2.5L12 20l-2.5-6.5L3 11l6.5-2.5zM20 2v5M17.5 4.5h5" />
  </RailIcon>
);

const iconMusic = (
  <RailIcon>
    <path d="M9 18V5l11-2v13M9 9l11-2" />
    <ellipse cx="6" cy="18" rx="3" ry="2.5" />
    <ellipse cx="17" cy="16" rx="3" ry="2.5" />
  </RailIcon>
);

const iconCaption = (
  <RailIcon>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 9h10M12 9v7M9 16h6" />
  </RailIcon>
);

export const SHELL_TABS: readonly ShellTabMeta[] = [
  {
    id: 'materials',
    label: '素材',
    libraryTitle: '我的素材',
    panel: 'material-grid',
    placeholder: '',
    icon: iconMaterial,
  },
  {
    id: 'cut',
    label: '视频剪辑',
    libraryTitle: '视频剪辑',
    edTool: 0,
    panel: 'function-panel',
    placeholder:
      '剪辑辅助面板：在播放位置分割、裁剪与片段排序（分割能力随 DEV2-02 / DEV3 接入）。',
    icon: iconCut,
  },
  {
    id: 'join',
    label: '视频拼接',
    libraryTitle: '我的素材',
    edTool: 1,
    panel: 'material-grid',
    placeholder: '',
    icon: iconJoin,
  },
  {
    id: 'ai',
    label: 'AI素材',
    libraryTitle: 'AI视频素材生成',
    edTool: 3,
    panel: 'function-panel',
    placeholder:
      'AI 素材面板：输入描述生成固定 5 秒的 AI 占位片段（FR-12，DEV3-04 接入；本地端口已就位）。',
    icon: iconAi,
  },
  {
    id: 'music',
    label: '音频',
    libraryTitle: '音频',
    edTool: 4,
    panel: 'function-panel',
    placeholder:
      '广告配乐面板：15 首枚举曲目、音量与合成试听（FR-10，DEV3-04 / @hrvs/audio 接入）。',
    icon: iconMusic,
  },
  {
    id: 'caption',
    label: '动态字幕',
    libraryTitle: '动态字幕',
    edTool: 5,
    panel: 'function-panel',
    placeholder:
      '综艺花字动态字幕面板：15 种样式与字幕编辑（FR-11，DEV3-04 接入）。',
    icon: iconCaption,
  },
];

export function getShellTab(id: ShellTabId): ShellTabMeta {
  const meta = SHELL_TABS.find((tab) => tab.id === id);
  if (!meta) {
    throw new Error(`未知 ShellTabId: ${String(id)}`);
  }
  return meta;
}
