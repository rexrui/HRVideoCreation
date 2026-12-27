/**
 * 导出错误分类（ADR-0012 §5.3 九类；任务书称「八分类」指除 cancelled
 * 控制流外的八类失败）。渲染器/封装/资源各层统一抛 {@link ExportError}，
 * C3 UI 按 kind 选反馈与「兼容模式重试」分支；未知错误归一为 unknown，
 * 绝不静默成功（D-4）。
 */
export type ExportErrorCode =
  | 'unsupported-codec'
  | 'decode'
  | 'seek-timeout'
  | 'encoder'
  | 'mux'
  | 'memory'
  | 'capability-changed'
  | 'write-quota'
  | 'cancelled'
  | 'unknown';

export interface ExportErrorDetails {
  readonly globalMs?: number;
  readonly clipName?: string;
  readonly clipId?: string;
  readonly mediaId?: string;
  readonly cause?: unknown;
}

export class ExportError extends Error {
  readonly kind: ExportErrorCode;
  readonly details: ExportErrorDetails;

  constructor(
    kind: ExportErrorCode,
    message: string,
    details: ExportErrorDetails = {},
  ) {
    super(message, { cause: details.cause });
    this.name = 'ExportError';
    this.kind = kind;
    this.details = details;
  }
}

/** AbortSignal 中止统一为 cancelled（含调用方主动取消与超时竞争外的 abort）。 */
export function isAbortError(error: unknown): boolean {
  if (error instanceof ExportError) return error.kind === 'cancelled';
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * 把任意抛出值映射为 ExportError：
 * - 已是 ExportError：原样返回；
 * - AbortError / signal abort：cancelled；
 * - 带 kind 标记的编码器/封装层错误（{@link tagExportError}）按标记归类；
 * - 其余 unknown（保留 cause 链供日志/报告）。
 */
export function toExportError(
  error: unknown,
  fallbackKind: ExportErrorCode = 'unknown',
): ExportError {
  if (error instanceof ExportError) return error;
  if (isAbortError(error)) {
    return new ExportError('cancelled', '导出已取消。', { cause: error });
  }
  const tagged = readKindTag(error);
  if (tagged) {
    return new ExportError(tagged.kind, tagged.message, {
      ...tagged.details,
      cause: error,
    });
  }
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  return new ExportError(
    fallbackKind,
    message || `导出失败（${fallbackKind}）。`,
    { cause: error },
  );
}

const KIND_TAG = '__exportErrorKind';

interface KindTagged {
  readonly [KIND_TAG]?: ExportErrorCode;
  readonly message?: string;
  readonly details?: ExportErrorDetails;
}

function readKindTag(error: unknown): {
  kind: ExportErrorCode;
  message: string;
  details: ExportErrorDetails;
} | null {
  if (typeof error !== 'object' || error === null) return null;
  const tagged = error as KindTagged;
  const kind = tagged[KIND_TAG];
  if (!kind) return null;
  return {
    kind,
    message: tagged.message ?? `导出失败（${kind}）。`,
    details: tagged.details ?? {},
  };
}

/**
 * 给非 Error 抛出值（编码器 error 事件、muxer 字符串异常等）打分类标记，
 * 随后由 {@link toExportError} 统一收口。
 */
export function tagExportError(
  kind: ExportErrorCode,
  message: string,
  details: ExportErrorDetails = {},
): Error {
  const error = new Error(message) as Error & Record<typeof KIND_TAG, unknown>;
  error[KIND_TAG] = kind;
  Object.assign(error, { details });
  return error;
}
