/**
 * timeline-harness.html 的 React 入口（仅 DEV2-02 E2E 使用，不被 App/bootstrap 引用）。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { TimelineInteractionHarness } from './TimelineInteractionHarness';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('timeline harness root #root missing');
}

createRoot(container).render(
  <StrictMode>
    <TimelineInteractionHarness />
  </StrictMode>,
);
