import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { createDefaultServices } from './bootstrap';
import './styles/tokens.css';

// 组合根（ADR-0001 §2.2 / ADR-0011 §4）：唯一装配点，手动 new 端口实现并注入。
// DI 容器/全局服务定位器均不使用；overrides 只来自测试白名单注入（ADR-0006）。
const container = document.getElementById('root');
if (!container) {
  throw new Error('#root container missing in index.html');
}

const services = createDefaultServices();

createRoot(container).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
);
