/**
 * B7 编辑效率全局快捷键（FR-M15-07，TC-M15-039），与 useGlobalUndoRedo
 * （TC-UND-018）同托管方式：EditorShell 挂载一次，window keydown 单通道。
 *
 * 统一让位规则（PRD §B7）：
 * - 焦点在 input/textarea/select/contenteditable → 全部让位（复用
 *   useGlobalUndoRedo 的 isEditableKeyboardTarget，浏览器原生编辑不被打断）；
 * - event.defaultPrevented / stopPropagation → 让位：dnd-kit 键盘排序 Space
 *   激活手势与块 ←/→ 移动都会拦截事件，排序手势中快捷键不破坏手势；
 * - Space 且 activeElement 是 BUTTON → 让位给浏览器原生按钮激活，不双触发；
 * - 任意 Alt 组合让位。
 *
 * 键位（M15-T3：分割仅 Ctrl/Cmd+B，不绑单键 S）：
 * - Space / K：播放/暂停（等价 studio-play-button，AI 片段 Toast 口径不变）
 * - J/L、↑/↓：上一段/下一段（切换选中+定位、不自动播放、首末夹紧不循环）
 * - Ctrl/Cmd+B：播放位置分割（中点回退口径由 core 工厂负责）
 * - Delete/Backspace：删除选中（优先块：music/caption 普通删除、audio linked
 *   走 restoreClipAudio；无块选中则删选中视频片段）
 * - ←/→：播放头步进 100ms，Shift 10ms，整数毫秒钳 [0,totalMs]，只 seek 不改播放态
 */
import { useEffect, useRef } from 'react';

import { isEditableKeyboardTarget } from './useGlobalUndoRedo';

export const PLAYHEAD_STEP_MS = 100;
export const PLAYHEAD_FINE_STEP_MS = 10;

export interface EditorShortcutsHandlers {
  /** Space/K：等价主播放按钮（PlaybackController.toggle）。 */
  onTogglePlay: () => void;
  /** J/L/↑/↓：上一段/下一段（direction=-1|1）。 */
  onSelectAdjacent: (direction: -1 | 1) => void;
  /** Ctrl/Cmd+B：播放位置分割。 */
  onSplit: () => void;
  /** Delete/Backspace：删选中块（优先）或选中片段。 */
  onDeleteSelection: () => void;
  /** ←/→：播放头相对步进（调用方负责钳制与只 seek 不播放）。 */
  onNudgePlayhead: (deltaMs: number) => void;
}

/**
 * Space 是否应让位给原生按钮激活（按钮聚焦时空格不双触发）。
 * 块是 div[role=button]（非 BUTTHON 标签），空格仍走全局播放/暂停。
 */
export function isNativeButtonActivation(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.tagName === 'BUTTON';
}

/**
 * 纯键位裁定（无副作用，便于单测）：返回该事件应触发的动作名。
 * 'yield' = 让位不处理；'preventDefault' 由调用方在派发动作前统一调用。
 */
export type EditorShortcutAction =
  | 'yield'
  | 'toggle-play'
  | 'prev'
  | 'next'
  | 'split'
  | 'delete'
  | 'nudge-left'
  | 'nudge-right'
  | 'nudge-left-fine'
  | 'nudge-right-fine';

export interface ResolveInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
  readonly target: EventTarget | null;
}

export function resolveEditorShortcut(
  event: ResolveInput,
): EditorShortcutAction {
  if (event.defaultPrevented || event.altKey) return 'yield';
  if (isEditableKeyboardTarget(event.target)) return 'yield';

  const hasModifier = event.ctrlKey || event.metaKey;
  if (hasModifier) {
    // 仅 Ctrl/Cmd+B 归本通道；其余组合（Cmd+Z 等）归各自监听者。
    return event.key.toLowerCase() === 'b' && !event.shiftKey
      ? 'split'
      : 'yield';
  }

  const key = event.key;

  // 按住自动重复：开关类/离散动作只响应首键，避免连按抖动；方向键允许连续步进。
  const discrete = event.repeat;

  if (key === ' ' || key === 'Spacebar') {
    if (isNativeButtonActivation(event.target)) return 'yield';
    return discrete ? 'yield' : 'toggle-play';
  }
  if (!event.shiftKey && !discrete && key.toLowerCase() === 'k') {
    return 'toggle-play';
  }
  if (!event.shiftKey && !discrete && key.toLowerCase() === 'j') {
    return 'prev';
  }
  if (!event.shiftKey && !discrete && key.toLowerCase() === 'l') {
    return 'next';
  }
  if (!discrete && (key === 'Delete' || key === 'Backspace')) {
    return 'delete';
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const direction = key === 'ArrowLeft' ? 'left' : 'right';
    return event.shiftKey
      ? (`nudge-${direction}-fine` as EditorShortcutAction)
      : (`nudge-${direction}` as EditorShortcutAction);
  }
  if (!event.shiftKey && key === 'ArrowUp') return discrete ? 'yield' : 'prev';
  if (!event.shiftKey && key === 'ArrowDown') {
    return discrete ? 'yield' : 'next';
  }
  return 'yield';
}

/** B7 全局快捷键托管；handlers 经 ref 读最新闭包，监听只挂一次。 */
export function useEditorShortcuts(
  handlers: EditorShortcutsHandlers,
  options: { readonly enabled?: boolean } = {},
): void {
  const handlersRef = useLatestHandlers(handlers);
  // M1.5-C3：导出模态锁定期间整体让位（historyDepth 不变，TC-M15-010）。
  const enabledRef = useRef(options.enabled ?? true);
  enabledRef.current = options.enabled ?? true;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!enabledRef.current) return;
      const action = resolveEditorShortcut(event);
      if (action === 'yield') return;
      event.preventDefault();
      const current = handlersRef.current;
      switch (action) {
        case 'toggle-play':
          current.onTogglePlay();
          break;
        case 'prev':
          current.onSelectAdjacent(-1);
          break;
        case 'next':
          current.onSelectAdjacent(1);
          break;
        case 'split':
          current.onSplit();
          break;
        case 'delete':
          current.onDeleteSelection();
          break;
        case 'nudge-left':
          current.onNudgePlayhead(-PLAYHEAD_STEP_MS);
          break;
        case 'nudge-right':
          current.onNudgePlayhead(PLAYHEAD_STEP_MS);
          break;
        case 'nudge-left-fine':
          current.onNudgePlayhead(-PLAYHEAD_FINE_STEP_MS);
          break;
        case 'nudge-right-fine':
          current.onNudgePlayhead(PLAYHEAD_FINE_STEP_MS);
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handlersRef]);
}

function useLatestHandlers(handlers: EditorShortcutsHandlers): {
  readonly current: EditorShortcutsHandlers;
} {
  const ref = useRef(handlers);
  ref.current = handlers;
  return ref;
}
