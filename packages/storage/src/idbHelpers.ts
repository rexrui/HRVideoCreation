/**
 * 裸 IndexedDB 的最小 Promise 薄封装（ADR-0008 §9：裸 IDB 样板可控时采用零运行时
 * 依赖方案；依赖白名单中的 `idb` 为可选项而非强制）。
 *
 * 仅覆盖本包事务/游标/索引所需的最小面；所有错误原样保留 DOMException name，
 * 由 {@link toStorageError} 统一分类。
 */

/** 可注入的 IDBFactory seam（契约 §9.7 IdbFactory 的浏览器原生形态；测试传 fake-indexeddb）。 */
export type StorageIdbFactory = Pick<
  IDBFactory,
  'open' | 'deleteDatabase' | 'databases'
>;

/** 取全局 indexedDB；Node 单测未注入且无全局时返回 null（调用方走不可用降级）。 */
export function getGlobalIdbFactory(): StorageIdbFactory | null {
  const g = globalThis as { indexedDB?: IDBFactory };
  return typeof g.indexedDB === 'object' && g.indexedDB !== null
    ? g.indexedDB
    : null;
}

/** IDBRequest → Promise（success resolve result；error reject 原始 error）。 */
export function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/** 事务完成（complete resolve；abort/error reject）。 */
export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction error'));
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function storePut(
  store: IDBObjectStore,
  value: unknown,
  key?: IDBValidKey,
): Promise<IDBValidKey> {
  return requestAsPromise(store.put(value, key));
}

export function storeGet<T>(
  store: IDBObjectStore,
  key: IDBValidKey,
): Promise<T | undefined> {
  return requestAsPromise(store.get(key) as IDBRequest<T | undefined>);
}

export function storeDelete(
  store: IDBObjectStore,
  key: IDBValidKey,
): Promise<undefined> {
  return requestAsPromise(store.delete(key) as IDBRequest<undefined>);
}

export function storeGetAll<T>(store: IDBObjectStore): Promise<T[]> {
  return requestAsPromise(store.getAll() as IDBRequest<T[]>);
}

export function storeCount(store: IDBObjectStore): Promise<number> {
  return requestAsPromise(store.count());
}

/** 按 by_updatedAt 索引升序取全部记录（隔离记录无 updatedAt 键，天然不入索引）。 */
export function indexGetAllSorted<T>(
  store: IDBObjectStore,
  indexName: string,
): Promise<T[]> {
  const index = store.index(indexName);
  return requestAsPromise(index.getAll() as IDBRequest<T[]>);
}

/**
 * 在一个事务内执行异步工作并等待提交（ADR-0008 §3 同事务原子性）。
 * 工作抛错时 abort 事务并透传原始错误；事务自身 abort/error 也拒绝。
 * 注意：IDB 事务在链式微任务续接期间保持活跃，故可在 fn 内顺序 await 请求。
 */
export async function runTransaction<T>(
  db: IDBDatabase,
  storeNames: readonly string[],
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const tx = db.transaction(storeNames as string[], mode);
  const done = transactionDone(tx);
  // 工作失败会主动 abort，abort 导致的 done reject 已由下方错误路径消费；
  // 挂一个空 catch 避免「未处理拒绝」噪音。
  done.catch(() => undefined);
  try {
    const result = await fn(tx);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // 事务可能已提交/已中止，忽略二次 abort。
    }
    throw error;
  }
}
