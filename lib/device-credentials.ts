export type Cloud = 'bailian' | 'xfyun'
export type Credentials = {
  bailian?: { key: string; region: string; workspace: string }
  xfyun?: { app: string; key: string; secret: string }
}

type Saved = {
  provider: Cloud
  key: CryptoKey
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
}
const storeName = 'services'
const encoder = new TextEncoder()

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('pusheng-device-credentials', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'provider' })
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

async function writeRecord(provider: Cloud, record?: Saved) {
  const db = await openDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore(storeName)
      if (record) store.put(record)
      else store.delete(provider)
    })
  } finally {
    db.close()
  }
}

export async function rememberCredential(provider: Cloud, credentials: Credentials) {
  const value = credentials[provider]
  if (!value) throw Error('请先填写服务凭据。')
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(provider) }, key,
    encoder.encode(JSON.stringify(value)),
  )
  await writeRecord(provider, { provider, key, iv, ciphertext })
}

export function forgetCredential(provider: Cloud) {
  return writeRecord(provider)
}

export async function readRemembered() {
  const db = await openDatabase()
  let records: Saved[]
  try {
    records = await new Promise((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
  const saved: Credentials = {}
  const unreadable: Cloud[] = []
  for (const { provider, key, iv, ciphertext } of records) {
    if (provider !== 'xfyun' && provider !== 'bailian') continue
    try {
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(provider) }, key, ciphertext)
      const value = JSON.parse(new TextDecoder().decode(bytes))
      if (provider === 'xfyun' && typeof value.app === 'string' && typeof value.key === 'string' && typeof value.secret === 'string')
        saved.xfyun = { app: value.app, key: value.key, secret: value.secret }
      else if (provider === 'bailian' && typeof value.key === 'string' && typeof value.region === 'string' && typeof value.workspace === 'string')
        saved.bailian = { key: value.key, region: value.region, workspace: value.workspace }
      else unreadable.push(provider)
    } catch {
      unreadable.push(provider)
    }
  }
  return { saved, unreadable }
}
