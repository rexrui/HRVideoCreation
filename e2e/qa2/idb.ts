/**
 * IndexedDB 种子/直读/清理工具（TSR-10、TC-PER-009、用例隔离）。
 * 库表名冻结见 constants.ts（契约 §11.1：hrvs-studio v1，projects/assets）。
 * 仅测试侧使用，不依赖产品代码；产品未建库时种子会自建 v1 结构。
 * 注意：page.evaluate 不携带闭包，故每个浏览器侧回调都自包含 IDB 辅助函数。
 */
import type { Page } from '@playwright/test';

import {
  IDB_DB_NAME,
  IDB_DB_VERSION,
  IDB_STORE_ASSETS,
  IDB_STORE_PROJECTS,
  PROJECT_KEY_CURRENT,
} from './constants';

type StoreName = 'projects' | 'assets';

/** 直接写一条 projects 记录（信封或 QuarantineRecord），默认 __current__。 */
export async function idbSeedProject(
  page: Page,
  envelope: Record<string, unknown>,
  key: string = PROJECT_KEY_CURRENT,
): Promise<void> {
  await page.evaluate(
    async ({ dbName, dbVersion, envelope, key }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, dbVersion);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('projects')) {
            const s = d.createObjectStore('projects', { keyPath: 'id' });
            s.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          }
          if (!d.objectStoreNames.contains('assets')) {
            d.createObjectStore('assets', { keyPath: 'mediaId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const req = db
            .transaction('projects', 'readwrite')
            .objectStore('projects')
            .put({ ...envelope, id: key });
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
      } finally {
        db.close();
      }
    },
    { dbName: IDB_DB_NAME, dbVersion: IDB_DB_VERSION, envelope, key },
  );
}

/** assets store 种子：record + Blob 合成 StoredAssetRecord（TSR-10/PER 恢复路径）。 */
export async function idbSeedAsset(
  page: Page,
  record: Record<string, unknown>,
  blob: { bytes?: Uint8Array; type?: string } = {},
): Promise<void> {
  await page.evaluate(
    async ({ dbName, dbVersion, record, bytes, type }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, dbVersion);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('projects')) {
            const s = d.createObjectStore('projects', { keyPath: 'id' });
            s.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          }
          if (!d.objectStoreNames.contains('assets')) {
            d.createObjectStore('assets', { keyPath: 'mediaId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const value = {
            ...record,
            blob: new Blob([bytes as unknown as BlobPart], { type }),
          };
          const req = db
            .transaction('assets', 'readwrite')
            .objectStore('assets')
            .put(value);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
        });
      } finally {
        db.close();
      }
    },
    {
      dbName: IDB_DB_NAME,
      dbVersion: IDB_DB_VERSION,
      record,
      bytes: blob.bytes ?? new Uint8Array([0]),
      type: blob.type ?? 'video/mp4',
    },
  );
}

export async function idbGetAll<T = unknown>(
  page: Page,
  store: StoreName,
): Promise<T[]> {
  const storeName =
    store === 'projects' ? IDB_STORE_PROJECTS : IDB_STORE_ASSETS;
  return page.evaluate(
    async ({ dbName, dbVersion, storeName }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, dbVersion);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('projects')) {
            const s = d.createObjectStore('projects', { keyPath: 'id' });
            s.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          }
          if (!d.objectStoreNames.contains('assets')) {
            d.createObjectStore('assets', { keyPath: 'mediaId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return (await new Promise<unknown[]>((resolve, reject) => {
          const req = db
            .transaction(storeName, 'readonly')
            .objectStore(storeName)
            .getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        })) as T[];
      } finally {
        db.close();
      }
    },
    { dbName: IDB_DB_NAME, dbVersion: IDB_DB_VERSION, storeName },
  );
}

export async function idbCount(page: Page, store: StoreName): Promise<number> {
  const rows = await idbGetAll(page, store);
  return rows.length;
}

/** 用例隔离：清空双 store（不删库，保留版本链）。 */
export async function idbClear(page: Page): Promise<void> {
  await page.evaluate(
    async ({ dbName, dbVersion }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, dbVersion);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('projects')) {
            const s = d.createObjectStore('projects', { keyPath: 'id' });
            s.createIndex('by_updatedAt', 'updatedAt', { unique: false });
          }
          if (!d.objectStoreNames.contains('assets')) {
            d.createObjectStore('assets', { keyPath: 'mediaId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        for (const name of ['projects', 'assets'] as const) {
          await new Promise<void>((resolve, reject) => {
            const req = db
              .transaction(name, 'readwrite')
              .objectStore(name)
              .clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
          });
        }
      } finally {
        db.close();
      }
    },
    { dbName: IDB_DB_NAME, dbVersion: IDB_DB_VERSION },
  );
}

export async function idbDeleteDatabase(page: Page): Promise<void> {
  await page.evaluate(
    (dbName) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.deleteDatabase(dbName);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      }),
    IDB_DB_NAME,
  );
}
