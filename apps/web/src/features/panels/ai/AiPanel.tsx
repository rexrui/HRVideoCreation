/**
 * DEV3-04(2/2) AI 素材面板（FR-12；Q1-03 v1.0 §2.7.4 AI-01～04）。
 *
 * 占位边界（任务书 / FR-12）：
 * - 无任何模型/网络调用；唯一生成出口是 AiGenerationPort（P1 实现
 *   bootstrap/localPorts.ts 的 LocalAiGeneration：确定性返回 5000ms 占位），
 *   端口可经 props 注入 fake（组件测试），缺省取 ServicesContext 的 app 服务。
 * - 「插入AI示例片段」经 createAddClipsCommand 追加一条 kind='ai-placeholder'
 *   Clip（无 src/Blob/mediaId），命令 selectionAfter 使新片段选中，一条 undo
 *   历史（FR-12-2 / FR-16-1① / TC-AI-001）。
 * - AI-04「未接入生成模型」标识常驻；render 端口 P1 为 UnsupportedRenderService，
 *   本面板不调用渲染端口。
 * - id 生成默认走 crypto.randomUUID（createBrowserClipId），测试可注入。
 */
import { useId, useRef, useState } from 'react';
import type { JSX } from 'react';

import { createAddClipsCommand } from '@hrvs/core';
import type { AiGenerationPort, ClipId, KernelInstance } from '@hrvs/core';

import { Button, useToast } from '../../../components/ui';
import { useServices } from '../../../servicesContext';
import {
  AI_DEFAULT_CLIP_NAME,
  createAiPlaceholderClip,
  createBrowserClipId,
} from './createAiPlaceholderClip';
import styles from './AiPanel.module.css';

export interface AiPanelProps {
  /** 真实编辑器内核（DEV5-04 组合根创建；组件测试直接构造 createEditorKernel）。 */
  readonly kernel: KernelInstance;
  /** 生成端口；缺省取 ServicesContext.ai（默认 LocalAiGeneration 占位实现）。 */
  readonly ai?: AiGenerationPort | undefined;
  /** clip id 生成器；缺省 clip_<crypto.randomUUID>，测试注入确定性 id。 */
  readonly createClipId?: (() => ClipId) | undefined;
}

/**
 * AI 素材面板（AI-01～04）。
 * 根 testid=studio-ai-panel；标题「AI视频素材生成」；多行描述框；
 * 插入主按钮；未接入标识。
 */
export function AiPanel({
  kernel,
  ai: aiProp,
  createClipId,
}: AiPanelProps): JSX.Element {
  const services = useServices();
  const toast = useToast();
  const textareaId = useId();

  const ai = aiProp ?? services.ai;
  const idFactoryRef = useRef<() => ClipId>(
    createClipId ?? createBrowserClipId,
  );

  const [prompt, setPrompt] = useState('');
  const [inserting, setInserting] = useState(false);

  const handleInsert = async (): Promise<void> => {
    // 端口为瞬时占位；inserting 仅挡住同一事件循环内的重复提交（双击）。
    if (inserting) return;
    setInserting(true);
    try {
      // FR-12-4：调用点经 AiGenerationPort 隔离；P1 实现不联网、不调模型。
      const result = await ai.generatePlaceholder({ prompt });
      const trimmedPrompt = prompt.trim();
      const clip = createAiPlaceholderClip({
        id: idFactoryRef.current(),
        prompt: trimmedPrompt,
        // 名称以 Q1 AI-03/FR-12-2 冻结口径为准（空→AI生成示例），不采用端口旧默认名。
        name: trimmedPrompt.length > 0 ? trimmedPrompt : AI_DEFAULT_CLIP_NAME,
        durationMs: result.durationMs,
      });

      const commandResult = createAddClipsCommand([clip]);
      if (!commandResult.ok) {
        toast.error('AI 示例片段插入失败，请重试');
        return;
      }
      // addClips 命令自带 selectionAfter=末条 id：新片段选中（FR-12-2）。
      kernel.dispatch(commandResult.command);
    } catch {
      // 占位端口理论上不 reject；保留显式用户可见降级，不产生未捕获异常。
      toast.error('AI 示例片段插入失败，请重试');
    } finally {
      setInserting(false);
    }
  };

  return (
    <section
      className={styles.panel}
      data-testid="studio-ai-panel"
      aria-label="AI视频素材生成"
    >
      <h2 className={styles.title} data-testid="studio-panel-title">
        AI视频素材生成
      </h2>

      <label className={styles.fieldLabel} htmlFor={textareaId}>
        AI素材描述
      </label>
      <textarea
        id={textareaId}
        className={styles.promptInput}
        data-testid="studio-ai-prompt-input"
        placeholder="例如：商品旋转展示"
        rows={4}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />

      <Button
        type="button"
        variant="primary"
        block
        data-testid="studio-ai-insert-button"
        disabled={inserting}
        onClick={() => {
          void handleInsert();
        }}
      >
        插入AI示例片段
      </Button>

      <span className={styles.badge} data-testid="studio-ai-unconnected-badge">
        未接入生成模型
      </span>
      <p className={styles.note}>
        当前仅插入固定 5 秒的 AI 占位片段（无实际视频）；AI
        生成能力将在后续阶段接入。
      </p>
    </section>
  );
}
