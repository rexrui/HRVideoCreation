import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { InlineProjectName } from './InlineProjectName';

describe('InlineProjectName（FR-01-3 / TC-SHL-002）', () => {
  it('点击名称进入编辑，Enter 提交 trim 后的名称', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<InlineProjectName name="新建视频" onCommit={onCommit} />);

    await user.click(screen.getByTestId('studio-project-name'));
    const input = screen.getByTestId(
      'studio-project-name-input',
    ) as HTMLInputElement;
    expect(input).toHaveValue('新建视频');

    await user.clear(input);
    await user.type(input, '  演示作品 A  ');
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledWith('演示作品 A');
    expect(
      screen.queryByTestId('studio-project-name-input'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-project-name')).toHaveTextContent(
      '新建视频',
    );
  });

  it('失焦等价提交', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<InlineProjectName name="旧名称" onCommit={onCommit} />);

    await user.click(screen.getByTestId('studio-project-name'));
    const input = screen.getByTestId('studio-project-name-input');
    await user.clear(input);
    await user.type(input, '失焦提交名');
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledWith('失焦提交名');
  });

  it('空/纯空白提交被拒绝并显示 role=alert，名称不变', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<InlineProjectName name="保留名" onCommit={onCommit} />);

    await user.click(screen.getByTestId('studio-project-name'));
    const input = screen.getByTestId('studio-project-name-input');
    await user.clear(input);
    await user.type(input, '   ');
    await user.keyboard('{Enter}');

    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-project-name-error')).toHaveTextContent(
      '不能为空',
    );
    // 仍处于编辑态
    expect(screen.getByTestId('studio-project-name-input')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-project-name')).toHaveTextContent(
      '保留名',
    );
  });

  it('51 字符被拒绝（≤50），Esc 取消保持原值', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<InlineProjectName name="原名" onCommit={onCommit} />);

    await user.click(screen.getByTestId('studio-project-name'));
    const input = screen.getByTestId('studio-project-name-input');
    await user.clear(input);
    await user.type(input, '长'.repeat(51));
    await user.keyboard('{Enter}');

    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-project-name-error')).toHaveTextContent(
      '不能超过 50 个字符（当前 51）',
    );

    await user.keyboard('{Escape}');
    expect(screen.getByTestId('studio-project-name')).toHaveTextContent('原名');
  });

  it('50 字符边界通过', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<InlineProjectName name="原名" onCommit={onCommit} />);

    await user.click(screen.getByTestId('studio-project-name'));
    const input = screen.getByTestId('studio-project-name-input');
    const name50 = '字'.repeat(50);
    await user.clear(input);
    await user.type(input, name50);
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledWith(name50);
  });

  it('Esc 取消修改且不提交', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<InlineProjectName name="原始" onCommit={onCommit} />);

    await user.click(screen.getByTestId('studio-project-name'));
    await user.type(
      screen.getByTestId('studio-project-name-input'),
      '未确认的修改',
    );
    await user.keyboard('{Escape}');

    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-project-name')).toHaveTextContent('原始');
  });
});
