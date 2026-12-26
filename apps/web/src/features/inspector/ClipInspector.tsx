/**
 * DEV3-03 片段属性 Inspector（FR-07；Q1-03 v0.9 §2.5 INSP-01～10）。
 *
 * 边界与接线（任务书 / WBS DEV3-03）：
 * - 仅本目录可写；不改 features/shell 的 M0 InspectorPanel——DEV5-04 集成期
 *   以 `<ClipInspector kernel={kernel} />` 替换壳骨架（组合根在 bootstrap，
 *   本任务不经手）。
 * - 片段身份来自内核会话态 `selectedClipId` + 文档态 `clips.find(id)` 派生，
 *   禁止下标贯穿（Q1-03 §1.2）。
 * - 提交唯一写路径是 core `createTrimClipCommand` → `kernel.dispatch`：
 *   非法组合工厂返回 ok:false，不写文档、不入历史，仅 Toast + 字段错误。
 * - 不直接操作 `<video>`；媒体时长上界读内核媒体描述符（探测回写通道）。
 *
 * M1.5-A2：
 * - 裁剪表单下挂 ClipAudioSection（原声音量/静音/分离音频，FR-M15-04①/§B6）；
 * - 选中音频块时本槽切换为 AudioBlockInspector 上下文（FR-M15-04③/§B4.3），
 *   块选中是 app 层会话态（BlockSelectionContext），不进 core SessionState。
 */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, JSX, KeyboardEvent } from 'react';

import { createTrimClipCommand } from '@hrvs/core';
import type { Clip, KernelInstance, MediaId } from '@hrvs/core';

import { Button, NumberInput, useToast } from '../../components/ui';
import {
  useKernelDocument,
  useKernelSession,
} from '../../bootstrap/kernelBinding';
import { useBlockSelection } from '../timeline/BlockSelectionContext';
import {
  inputSecondsToGridMs,
  mapTrimRejection,
  msToInputSeconds,
  resolveEndUpperBoundMs,
  TRIM_STEP_SECONDS,
} from './trimDraft';
import type { TrimFieldError } from './trimDraft';
import { useMediaDescriptor } from './useMediaDescriptor';
import { ClipAudioSection } from './ClipAudioSection';
import { AudioBlockInspector } from './AudioBlockInspector';
import styles from './ClipInspector.module.css';

export interface ClipInspectorProps {
  /**
   * 真实编辑器内核（DEV1-02 `createEditorKernel()` 返回的 KernelInstance：
   * 比 EditorKernel 多媒体描述符订阅面，供终点 max 上界派生）。
   * DEV5-04 在组合根创建并注入；组件测试直接构造真实内核。
   */
  kernel: KernelInstance;
  /** TL-11：启动恢复缺失的 mediaId 集合（透传分离按钮 missing 态）。 */
  missingMediaIds?: ReadonlySet<MediaId> | undefined;
}

interface TrimDraftState {
  /** 起点输入框的秒域草稿（NumberInput 原样回传，提交时才吸附栅格）。 */
  readonly startSec: number;
  /** 终点输入框的秒域草稿。 */
  readonly endSec: number;
}

function draftFromClip(clip: Clip): TrimDraftState {
  return {
    startSec: msToInputSeconds(clip.trim.sourceStartMs),
    endSec: msToInputSeconds(clip.trim.sourceEndMs),
  };
}

/**
 * 片段属性面板根。始终渲染 INSP-01 `<aside>` 与 INSP-04 底部说明；
 * 选中音频块时切换为音频块上下文；无选中（含 selectedClipId 指向已不存在
 * 片段的防御情形）渲染 INSP-02 引导，选中片段时渲染 INSP-05 裁剪表单。
 */
export function ClipInspector({
  kernel,
  missingMediaIds,
}: ClipInspectorProps): JSX.Element {
  const doc = useKernelDocument(kernel);
  const session = useKernelSession(kernel);
  const blockSelection = useBlockSelection();

  // 音频块上下文优先（TC-M15-032）：选中音频块且块仍存在于文档。
  const selectedAudioBlock =
    blockSelection?.kind === 'audio'
      ? (doc.audioBlocks.find((block) => block.id === blockSelection.id) ??
        null)
      : null;
  if (selectedAudioBlock !== null) {
    return <AudioBlockInspector kernel={kernel} block={selectedAudioBlock} />;
  }

  // 稳定 id 派生（非下标）：选中 id 在内核命令/undo/redo 中原子维护。
  const selectedClip =
    doc.clips.find((clip) => clip.id === session.selectedClipId) ?? null;

  return (
    <aside
      className={styles.inspector}
      data-testid="studio-inspector"
      aria-label="片段属性"
      data-inspector-context="clip"
    >
      <div className={styles.head}>片段属性</div>
      <div className={styles.body}>
        {selectedClip === null ? (
          <div className={styles.empty} data-testid="studio-inspector-empty">
            选择时间轴片段，调整起止时间或片段顺序。
          </div>
        ) : (
          <>
            {/* key=clip.id：切换片段时表单状态整体重建（稳定身份，非下标）。 */}
            <TrimForm
              key={selectedClip.id}
              kernel={kernel}
              clip={selectedClip}
            />
            <ClipAudioSection
              key={`audio-${selectedClip.id}`}
              kernel={kernel}
              clip={selectedClip}
              missingMediaIds={missingMediaIds}
            />
          </>
        )}
      </div>
      <div className={styles.foot} data-testid="studio-inspector-foot">
        P1 演示 · AI 素材及最终渲染将在后续阶段接入
      </div>
    </aside>
  );
}

interface TrimFormProps {
  readonly kernel: KernelInstance;
  readonly clip: Clip;
}

