/**
 * 页面生命周期 flush 单测（§11.3：pagehide / visibilitychange=hidden）。
 */
import { describe, expect, it, vi } from 'vitest';

import { attachAutosaveLifecycle, type PageLifecycleTarget } from './lifecycle';

function makeTarget(visibilityState = 'visible') {
  const listeners = new Map<string, Array<() => void>>();
  const target: PageLifecycleTarget = {
    visibilityState,
    addEventListener: (type, cb) => {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
    removeEventListener: (type, cb) => {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((fn) => fn !== cb),
      );
    },
  };
  return {
    target,
    emit(type: 'pagehide' | 'visibilitychange') {
      for (const cb of listeners.get(type) ?? []) cb();
    },
    listenerCount(type: string) {
      return listeners.get(type)?.length ?? 0;
    },
  };
}

describe('attachAutosaveLifecycle', () => {
  it('pagehide → flush', () => {
    const flush = vi.fn(async () => undefined);
    const h = makeTarget();
    const detach = attachAutosaveLifecycle({ flush }, h.target);
    h.emit('pagehide');
    expect(flush).toHaveBeenCalledTimes(1);
    detach();
    expect(h.listenerCount('pagehide')).toBe(0);
  });

  it('visibilitychange 仅 hidden → flush；visible 不触发；detach 后移除', () => {
    const flush = vi.fn(async () => undefined);
    const h = makeTarget('visible');
    const detach = attachAutosaveLifecycle({ flush }, h.target);

    h.emit('visibilitychange');
    expect(flush).not.toHaveBeenCalled();

    (h.target as { visibilityState: string }).visibilityState = 'hidden';
    h.emit('visibilitychange');
    expect(flush).toHaveBeenCalledTimes(1);

    detach();
    expect(h.listenerCount('visibilitychange')).toBe(0);
  });

  it('无 document/目标时返回 no-op 不抛', () => {
    const original = (globalThis as { document?: unknown }).document;
    delete (globalThis as { document?: unknown }).document;
    try {
      const detach = attachAutosaveLifecycle({ flush: async () => undefined });
      expect(typeof detach).toBe('function');
      expect(() => detach()).not.toThrow();
    } finally {
      if (original !== undefined) {
        (globalThis as { document?: unknown }).document = original;
      }
    }
  });
});
