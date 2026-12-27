import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { IconButton } from './IconButton';
import { Modal } from './Modal';
import { NumberInput } from './NumberInput';
import { Slider } from './Slider';
import { ToastProvider, useToast } from './Toast';
import { Tooltip } from './Tooltip';

describe('Button / IconButton', () => {
  it('Button 透传 variant、type 与点击', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="primary" type="submit" onClick={onClick}>
        保存
      </Button>,
    );
    const button = screen.getByRole('button', { name: '保存' });
    expect(button).toHaveAttribute('type', 'submit');
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('Button disabled 不触发点击', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        禁用
      </Button>,
    );
    await user.click(screen.getByRole('button', { name: '禁用' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('IconButton 强制 aria-label 并作为 title 兜底', () => {
    render(<IconButton label="关闭" icon="×" />);
    expect(screen.getByRole('button', { name: '关闭' })).toHaveAttribute(
      'title',
      '关闭',
    );
  });
});

describe('Tooltip', () => {
  it('渲染 role=tooltip 文案并把 id 关联到触发器', () => {
    render(
      <Tooltip content="工作台将在后续阶段开放">
        <button type="button">返回工作台</button>
      </Tooltip>,
    );
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('工作台将在后续阶段开放');
    expect(screen.getByRole('button', { name: '返回工作台' })).toHaveAttribute(
      'aria-describedby',
      tooltip.id,
    );
  });
});

describe('Slider / NumberInput', () => {
  it('Slider 以 number 回传变更并暴露 aria-label', () => {
    const onChange = vi.fn();
    render(
      <Slider label="音量" value={35} min={0} max={100} onChange={onChange} />,
    );
    const slider = screen.getByLabelText('音量') as HTMLInputElement;
    expect(slider.value).toBe('35');
    fireEvent.change(slider, { target: { value: '70' } });
    expect(onChange).toHaveBeenCalledWith(70);
  });

  it('NumberInput 回传有限数字', () => {
    const onValueChange = vi.fn();
    render(
      <NumberInput label="结束秒" value={5} onValueChange={onValueChange} />,
    );
    const input = screen.getByLabelText('结束秒') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '12.5' } });
    expect(onValueChange).toHaveBeenCalledWith(12.5);
  });
});

describe('EmptyState', () => {
  it('渲染标题/描述/动作与自定义 testid/标题层级', () => {
    render(
      <EmptyState
        testId="custom-empty"
        titleAs="h3"
        title="暂无素材"
        description="导入视频开始"
        action={<button type="button">导入</button>}
      />,
    );
    const region = screen.getByTestId('custom-empty');
    expect(within(region).getByRole('heading', { level: 3, name: '暂无素材' }));
    expect(screen.getByText('导入视频开始')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入' })).toBeInTheDocument();
  });
});

describe('Modal', () => {
  it('open=false 不渲染；open=true 渲染对话框、标题与页脚', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal open={false} title="批量操作" onClose={onClose}>
        内容
      </Modal>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      <Modal
        open
        title="批量操作"
        onClose={onClose}
        footer={<button type="button">确认</button>}
      >
        内容
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(
      screen.getByRole('heading', { name: '批量操作' }),
    ).toBeInTheDocument();
    expect(screen.getByText('内容')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认' })).toBeInTheDocument();
  });

  it('关闭按钮、Esc 与遮罩鼠标按下均触发 onClose', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Modal open title="对话框" onClose={onClose}>
        body
      </Modal>,
    );

    await user.click(screen.getByRole('button', { name: '关闭对话框' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    const backdrop = screen.getByRole('dialog').parentElement;
    if (!backdrop) {
      throw new Error('backdrop missing');
    }
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

function ToastHarness(): JSX.Element {
  const toast = useToast();
  return (
    <div>
      <button type="button" onClick={() => toast.success('已保存')}>
        success
      </button>
      <button type="button" onClick={() => toast.error('失败了')}>
        error
      </button>
      <button type="button" onClick={() => toast.warning('注意')}>
        warning
      </button>
    </div>
  );
}

describe('Toast', () => {
  it('经 provider 弹出 status/alert 提示并可手动关闭', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ToastHarness />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'success' }));
    const item = await screen.findByTestId('studio-toast-item');
    expect(item).toHaveAttribute('data-tone', 'success');
    expect(item).toHaveAttribute('role', 'status');
    expect(item).toHaveTextContent('已保存');

    await user.click(screen.getByRole('button', { name: '关闭提示' }));
    expect(screen.queryByTestId('studio-toast-item')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'error' }));
    const errorItem = await screen.findByRole('alert');
    expect(errorItem).toHaveTextContent('失败了');
  });

  it('useToast 在 Provider 外抛出明确错误', () => {
    const Broken = (): JSX.Element | null => {
      useToast();
      return null;
    };
    expect(() => render(<Broken />)).toThrow(/ToastProvider/);
  });
});
