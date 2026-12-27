/**
 * 三类拖放载荷协议与互斥裁决（Q1-03 §2.4 TL-08；FR-04-4/FR-08-6；ADR-0005 §2.3）。
 *
 * 三类载荷（同一个放置控制器内互斥，一次 drop 只路由一类）：
 * 1. `application/x-studio-material`：素材卡 → 视频轨/导入区（DEV4-02，本文件定义）；
 * 2. `application/x-studio-clip`：时间轴片段拖拽排序（DEV2-02 生产拖拽经 dnd-kit，
 *    该 MIME 同时是 Q1-03 冻结的 QA 合成 DataTransfer 契约）；
 * 3. 系统文件：`dataTransfer.types` 含 `Files`（OS 拖入，走导入 facade）。
 *
 * 边界（任务书写边界）：视频轨 DOM 由 features/timeline 渲染，本文件只交付
 * 纯裁决 + 可复用放置 Hook/路由工厂，DEV2-02/DEV5-04 在视频轨接线，
 * 不改 features/timeline 任何文件。
 */
import { useCallback, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent } from 'react';

import type { ClipId, MediaId } from '@hrvs/core';

export const STUDIO_MATERIAL_MIME = 'application/x-studio-material';
export const STUDIO_CLIP_MIME = 'application/x-studio-clip';
export const FILES_TYPE = 'Files';

export type StudioDropPayload =
  | { readonly kind: 'material'; readonly mediaId: MediaId }
  | { readonly kind: 'clip'; readonly clipId: ClipId }
  | { readonly kind: 'os-files'; readonly files: readonly File[] }
  | { readonly kind: 'empty' };

/** DataTransfer 的最小结构面（真实 DataTransfer 与测试 fake 均满足）。 */
export interface DataTransferLike {
  readonly types?: readonly string[] | undefined;
  readonly files?: ReadonlyArray<File> | FileList | undefined;
  getData(type: string): string;
  setData?(type: string, data: string): void;
}

function asFileList(value: DataTransferLike['files']): File[] {
  if (!value) {
    return [];
  }
  if (Array.isArray(value)) {
    return value as File[];
  }
  if (typeof FileList !== 'undefined' && value instanceof FileList) {
    return Array.from(value);
  }
  return Array.from(value as readonly File[]);
}

/**
 * 互斥裁决：内部 MIME 优先于 Files（ADR-0005 §2.3：仅当无内部拖拽进行中
 * 才按系统文件处理）；material → clip → os-files → empty 确定性回退。
 * 空 dataTransfer / 无身份载荷返回 empty，调用方按 no-op 处理。
 */
export function readStudioDropPayload(
  dataTransfer: DataTransferLike | null | undefined,
): StudioDropPayload {
  if (!dataTransfer) {
    return { kind: 'empty' };
  }
  const types = dataTransfer.types ?? [];

  if (types.includes(STUDIO_MATERIAL_MIME)) {
    const mediaId = dataTransfer.getData(STUDIO_MATERIAL_MIME);
    if (mediaId) {
      return { kind: 'material', mediaId: mediaId as MediaId };
    }
  }

  if (types.includes(STUDIO_CLIP_MIME)) {
    const clipId = dataTransfer.getData(STUDIO_CLIP_MIME);
    if (clipId) {
      return { kind: 'clip', clipId: clipId as ClipId };
    }
  }

  if (types.includes(FILES_TYPE)) {
    const files = asFileList(dataTransfer.files);
    if (files.length > 0) {
      return { kind: 'os-files', files };
    }
  }

  return { kind: 'empty' };
}

/** 素材卡 dragstart 写入冻结 MIME（FR-04-4；TC-IMP-011 取证载荷）。 */
export function writeMaterialDragPayload(
  dataTransfer: DataTransferLike | null | undefined,
  mediaId: MediaId,
): void {
  if (!dataTransfer?.setData) {
    return;
  }
  dataTransfer.setData(STUDIO_MATERIAL_MIME, mediaId);
}

export interface StudioDropRouterHandlers {
  /** 系统文件 → 统一导入 facade（importFiles(files, 'video-track')）。 */
  onImportFiles?: ((files: readonly File[]) => void) | undefined;
  /** 素材卡 → 追加到时间轴末尾并选中（FR-04-4）。 */
  onAddMaterial?: ((mediaId: MediaId) => void) | undefined;
  /** 片段载荷 → DEV2-02 排序控制器（本任务不实现 reorder 接线）。 */
  onReorderClip?: ((clipId: ClipId) => void) | undefined;
}

/** 按互斥类别把一个已裁决载荷路由到唯一回调；未提供回调的类别为 no-op。 */
export function routeStudioDropPayload(
  payload: StudioDropPayload,
  handlers: StudioDropRouterHandlers,
): void {
  switch (payload.kind) {
    case 'os-files':
      handlers.onImportFiles?.(payload.files);
      break;
    case 'material':
      handlers.onAddMaterial?.(payload.mediaId);
      break;
    case 'clip':
      handlers.onReorderClip?.(payload.clipId);
      break;
    case 'empty':
      break;
  }
}

export interface StudioDropRouter extends StudioDropRouterHandlers {
  /** 供放置区 onDrop 直接调用：裁决 + 路由，返回裁决结果（测试可断言）。 */
  handleDrop(
    dataTransfer: DataTransferLike | null | undefined,
  ): StudioDropPayload;
}

