import { useEffect, useState } from 'react';
import type { JSX } from 'react';

import { DndProbe } from './features/dnd-probe/DndProbe';
import { EditorShell } from './features/shell/EditorShell';

/**
 * P1 不引入路由库（ADR-0002 §2.1 被否决方案 6）：只有 #editor 一屏。
 * #dnd-probe 是 DEV5-01 首日兼容性验证页（ADR-0005 G0 待复核项），
 * 时间轴真实拖拽由 DEV2-02 实现，本页在 DEV2-02 落地后移除。
 */
function readRoute(): string {
  return window.location.hash === '#dnd-probe' ? '#dnd-probe' : '#editor';
}

export function App(): JSX.Element {
  const [route, setRoute] = useState<string>(readRoute);

  useEffect(() => {
    const onHashChange = (): void => setRoute(readRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return <main>{route === '#dnd-probe' ? <DndProbe /> : <EditorShell />}</main>;
}
