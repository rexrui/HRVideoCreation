import { useEffect, useState } from 'react';
import type { JSX } from 'react';

import { ToastProvider } from './components/ui/Toast';
import type { AppServices } from './bootstrap';
import { DndProbe } from './features/dnd-probe/DndProbe';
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

export interface AppProps {
  /** 生产由 main.tsx 注入 createDefaultServices()；测试可注入 fakes。 */
  services?: AppServices;
}

export function App({ services }: AppProps): JSX.Element {
  const contextServices = useServices();
  const effectiveServices = services ?? contextServices;
  const [route, setRoute] = useState<string>(readRoute);

  useEffect(() => {
    const onHashChange = (): void => setRoute(readRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return (
    <ServicesContext.Provider value={effectiveServices}>
      <ToastProvider>
        <main>{route === '#dnd-probe' ? <DndProbe /> : <EditorShell />}</main>
      </ToastProvider>
    </ServicesContext.Provider>
  );
}
