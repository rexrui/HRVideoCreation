/**
 * 浏览器 video 元素工厂 —— 全包唯一 `document.createElement('video')` 收口处
 * （ADR-0006 §2.3：不允许在业务代码写死探测 video；TSR/E2E 的真实解码探针另在 e2e/qa2）。
 *
 * 探测编排与归类逻辑不引用本文件；apps/web bootstrap（DEV5-04）装配
 * BrowserMediaProbeDriver 时默认使用本工厂。
 */
import type { VideoElementFactory, VideoElementLike } from './videoElement';

export class DomVideoElementFactory implements VideoElementFactory {
  create(): VideoElementLike {
    return document.createElement('video');
  }
}
