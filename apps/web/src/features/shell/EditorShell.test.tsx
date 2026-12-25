import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { EditorShell } from './EditorShell';

// SA-03 评审 P1-1：M0 骨架必须有真实单测在跑（非 --passWithNoTests 空转）。
describe('EditorShell', () => {
  it('renders the #editor empty state', () => {
    render(<EditorShell />);

    expect(screen.getByTestId('editor-empty-state')).toBeInTheDocument();
    expect(screen.getByText('空项目')).toBeInTheDocument();
  });
});
