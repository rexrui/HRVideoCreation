/**
 * 导出产物出口（M1.5-C3；ADR-0012 §5.3 下载/内存）。
 *
 * 三条出口，全部在本文件收口平台 API：
 * 1. {@link chooseSaveFileTarget}：Chromium/Edge 主路径，必须在「开始导出」
 *    用户手势调用栈内同步调用 `window.showSaveFilePicker`，拿到
 *    FileSystemWritableFileStream 后由 {@link fileStreamMuxerFactory} 经
 *    mp4-muxer FileSystemWritableFileStreamTarget 流式写盘（长片不进 JS 堆）；
 * 2. 用户取消选择器 / 浏览器不支持：回退 ArrayBufferTarget 内存封装，产物 Blob
 *    经 ObjectUrlRegistry.withTempUrl 短租约触发 `<a download>`（finally revoke）；
 * 3. >400MB Blob 兜底时 UI 显式提示改用 Chrome/Edge 直接保存到磁盘。
 *
 * 纪律：mp4-muxer 仅在本目录内动态 import（ESLint 位置规则 + check-bundle
 * vendor-export 异步 chunk 双保险）；ObjectURL 只经 @hrvs/media 注册表创建。
 */
import type { ObjectUrlRegistry } from '@hrvs/media';

import { ExportError } from './exportError';
import type { MuxerFactory, MuxerHandle } from './mp4MuxerAdapter';

/** Blob 兜底超过该字节数时提示「建议 Chrome/Edge 直接保存到磁盘」（400MB）。 */
export const LARGE_BLOB_WARNING_BYTES = 400 * 1024 * 1024;

/** PRD §B1.4 写盘/配额冻结文案（B-4 独立 write-quota 分类）。 */
export const WRITE_QUOTA_MESSAGE = '视频文件写入失败，请检查磁盘空间后重试。';

/**
 * 把 File System Access 写入/关闭或锚点下载路径的失败统一归类为
 * `write-quota`（PRD B1.4 冻结文案）；已是 ExportError（含 cancelled）原样返回。
 */
export function classifyWriteError(error: unknown): ExportError {
  if (error instanceof ExportError) return error;
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ExportError('cancelled', '导出已取消。', { cause: error });
  }
  return new ExportError('write-quota', WRITE_QUOTA_MESSAGE, { cause: error });
}

/**
 * 包装 FileSystemWritableFileStream：write/close 失败（含 QuotaExceededError、
 * 磁盘满、权限撤销）一律转成 write-quota ExportError，供状态机显示冻结文案。
 */
export function guardingWritable(
  writable: ExportWritableFileStream,
): ExportWritableFileStream {
  return {
    write: async (data: unknown): Promise<void> => {
      try {
        await writable.write(data);
      } catch (error) {
        throw classifyWriteError(error);
      }
    },
    close: async (): Promise<void> => {
      try {
        await writable.close();
      } catch (error) {
        throw classifyWriteError(error);
      }
    },
    ...(writable.abort
      ? {
          abort: async (reason?: unknown): Promise<void> => {
            try {
              await writable.abort?.(reason);
            } catch (error) {
              throw classifyWriteError(error);
            }
          },
        }
      : {}),
  };
}

/** File System Access 结构面（TS lib 版本差异时不依赖全局具体类型）。 */
export interface ExportWritableFileStream {
  write(data: unknown): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface SaveFilePickerHandleLike {
  createWritable(): Promise<ExportWritableFileStream>;
}

interface SaveFilePickerOptionsLike {
  readonly suggestedName?: string;
  readonly types?: readonly {
    readonly description?: string;
    readonly accept: Record<string, readonly string[]>;
  }[];
}

interface WindowWithSavePicker {
  showSaveFilePicker?(
    options?: SaveFilePickerOptionsLike,
  ): Promise<SaveFilePickerHandleLike>;
}

export type SaveTargetChoice =
  | { readonly status: 'selected'; readonly writable: ExportWritableFileStream }
  | { readonly status: 'cancelled' }
  | { readonly status: 'unsupported' };

/** 当前环境是否支持 File System Access 保存选择器。 */
export function isSaveFilePickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as WindowWithSavePicker).showSaveFilePicker ===
      'function'
  );
}

