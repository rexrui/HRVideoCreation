import { describe, expect, it } from 'vitest';

import { BOOTSTRAP_OVERRIDES_GLOBAL_KEY } from '@hrvs/core';

import {
  createExportDebugBindings,
  EXPORT_CAPABILITIES_OVERRIDES,
  EXPORT_FAILURE_OVERRIDES,
  isExportCapabilitiesOverride,
  isExportFailureOverride,
  readExportBootstrapOverrides,
} from './debugOverrides';

describe('导出 override 白名单（§12.3）', () => {
  it('白名单字面量冻结', () => {
    expect(EXPORT_CAPABILITIES_OVERRIDES).toEqual([
      'auto',
      'force-webm',
      'force-unsupported',
    ]);
    expect(EXPORT_FAILURE_OVERRIDES).toEqual(['encoder', 'seek-timeout']);
  });

  it('类型守卫只认真白名单字符串', () => {
    expect(isExportCapabilitiesOverride('force-webm')).toBe(true);
    expect(isExportCapabilitiesOverride('force-mp4')).toBe(false);
    expect(isExportCapabilitiesOverride({ mode: 'force-webm' })).toBe(false);
    expect(isExportCapabilitiesOverride(null)).toBe(false);
    expect(isExportFailureOverride('seek-timeout')).toBe(true);
    expect(isExportFailureOverride('decode')).toBe(false);
  });

  it('readExportBootstrapOverrides：合法键读取', () => {
    const result = readExportBootstrapOverrides({
      [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: {
        exportCapabilities: 'force-unsupported',
        exportFailure: 'encoder',
      },
    });
    expect(result).toEqual({
      capabilities: 'force-unsupported',
      failure: 'encoder',
    });
  });

  it('缺省/非法值/载荷类型 → auto + null（不接受对象载荷）', () => {
    expect(readExportBootstrapOverrides({})).toEqual({
      capabilities: 'auto',
      failure: null,
    });
    expect(
      readExportBootstrapOverrides({
        [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: {
          exportCapabilities: 'nope',
          exportFailure: { kind: 'encoder' },
        },
      }),
    ).toEqual({ capabilities: 'auto', failure: null });
    expect(
      readExportBootstrapOverrides({
        [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: 'force-webm',
      }),
    ).toEqual({ capabilities: 'auto', failure: null });
  });
});

describe('window.__hrvsDebug.renderJobs 占位', () => {
  it('默认恒返回空列表（C3 前占位）', () => {
    const bindings = createExportDebugBindings();
    expect(bindings.renderJobs()).toEqual([]);
  });

  it('注入 listJobs 时透传（C3 接线点）', () => {
    const job = { id: 'job_1' };
    const bindings = createExportDebugBindings({
      listJobs: () => [job as never],
    });
    expect(bindings.renderJobs()).toEqual([job]);
  });
});
