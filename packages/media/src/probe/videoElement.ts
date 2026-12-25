/**
 * 探测所需的最小 video 元素结构化面（seam 内侧类型；ADR-0006 §2.3）。
 *
 * 纪律与 audio 的 AudioGraph* 相同：
 * - 真实驱动 {@link BrowserMediaProbeDriver} 只依赖本接口，绝不直接 `document.createElement`；
 * - 生产形态由 {@link DomVideoElementFactory} 收口创建真实 HTMLVideoElement；
 * - 单测注入脚本 fake（手动触发 loadedmetadata/error、设定 duration/videoWidth），
 *   因此无需真实解码/浏览器即可覆盖 ε 取整、Infinity、error 与清理路径。
 *
 * 事件用**方法签名**而非属性函数，保持结构化双变：真实 HTMLVideoElement 的重载
 * addEventListener/removeEventListener 可满足本接口（方法双变，见 audioGraph.ts 同范式）。
 */
export interface VideoElementLike {
  preload: string;
  muted: boolean;
  src: string;
  /** 秒，浮点；未就绪可能为 NaN，流式可能为 +Infinity。 */
  readonly duration: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  addEventListener(type: 'loadedmetadata', listener: () => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  removeEventListener(type: 'loadedmetadata', listener: () => void): void;
  removeEventListener(type: 'error', listener: () => void): void;
  removeAttribute(name: string): void;
  load(): void;
}

/** video 元素工厂：唯一 document.createElement('video') 收口点。 */
export interface VideoElementFactory {
  create(): VideoElementLike;
}
