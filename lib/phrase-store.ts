import type { Sample } from './voice-match'

let database: Promise<IDBDatabase> | undefined
function open() {
  if (!database)
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('pusheng-phrases', 1)
      req.onupgradeneeded = () => {
        req.result
          .createObjectStore('samples', { keyPath: 'id' })
          .createIndex('text', 'text')
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          database = undefined
        }
        resolve(db)
      }
      req.onerror = () => {
        database = undefined
        reject(req.error)
      }
    })
  return database
}
export async function readSamples(): Promise<Sample[]> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const q = db.transaction('samples').objectStore('samples').getAll()
    q.onsuccess = () => resolve(q.result as Sample[])
    q.onerror = () => reject(q.error)
  })
}
export async function storeSample(sample: Omit<Sample, 'added'> & { added?: number }) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('samples', 'readwrite')
    tx.objectStore('samples').put({ ...sample, added: sample.added ?? Date.now() })
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}
export async function erasePhrase(text: string) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('samples', 'readwrite'),
      store = tx.objectStore('samples')
    const req = store.index('text').openKeyCursor(IDBKeyRange.only(text))
    req.onsuccess = () => {
      const c = req.result
      if (c) {
        store.delete(c.primaryKey)
        c.continue()
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error)
  })
}
