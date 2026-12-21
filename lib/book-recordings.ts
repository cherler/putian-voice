// Separate from saved translation templates. Contributions never become matches.
export type Entry = {
  id: string
  phrase: string
  speaker: number
  area: string
  age: string
  wav: Blob
}

export async function recordings(change?: Entry | string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('pusheng-book', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('takes', { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<Entry[]>((resolve, reject) => {
      const tx = db.transaction('takes', change ? 'readwrite' : 'readonly')
      const store = tx.objectStore('takes')
      if (typeof change === 'string') store.delete(change)
      else if (change) store.add(change)
      const query = store.getAll()
      tx.oncomplete = () => resolve(query.result)
      tx.onabort = tx.onerror = () => reject(tx.error)
    })
  } finally { db.close() }
}
