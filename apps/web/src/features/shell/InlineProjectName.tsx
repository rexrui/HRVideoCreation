import { useEffect, useId, useRef, useState } from 'react';
import type { JSX, KeyboardEvent as ReactKeyboardEvent } from 'react';

import { cx } from '../../lib/cx';
import { PROJECT_NAME_MAX_LENGTH, validateProjectName } from './projectName';
import styles from './InlineProjectName.module.css';

export interface InlineProjectNameProps {
  name: string;
  /** 仅在校验通过（trim 非空、≤50）后提交。 */
  onCommit: (validName: string) => void;
}

/**
 * 顶栏作品名内联编辑（FR-01-3 / D-3 / TC-SHL-002）：
 * 点击名称进入编辑；Enter 或失焦提交，Esc 取消；空/纯空白与 >50 字符拒绝。
 */
export function InlineProjectName({
  name,
  onCommit,
}: InlineProjectNameProps): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Esc 取消后输入框卸载可能补发 blur：用该标记阻止 blur 再次提交。
  const cancelGuard = useRef(false);
  const hintId = useId();
  const errorId = useId();

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const startEdit = (): void => {
    cancelGuard.current = false;
    setDraft(name);
    setError(null);
    setEditing(true);
  };

  const cancelEdit = (): void => {
    cancelGuard.current = true;
    setDraft(name);
    setError(null);
    setEditing(false);
  };

  const commitDraft = (): void => {
    const result = validateProjectName(draft);
    if (!result.ok) {
      setError(
        result.reason === 'empty'
          ? '作品名不能为空（trim 后须非空）'
          : `作品名不能超过 ${PROJECT_NAME_MAX_LENGTH} 个字符（当前 ${result.length}）`,
      );
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setEditing(false);
    if (result.value !== name) {
      onCommit(result.value);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      // 统一走 blur 提交路径，避免 Enter 与 blur 双重提交。
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        className={styles.nameButton}
        data-testid="studio-project-name"
        title="点击重命名作品"
        aria-label={`作品名：${name}。点击重命名`}
        onClick={startEdit}
      >
        <span className={styles.nameText}>{name}</span>
      </button>
    );
  }

  const trimmedLength = draft.trim().length;

  return (
    <span className={styles.editor}>
      <input
        ref={inputRef}
        className={styles.input}
        data-testid="studio-project-name-input"
        value={draft}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : hintId}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) {
            setError(null);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (cancelGuard.current) {
            cancelGuard.current = false;
            return;
          }
          commitDraft();
        }}
      />
      {error ? (
        <span
          id={errorId}
          role="alert"
          className={cx(styles.popover, styles.error)}
          data-testid="studio-project-name-error"
        >
          {error}
        </span>
      ) : (
        <span id={hintId} className={cx(styles.popover, styles.hint)}>
          Enter 保存 · Esc 取消 · {trimmedLength}/{PROJECT_NAME_MAX_LENGTH}
        </span>
      )}
    </span>
  );
}
