/**
 * 标准 AbortError 构造（AbortController/fetch 同口径）。
 * Node 22 与浏览器均有全局 DOMException；兜底为带 name 的 Error，保证 catch 方可按 name 判别。
 */
export function createAbortError(reason?: unknown): Error {
  if (typeof DOMException === 'function') {
    return new DOMException(
      typeof reason === 'string' ? reason : 'The operation was aborted.',
      'AbortError',
    );
  }
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

/** 可被 AbortSignal 中止的 setTimeout 延迟；abort 时 reject AbortError。 */
export function abortableDelay(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal.reason));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(createAbortError(signal?.reason));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
