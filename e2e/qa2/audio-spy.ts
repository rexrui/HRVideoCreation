/**
 * AudioContext 调用记录器（TSR-6）：
 * addInitScript 在应用脚本前包装 window.AudioContext/webkitAudioContext，
 * 记录 createOscillator/createGain、osc.type 赋值、start/stop/connect、
 * gain.gain.value 赋值、resume/suspend/close（含调用栈标记，用于断言 resume
 * 在用户手势调用栈内，TC-AUD-005）以及相对 ctx.currentTime 的调用时刻。
 * 产品侧必须只经 AudioContextFactory seam 创建（ADR-0006 §2.3，DEV-3 守约）。
 */
import type { BrowserContext, Page } from '@playwright/test';

export interface AudioLogEntry {
  type:
    | 'create'
    | 'resume'
    | 'suspend'
    | 'close'
    | 'osc-create'
    | 'osc-type'
    | 'osc-start'
    | 'osc-stop'
    | 'osc-connect'
    | 'gain-create'
    | 'gain-value'
    | 'gain-connect';
  at: number;
  value?: string | number;
  when?: number | undefined;
  stack?: string | undefined;
}

declare global {
  interface Window {
    __qaAudioLog?: AudioLogEntry[];
  }
}

type SpyTarget = Page | BrowserContext;

async function installSpy(target: SpyTarget): Promise<void> {
  await target.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    if (w.__qaAudioLog) return;
    const log: AudioLogEntry[] = [];
    w.__qaAudioLog = log;

    const hasOsc = typeof globalThis.OscillatorNode !== 'undefined';
    const oscTypeDesc = hasOsc
      ? Object.getOwnPropertyDescriptor(
          globalThis.OscillatorNode.prototype,
          'type',
        )
      : undefined;
    const paramValueDesc = Object.getOwnPropertyDescriptor(
      globalThis.AudioParam.prototype,
      'value',
    );

    function patchContext(ctx: BaseAudioContext): void {
      const createOscillator = ctx.createOscillator.bind(ctx);
      ctx.createOscillator =
        function patchedCreateOscillator(): OscillatorNode {
          const osc = createOscillator();
          log.push({ type: 'osc-create', at: ctx.currentTime });
          const start = osc.start.bind(osc);
          osc.start = function patchedStart(when?: number): void {
            log.push({ type: 'osc-start', at: ctx.currentTime, when });
            start(when);
          };
          const stop = osc.stop.bind(osc);
          osc.stop = function patchedStop(when?: number): void {
            log.push({ type: 'osc-stop', at: ctx.currentTime, when });
            stop(when);
          };
          const connectNode = osc.connect.bind(osc);
          osc.connect = function patchedConnect(
            destination: AudioNode | AudioParam,
          ) {
            log.push({ type: 'osc-connect', at: ctx.currentTime });
            return connectNode(destination as AudioNode);
          } as typeof osc.connect;
          if (oscTypeDesc?.set && oscTypeDesc.get) {
            const setType = oscTypeDesc.set;
            const getType = oscTypeDesc.get;
            Object.defineProperty(osc, 'type', {
              configurable: true,
              enumerable: true,
              get: () => getType.call(osc),
              set(value: OscillatorType) {
                log.push({
                  type: 'osc-type',
                  at: ctx.currentTime,
                  value: String(value),
                });
                setType.call(osc, value);
              },
            });
          }
          return osc;
        };

      const createGain = ctx.createGain.bind(ctx);
      ctx.createGain = function patchedCreateGain(): GainNode {
        const gain = createGain();
        log.push({ type: 'gain-create', at: ctx.currentTime });
        if (paramValueDesc?.set && paramValueDesc.get) {
          const setValue = paramValueDesc.set;
          Object.defineProperty(gain.gain, 'value', {
            configurable: true,
            enumerable: true,
            get: paramValueDesc.get as () => number,
            set(value: number) {
              log.push({ type: 'gain-value', at: ctx.currentTime, value });
              setValue.call(gain.gain, value);
            },
          });
        }
        const connectGain = gain.connect.bind(gain);
        gain.connect = function patchedGainConnect(
          destination: AudioNode | AudioParam,
        ) {
          log.push({ type: 'gain-connect', at: ctx.currentTime });
          return connectGain(destination as AudioNode);
        } as typeof gain.connect;
        return gain;
      };
    }

    function wrapCtor(name: 'AudioContext' | 'webkitAudioContext'): void {
      const Ctor = w[name] as (new () => AudioContext) | undefined;
      if (!Ctor) return;
      const QaAudioContext = function QaAudioContext(
        this: unknown,
      ): AudioContext {
        const ctx = new Ctor();
        log.push({ type: 'create', at: 0 });
        patchContext(ctx as unknown as BaseAudioContext);
        const resume = ctx.resume.bind(ctx);
        ctx.resume = function patchedResume(): Promise<void> {
          log.push({
            type: 'resume',
            at: ctx.currentTime,
            stack: new Error().stack ?? '',
          });
          return resume();
        };
        const suspend = ctx.suspend.bind(ctx);
        ctx.suspend = function patchedSuspend(): Promise<void> {
          log.push({ type: 'suspend', at: ctx.currentTime });
          return suspend();
        };
        const close = ctx.close.bind(ctx);
        ctx.close = function patchedClose(): Promise<void> {
          log.push({ type: 'close', at: ctx.currentTime });
          return close();
        };
        return ctx;
      };
      QaAudioContext.prototype = (
        Ctor as unknown as { prototype: object }
      ).prototype;
      w[name] = QaAudioContext as unknown as typeof AudioContext;
    }

    wrapCtor('AudioContext');
    wrapCtor('webkitAudioContext');
  });
}

export function installAudioSpy(page: Page): Promise<void> {
  return installSpy(page);
}

export function installAudioSpyOnContext(
  context: BrowserContext,
): Promise<void> {
  return installSpy(context);
}

export async function audioLog(page: Page): Promise<AudioLogEntry[]> {
  return page.evaluate(() => window.__qaAudioLog ?? []);
}

export function oscTypesInOrder(log: readonly AudioLogEntry[]): string[] {
  return log.filter((e) => e.type === 'osc-type').map((e) => String(e.value));
}

/**
 * 断言 triangle 只出现在指定序号（1-based，对应验收口径 triangle[1,11,13]，余 sine）。
 * 入参为按 createOscillator 顺序记录到的 osc.type 序列。
 */
export function expectTriangleOnlyAt(
  types: readonly string[],
  indices: readonly number[],
): void {
  types.forEach((t, i) => {
    const expected = indices.includes(i + 1) ? 'triangle' : 'sine';
    if (t !== expected) {
      throw new Error(
        `第 ${i + 1} 个振荡器 type=${t}，期望 ${expected}；序列=${types.join(',')}`,
      );
    }
  });
}
