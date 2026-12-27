import { createContext, useContext } from 'react';

import type { AppServices } from './bootstrap';
import { createDefaultServices } from './bootstrap';

/** 模块级默认服务，保证 <EditorShell /> 脱离 App 包裹也可直接挂载（测试/隔离）。 */
const defaultServices: AppServices = createDefaultServices();

export const ServicesContext = createContext<AppServices>(defaultServices);

export function useServices(): AppServices {
  return useContext(ServicesContext);
}
