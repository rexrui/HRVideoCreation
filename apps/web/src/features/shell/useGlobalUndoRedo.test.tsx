import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderShell } from '../../test/renderShell';
import { useGlobalUndoRedo } from './useGlobalUndoRedo';
import type { GlobalUndoRedoKernel } from './useGlobalUndoRedo';

type KernelMock = GlobalUndoRedoKernel & {
  undo: ReturnType<typeof vi.fn>;
  redo: ReturnType<typeof vi.fn>;
};

function makeKernel(): KernelMock {
  return { undo: vi.fn(), redo: vi.fn() };
}

function Harness({ kernel }: { kernel: GlobalUndoRedoKernel }) {
  useGlobalUndoRedo(kernel);
  return (
    <div>
      <input aria-label="文本输入" />
      <div contentEditable data-testid="rich-editor" />
      <button type="button">播放</button>
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useGlobalUndoRedo TC-UND-018 键盘通道', () => {
  it('普通态 Cmd+Z 调用一次 kernel.undo 并 preventDefault', () => {
    const kernel = makeKernel();
    render(<Harness kernel={kernel} />);
    const event = new KeyboardEvent('keydown', {
      key: 'z',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);

    expect(kernel.undo).toHaveBeenCalledTimes(1);
    expect(kernel.redo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it.each<[string, KeyboardEventInit, 'undo' | 'redo']>([
    ['Ctrl+Z', { key: 'z', ctrlKey: true }, 'undo'],
    ['Ctrl+Shift+Z', { key: 'z', ctrlKey: true, shiftKey: true }, 'redo'],
    [
      'Cmd+Shift+Z（大写 Z）',
      { key: 'Z', metaKey: true, shiftKey: true },
      'redo',
    ],
    ['Ctrl+Y', { key: 'y', ctrlKey: true }, 'redo'],
  ])('%s 路由到 kernel.%s', (_label, init, channel) => {
    const kernel = makeKernel();
    render(<Harness kernel={kernel} />);

    fireEvent.keyDown(window, init);

    expect(kernel.undo).toHaveBeenCalledTimes(channel === 'undo' ? 1 : 0);
    expect(kernel.redo).toHaveBeenCalledTimes(channel === 'redo' ? 1 : 0);
  });

  it('input 聚焦时不调用、不 preventDefault（浏览器原生撤销让位）', () => {
    const kernel = makeKernel();
    render(<Harness kernel={kernel} />);
    const input = screen.getByLabelText('文本输入');
    const event = new KeyboardEvent('keydown', {
      key: 'z',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });

    input.dispatchEvent(event);

    expect(kernel.undo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('contenteditable 目标同样让位', () => {
    const kernel = makeKernel();
    render(<Harness kernel={kernel} />);

    fireEvent.keyDown(screen.getByTestId('rich-editor'), {
      key: 'z',
      ctrlKey: true,
    });

    expect(kernel.undo).not.toHaveBeenCalled();
  });

  it('Space 等非 z/y 组合不触发撤销/重做（交播放器与 dnd 键盘逻辑）', () => {
    const kernel = makeKernel();
    render(<Harness kernel={kernel} />);

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });

    expect(kernel.undo).not.toHaveBeenCalled();
    expect(kernel.redo).not.toHaveBeenCalled();
  });

  it('卸载后移除 window 监听，无残留', () => {
    const kernel = makeKernel();
    const { unmount } = render(<Harness kernel={kernel} />);

    unmount();
    fireEvent.keyDown(window, { key: 'z', metaKey: true });

    expect(kernel.undo).not.toHaveBeenCalled();
  });
});

describe('EditorShell 装配 TC-UND-018', () => {
  it('全局 Cmd+Z 经 EditorShell 接到真实 kernel.undo（与工具条同一通道）', () => {
    const { services } = renderShell();
    const undoSpy = vi.spyOn(services.kernel, 'undo');

    fireEvent.keyDown(window, { key: 'z', metaKey: true });

    expect(undoSpy).toHaveBeenCalledTimes(1);
  });
});
