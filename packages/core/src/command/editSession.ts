/**
 * 提交型编辑会话（数据契约 §7.4；ADR-0003 §2.6-B）。
 * 作品名/字幕文本：实时预览写工作文档，Enter/blur 提交才入栈，Esc 取消不留痕。
 */
export type EditSessionKind = 'setProjectName' | 'setCaptionText';

export interface EditSession {
  readonly kind: EditSessionKind;
  /** begin 时起点值。 */
  readonly prev: string;
  /** changeEdit 已写工作文档但未 commit。 */
  readonly provisional: boolean;
}

/**
 * 会话句柄（内核实现持有，DEV1-02）。
 * begin/commit/cancel 语义见数据契约 §7.4；未 commit 即派发其他命令 → 隐式 commit。
 */
export interface EditSessionController {
  beginEdit(kind: EditSessionKind): EditSession;
  changeEdit(session: EditSession, next: string): EditSession;
  commitEdit(session: EditSession): void;
  cancelEdit(session: EditSession): void;
}
