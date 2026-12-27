/**
 * features/inspector 公共出口（DEV3-03）。
 * DEV5-04 集成期由组合根/壳替换 M0 features/shell/InspectorPanel 时：
 * `import { ClipInspector } from '../features/inspector'` 并注入真实 kernel。
 */
export { ClipInspector } from './ClipInspector';
export type { ClipInspectorProps } from './ClipInspector';
