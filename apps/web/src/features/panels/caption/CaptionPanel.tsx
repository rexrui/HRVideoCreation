/**
 * M1.5-A1 动态字幕/花字面板（FR-11；PRD §B2.5「添加块」语义）。
 *
 * - 顶部「＋ 添加字幕」：播放头插 3000ms CaptionBlock（空文本，styleId null，
 *   pos 0.5/0.78；时钟跨度按 core max(total,3000)），选中并聚焦输入；
 *   空工程 Toast「请先导入视频」不产块。
 * - 输入框/样式网格作用于**当前选中字幕块**（app 层 BlockSelection）；
 *   未选块时输入框 disabled + 提示。
 * - 文本提交型 EditSession（begin 携 blockId；Enter/blur commit 物化 1 条
 *   setCaptionBlockText，Esc cancel 回退；切换选中块先隐式提交旧会话）。
 * - 样式点击：非空文本→1 条 setCaptionBlockStyle；空文本→先
 *   setCaptionBlockText(DEFAULT_CAPTION_TEXT) 再样式（FR-11-4 两条历史）。
 * - 点击按钮后 scrollIntoView({ block: 'nearest' })（CAP-04/TC-AUD-014）。
 */
import { useEffect, useRef } from 'react';
import type {
  ChangeEvent,
  JSX,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';

import {
  clampPlayheadMs,
  createAddCaptionBlockCommand,
  createSetCaptionBlockStyleCommand,
  createSetCaptionBlockTextCommand,
  totalMs,
} from '@hrvs/core';
import type {
  BlockId,
  CaptionBlock,
  EditSession,
  KernelInstance,
} from '@hrvs/core';
import {
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  DEFAULT_CAPTION_DURATION_MS,
  DEFAULT_CAPTION_TEXT,
  MIN_BLOCK_DURATION_MS,
} from '@hrvs/constants';
import type { FxId } from '@hrvs/constants';

import { useToast } from '../../../components/ui';
import { useServices } from '../../../servicesContext';
import { useKernelDocument } from '../../../bootstrap/kernelBinding';
import {
  useBlockSelection,
  useBlockSelectionStore,
} from '../../timeline/BlockSelectionContext';
import { cx } from '../../../lib/cx';
import styles from './CaptionPanel.module.css';

/** 空工程添加字幕块拦截（PRD §B2.5，TC-M15-025）。 */
export const EMPTY_PROJECT_TOAST = '请先导入视频';
/** 未选字幕块时输入区提示。 */
export const SELECT_BLOCK_HINT = '请在时间轴选择字幕块，或点击上方按钮添加';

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
  /** 真实编辑器内核（组件测试直接构造真实内核）。 */
  readonly kernel: KernelInstance;
  /** 15 组冻结花字样式（DEV5-04 以 FX_STYLES 注入）。 */
  readonly fxStyles: readonly FxStyleView[];
}

