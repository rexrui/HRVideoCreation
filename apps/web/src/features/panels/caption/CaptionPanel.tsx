/**
 * DEV3-04(2/2) 动态字幕/花字面板（FR-11；Q1-03 v1.0 §2.7.3 CAP-01～04）。
 *
 * 边界与接线（任务书 / WBS DEV3-04；TSR-5 乙SA 会签 §2）：
 * - 仅 apps/web/src/features/panels/caption/**；15 样式枚举经 fxStyles prop 注入
 *   （FX_STYLES 在 @hrvs/constants，DEV5-04 组合根传入；同 audio/DEV2-01 先例，
 *   本任务不改 package.json/bootstrap）。
 * - 文本输入是「提交型」：键入经内核 EditSession（begin/change）只做 provisional
 *   文档写入——播放器叠加层实时更新但不入 undo 栈；Enter/失焦 commit 物化 1 条
 *   setCaptionText（TC-UND-008）；Esc cancel 回退。
 * - 样式点击唯一规划器是 core 的 planCaptionStyleCommands：非空文本→1 条
 *   setCaptionStyle；空文本→按序 [setCaptionText(DEFAULT_CAPTION_TEXT),
 *   setCaptionStyle] 两条（FR-11-4 / TC-AUD-012 / TC-UND-009）。
 * - 点击按钮后 scrollIntoView({ block: 'nearest' })（CAP-04 / TC-AUD-014）。
 * - fx0–fx14 视觉 CSS 归 DEV3-02；本组件只挂冻结类名/枚举 id/内联枚举色，
 *   不复制 15 组花字 CSS。实时叠加层见同目录 CaptionOverlay（PLY-07，
 *   DEV5-04 挂到 PlayerStage 的 .edframe 内）。
 */
import { useRef } from 'react';
import type {
  ChangeEvent,
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';

import { getLegacyCaption, planCaptionStyleCommands } from '@hrvs/core';
import type { EditSession, KernelInstance } from '@hrvs/core';

import { useServices } from '../../../servicesContext';
import { useKernelDocument } from '../../../bootstrap/kernelBinding';
import { cx } from '../../../lib/cx';
import styles from './CaptionPanel.module.css';

/** 面板渲染所需的花字样式视图（结构子集，兼容 @hrvs/constants 的 FX_STYLES 行）。 */
export interface FxStyleView {
  /** 稳定枚举 id（fx-explosive-pop … fx-neon-trend）。 */
  readonly id: string;
  /** 样式名称（按钮文案，逐字冻结）。 */
  readonly label: string;
  /** 文字色（枚举冻结小写 hex；作为内联色，CSS 花字类可覆盖）。 */
  readonly color: string;
  /** 原型 CSS 类名 fx0–fx14（Q1 CAP-04/TC-AUD-010 类断言对象）。 */
  readonly fxClassName: string;
}

export interface CaptionPanelProps {
  /** 真实编辑器内核（DEV5-04 组合根创建；组件测试直接构造 createEditorKernel）。 */
  readonly kernel: KernelInstance;
  /** 15 组冻结花字样式（DEV5-04 以 FX_STYLES 注入；顺序由常量包单测冻结）。 */
  readonly fxStyles: readonly FxStyleView[];
}

type CaptionStyleId = NonNullable<
  ReturnType<typeof getLegacyCaption>['styleId']
>;

/**
 * 动态字幕面板（CAP-01～04）。
 * 根 testid=studio-caption-panel；标题「综艺动态花字 · 15组」；
 * 输入框 placeholder 精确「输入字幕」；2 列 15 样式网格。
 */
export function CaptionPanel({
  kernel,
  fxStyles,
}: CaptionPanelProps): JSX.Element {
  // 订阅文档态：EditSession provisional 写入、样式命令、undo/redo 都触发重渲染。
  const doc = useKernelDocument(kernel);

  // 进行中的文本编辑会话（Enter/blur 提交、Esc 取消；null=无会话）。
  const editRef = useRef<EditSession | null>(null);

  const { ids } = useServices();
  // M1.5 A0 单例投影：面板读写首个字幕块（无块时由兼容命令建全宽块）。
  const legacyCaption = getLegacyCaption(doc);
  const text = legacyCaption.text;
  const selectedStyleId = legacyCaption.styleId;

  const ensureSession = (): EditSession => {
    const existing = editRef.current;
    if (existing !== null) return existing;
    const session = kernel.beginEdit('setCaptionText');
    editRef.current = session;
    return session;
  };

  const handleFocus = (): void => {
    ensureSession();
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
    // 测试/编程触发 change 前可能没有 focus：防御性补开会话。
    const session = ensureSession();
    kernel.changeEdit(session, event.target.value);
  };

  const commitSession = (): void => {
    const session = editRef.current;
    if (session === null) return;
    editRef.current = null;
    kernel.commitEdit(session);
  };

  const cancelSession = (): void => {
    const session = editRef.current;
    if (session === null) return;
    editRef.current = null;
    kernel.cancelEdit(session);
  };

  const handleBlur = (): void => {
    // 失焦提交（TC-UND-008 提交路径之一）；点样式按钮的 mousedown 会先触发本回调，
    // 随后样式点击走 planner 时文档已为最新。
    commitSession();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitSession();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelSession();
    }
  };

  const handleSelectStyle = (
    event: ReactMouseEvent<HTMLButtonElement>,
    style: FxStyleView,
  ): void => {
    // 兜底提交可能仍在进行的文本会话（fireEvent.click 不保证先触发 blur）。
    commitSession();

    // FR-11-4：空文本时规划器返回 [默认文案, 样式] 两条；非空仅样式一条。
    const commands = planCaptionStyleCommands(
      kernel.getDocument(),
      ids,
      style.id as CaptionStyleId,
    );
    for (const command of commands) {
      kernel.dispatch(command);
    }

    // CAP-04 / TC-AUD-014：点击后该按钮滚入可见区（spy 断言 block:'nearest'）。
    event.currentTarget.scrollIntoView({ block: 'nearest' });
  };

  return (
    <section
      className={styles.panel}
      data-testid="studio-caption-panel"
      aria-label="动态字幕"
    >
      <h2 className={styles.title} data-testid="studio-panel-title">
        {`综艺动态花字 · ${fxStyles.length}组`}
      </h2>

      <input
        type="text"
        className={styles.input}
        data-testid="studio-caption-input"
        placeholder="输入字幕"
        value={text}
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />

      <div className={styles.grid} data-testid="studio-fx-grid">
        {fxStyles.map((style, index) => {
          const selected = selectedStyleId === style.id;
          return (
            <button
              key={style.id}
              type="button"
              className={cx(
                styles.fxButton,
                // TC-AUD-010：按钮携带冻结 fx0–fx14 类（类为被断言对象，定位走 testid/id）。
                style.fxClassName,
                selected && styles.fxButtonSelected,
              )}
              data-testid="studio-fx-button"
              data-style-id={style.id}
              data-fx-index={index}
              aria-pressed={selected}
              style={{ color: style.color }}
              onClick={(event) => handleSelectStyle(event, style)}
            >
              {style.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
