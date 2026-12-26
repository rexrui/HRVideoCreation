/**
 * DEV3-03 ClipInspector 组件测试（FR-07；Q1-03 v0.9 §2.5 INSP-01～10）。
 *
 * 覆盖任务书要求的三类工程态：空工程 / 合法裁剪提交 / 非法组合拒绝，
 * 另含选择派生（非下标）、100ms 栅格、Esc 取消、undo 跟随、探测调整标记。
 * 全部走真实 createEditorKernel + 真实 createTrimClipCommand 工厂；
 * 不渲染/不操作任何 <video>，不经过 bootstrap 装配。
 *
 * 交互范式：数字输入用 fireEvent.change（共享 NumberInput 测试同款），
 * 提交用 fireEvent.click 点击 submit 按钮（happy-dom 下 user-event 完整
 * 指针序列不触发隐式表单提交；真实 Chromium/E2E 由 QA2 覆盖点击路径）。
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createEditorKernel } from '@hrvs/core';
import type {
  Clip,
  ClipId,
  KernelInstance,
  MediaId,
  MediaRef,
  Project,
  ProjectId,
} from '@hrvs/core';

import { ToastProvider } from '../../components/ui';
import { ClipInspector } from './ClipInspector';

const PROJECT_ID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as ProjectId;
const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaId;
const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_aaaaaaaa-0002-4000-8000-000000000002' as ClipId;

function clip(id: ClipId, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: M1,
    aiPrompt: null,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function makeDoc(clips: readonly Clip[]): Project {
  return {
    id: PROJECT_ID,
    name: 'Inspector 测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function readyAsset(durationMs: number): MediaRef {
  return {
    mediaId: M1,
    name: 'a.mp4',
    mime: 'video/mp4',
    size: 100,
    ext: 'mp4',
    probeState: 'ready',
    durationMs,
    width: null,
    height: null,
    createdAt: 1,
  };
}

function setup(kernel: KernelInstance) {
  const utils = render(
    <ToastProvider>
      <ClipInspector kernel={kernel} />
    </ToastProvider>,
  );
  return utils;
}

function setNumber(testId: string, value: string): void {
  const input = screen.getByTestId(testId) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
}

function clickApply(): void {
  fireEvent.click(screen.getByTestId('studio-trim-apply-button'));
}

function startInput(): HTMLInputElement {
  return screen.getByTestId('studio-trim-start-input') as HTMLInputElement;
}
function endInput(): HTMLInputElement {
  return screen.getByTestId('studio-trim-end-input') as HTMLInputElement;
}

describe('ClipInspector 空工程 / 无选中（FR-07-6，INSP-01/02/04）', () => {
  it('空工程：渲染引导语、无裁剪表单、底部 P1 说明，且不渲染 video', () => {
    const kernel = createEditorKernel();
    const { container } = setup(kernel);

    expect(screen.getByTestId('studio-inspector')).toBeInTheDocument();
    const empty = screen.getByTestId('studio-inspector-empty');
    expect(empty).toHaveTextContent('选择时间轴片段，调整起止时间或片段顺序。');
    expect(screen.queryByTestId('studio-trim-form')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('studio-inspector-clip-name'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-inspector-foot')).toHaveTextContent(
      'P1 演示 · AI 素材及最终渲染将在后续阶段接入',
    );
    expect(container.querySelector('video')).toBeNull();
  });

  it('有片段但 selectedClipId=null：同样显示引导（选择由会话态派生，非下标）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1), clip(C2)]),
      session: { selectedClipId: null },
    });
    setup(kernel);

    expect(screen.getByTestId('studio-inspector-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('studio-trim-form')).not.toBeInTheDocument();
  });
});

describe('ClipInspector 选中派生与输入边界（FR-07-1/2，INSP-05～08）', () => {
  it('选中第二个片段时按 stable id 派生名称/裁剪值与 min/max/step（不用下标）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { name: 'first.mp4' }),
        clip(C2, {
          name: 'second.mp4',
          trim: { sourceStartMs: 1000, sourceEndMs: 4000 },
          trimState: 'confirmed',
        }),
      ]),
      session: { selectedClipId: C2 },
    });
    setup(kernel);

    // INSP-05/06
    expect(screen.getByTestId('studio-trim-form')).toBeInTheDocument();
    const nameNode = screen.getByTestId('studio-inspector-clip-name');
    expect(nameNode).toHaveTextContent('second.mp4');
    expect(nameNode.tagName).not.toBe('INPUT'); // 只读展示，非输入框

    // 回显内核整数毫秒 → 秒
    expect(startInput()).toHaveValue(1);
    expect(endInput()).toHaveValue(4);
    expect(startInput().step).toBe('0.1');
    expect(endInput().step).toBe('0.1');

    // INSP-07：起点 [0, 当前终点]
    expect(startInput().min).toBe('0');
    expect(startInput().max).toBe('4');
    // INSP-08：终点 [当前起点, 占位上限 5000ms]（未注册媒体描述符）
    expect(endInput().min).toBe('1');
    expect(endInput().max).toBe('5');
  });

  it('ready 资产：终点 max 取真实 durationMs（3000ms → 3 秒）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 3000 } }),
      ]),
      session: { selectedClipId: C1 },
    });
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: readyAsset(3000),
    });
    setup(kernel);

    expect(endInput().max).toBe('3');
  });
});

describe('ClipInspector 合法应用（FR-07-2/4，TC-UND-003）', () => {
  it('合法区间经 TrimClipCommand 提交：毫秒化、一条历史、文档更新', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      ]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '0.5');
    setNumber('studio-trim-end-input', '3');
    clickApply();

    const updated = kernel.getDocument().clips[0];
    expect(updated?.trim).toEqual({ sourceStartMs: 500, sourceEndMs: 3000 });
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
    expect(
      screen.queryByTestId('studio-trim-field-error'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-toast-item')).not.toBeInTheDocument();
  });

  it('秒域输入在提交时吸附 100ms 栅格（1.23s → 1200ms）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1)]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '1.23');
    clickApply();

    expect(kernel.getDocument().clips[0]?.trim.sourceStartMs).toBe(1200);
    // 提交回写后草稿回显吸附结果 1.2
    expect(startInput()).toHaveValue(1.2);
  });
});

describe('ClipInspector 非法拒绝（FR-07-3，INSP-09/10）', () => {
  it('start≥end：Toast 冻结文案 + data-field=form + 双输入 aria-invalid，无历史/文档不变', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      ]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '4');
    setNumber('studio-trim-end-input', '2');
    clickApply();

    // FB-03 / INSP-09 冻结 Toast 文案与 error tone
    const toastItem = screen.getByTestId('studio-toast-item');
    expect(toastItem).toHaveAttribute('data-tone', 'error');
    expect(toastItem).toHaveTextContent('请输入有效裁剪范围');

    // INSP-10 字段错误
    const fieldError = screen.getByTestId('studio-trim-field-error');
    expect(fieldError).toHaveAttribute('data-field', 'form');
    expect(startInput()).toHaveAttribute('aria-invalid', 'true');
    expect(endInput()).toHaveAttribute('aria-invalid', 'true');

    // 拒绝不写文档、不产生历史条目
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
    expect(kernel.getDocument().clips[0]?.trim).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 5000,
    });
  });

  it('负起点：data-field=start 且仅起点 aria-invalid，拒绝入库', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1)]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '-1');
    clickApply();

    expect(screen.getByTestId('studio-toast-item')).toHaveTextContent(
      '请输入有效裁剪范围',
    );
    expect(screen.getByTestId('studio-trim-field-error')).toHaveAttribute(
      'data-field',
      'start',
    );
    expect(startInput()).toHaveAttribute('aria-invalid', 'true');
    expect(endInput()).not.toHaveAttribute('aria-invalid');
    expect(kernel.getHistoryDepth().past).toBe(0);
    expect(kernel.getDocument().clips[0]?.trim.sourceStartMs).toBe(0);
  });

  it('终点超过 ready 时长（3000ms 输入 4s）：data-field=end 并拒绝', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 3000 } }),
      ]),
      session: { selectedClipId: C1 },
    });
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: readyAsset(3000),
    });
    setup(kernel);

    setNumber('studio-trim-end-input', '4');
    clickApply();

    expect(screen.getByTestId('studio-trim-field-error')).toHaveAttribute(
      'data-field',
      'end',
    );
    expect(endInput()).toHaveAttribute('aria-invalid', 'true');
    expect(startInput()).not.toHaveAttribute('aria-invalid');
    expect(kernel.getHistoryDepth().past).toBe(0);
    expect(kernel.getDocument().clips[0]?.trim.sourceEndMs).toBe(3000);
  });

  it('下次合法输入清除字段错误态（INSP-10）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1)]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '9');
    setNumber('studio-trim-end-input', '1');
    clickApply();
    expect(screen.getByTestId('studio-trim-field-error')).toBeInTheDocument();

    fireEvent.change(startInput(), { target: { value: '0.5' } });
    expect(
      screen.queryByTestId('studio-trim-field-error'),
    ).not.toBeInTheDocument();
    expect(startInput()).not.toHaveAttribute('aria-invalid');
  });
});

describe('ClipInspector Esc 取消与外部状态同步', () => {
  it('Esc 还原草稿到已提交裁剪点（不 dispatch）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 1000, sourceEndMs: 4000 } }),
      ]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '2.2');
    setNumber('studio-trim-end-input', '3.3');
    fireEvent.keyDown(startInput(), { key: 'Escape' });

    expect(startInput()).toHaveValue(1);
    expect(endInput()).toHaveValue(4);
    expect(kernel.getHistoryDepth().past).toBe(0);
  });

  it('非法提交后 Esc 同时清除字段错误与 aria-invalid', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1)]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '9');
    setNumber('studio-trim-end-input', '1');
    clickApply();
    expect(screen.getByTestId('studio-trim-field-error')).toBeInTheDocument();

    fireEvent.keyDown(endInput(), { key: 'Escape' });
    expect(
      screen.queryByTestId('studio-trim-field-error'),
    ).not.toBeInTheDocument();
    expect(startInput()).not.toHaveAttribute('aria-invalid');
    expect(endInput()).not.toHaveAttribute('aria-invalid');
    expect(startInput()).toHaveValue(0);
    expect(endInput()).toHaveValue(5);
  });

  it('undo 后表单草稿跟随内核回退（外部文档变更对齐）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1)]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    setNumber('studio-trim-start-input', '0.5');
    setNumber('studio-trim-end-input', '3');
    clickApply();
    expect(startInput()).toHaveValue(0.5);

    act(() => {
      kernel.undo();
    });

    expect(startInput()).toHaveValue(0);
    expect(endInput()).toHaveValue(5);
    expect(kernel.getDocument().clips[0]?.trim).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 5000,
    });
  });
});

describe('ClipInspector 探测调整标记（乙SA 会签 Q1-03 §3.2）', () => {
  it('trimAdjustedByProbe=true 显示 hint；应用裁剪后 marker 清除且 hint 移除', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, {
          trim: { sourceStartMs: 0, sourceEndMs: 3000 },
          trimState: 'adjusted',
          trimAdjustedByProbe: true,
        }),
      ]),
      session: { selectedClipId: C1 },
    });
    setup(kernel);

    expect(screen.getByTestId('studio-trim-adjusted-hint')).toBeInTheDocument();

    setNumber('studio-trim-end-input', '2.5');
    clickApply();

    expect(
      screen.queryByTestId('studio-trim-adjusted-hint'),
    ).not.toBeInTheDocument();
    const updated = kernel.getDocument().clips[0];
    expect(updated?.trimAdjustedByProbe).toBe(false);
    expect(updated?.trimState).toBe('confirmed');
    expect(updated?.trim.sourceEndMs).toBe(2500);
  });
});