/**
 * 在用户手势调用栈内调用保存选择器（调用方必须从 click 处理器同步发起）。
 * - 用户取消（AbortError）→ `{status:'cancelled'}`（走 Blob 兜底，不视为错误）；
 * - 无 API → `{status:'unsupported'}`；
 * - 选择器其他异常（权限/安全上下文）同样回退 Blob，绝不阻断导出。
 */
export async function chooseSaveFileTarget(
  suggestedName: string,
  mimeType: 'video/mp4' | 'video/webm',
  extension: string,
): Promise<SaveTargetChoice> {
  if (!isSaveFilePickerSupported()) return { status: 'unsupported' };
  const picker = (window as unknown as WindowWithSavePicker).showSaveFilePicker;
  if (!picker) return { status: 'unsupported' };
  try {
    const accept: Record<string, readonly string[]> = {
      [mimeType]: [`.${extension}`],
    };
    const handle = await picker.call(window, {
      suggestedName,
      types: [
        {
          description: mimeType === 'video/mp4' ? 'MP4 视频' : 'WebM 视频',
          accept,
        },
      ],
    });
    const writable = await handle.createWritable();
    return { status: 'selected', writable };
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'SecurityError')
    ) {
      return { status: 'cancelled' };
    }
    // 选择器失败不阻断：返回 cancelled 语义走 Blob 兜底（调用方无需区分）。
    return { status: 'cancelled' };
  }
}

/**
 * 生产流式 muxer 工厂：mp4-muxer FileSystemWritableFileStreamTarget。
 * 与 arrayBufferMuxerFactory 实现同一 MuxerFactory 契约，renderVideo 不改。
 * 注意：流式 target 无完整 ArrayBuffer 可取，handle.getBuffer() 返回空缓冲；
 * 作业成功后由调用方 close writable，产物已逐块写入用户选择的文件。
 */
export function fileStreamMuxerFactory(
  writable: ExportWritableFileStream,
): MuxerFactory {
  // B-4：muxer finalize 期的磁盘写入/配额失败经守卫转 write-quota 分类。
  const guarded = guardingWritable(writable);
  return async (options) => {
    const mod = await import('mp4-muxer');
    const target = new mod.FileSystemWritableFileStreamTarget(
      guarded as unknown as FileSystemWritableFileStream,
      { chunkSize: 16 * 1024 * 1024 },
    );
    const muxer = new mod.Muxer({
      target,
      fastStart: options.fastStart ?? 'in-memory',
      video: {
        codec: 'avc',
        width: options.width,
        height: options.height,
      },
      ...(options.audio
        ? {
            audio: {
              codec: options.audio.codec,
              sampleRate: options.audio.sampleRate,
              numberOfChannels: options.audio.numberOfChannels,
            },
          }
        : {}),
    });
    const handle: MuxerHandle = {
      muxer: muxer as unknown as MuxerHandle['muxer'],
      getBuffer: () => new ArrayBuffer(0),
    };
    return handle;
  };
}

/**
 * 关闭流式文件句柄（B-4：close 失败归 write-quota 冻结文案）。
 * 幂等：调用方在成功收尾路径调用一次；取消路径不 close 未完成文件。
 */
export async function closeExportWritable(
  writable: ExportWritableFileStream,
): Promise<void> {
  await guardingWritable(writable).close();
}

/**
 * Blob 兜底下载：经 ObjectUrlRegistry 短租约触发锚点下载，
 * click 同步完成后 withTempUrl finally 立即 revoke（TC-PER-015 同模式）。
 * 锚点点击/挂载异常按 PRD B1.4 下载失败归 write-quota。
 */
export async function downloadBlobWithRegistry(
  registry: ObjectUrlRegistry,
  blob: Blob,
  filename: string,
): Promise<void> {
  await registry.withTempUrl(blob, (url) => {
    try {
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (error) {
      throw classifyWriteError(error);
    }
  });
}

/** Blob 体积是否需要「建议直接保存磁盘」提示。 */
export function isLargeBlob(bytes: number): boolean {
  return bytes > LARGE_BLOB_WARNING_BYTES;
}
