/**
 * @hrvs/core EditorKernel 订阅点（DEV5-03 任务书 §3 留口，不实现业务）。
 *
 * DEV1-02 内核落地后，DEV5-04 在组合根创建 kernel 并经 props/context 注入；
 * 组件用这两个 useSyncExternalStore 适配器订阅文档态/会话态：
 *
 * ```tsx
 * const session = useKernelSession(kernel);
 * ```
 *
 * 当前 EditorShell 使用本地 shellState（activeTab/作品名等壳状态），
 * 不实例化 createEditorKernel（仍是 SA-02 骨架抛错位），也不在本任务接业务。
 */
import { useSyncExternalStore } from 'react';
import type { EditorKernel, Project, SessionState } from '@hrvs/core';

export function useKernelDocument(kernel: EditorKernel): Project {
  return useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
  );
}

export function useKernelSession(kernel: EditorKernel): SessionState {
  return useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession(),
  );
}
