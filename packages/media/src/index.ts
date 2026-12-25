/**
 * @hrvs/media —— 媒体运行时（DEV4-01；契约 §5/§9.2/§9.7/§11/§12，TSR-1/2/12）。
 *
 * 探测子系统（拆分 1/2：probe/seam）：
 * - 唯一取整/四态归类边界 classifyProbeMetadata（§5.4，ε 素材 7.9997s→8000ms）；
 * - ProbeMediaDriver：并发 4 信号量 + 可注入超时（生产 10000/测试 200）+ probeActivity 计数；
 * - BrowserMediaProbeDriver：core MediaProbeDriver 的真实 loadedmetadata 实现（video/URL 经 seam）；
 * - 五档 ScriptedProbeDriver + TSR-1 SlowProbeDriver(real+2200ms) + §12.3 白名单解析工厂。
 *
 * ObjectURL 注册表（拆分 2/2，红线 #5）：ObjectUrlRegistry 引用计数/undo 窗口 Blob 保留/
 * withTempUrl/pagehide 清理 + BrowserObjectUrlFactory（全仓唯一全局 URL 调用收口）。
 *
 * 纪律：零 React、零业务 DOM 逻辑；平台 API 仅出现在 domVideoElementFactory.ts 与
 * object-url-registry.ts 两个收口文件；运行时依赖仅 @hrvs/core + @hrvs/constants。
 */

// 探测取整与四态归类（契约 §5.4 唯一取整点）
export { classifyProbeMetadata, normalizeDimension } from './probe/classify';
export type { RawProbeMetadata } from './probe/classify';

// 并发信号量 + 活动计数（TSR-2）
export { ProbeActivityCounter, Semaphore } from './probe/concurrency';
export type { ProbeActivity, Releaser } from './probe/concurrency';

// 超时/构建配置注入（TSR-12）与 TSR-1 常量
export {
  SLOW_PROBE_DELAY_MS,
  TEST_PROBE_TIMEOUT_MS,
  resolveProbeRuntimeConfig,
  resolveProbeTimeoutMs,
} from './probe/probeConfig';
export type {
  ProbeRuntimeConfig,
  ResolveProbeTimeoutOptions,
} from './probe/probeConfig';

// 编排驱动（并发 + 超时 + 计数）
export { ProbeMediaDriver } from './probe/ProbeMediaDriver';
export type { ProbeMediaDriverOptions } from './probe/ProbeMediaDriver';

// 真实浏览器驱动 + video 元素 seam/工厂
export { BrowserMediaProbeDriver } from './probe/browserMediaProbeDriver';
export type { BrowserMediaProbeDriverOptions } from './probe/browserMediaProbeDriver';
export { DomVideoElementFactory } from './probe/domVideoElementFactory';
export type {
  VideoElementFactory,
  VideoElementLike,
} from './probe/videoElement';

// 五档 fake、slow 包装、白名单与 bootstrap 解析（TSR-1，契约 §12.3）
export { ScriptedProbeDriver } from './probe/scriptedProbeDriver';
export type { ScriptedProbeDriverOptions } from './probe/scriptedProbeDriver';
export { SlowProbeDriver } from './probe/slowProbeDriver';
export {
  PROBE_DRIVER_OVERRIDES,
  createProbeDriverForOverride,
  isProbeDriverOverride,
  readBootstrapProbeOverride,
} from './probe/override';
export type { CreateOverrideDriverOptions } from './probe/override';

// 测试钩子绑定（TSR-2/12）
export { createProbeDebugBindings } from './probe/probeDebug';
export type { ProbeDebugBindings } from './probe/probeDebug';

// ObjectURL 引用计数注册表 + 浏览器 URL 工厂（拆分 2/2；红线 #5 唯一 URL 收口）
export {
  BrowserObjectUrlFactory,
  ObjectUrlRegistry,
} from './object-url-registry';
export type {
  ObjectUrlRegistryOptions,
  UnloadEventTarget,
} from './object-url-registry';

// 浏览器探测运行时默认组合工厂（DEV5-04 bootstrap 装配）
export { createBrowserProbeMediaDriver } from './createBrowserProbeMediaDriver';
export type { CreateBrowserProbeOptions } from './createBrowserProbeMediaDriver';