export function CaptionPanel({
  kernel,
  fxStyles,
}: CaptionPanelProps): JSX.Element {
  const doc = useKernelDocument(kernel);
  const blockSelectionStore = useBlockSelectionStore();
  const selection = useBlockSelection();
  const toast = useToast();

  const { ids } = useServices();
  const inputRef = useRef<HTMLInputElement>(null);
  // 进行中的文本编辑会话（null=无会话）；绑定到 sessionBlockId。
  const editRef = useRef<EditSession | null>(null);
  const sessionBlockRef = useRef<BlockId | null>(null);
  // 添加按钮触发的聚焦请求（click 时输入仍 disabled，需待 re-render 后聚焦）。
  const focusAfterAddRef = useRef(false);

  const selectedBlock: CaptionBlock | null =
    selection !== null && selection.kind === 'caption'
      ? (doc.captionBlocks.find((block) => block.id === selection.id) ?? null)
      : null;
  const selectedStyleId = selectedBlock?.styleId ?? null;
  const text = selectedBlock?.text ?? '';

  // 切换选中块：先提交旧块可能未提交的文本，结束旧会话，聚焦新块时重开。
  useEffect(() => {
    if (editRef.current !== null) {
      kernel.commitEdit(editRef.current);
      editRef.current = null;
      sessionBlockRef.current = null;
    }
  }, [selection?.id, kernel]);

  // 面板挂载时已有选中字幕块（块双击切 Tab 路径）：聚焦输入。
  useEffect(() => {
    if (selectedBlock !== null) inputRef.current?.focus();
    // 仅挂载时执行。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 添加块后（输入经选中态变化变为 enabled）再聚焦。
  useEffect(() => {
    if (focusAfterAddRef.current && selectedBlock !== null) {
      focusAfterAddRef.current = false;
      inputRef.current?.focus();
    }
  }, [selectedBlock]);

  const ensureSession = (): EditSession | null => {
    if (selectedBlock === null) return null;
    const existing = editRef.current;
    if (existing !== null && sessionBlockRef.current === selectedBlock.id) {
      return existing;
    }
    const session = kernel.beginEdit('setCaptionBlockText', {
      blockId: selectedBlock.id,
    });
    editRef.current = session;
    sessionBlockRef.current = selectedBlock.id;
    return session;
  };

  const commitSession = (): void => {
    const session = editRef.current;
    if (session === null) return;
    editRef.current = null;
    sessionBlockRef.current = null;
    kernel.commitEdit(session);
  };

  const cancelSession = (): void => {
    const session = editRef.current;
    if (session === null) return;
    editRef.current = null;
    sessionBlockRef.current = null;
    kernel.cancelEdit(session);
  };

  const handleAddCaption = (): void => {
    const current = kernel.getDocument();
    const total = totalMs(current);
    // 空工程（total<200）不插入（PRD §B2.5）。
    if (total < MIN_BLOCK_DURATION_MS) {
      toast.warning(EMPTY_PROJECT_TOAST);
      return;
    }
    const block: CaptionBlock = {
      id: `blk_${ids.next()}` as BlockId,
      kind: 'caption',
      text: '',
      styleId: null,
      startMs: clampPlayheadMs(current, kernel.getSession().playheadMs),
      durationMs: DEFAULT_CAPTION_DURATION_MS,
      posX: CAPTION_DEFAULT_POS_X,
      posY: CAPTION_DEFAULT_POS_Y,
    };
    const result = createAddCaptionBlockCommand(current, block);
    if (!result.ok) {
      toast.error('当前操作无法完成');
      return;
    }
    commitSession();
    kernel.dispatch(result.command);
    focusAfterAddRef.current = true;
    blockSelectionStore.select({ kind: 'caption', id: block.id });
  };

  const handleFocus = (): void => {
    ensureSession();
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const session = ensureSession();
    if (session === null) return;
    kernel.changeEdit(session, event.target.value);
  };

  const handleBlur = (): void => {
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
    if (selectedBlock === null) return;
    commitSession();
    const current = kernel.getDocument();
    const block = current.captionBlocks.find(
      (item) => item.id === selectedBlock.id,
    );
    if (block === undefined) return;

    // FR-11-4：空文本块先写默认文案（1 条文本命令），再写样式（1 条）。
    if (block.text.trim() === '') {
      const textResult = createSetCaptionBlockTextCommand(current, {
        blockId: block.id,
        prev: block.text,
        next: DEFAULT_CAPTION_TEXT,
      });
      if (textResult.ok) kernel.dispatch(textResult.command);
    }
    const styleResult = createSetCaptionBlockStyleCommand(
      kernel.getDocument(),
      {
        blockId: block.id,
        prev: block.styleId,
        next: style.id as FxId,
      },
    );
    if (styleResult.ok) kernel.dispatch(styleResult.command);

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

      <button
        type="button"
        className={styles.addButton}
        data-testid="studio-caption-add-button"
        onClick={handleAddCaption}
      >
        ＋ 添加字幕
      </button>

      <input
        ref={inputRef}
        type="text"
        className={styles.input}
        data-testid="studio-caption-input"
        placeholder="输入字幕"
        value={text}
        disabled={selectedBlock === null}
        aria-disabled={selectedBlock === null}
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      {selectedBlock === null ? (
        <p
          className={styles.selectHint}
          data-testid="studio-caption-select-hint"
        >
          {SELECT_BLOCK_HINT}
        </p>
      ) : null}

      <div
        className={styles.grid}
        data-testid="studio-fx-grid"
        data-disabled={selectedBlock === null ? 'true' : 'false'}
      >
        {fxStyles.map((style, index) => {
          const selected = selectedStyleId === style.id;
          return (
            <button
              key={style.id}
              type="button"
              disabled={selectedBlock === null}
              className={cx(
                styles.fxButton,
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
