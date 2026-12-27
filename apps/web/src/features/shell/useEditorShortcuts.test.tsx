import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  PLAYHEAD_FINE_STEP_MS,
  PLAYHEAD_STEP_MS,
  resolveEditorShortcut,
  useEditorShortcuts,
} from './useEditorShortcuts';
import type { EditorShortcutsHandlers } from './useEditorShortcuts';

function resolve(
  init: KeyboardEventInit,
  target: EventTarget | null = document.body,
) {
  const event = new KeyboardEvent('keydown', {
    key: '',
    bubbles: true,
    cancelable: true,
    ...init,
  });
  return resolveEditorShortcut({
    key: event.key,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    repeat: event.repeat,
    defaultPrevented: event.defaultPrevented,
    target,
  });
}

describe('resolveEditorShortcut 键位裁定（B7-1~4）', () => {
  it('Space/K=播放暂停，J/L=上一段/下一段', () => {
    expect(resolve({ key: ' ' })).toBe('toggle-play');
    expect(resolve({ key: 'k' })).toBe('toggle-play');
    expect(resolve({ key: 'K' })).toBe('toggle-play');
    expect(resolve({ key: 'j' })).toBe('prev');
    expect(resolve({ key: 'l' })).toBe('next');
  });

  it('Ctrl/Cmd+B=分割；其余修饰键组合让位（单键 s 不分割，M15-T3）', () => {
    expect(resolve({ key: 'b', ctrlKey: true })).toBe('split');
    expect(resolve({ key: 'b', metaKey: true })).toBe('split');
    expect(resolve({ key: 's' })).toBe('yield');
    expect(resolve({ key: 'b' })).toBe('yield');
    expect(resolve({ key: 'b', ctrlKey: true, shiftKey: true })).toBe('yield');
  });

  it('Delete/Backspace=删除；方向键=步进/切段（Shift 细步进 10ms）', () => {
    expect(resolve({ key: 'Delete' })).toBe('delete');
    expect(resolve({ key: 'Backspace' })).toBe('delete');
    expect(resolve({ key: 'ArrowLeft' })).toBe('nudge-left');
    expect(resolve({ key: 'ArrowRight' })).toBe('nudge-right');
    expect(resolve({ key: 'ArrowLeft', shiftKey: true })).toBe(
      'nudge-left-fine',
    );
    expect(resolve({ key: 'ArrowRight', shiftKey: true })).toBe(
      'nudge-right-fine',
    );
    expect(resolve({ key: 'ArrowUp' })).toBe('prev');
    expect(resolve({ key: 'ArrowDown' })).toBe('next');
    expect(PLAYHEAD_STEP_MS).toBe(100);
    expect(PLAYHEAD_FINE_STEP_MS).toBe(10);
  });

  it('让位矩阵：input/textarea/select/contenteditable/Alt/defaultPrevented', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    expect(resolve({ key: ' ' }, input)).toBe('yield');
    expect(resolve({ key: 'Delete' }, input)).toBe('yield');
    expect(resolve({ key: 'b', ctrlKey: true }, input)).toBe('yield');
    expect(resolve({ key: 'ArrowLeft' }, input)).toBe('yield');

    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    expect(resolve({ key: ' ' }, editable)).toBe('yield');

    expect(resolve({ key: ' ', altKey: true })).toBe('yield');
    expect(resolve({ key: 'j', altKey: true })).toBe('yield');

    // dnd-kit 排序 Space 激活会先 preventDefault（document 监听先于 window）。
    const prevented = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    prevented.preventDefault();
    const action = resolveEditorShortcut({
      key: prevented.key,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      repeat: false,
      defaultPrevented: true,
      target: document.body,
    });
    expect(action).toBe('yield');
    document.body.removeChild(input);
  });

  it('Space 聚焦在 BUTTON 时让位给原生激活（不双触发）；div[role=button] 块不让位', () => {
    const button = document.createElement('button');
    button.type = 'button';
    document.body.appendChild(button);
    expect(resolve({ key: ' ' }, button)).toBe('yield');
    // K/J/L/Delete 等非按钮激活键仍归全局
    expect(resolve({ key: 'k' }, button)).toBe('toggle-play');
    expect(resolve({ key: 'Delete' }, button)).toBe('delete');

    const block = document.createElement('div');
    block.setAttribute('role', 'button');
    expect(resolve({ key: ' ' }, block)).toBe('toggle-play');
    document.body.removeChild(button);
  });

  it('按住重复：Space/K/Delete/J/L/↑/↓ 只响应首键；方向 ←/→ 允许连续步进', () => {
    expect(resolve({ key: ' ', repeat: true })).toBe('yield');
    expect(resolve({ key: 'k', repeat: true })).toBe('yield');
    expect(resolve({ key: 'Delete', repeat: true })).toBe('yield');
    expect(resolve({ key: 'j', repeat: true })).toBe('yield');
    expect(resolve({ key: 'ArrowUp', repeat: true })).toBe('yield');
    expect(resolve({ key: 'ArrowLeft', repeat: true })).toBe('nudge-left');
    expect(resolve({ key: 'ArrowRight', shiftKey: true, repeat: true })).toBe(
      'nudge-right-fine',
    );
  });
});

interface HandlerMocks {
  onTogglePlay: ReturnType<typeof vi.fn>;
  onSelectAdjacent: ReturnType<typeof vi.fn>;
  onSplit: ReturnType<typeof vi.fn>;
  onDeleteSelection: ReturnType<typeof vi.fn>;
  onNudgePlayhead: ReturnType<typeof vi.fn>;
}

function makeHandlers(): HandlerMocks {
  return {
    onTogglePlay: vi.fn(),
    onSelectAdjacent: vi.fn(),
    onSplit: vi.fn(),
    onDeleteSelection: vi.fn(),
    onNudgePlayhead: vi.fn(),
  };
}

function Harness({ handlers }: { handlers: EditorShortcutsHandlers }) {
  useEditorShortcuts(handlers);
  return (
    <div>
      <input aria-label="文本输入" />
      <button type="button" data-testid="focusable">
        工具栏按钮
      </button>
      <div role="button" tabIndex={0} data-testid="block">
        块
      </div>
    </div>
  );
}

describe('useEditorShortcuts window 派发', () => {
  it('window keydown 派发到对应 handler 且 preventDefault', () => {
    const {
      onTogglePlay,
      onSelectAdjacent,
      onSplit,
      onDeleteSelection,
      onNudgePlayhead,
    } = makeHandlers();
    render(
      <Harness
        handlers={{
          onTogglePlay,
          onSelectAdjacent,
          onSplit,
          onDeleteSelection,
          onNudgePlayhead,
        }}
      />,
    );

    const event = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);

    fireEvent.keyDown(window, { key: 'l' });
    expect(onSelectAdjacent).toHaveBeenCalledWith(1);
    fireEvent.keyDown(window, { key: 'j' });
    expect(onSelectAdjacent).toHaveBeenLastCalledWith(-1);
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(onSplit).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(onDeleteSelection).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onNudgePlayhead).toHaveBeenLastCalledWith(100);
    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });
    expect(onNudgePlayhead).toHaveBeenLastCalledWith(-10);
  });

  it('input 聚焦时输入空格不触发播放、不 preventDefault', () => {
    const { onTogglePlay } = makeHandlers();
    const rest = makeHandlers();
    render(<Harness handlers={{ ...rest, onTogglePlay }} />);
    const input = screen.getByLabelText('文本输入');
    const event = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(onTogglePlay).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});
