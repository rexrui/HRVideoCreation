import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from './App';

describe('App hash 路由（ADR-0002：不引路由库）', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it('默认进入 #editor 并渲染 Studio 应用壳', () => {
    render(<App />);
    expect(screen.getByTestId('studio-editor')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: '空项目', level: 1 }),
    ).toBeInTheDocument();
  });

  it('#dnd-probe 渲染 DEV5-01 验证页，hashchange 可切回编辑器', () => {
    render(<App />);
    expect(screen.getByTestId('studio-editor')).toBeInTheDocument();

    act(() => {
      window.location.hash = '#dnd-probe';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(
      screen.getByRole('heading', { name: /dnd-kit × React 19/ }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('studio-editor')).toBeNull();

    act(() => {
      window.location.hash = '';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByTestId('studio-editor')).toBeInTheDocument();
  });
});
