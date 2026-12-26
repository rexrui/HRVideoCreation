import { act, render, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { EditorKernel, SessionState } from '@hrvs/core';

import { useKernelSession } from './kernelBinding';

const BASE_SESSION: SessionState = {
  selectedClipId: null,
  playheadMs: 0,
  playing: false,
  zoom: 1,
  ratio: '9:16',
  activeTab: 'materials',
};

function SessionHarness({ kernel }: { kernel: EditorKernel }): JSX.Element {
  const session = useKernelSession(kernel);
  return <div data-testid="zoom">{session.zoom}</div>;
}

// 订阅点占位（任务书 §3）：验证 useSyncExternalStore 适配形状正确，
// DEV1-02/DEV5-04 注入真实 kernel 后组件即可订阅会话态。
describe('kernelBinding 订阅接缝', () => {
  it('useKernelSession 订阅 subscribeSession 并在通知后重读快照', () => {
    let listener: (() => void) | null = null;
    let snapshot: SessionState = BASE_SESSION;

    const kernel = {
      subscribeSession: vi.fn((cb: () => void) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
      getSession: vi.fn(() => snapshot),
    } as unknown as EditorKernel;

    render(<SessionHarness kernel={kernel} />);

    expect(screen.getByTestId('zoom')).toHaveTextContent('1');
    expect(kernel.subscribeSession).toHaveBeenCalledTimes(1);

    snapshot = { ...BASE_SESSION, zoom: 2 };
    act(() => {
      listener?.();
    });

    expect(screen.getByTestId('zoom')).toHaveTextContent('2');
  });
});
