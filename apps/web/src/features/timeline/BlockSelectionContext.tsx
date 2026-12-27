/**
 * 块选中 store 的 React context（M1.5-A1）。
 * 组合根（EditorShell）每壳创建一个 store；时间轴/面板/overlay 经 hook 取同一实例。
 * 未包裹 Provider 的隔离挂载回退模块级单例（组件测试可直接渲染）。
 */
import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react';
import type { JSX, ReactNode } from 'react';

import { BlockSelectionStore } from './blockSelection';
import type { BlockSelection } from './blockSelection';

const defaultStore = new BlockSelectionStore();

export const BlockSelectionContext =
  createContext<BlockSelectionStore>(defaultStore);

export interface BlockSelectionProviderProps {
  /** 注入 store（测试/多实例）；缺省每 Provider 自建一个。 */
  readonly store?: BlockSelectionStore;
  readonly children: ReactNode;
}

export function BlockSelectionProvider({
  store: explicit,
  children,
}: BlockSelectionProviderProps): JSX.Element {
  const ownStore = useMemo(() => new BlockSelectionStore(), []);
  const store = explicit ?? ownStore;
  return (
    <BlockSelectionContext.Provider value={store}>
      {children}
    </BlockSelectionContext.Provider>
  );
}

export function useBlockSelectionStore(): BlockSelectionStore {
  return useContext(BlockSelectionContext);
}

export function useBlockSelection(): BlockSelection | null {
  const store = useContext(BlockSelectionContext);
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.getSelection(),
  );
}
