// @vitest-environment node
/**
 * S5②：mp4-muxer 位置纪律的自动化对抗测试（甲SA G1 C0 §8.2）。
 *
 * 用 ESLint Node API 加载仓库根 eslint.config.js，对四段最小样例做真实
 * lint（不是复制选择器的字符串断言）：
 *   1. export 目录**外**静态 import → 必须 error；
 *   2. export 目录**内**静态 import → 豁免允许（产物侧由 check-bundle 兜底）；
 *   3. export 目录**内**动态 import → 允许（生产 mp4MuxerAdapter 同形）；
 *   4. export 目录**外**动态 import → 必须 error（C1 S5③ 新增位置规则）。
 *
 * 配置/规则漂移（删除选择器、改错 glob、豁免扩大）会让本测试变红。
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
// apps/web/src/features/export → 仓库根（上溯 5 级）。
const repoRoot = resolve(here, '../../../../..');

const STATIC_CODE = `import { Muxer } from 'mp4-muxer';
export const probe = Muxer;
`;
const DYNAMIC_CODE = `export async function loadMuxer() {
  const mod = await import('mp4-muxer');
  return mod;
}
`;

async function lintMp4Messages(
  eslint: ESLint,
  relativeFilePath: string,
  code: string,
): Promise<readonly { ruleId: string | null; message: string }[]> {
  const results = await eslint.lintText(code, {
    filePath: resolve(repoRoot, relativeFilePath),
  });
  const result = results[0];
  if (!result) return [];
  return result.messages.filter(
    (message) =>
      message.ruleId === 'no-restricted-syntax' &&
      message.message.includes('mp4-muxer'),
  );
}

describe('ESLint mp4-muxer 四段边界（S5）', () => {
  it('外静态=error / 内静态=允许 / 内动态=允许 / 外动态=error', async () => {
    const eslint = new ESLint({ cwd: repoRoot });

    const outsideStatic = await lintMp4Messages(
      eslint,
      'apps/web/src/features/other/mp4-boundary-probe.ts',
      STATIC_CODE,
    );
    expect(outsideStatic.length).toBeGreaterThan(0);
    expect(outsideStatic.some((m) => m.message.includes('静态 import'))).toBe(
      true,
    );

    const insideStatic = await lintMp4Messages(
      eslint,
      'apps/web/src/features/export/mp4-boundary-probe.ts',
      STATIC_CODE,
    );
    expect(insideStatic).toEqual([]);

    const insideDynamic = await lintMp4Messages(
      eslint,
      'apps/web/src/features/export/mp4-boundary-probe.ts',
      DYNAMIC_CODE,
    );
    expect(insideDynamic).toEqual([]);

    const outsideDynamic = await lintMp4Messages(
      eslint,
      'apps/web/src/features/other/mp4-boundary-probe.ts',
      DYNAMIC_CODE,
    );
    expect(outsideDynamic.length).toBeGreaterThan(0);
    expect(outsideDynamic.some((m) => m.message.includes('动态 import'))).toBe(
      true,
    );
  }, 30_000);

  it('真实生产适配器 mp4MuxerAdapter.ts 无 mp4-muxer 位置 lint 错误', async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const results = await eslint.lintFiles([
      'apps/web/src/features/export/mp4MuxerAdapter.ts',
    ]);
    const errors = results.flatMap((result) =>
      result.messages.filter(
        (message) =>
          message.severity === 2 && message.message.includes('mp4-muxer'),
      ),
    );
    expect(errors).toEqual([]);
  }, 30_000);
});
