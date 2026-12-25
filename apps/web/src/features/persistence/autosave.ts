/**
 * AutosaveController —— 当前工程 trailing 节流自动保存（契约 §11.3；FR-13-2）。
 *
 * 语义：
 * - 文档/瞬态回写变化调 {@link schedule}：trailing `AUTOSAVE_DEBOUNCE_MS`(1000ms)
 *   合并连续编辑，单次触发只写最新信封（旧值被覆盖，不排队）；
 * - 单飞：写进行中再次 schedule，标记 dirty，当前写落定后用最新值补一次；
 * - {@link flush} 立即触发（pagehide/visibilitychange=hidden/显式保存前）；
 * - 只写 projects/__current__ 小 JSON，不触碰 Blob（§11.3）；
 * - 状态机 idle/saving/saved/failed + 订阅，供 SaveStatusPill 与调试面。
 *
 * 框架无关（不 import React/window）；页面生命周期挂载见 ./lifecycle。
 */
import type { PersistState, ProjectStoragePort } from '@hrvs/core';

import type { EnvelopeBuilder } from './types';

/**
 * trailing 自动保存节流（契约 §11.3/FR-13-2 冻结值 AUTOSAVE_DEBOUNCE_MS=1000）。
 * apps/web 未在 package.json 直接声明 @hrvs/constants（经 core 传递，见
 * features/inspector/trimDraft.ts 同口径说明），故特性内固化同值默认；
 * 组合根可用 constants 包同名常量经 deps.debounceMs 注入覆盖。
 */
const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 1_000;

export interface AutosaveControllerDeps {
  readonly storage: ProjectStoragePort;
  readonly buildEnvelope: EnvelopeBuilder;
  readonly debounceMs?: number;
  readonly onError?: (error: unknown) => void;
}

type StateListener = (state: PersistState) => void;

export class AutosaveController {
  private readonly storage: ProjectStoragePort;
  private readonly buildEnvelope: EnvelopeBuilder;
  private readonly debounceMs: number;
  private readonly onError: ((error: unknown) => void) | undefined;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<void> | null = null;
  private dirtyWhileSaving = false;
  private stopped = false;

  private state: PersistState = 'idle';
  private readonly listeners = new Set<StateListener>();

  constructor(deps: AutosaveControllerDeps) {
    this.storage = deps.storage;
    this.buildEnvelope = deps.buildEnvelope;
    this.debounceMs = deps.debounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS;
    this.onError = deps.onError;
  }

  getState(): PersistState {
    return this.state;
  }

  subscribe(cb: StateListener): () => void {
    this.listeners.add(cb);
    cb(this.state);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private setState(state: PersistState): void {
    if (this.state === state) return;
    this.state = state;
    for (const cb of this.listeners) cb(state);
  }

  /** 变化通知入口：重置 trailing 计时器（连续编辑合并为停止后一次写）。 */
  schedule(): void {
    if (this.stopped) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.trigger();
    }, this.debounceMs);
  }

  /** 立即落盘（取消挂起的 trailing 等待）；返回当前/最后一次写 Promise。 */
  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    return this.trigger();
  }

  /** 停止控制器（HMR/卸载）；清计时器，不取消已在途 IDB 写。 */
  dispose(): void {
    this.stopped = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.listeners.clear();
  }

  private trigger(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.inFlight) {
      // 单飞：写期间到来的新值只标脏，落定后用最新信封补写一次。
      this.dirtyWhileSaving = true;
      return this.inFlight;
    }
    this.inFlight = this.execute()
      .catch((error: unknown) => {
        // execute 已处理状态与回调；这里兜底避免未处理拒绝。
        this.onError?.(error);
      })
      .finally(() => {
        this.inFlight = null;
        if (this.dirtyWhileSaving && !this.stopped) {
          this.dirtyWhileSaving = false;
          void this.trigger();
        }
      });
    return this.inFlight;
  }

  private async execute(): Promise<void> {
    const envelope = this.buildEnvelope();
    if (envelope === null) return; // 无文档可写（组合根未就绪）。
    this.setState('saving');
    try {
      await this.storage.saveCurrent(envelope);
      this.setState('saved');
    } catch (error) {
      this.setState('failed');
      this.onError?.(error);
    }
  }
}
