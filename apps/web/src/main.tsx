import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import './styles/tokens.css';

// 组合根（ADR-0001 §2.2）：M0 仅挂载外壳；DI 装配（bootstrap.ts）随内核/基础设施包落地。
const container = document.getElementById('root');
if (!container) {
  throw new Error('#root container missing in index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
