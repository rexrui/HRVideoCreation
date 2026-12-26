import { useCallback, useEffect, useState } from 'react';
import type { JSX } from 'react';

import { toProjectEnvelope } from '@hrvs/core';
import type {
  KernelInstance,
  MediaId,
  MediaRef,
  ProjectEnvelope,
} from '@hrvs/core';

import { ToastProvider } from './components/ui/Toast';
import type { AppServices } from './bootstrap';
import { DndProbe } from './features/dnd-probe/DndProbe';
import { PersistenceProvider, usePersistence } from './features/persistence';
import type { StorageBannerModel } from './features/persistence';
import { EditorShell } from './features/shell/EditorShell';
import { ServicesContext, useServices } from './servicesContext';

/**
 * P1 不引入路由库（ADR-0002 §2.1 被否决方案 6）：只有 #editor 一屏，
 * #dnd-probe 是 DEV5-01 首日兼容性验证页（DEV2-02 时间轴拖拽落地后移除）。
 * #home 在 P1 不存在（OQ-1=A），返回入口禁用，见 TopBar/Tooltip。
 */
function readRoute(): string {
  return window.location.hash === '#dnd-probe' ? '#dnd-probe' : '#editor';
}

/** 收集当前文档引用且内核媒体表已知的描述符（clips + 分离音频块，按首次出现去重）。 */
function collectMediaRefs(kernel: KernelInstance): MediaRef[] {
  const refs: MediaRef[] = [];
  const seen = new Set<MediaId>();
  const visit = (mediaId: MediaId | null): void => {
    if (mediaId === null || seen.has(mediaId)) return;
    const ref = kernel.getMediaDescriptor(mediaId);
    if (ref !== null) {
      seen.add(mediaId);
      refs.push(ref);
    }
  };
  for (const clip of kernel.getDocument().clips) {
    visit(clip.mediaId);
  }
  // M1.5：分离音频块引用同一 Blob（不复制资产），信封 media[] 必须覆盖。
  for (const block of kernel.getDocument().audioBlocks) {
    visit(block.mediaId);
  }
  return refs;
}

function collectMediaMap(
  kernel: KernelInstance,
): ReadonlyMap<MediaId, MediaRef> {
  return new Map(collectMediaRefs(kernel).map((ref) => [ref.mediaId, ref]));
}

/**
 * 全 App 唯一的 kernel→AutosaveController 订阅桥（G1 合流检查项②）：
 * PersistenceProvider 持有唯一 AutosaveController（trailing 1000ms/单飞/
 * pagehide flush 均在其内部），本桥只把内核文档变迁接到 schedule，
 * 禁止第二处 timer/第二个控制器。
 */
function KernelAutosaveBridge({
  kernel,
}: {
  readonly kernel: KernelInstance;
}): JSX.Element | null {
  const { autosave } = usePersistence();
  useEffect(
    () => kernel.subscribeDocument(() => autosave.schedule()),
    [kernel, autosave],
  );
  return null;
}

export interface AppProps {
  /** 生产由 main.tsx 经 bootDefaultServices 注入；测试可注入 fakes。 */
  services?: AppServices;
  /** 启动恢复横幅（内存降级/损坏隔离）；默认无。 */
  initialBanner?: StorageBannerModel | null;
}

export function App({
  services: servicesProp,
  initialBanner = null,
}: AppProps): JSX.Element {
  const contextServices = useServices();
  const effectiveServices = servicesProp ?? contextServices;
  const [route, setRoute] = useState<string>(readRoute);

  useEffect(() => {
    const onHashChange = (): void => setRoute(readRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // 始终读最新内核文档/商家上下文；AutosaveController 经 ref 持有本构造器。
  const buildEnvelope = useCallback(
    (options?: { readonly now?: number }): ProjectEnvelope =>
      toProjectEnvelope({
        doc: effectiveServices.kernel.getDocument(),
        media: collectMediaRefs(effectiveServices.kernel),
        merchant: effectiveServices.merchant.getMerchant(),
        now: options?.now ?? Date.now(),
      }),
    [effectiveServices],
  );

  const exportSource = useCallback(
    () => ({
      doc: effectiveServices.kernel.getDocument(),
      media: collectMediaMap(effectiveServices.kernel),
    }),
    [effectiveServices],
  );

  return (
    <ServicesContext.Provider value={effectiveServices}>
      <ToastProvider>
        <PersistenceProvider
          storage={effectiveServices.storage}
          buildEnvelope={buildEnvelope}
          exportSource={exportSource}
          urlOwner={effectiveServices.urlRegistry}
          initialBanner={initialBanner}
        >
          <KernelAutosaveBridge kernel={effectiveServices.kernel} />
          <main>{route === '#dnd-probe' ? <DndProbe /> : <EditorShell />}</main>
        </PersistenceProvider>
      </ToastProvider>
    </ServicesContext.Provider>
  );
}
