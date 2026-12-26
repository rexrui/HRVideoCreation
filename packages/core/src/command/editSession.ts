/**
 * 提交型编辑会话（数据契约 §7.4；ADR-0003 §2.6-B）。
 * 作品名/字幕块文本：实时预览写工作文档，Enter/blur 提交才入栈，Esc 取消不留痕。
 *
 * M1.5-A1：字幕会话目标由块 id 指定（{@link EditSessionTarget}）——面板只编辑
 * 当前选中字幕块；无块不静默建块（添加块是显式 addCaptionBlock 动作）。
 */
import type { BlockId } from '../model/ids';

export type EditSessionKind = 'setProjectName' | 'setCaptionBlockText';

export interface EditSession {
  readonly kind: EditSessionKind;
  /** begin 时起点值。 */
  readonly prev: string;
  /** changeEdit 已写工作文档但未 commit。 */
  readonly provisional: boolean;
}

/** 字幕块会话目标（setCaptionBlockText 必填）。 */
export interface EditSessionTarget {
  readonly blockId: BlockId;
}

/**
 * 会话句柄（内核实现持有，DEV1-02）。
 * begin/commit/cancel 语义见数据契约 §7.4；未 commit 即派发其他命令 → 隐式 commit。
 */
export interface EditSessionController {
  beginEdit(kind: EditSessionKind, target?: EditSessionTarget): EditSession;
  changeEdit(session: EditSession, next: string): EditSession;
  commitEdit(session: EditSession): void;
  cancelEdit(session: EditSession): void;
}
