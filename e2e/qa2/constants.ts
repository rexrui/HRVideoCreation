/**
 * QA2-01 冻结常量——名称一律来自《编辑方案数据契约》，禁止测试侧私改：
 * - §11.1：库名 hrvs-studio v1，stores projects/assets；
 * - §1.6：projects 键 '__current__' | 'proj_<uuid>' | 'quarantine::<uuid>'；
 * - §12.1：window.__hrvsDebug；§12.3：window.__hrvsBootstrapOverrides__；
 * - §1.4/§11.1：localStorage 仅 hrvs.* 前缀，工程/媒体键严禁进入（TC-PER-003）。
 */
export const IDB_DB_NAME = 'hrvs-studio';
export const IDB_DB_VERSION = 1;
export const IDB_STORE_PROJECTS = 'projects';
export const IDB_STORE_ASSETS = 'assets';
export const PROJECT_KEY_CURRENT = '__current__';

export const LS_PREFIX = 'hrvs.';

export const DEBUG_SURFACE_KEY = '__hrvsDebug';
export const BOOTSTRAP_OVERRIDES_KEY = '__hrvsBootstrapOverrides__';

/** 契约 §0.3/§3：PROBE_TIMEOUT_MS 生产 10000；测试构建压缩为 200（TSR-12）。 */
export const PROBE_TIMEOUT_MS_PROD = 10_000;
export const PROBE_TIMEOUT_MS_TEST_BUILD = 200;

/** 双 preview（TSR-4）：生产 4173；测试构建 4174。由 playwright.config.ts 接线。 */
export const PREVIEW_PROD_PORT = 4173;
export const PREVIEW_TEST_PORT = 4174;
export const PREVIEW_PROD_URL = `http://localhost:${PREVIEW_PROD_PORT}`;
export const PREVIEW_TEST_URL = `http://localhost:${PREVIEW_TEST_PORT}`;

/** fixtures 根：CI/本地均从仓库根执行 playright test，允许环境变量覆盖。 */
export const FIXTURES_ROOT =
  process.env.E2E_FIXTURES_DIR ?? `${process.cwd()}/fixtures`;

/** 测试侧桩页/桩媒体路由前缀（永不与产品路由冲突）。 */
export const STUB_PAGE_PATH = '/__qa2_stub__/page.html';
export const FIXTURE_ROUTE_PREFIX = '/__qa2_fixture__/';