function TrimForm({ kernel, clip }: TrimFormProps): JSX.Element {
  const toast = useToast();
  const media = useMediaDescriptor(kernel, clip.mediaId);
  const endUpperBoundMs = resolveEndUpperBoundMs(media);

  const [draft, setDraft] = useState<TrimDraftState>(() => draftFromClip(clip));
  const [error, setError] = useState<TrimFieldError | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const committedStartMs = clip.trim.sourceStartMs;
  const committedEndMs = clip.trim.sourceEndMs;

  // 外部文档态变更（应用成功回写、undo/redo、探测钳制）后把草稿重新对齐
  // 内核整数毫秒；键入过程只更新本地 draft、clip.trim 引用不变，不会被重置。
  useEffect(() => {
    setDraft({
      startSec: msToInputSeconds(committedStartMs),
      endSec: msToInputSeconds(committedEndMs),
    });
    setError(null);
  }, [committedStartMs, committedEndMs]);

  // Q1-03 INSP-10 要求错误态对应输入框挂 aria-invalid="true"。DEV5-03 落地的
  // 共享 NumberInput 尚未透传 aria-invalid/ref，而本任务写边界禁止改
  // components/ui，故在表单作用域内同步该属性（React 不托管此属性，无渲染
  // 冲突）；DEV5-04 集成期共享组件补原生 prop 后可移除此 effect。
  useEffect(() => {
    const form = formRef.current;
    if (form === null) return;
    const sync = (testId: string, invalid: boolean): void => {
      const input = form.querySelector<HTMLInputElement>(
        `input[data-testid="${testId}"]`,
      );
      if (input === null) return;
      if (invalid) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    };
    const field = error?.field ?? null;
    sync('studio-trim-start-input', field === 'start' || field === 'form');
    sync('studio-trim-end-input', field === 'end' || field === 'form');
  }, [error]);

  const handleStartChange = (startSec: number): void => {
    setError(null); // INSP-10：下次合法输入清除错误态。
    setDraft((prev) => ({ ...prev, startSec }));
  };

  const handleEndChange = (endSec: number): void => {
    setError(null);
    setDraft((prev) => ({ ...prev, endSec }));
  };

  /** Esc 取消：草稿还原为已提交裁剪点并清除字段错误（FR-07-2 取消语义）。 */
  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setDraft(draftFromClip(clip));
      setError(null);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();

    // UI 秒域 → 整数毫秒（100ms 栅格吸附）；合法性裁决在内核工厂。
    const nextTrim = {
      sourceStartMs: inputSecondsToGridMs(draft.startSec),
      sourceEndMs: inputSecondsToGridMs(draft.endSec),
    };

    const result = createTrimClipCommand(
      kernel.getDocument(),
      { clipId: clip.id, prev: clip.trim, next: nextTrim },
      media,
    );

    if (!result.ok) {
      // FR-07-3 / Q1-03 INSP-09：冻结 Toast 文案 + INSP-10 字段错误；
      // 工厂返回 ok:false 时未 dispatch，文档态与历史条目均不变。
      setError(mapTrimRejection(result.reason));
      toast.error('请输入有效裁剪范围');
      return;
    }

    // 一次点击 = 一条 trimClip 历史（TC-UND-003）；selectionAfter 由命令声明。
    kernel.dispatch(result.command);
    setError(null);
    // 草稿对齐由 committed trim 变化的 effect 完成（含栅格吸附回显）。
  };

  return (
    <form
      ref={formRef}
      className={styles.form}
      data-testid="studio-trim-form"
      // 保留输入框 min/max/step 作为 Q1-03 INSP-07/08 契约属性与步进 UX，
      // 但关闭浏览器原生约束拦截：FR-07-3 要求非法组合进入内核毫秒域裁决并由
      // 应用输出冻结 Toast + INSP-10 字段错误（原生 bubble 会阻断该流程）。
      noValidate
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.nameBlock}>
        <span className={styles.fieldCaption}>片段名（只读）</span>
        {/* INSP-06：片段名只读展示，跟随素材文件名；非 input（FR-07-5）。 */}
        <div
          className={styles.clipName}
          data-testid="studio-inspector-clip-name"
          title={clip.name}
        >
          {clip.name}
        </div>
      </div>

      <NumberInput
        label="起点"
        unit="秒"
        step={TRIM_STEP_SECONDS}
        min={0}
        max={draft.endSec}
        value={draft.startSec}
        onValueChange={handleStartChange}
        testId="studio-trim-start-input"
      />

      <NumberInput
        label="终点"
        unit="秒"
        step={TRIM_STEP_SECONDS}
        min={draft.startSec}
        max={msToInputSeconds(endUpperBoundMs)}
        value={draft.endSec}
        onValueChange={handleEndChange}
        testId="studio-trim-end-input"
      />

      {/*
        乙SA 会签 Q1-03 §3.2 增补（v1.0 待 QA-1 编号入清单 INSP 段）：
        探测钳制标记的 Inspector 可见锚点；用户应用一次裁剪后 marker 清除、
        本节点随 trimAdjustedByProbe=false 移除（TC-IMP-015 reload 后仍在）。
      */}
      {clip.trimAdjustedByProbe ? (
        <p
          className={styles.adjustedHint}
          data-testid="studio-trim-adjusted-hint"
        >
          裁剪区间曾按素材实际时长自动调整；点击「应用裁剪」确认当前区间。
        </p>
      ) : null}

      {error !== null ? (
        <p
          className={styles.fieldError}
          role="alert"
          data-testid="studio-trim-field-error"
          data-field={error.field}
        >
          {error.message}
        </p>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        block
        data-testid="studio-trim-apply-button"
      >
        应用裁剪
      </Button>
    </form>
  );
}
