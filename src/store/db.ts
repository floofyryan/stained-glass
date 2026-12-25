/** Minimal promise wrapper over IndexedDB. */
const DB_NAME = 'glass-studio'
const VERSION = 1
export type StoreName = 'projects' | 'library' | 'meta'

let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      for (const name of ['projects', 'library', 'meta'])
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )
}

export const dbGet = <T>(store: StoreName, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key))
export const dbPut = <T>(store: StoreName, key: string, value: T) => tx(store, 'readwrite', (s) => s.put(value, key))
export const dbDelete = (store: StoreName, key: string) => tx(store, 'readwrite', (s) => s.delete(key))
export const dbAll = <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll())
export const dbClear = (store: StoreName) => tx(store, 'readwrite', (s) => s.clear())
