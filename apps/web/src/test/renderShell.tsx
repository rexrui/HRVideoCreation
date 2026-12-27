import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';

import { ToastProvider } from '../components/ui/Toast';
import { createDefaultServices } from '../bootstrap';
import type { AppServices } from '../bootstrap';
import { EditorShell } from '../features/shell/EditorShell';
import type { EditorShellProps } from '../features/shell/EditorShell';
import { ServicesContext } from '../servicesContext';

export interface RenderShellOptions extends Omit<EditorShellProps, 'services'> {
  services?: AppServices;
}

/**
 * 组件测试统一挂载点（ADR-0006）：ToastProvider + ServicesContext 齐备，
 * 服务可注入 fakes；默认使用 createDefaultServices() 占位装配。
 */
export function renderShell(
  options: RenderShellOptions = {},
): RenderResult & { services: AppServices } {
  const { services = createDefaultServices(), ...shellProps } = options;
  const utils = render(
    <ServicesContext.Provider value={services}>
      <ToastProvider>
        <EditorShell services={services} {...shellProps} />
      </ToastProvider>
    </ServicesContext.Provider>,
  );
  return { ...utils, services };
}

/** 供需要直接包裹树（如 App）的测试复用。 */
export function renderWithProviders(
  ui: ReactElement,
  services: AppServices = createDefaultServices(),
): RenderResult {
  return render(
    <ServicesContext.Provider value={services}>
      <ToastProvider>{ui}</ToastProvider>
    </ServicesContext.Provider>,
  );
}
