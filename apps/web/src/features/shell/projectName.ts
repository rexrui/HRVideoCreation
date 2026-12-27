/**
 * 作品名内联编辑规则（FR-01-3 / D-3 / TC-SHL-002）：
 * 非空、trim 后非空、长度 ≤ 50 字符；Esc 取消、Enter/失焦提交。
 * 顶栏内联作品名是 P1 作品名唯一来源（保存/导出共用，DEV4-03 接入）。
 */
export const PROJECT_NAME_MAX_LENGTH = 50;

/** 原型 UI 回退名（prototype_clean.html L1228：editSource||'新建视频'）。 */
export const PROJECT_NAME_DEFAULT = '新建视频';

export type ProjectNameValidation =
  | { readonly ok: true; readonly value: string }
  | {
      readonly ok: false;
      readonly reason: 'empty' | 'too-long';
      readonly length: number;
    };

export function validateProjectName(raw: string): ProjectNameValidation {
  const value = raw.trim();
  if (value.length === 0) {
    return { ok: false, reason: 'empty', length: raw.trim().length };
  }
  if (value.length > PROJECT_NAME_MAX_LENGTH) {
    return { ok: false, reason: 'too-long', length: value.length };
  }
  return { ok: true, value };
}
