import type { ChangeEvent, JSX } from 'react';

import { cx } from '../../lib/cx';
import styles from './Slider.module.css';

export interface SliderProps {
  value: number;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  /** 受控变更；值已由原生 range 转为 number（非法时不触发）。 */
  onChange?: (value: number) => void;
  /** 覆盖读屏值文本（如时间码）；默认读原生数值。 */
  valueText?: string;
  /** 右侧数值展示（传入格式化字符串即显示）。 */
  displayValue?: string;
  testId?: string;
  className?: string | undefined;
}

/**
 * 公共滑杆（DEV5-03）：时间轴缩放（0.5–4/0.25）、音量（0–100/1）、
 * 裁剪步进（0.1s=100ms 边界由调用方换算）等场景复用。
 */
export function Slider({
  value,
  label,
  min = 0,
  max = 100,
  step = 1,
  disabled = false,
  onChange,
  valueText,
  displayValue,
  testId,
  className,
}: SliderProps): JSX.Element {
  const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const next = event.target.valueAsNumber;
    if (Number.isFinite(next)) {
      onChange?.(next);
    }
  };

  return (
    <span className={cx(styles.wrap, className)}>
      <input
        type="range"
        className={styles.input}
        aria-label={label}
        aria-valuenow={value}
        aria-valuetext={valueText}
        data-value={value}
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={handleChange}
      />
      {displayValue !== undefined ? (
        <span className={styles.value} aria-hidden="true">
          {displayValue}
        </span>
      ) : null}
    </span>
  );
}
