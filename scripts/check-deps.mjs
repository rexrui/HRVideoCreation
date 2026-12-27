#!/usr/bin/env node
/**
 * deps-guard（零依赖）—— 运行时依赖白名单 + 包间依赖边校验。
 *
 * 依据：ADR-0010 §2（运行时依赖白名单）、ADR-0001 §2.3/§2.4（包间边表）、
 * SA-03 §2.4 deps-guard job / §7 门禁表。新增运行时依赖只能先走 ADR-0010 变更评审。
 * 只检查 dependencies（devDependencies 不进生产包，另见 scripts/check-licenses.mjs）。
 *
 * 扫描域说明（ADR-0012 甲SA G1 M6）：本脚本只枚举 apps/* 与 packages/* 两层
 * workspace 包（见 discoverWorkspacePackages），**不扫描 scripts/**。
 * scripts/spike/** 是 ADR-0012 独立证据工程（自带 npm/package-lock，不属
 * pnpm workspace，CI 不安装），其隔离安装的 @ffmpeg/* GPL 包不被本脚本看到，
 * 这是经甲SA G1 评审确认的例外。未来若扩大扫描域（如纳入 scripts/ 下工程），
 * 必须先处理 Spike GPL 证据目录（豁免登记或移出），不得让禁列静默失效。
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const rootPkg = JSON.parse(
  readFileSync(join(repoRoot, 'package.json'), 'utf8'),
);

// ADR-0010 §2：包名 → 最低主版本（实际锁版以 pnpm-lock.yaml 为准）
// mp4-muxer 精确锁 5.2.2（不带 ^；ADR-0012 G1 M1：deprecated 但可永久锁版，
// 仅 apps/web features/export 动态 chunk 使用，Mediabunny 为 MPL-2.0 非等价替代）。
const EXTERNAL_WHITELIST = {
  react: 19,
  'react-dom': 19,
  '@dnd-kit/core': 6,
  '@dnd-kit/sortable': 9,
  '@dnd-kit/utilities': 3,
  idb: 8,
  clsx: 2,
  'mp4-muxer': 5,
};

// ADR-0001 §2.3/§2.4：包名 → 允许依赖的内部包（外部白名单按“所属包”另行约束）
const INTERNAL_EDGES = {
  '@hrvs/constants': { internal: [], external: [] },
  '@hrvs/core': { internal: ['@hrvs/constants'], external: [] },
  '@hrvs/media': {
    internal: ['@hrvs/core', '@hrvs/constants'],
    external: [],
  },
  '@hrvs/storage': {
    internal: ['@hrvs/core', '@hrvs/constants'],
    external: ['idb'],
  },
  '@hrvs/audio': {
    internal: ['@hrvs/core', '@hrvs/constants'],
    external: [],
  },
  '@hrvs/io': { internal: ['@hrvs/core'], external: [] },
  '@hrvs/web': {
    internal: [
      '@hrvs/constants',
      '@hrvs/core',
      '@hrvs/media',
      '@hrvs/storage',
      '@hrvs/audio',
      '@hrvs/io',
    ],
    external: Object.keys(EXTERNAL_WHITELIST),
  },
};

// 明确禁列（命中时给出更具体的提示）
const BANNED_HINTS = [
  {
    pattern: /^axios$|^node-fetch$|^got$|^undicate$/,
    reason: 'HTTP 客户端：P1 零网络调用',
  },
  {
    pattern: /firebase|supabase|@aws-sdk|sentry|@sentry/,
    reason: '后端/云/上报 SDK：红线 §9.2',
  },
  {
    pattern: /^zustand$|^redux|^jotai$|^mobx|^immer$/,
    reason: '通用状态/不可变库：ADR-0003 否决',
  },
  { pattern: /^react-router/, reason: '路由库：ADR-0002 否决（YAGNI）' },
  {
    pattern: /^ajv$/,
    reason: 'JSON Schema 运行时校验器：ADR-0010 §2 禁，内核手写守卫',
  },
  {
    pattern: /ffmpeg|webm-writer|gif\.js/,
    reason: '渲染合成依赖：红线 §9.2/§10',
  },
  {
    pattern: /@mui|antd|tailwind|moment/,
    reason: '组件库/样式框架/日期库：ADR-0002 否决',
  },
];

const errors = [];
const summaries = [];

function majorVersion(versionString) {
  const match = /^(\d+)\./.exec(versionString);
  return match ? Number(match[1]) : Number.NaN;
}

function resolveInstalledVersion(pkgDir, depName) {
  const requireFromPkg = createRequire(join(pkgDir, 'package.json'));
  let probePath;
  try {
    probePath = requireFromPkg.resolve(`${depName}/package.json`);
  } catch {
    // 部分包 exports 映射不导出 ./package.json（mp4-muxer@5.2.2 即如此，
    // ERR_PACKAGE_PATH_NOT_EXPORTED）：回退解析入口文件，再向上找同名清单。
    probePath = requireFromPkg.resolve(depName);
  }
  let dir = dirname(probePath);
  for (;;) {
    const manifestPath = join(dir, 'package.json');
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (manifest.name === depName) return manifest.version;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `无法定位 ${depName} 的安装版本（从 ${probePath} 向上未找到同名 package.json）`,
      );
    }
    dir = parent;
  }
}

function discoverWorkspacePackages() {
  const found = [];
  for (const group of ['apps', 'packages']) {
    const groupDir = join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgJsonPath = join(groupDir, entry.name, 'package.json');
      if (existsSync(pkgJsonPath)) {
        found.push({
          dir: join(groupDir, entry.name),
          pkg: JSON.parse(readFileSync(pkgJsonPath, 'utf8')),
        });
      }
    }
  }
  return found;
}

// 根包零运行时依赖（工具全部在 devDependencies）
if (rootPkg.dependencies && Object.keys(rootPkg.dependencies).length > 0) {
  errors.push(
    `根 package.json 不允许出现 dependencies（工具一律 devDependencies）：${Object.keys(
      rootPkg.dependencies,
    ).join(', ')}`,
  );
}

for (const { dir, pkg } of discoverWorkspacePackages()) {
  const name = pkg.name ?? '(unnamed)';
  const deps = Object.entries(pkg.dependencies ?? {});
  const policy = INTERNAL_EDGES[name];
  const used = [];

  if (!policy) {
    errors.push(
      `${name}：未在 ADR-0001/ADR-0010 登记的 workspace 包，check-deps 无策略可依，先走 ADR 评审`,
    );
    continue;
  }

  for (const [depName, depRange] of deps) {
    used.push(depName);
    if (depName.startsWith('@hrvs/')) {
      if (!policy.internal.includes(depName)) {
        errors.push(
          `${name} → ${depName}：违反 ADR-0001 §2.4 依赖边表（允许：${
            policy.internal.length > 0
              ? policy.internal.join(', ')
              : '（无内部依赖）'
          }）`,
        );
      }
      continue;
    }

    if (!EXTERNAL_WHITELIST[depName]) {
      const hint = BANNED_HINTS.find(({ pattern }) => pattern.test(depName));
      errors.push(
        `${name} → ${depName}@${depRange}：不在 ADR-0010 §2 运行时依赖白名单内` +
          (hint ? `（${hint.reason}）` : '；新增依赖必须先改 ADR-0010 过审'),
      );
      continue;
    }

    if (!policy.external.includes(depName)) {
      errors.push(
        `${name} → ${depName}：该包按 ADR-0001 §2.3 不属于 ${name}（白名单所属包策略：${
          policy.external.length > 0
            ? policy.external.join(', ')
            : '无外部运行时依赖'
        }）`,
      );
      continue;
    }

    const installed = resolveInstalledVersion(dir, depName);
    const installedMajor = majorVersion(installed);
    const floorMajor = EXTERNAL_WHITELIST[depName];
    if (Number.isNaN(installedMajor) || installedMajor < floorMajor) {
      errors.push(
        `${name} → ${depName}：安装版本 ${installed} 低于白名单下限 v${floorMajor}（ADR-0010 §2）`,
      );
    }
  }

  summaries.push({ name, used });
}

console.log('deps-guard：workspace 运行时依赖清单');
for (const { name, used } of summaries) {
  console.log(
    `  ${name}: ${used.length > 0 ? used.join(', ') : '（零运行时依赖）'}`,
  );
}
console.log(
  `白名单（ADR-0010 §2）：${Object.keys(EXTERNAL_WHITELIST).join(', ')}`,
);

if (errors.length > 0) {
  console.error(`\ndeps-guard 失败（${errors.length} 项）：`);
  for (const error of errors) console.error(`  ✕ ${error}`);
  process.exit(1);
}

console.log('\ndeps-guard 通过：无白名单外运行时依赖，内部依赖边全部合规。');
