/**
 * IDB 故障注入（TSR-3②，QA-1 已认可的测试侧手段，非产品代码）：
 * addInitScript 在应用脚本前包装 IDBObjectStore.prototype.put：
 * - reject：吞掉 success、对捕获的监听器合成 error，error.name=QuotaExceededError
 *   （契约 §11.7：assets put 配额失败 → blobStorageState='failed'+横幅；自动保存失败不放假成功）；
 * - hang：put 请求永不 settle（配合测试构建 200ms 超时验证 never 路径，TC-IMP-017/PER-017），
 *   releasePutFaults() 后放行积压请求。
 *
 * 已知语义（QA2-02 使用注意）：reject 模式底层真实 put 已执行（IDB 无法在请求生成后撤回），
 * 断言以应用的失败反馈/状态为准，不断言"磁盘无写入"；磁盘级失败由 DEV-4 fake IdbFactory 单测覆盖。
 */
import type { BrowserContext, Page } from '@playwright/test';

export interface IdbFaultOptions {
  mode: 'reject' | 'hang';
  /** 空数组=两个 store 都拦；否则只拦指定 store。 */
  stores?: string[];
  /** 只作用前 N 次匹配 put（默认不限）。 */
  times?: number;
}

export interface IdbFaultHandle {
  releasePutFaults: () => Promise<void>;
  matchedPuts: () => Promise<number>;
}

type InitTarget = Page | BrowserContext;

async function install(
  target: InitTarget,
  opts: IdbFaultOptions,
): Promise<IdbFaultHandle> {
  await target.addInitScript((config: IdbFaultOptions) => {
    interface QaFaultState {
      mode: 'reject' | 'hang';
      stores: string[];
      remaining: number;
      matched: number;
      released: boolean;
    }
    const w = window as unknown as Record<string, unknown>;
    const state: QaFaultState = {
      mode: config.mode,
      stores: config.stores ?? [],
      // 跨进程序列化不传 Infinity：times 缺省以 -1 表示无限。
      remaining:
        config.times === undefined ? Number.MAX_SAFE_INTEGER : config.times,
      matched: 0,
      released: false,
    };
    w.__qaIdbFaultState = state;

    const proto = IDBObjectStore.prototype as unknown as {
      name: string;
      put: (value: unknown, key?: IDBValidKey) => IDBRequest;
    };
    const origPut = proto.put;

    proto.put = function patchedPut(
      value: unknown,
      key?: IDBValidKey,
    ): IDBRequest {
      const inScope =
        state.stores.length === 0 || state.stores.includes(this.name);
      if (state.released || !inScope || state.remaining <= 0) {
        return origPut.call(this, value, key);
      }
      state.remaining -= 1;
      state.matched += 1;

      const req = origPut.call(this, value, key);

      if (state.mode === 'reject') {
        const qe = new DOMException(
          'QuotaExceededError (QA2 TSR-3② fault injection)',
          'QuotaExceededError',
        );
        const errorListeners: Array<(ev: Event) => void> = [];
        const userAdd = req.addEventListener.bind(req);
        req.addEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          if (type === 'success') return;
          if (type === 'error') {
            errorListeners.push((ev) => {
              if (typeof listener === 'function') listener(ev);
              else listener.handleEvent(ev);
            });
            return;
          }
          return userAdd(type, listener);
        }) as typeof req.addEventListener;
        Object.defineProperty(req, 'onsuccess', {
          configurable: true,
          get: () => null,
          set: () => undefined,
        });
        Object.defineProperty(req, 'onerror', {
          configurable: true,
          get: () => null,
          set: (listener: EventListener) => {
            errorListeners.push((ev) => listener.call(req, ev));
          },
        });
        Object.defineProperty(req, 'error', { configurable: true, value: qe });
        // 让 IDB 自身的 success 不冒泡成 abort：合成 error 在微任务里交付。
        queueMicrotask(() => {
          const ev = new Event('error', { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'target', { value: req });
          ev.preventDefault = () => undefined;
          for (const l of errorListeners) l(ev);
        });
      }
      // hang 模式：不向应用交付任何事件；release 后由原生 success 自然到达
      // （released 前到达的原生事件经同样的 listener 掩蔽处理）。
      if (state.mode === 'hang') {
        const heldSuccess: EventListener[] = [];
        const userAdd2 = req.addEventListener.bind(req);
        req.addEventListener = ((
          type: string,
          listener: EventListenerOrEventListenerObject,
        ) => {
          if (type === 'success') {
            heldSuccess.push((ev) => {
              if (typeof listener === 'function') listener(ev);
              else listener.handleEvent(ev);
            });
            return;
          }
          return userAdd2(type, listener);
        }) as typeof req.addEventListener;
        Object.defineProperty(req, 'onsuccess', {
          configurable: true,
          get: () => null,
          set: (listener: EventListener) =>
            heldSuccess.push((ev) => listener.call(req, ev)),
        });
        const flush = (): void => {
          const ev = new Event('success', { bubbles: true });
          Object.defineProperty(ev, 'target', { value: req });
          for (const l of heldSuccess) l(ev);
        };
        const w2 = window as unknown as { __qaIdbFlush?: Array<() => void> };
        (w2.__qaIdbFlush ??= []).push(flush);
      }
      return req;
    };

    w.__qaReleasePutFaults = () => {
      state.released = true;
      const w2 = window as unknown as { __qaIdbFlush?: Array<() => void> };
      const pending = w2.__qaIdbFlush ?? [];
      w2.__qaIdbFlush = [];
      pending.forEach((fn) => fn());
    };
  }, opts);

  return {
    releasePutFaults: async () => {
      if (
        'addInitScript' in target &&
        typeof (target as Page).evaluate === 'function'
      ) {
        await (target as Page).evaluate(() => {
          const w = window as unknown as { __qaReleasePutFaults?: () => void };
          w.__qaReleasePutFaults?.();
        });
      }
    },
    matchedPuts: async () => {
      if ('evaluate' in target) {
        return (target as Page).evaluate(() => {
          const s = (
            window as unknown as { __qaIdbFaultState?: { matched: number } }
          ).__qaIdbFaultState;
          return s?.matched ?? 0;
        });
      }
      return 0;
    },
  };
}

/** 在 page（影响下次导航/新文档）上安装。 */
export function installIdbPutFault(
  page: Page,
  opts: IdbFaultOptions,
): Promise<IdbFaultHandle> {
  return install(page, opts);
}

/** 在 context 上安装（该 context 后续每个页面生效，适合故障贯穿 reload 的用例）。 */
export function installIdbPutFaultOnContext(
  context: BrowserContext,
  opts: IdbFaultOptions,
): Promise<IdbFaultHandle> {
  return install(context, opts);
}
