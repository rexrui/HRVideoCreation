import { useEffect } from 'react';

/**
 * 全局撤销/重做快捷键依赖的最小内核面。与 TimelineKernel 工具条按钮
 * （onUndo/onRedo → kernel.undo/redo）是同一通道：快捷键只调用这两个方法，
 * 命令、coalesce、历史栈语义全部复用内核，不另实现。
 */
export interface GlobalUndoRedoKernel {
  undo(): void;
  redo(): void;
}

/**
 * 事件目标是否为可文本编辑控件：input/textarea/select，或处于 contenteditable
 * （含编辑祖先内的嵌套节点）。命中时快捷键完全让位，保留浏览器原生撤销——
 * NumberInput/InlineProjectName/CaptionPanel 编辑态均渲染真实 input，自动覆盖。
 */
export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

/**
 * TC-UND-018 键盘通道（P0 热修），在 EditorShell 挂载一次：
 * - Cmd/Ctrl+Z（无 Shift）→ kernel.undo()
 * - Cmd/Ctrl+Shift+Z 与 Cmd/Ctrl+Y → kernel.redo()
 *
 * 只响应 z/y 组合：Space（播放按钮焦点/dnd 键盘排序）、方向键等不拦截；
 * 编辑控件聚焦时直接返回；preventDefault 仅在命中并派发 undo/redo 的分支内调用。
 */
export function useGlobalUndoRedo(
  kernel: GlobalUndoRedoKernel,
  options: { readonly enabled?: boolean } = {},
): void {
  const { enabled = true } = options;
  useEffect(() => {
    if (!enabled) return undefined;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      if (!(event.metaKey || event.ctrlKey)) return;

      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        kernel.undo();
      } else if (
        (key === 'z' && event.shiftKey) ||
        (key === 'y' && !event.shiftKey)
      ) {
        event.preventDefault();
        kernel.redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [kernel, enabled]);
}
