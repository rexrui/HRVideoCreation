import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DndProbe } from './DndProbe';

/**
 * DEV5-01 首日 G0 验证：@dnd-kit/core 6 + @dnd-kit/sortable 9 在 React 19
 * 下可实际完成一次键盘排序（KeyboardSensor 走与鼠标相同的 onDragEnd 提交路径）。
 * happy-dom 无真实布局，按 ADR-0005 §2.2 的两槽位场景桩接 getBoundingClientRect。
 */
describe('DndProbe（dnd-kit × React 19 兼容性）', () => {
  beforeEach(() => {
    const rects = new Map<string, DOMRect>([
      [
        'clip-a',
        {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 200,
          bottom: 40,
          width: 200,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect,
      ],
      [
        'clip-b',
        {
          x: 0,
          y: 40,
          top: 40,
          left: 0,
          right: 200,
          bottom: 80,
          width: 200,
          height: 40,
          toJSON: () => ({}),
        } as DOMRect,
      ],
    ]);

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function mockRect(this: HTMLElement): DOMRect {
        const id = this.getAttribute('data-id');
        if (id) {
          const rect = rects.get(id);
          if (rect) {
            return rect;
          }
        }
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        } as DOMRect;
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders two sortable items under React 19', () => {
    render(<DndProbe />);

    expect(screen.getByText('片段 A')).toBeInTheDocument();
    expect(screen.getByText('片段 B')).toBeInTheDocument();
    expect(screen.getByTestId('sortable-order')).toHaveTextContent(
      '当前顺序：片段 A → 片段 B',
    );
  });

  it('reorders items through the KeyboardSensor path', async () => {
    render(<DndProbe />);

    const rows = screen.getAllByTestId('sortable-row');
    const first = rows[0];
    if (!first) {
      throw new Error('first sortable row missing');
    }
    first.focus();
    // 空格拾起（dnd-kit 在拾起后用 setTimeout 0 挂载后续键监听，需 flush）
    fireEvent.keyDown(first, { key: ' ', code: 'Space' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 方向下移动碰撞目标（ADR-0005 §2.2 键盘路径；drop 才提交）
    fireEvent.keyDown(first, { key: 'ArrowDown', code: 'ArrowDown' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('sortable-order')).toHaveTextContent(
      '当前顺序：片段 A → 片段 B',
    );
    // 空格放下：一次提交交换顺序
    fireEvent.keyDown(first, { key: ' ', code: 'Space' });

    expect(screen.getByTestId('sortable-order')).toHaveTextContent(
      '当前顺序：片段 B → 片段 A',
    );
  });
});