/** 纯工厂：视频轨/导入区可共享的 drop 路由（不依赖 React/DOM 事件类型）。 */
export function createStudioDropRouter(
  handlers: StudioDropRouterHandlers,
): StudioDropRouter {
  return {
    ...handlers,
    handleDrop(dataTransfer) {
      const payload = readStudioDropPayload(dataTransfer);
      routeStudioDropPayload(payload, handlers);
      return payload;
    },
  };
}

export type NativeDropAccept = 'files-only' | 'all';

export interface NativeDropTargetOptions {
  /**
   * files-only=导入区（LIB-05，仅系统文件高亮/接收，内部 MIME 忽略）；
   * all=视频轨（TL-08，三类载荷均高亮，drop 后交由 onDropPayload 路由）。
   */
  readonly accept?: NativeDropAccept | undefined;
  /** drop 且类别被接受时回调；组件在此调用导入控制器/路由工厂。 */
  readonly onDropPayload: (
    payload: StudioDropPayload,
    event: ReactDragEvent<HTMLElement>,
  ) => void;
  /** 缺省 true；false 时不挂高亮/不拦截（测试/禁用态）。 */
  readonly enabled?: boolean | undefined;
}

export interface NativeDropTarget {
  readonly dropActive: boolean;
  readonly dragHandlers: {
    readonly onDragEnter: (event: ReactDragEvent<HTMLElement>) => void;
    readonly onDragOver: (event: ReactDragEvent<HTMLElement>) => void;
    readonly onDragLeave: (event: ReactDragEvent<HTMLElement>) => void;
    readonly onDrop: (event: ReactDragEvent<HTMLElement>) => void;
  };
}

function hasAcceptedType(
  types: readonly string[],
  accept: NativeDropAccept,
): boolean {
  const hasInternal =
    types.includes(STUDIO_MATERIAL_MIME) || types.includes(STUDIO_CLIP_MIME);
  const hasFiles = types.includes(FILES_TYPE);
  if (accept === 'files-only') {
    // 导入区只接受 OS 文件；内部拖拽经过时不高亮、不拦截。
    return hasFiles && !hasInternal;
  }
  return hasFiles || hasInternal;
}

/**
 * 原生 HTML5 放置目标共用 Hook（ADR-0005 §2.1：外部文件走原生拖放）。
 *
 * dragenter/dragleave 在经过子元素时会成对抖动，故用进入计数维护高亮，
 * drop/离开清零；dragover 必须 preventDefault 才允许 drop。
 * data-drop-active 的挂载/移除由调用方按返回的 dropActive 渲染（LIB-05/TL-08）。
 */
export function useNativeDropTarget({
  accept = 'all',
  onDropPayload,
  enabled = true,
}: NativeDropTargetOptions): NativeDropTarget {
  const [dropActive, setDropActive] = useState(false);
  const enterCount = useRef(0);
  // 回调每次渲染可能是新闭包，但事件处理器经 useCallback 稳定引用最新值。
  const callbackRef = useRef(onDropPayload);
  callbackRef.current = onDropPayload;

  const reset = useCallback((): void => {
    enterCount.current = 0;
    setDropActive(false);
  }, []);

  const onDragEnter = useCallback(
    (event: ReactDragEvent<HTMLElement>): void => {
      if (!enabled) {
        return;
      }
      const types = event.dataTransfer?.types ?? [];
      if (!hasAcceptedType(types, accept)) {
        return;
      }
      event.preventDefault();
      enterCount.current += 1;
      setDropActive(true);
    },
    [accept, enabled],
  );

  const onDragOver = useCallback(
    (event: ReactDragEvent<HTMLElement>): void => {
      if (!enabled) {
        return;
      }
      const types = event.dataTransfer?.types ?? [];
      if (!hasAcceptedType(types, accept)) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect =
          accept === 'files-only' ? 'copy' : 'move';
      }
      // 经过子元素时 enter/leave 计数可能瞬时归零，over 持续兜底保持高亮。
      setDropActive(true);
    },
    [accept, enabled],
  );

  const onDragLeave = useCallback(
    (event: ReactDragEvent<HTMLElement>): void => {
      if (!enabled) {
        return;
      }
      const next = enterCount.current - 1;
      enterCount.current = next > 0 ? next : 0;
      // 离开容器到窗口外（relatedTarget 为空）或计数归零才撤销高亮。
      const related = event.relatedTarget as Node | null;
      if (enterCount.current === 0 || related === null) {
        reset();
      }
    },
    [enabled, reset],
  );

  const onDrop = useCallback(
    (event: ReactDragEvent<HTMLElement>): void => {
      if (!enabled) {
        return;
      }
      const payload = readStudioDropPayload(event.dataTransfer);
      reset();
      if (payload.kind === 'empty') {
        return;
      }
      if (accept === 'files-only' && payload.kind !== 'os-files') {
        // 互斥：导入区对内部素材/片段载荷 no-op（不 preventDefault 也无副作用）。
        return;
      }
      event.preventDefault();
      callbackRef.current(payload, event);
    },
    [accept, enabled, reset],
  );

  return {
    dropActive,
    dragHandlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  };
}
