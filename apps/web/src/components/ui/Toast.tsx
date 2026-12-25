import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactNode } from 'react';

import { cx } from '../../lib/cx';
import styles from './Toast.module.css';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastApi {
  show(message: string, tone?: ToastTone): void;
  info(message: string): void;
  success(message: string): void;
  warning(message: string): void;
  error(message: string): void;
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const ToastContext = createContext<ToastApi | null>(null);

const DEFAULT_DURATION_MS = 3600;
const MAX_VISIBLE = 4;

/** 组件树内取 Toast API；必须挂载在 <ToastProvider> 下。 */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) {
    throw new Error('useToast 必须在 <ToastProvider> 内使用（DEV5-03）');
  }
  return api;
}

export interface ToastProviderProps {
  children: ReactNode;
  durationMs?: number;
}

/**
 * 全局轻提示（DEV5-03；替代原型 alert，FR-01-6/D-1）。
 * aria-live 区域常驻；error 用 role="alert" 立即播报。
 */
export function ToastProvider({
  children,
  durationMs = DEFAULT_DURATION_MS,
}: ToastProviderProps): JSX.Element {
  const [items, setItems] = useState<readonly ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number): void => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const show = useCallback(
    (message: string, tone: ToastTone = 'info'): void => {
      nextId.current += 1;
      const id = nextId.current;
      setItems((prev) => [
        ...prev.slice(-(MAX_VISIBLE - 1)),
        { id, message, tone },
      ]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss, durationMs],
  );

  const api = useMemo<ToastApi>(
    () => ({
      show,
      info: (message) => show(message, 'info'),
      success: (message) => show(message, 'success'),
      warning: (message) => show(message, 'warning'),
      error: (message) => show(message, 'error'),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className={styles.region}
        data-testid="studio-toast-region"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={cx(styles.toast, styles[item.tone])}
            data-testid="studio-toast-item"
            data-tone={item.tone}
            role={item.tone === 'error' ? 'alert' : 'status'}
          >
            <span className={styles.message}>{item.message}</span>
            <button
              type="button"
              className={styles.close}
              aria-label="关闭提示"
              onClick={() => dismiss(item.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
