import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { bootDefaultServices } from './bootstrap';
import './styles/tokens.css';

// 组合根（ADR-0001 §2.2 / ADR-0011 §4）：唯一装配点，手动 new 端口实现并注入。
// DI 容器/全局服务定位器均不使用；overrides 只来自测试白名单注入（ADR-0006）。
const container = document.getElementById('root');
if (!container) {
  throw new Error('#root container missing in index.html');
}

// DEV5-04 最终装配：先 restoreOnBoot（__current__ 恢复 + Blob URL 重建/内存降级），
// 再挂载 App；恢复异常已在组合根收敛为空工程/横幅，不白屏。
void bootDefaultServices().then(({ services, initialBanner }) => {
  createRoot(container).render(
    <StrictMode>
      <App services={services} initialBanner={initialBanner} />
    </StrictMode>,
  );
});
