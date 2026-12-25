import { useId } from 'react';
import type { ChangeEvent, JSX } from 'react';

import { cx } from '../../lib/cx';
import styles from './NumberInput.module.css';

export interface NumberInputProps {
  value: number;
  label: string;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  unit?: string;
  testId?: string;
  className?: string | undefined;
}

/**
 * 公共数字输入（DEV5-03）：Inspector 裁剪（UI 0.1s 步进，整数毫秒换算
 * 在内核/调用方）等场景复用；只回传有限 number，空串/非法输入不提交。
 */
export function NumberInput({
  value,
  label,
  onValueChange,
  min,
  max,
  step,
  disabled = false,
  unit,
  testId,
  className,
}: NumberInputProps): JSX.Element {
  const id = useId();

  const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const next = event.target.valueAsNumber;
    if (Number.isFinite(next)) {
      onValueChange(next);
    }
  };

  return (
    <label className={cx(styles.field, className)} htmlFor={id}>
      <span className={styles.caption}>{label}</span>
      <span className={styles.control}>
        <input
          id={id}
          type="number"
          className={styles.input}
          data-testid={testId}
          value={value}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={handleChange}
        />
        {unit ? <span className={styles.unit}>{unit}</span> : null}
      </span>
    </label>
  );
}
