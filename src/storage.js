// Speicher: Musikdateien und Cover liegen im App-Ordner (Handy) bzw. in IndexedDB (Browser zum Testen).
// Die Bibliothek selbst ist eine JSON-Datei.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';

export const native = Capacitor.isNativePlatform();
const urls = new Map(); // Browser: id -> Blob-URL

// ---------------------------------------------------------------- Browser: IndexedDB
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('tuneline', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction('files', mode);
    const out = fn(tx.objectStore('files'));
    tx.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    tx.onerror = () => rej(tx.error);
  });
}

// ---------------------------------------------------------------- Handy: Base64 in Stücken schreiben (große Dateien)
function b64(buf) {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function writeBlob(path, blob, onProgress) {
  const CHUNK = 3 * 1024 * 1024; // durch 3 teilbar: jedes Stück ist für sich gültiges Base64
  for (let off = 0; off < blob.size || off === 0; off += CHUNK) {
    const part = await blob.slice(off, off + CHUNK).arrayBuffer();
    const data = b64(part);
    if (off === 0) await Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true });
    else await Filesystem.appendFile({ path, data, directory: Directory.Data });
    if (onProgress) onProgress(Math.min(1, (off + CHUNK) / Math.max(1, blob.size)));
    if (!blob.size) break;
  }
}

// ---------------------------------------------------------------- Öffentlich
/** Datei speichern; liefert die Kennung (Dateiname im App-Ordner) */
export async function saveFile(name, blob, onProgress) {
  if (native) {
    await writeBlob(`music/${name}`, blob, onProgress);
    return name;
  }
  await idb('readwrite', (st) => st.put(blob, `music/${name}`));
  urls.set(name, URL.createObjectURL(blob));
  return name;
}
export async function saveCover(name, bytes) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'image/jpeg' });
  if (native) {
    await writeBlob(`covers/${name}`, blob);
    return name;
  }
  await idb('readwrite', (st) => st.put(blob, `covers/${name}`));
  urls.set(`c:${name}`, URL.createObjectURL(blob));
  return name;
}
export async function removeFile(name) {
  if (native) {
    try {
      await Filesystem.deleteFile({ path: `music/${name}`, directory: Directory.Data });
    } catch {
      // schon weg
    }
    return;
  }
  await idb('readwrite', (st) => st.delete(`music/${name}`));
  urls.delete(name);
}
let dataUri = null;
async function dataDir() {
  if (!dataUri) dataUri = (await Filesystem.getUri({ path: '', directory: Directory.Data })).uri.replace(/\/$/, '');
  return dataUri;
}
/** Adresse zum Abspielen (synchron, nach prepare()) */
export function fileUrl(name) {
  if (native) return Capacitor.convertFileSrc(`${dataUri}/music/${name}`);
  return urls.get(name) || '';
}
export function coverUrl(name) {
  if (!name) return '';
  if (native) return Capacitor.convertFileSrc(`${dataUri}/covers/${name}`);
  return urls.get(`c:${name}`) || '';
}
/** Beim Start: Pfade auflösen (Handy) bzw. Blob-URLs anlegen (Browser) */
export async function prepare(songs) {
  if (native) {
    await dataDir();
    return;
  }
  const keys = await idb('readonly', (st) => st.getAllKeys());
  for (const k of keys || []) {
    const blob = await idb('readonly', (st) => st.get(k));
    if (!blob) continue;
    if (k.startsWith('music/')) urls.set(k.slice(6), URL.createObjectURL(blob));
    else urls.set(`c:${k.slice(7)}`, URL.createObjectURL(blob));
  }
  void songs;
}
export async function loadJson(name, fallback) {
  try {
    if (native) {
      const r = await Filesystem.readFile({ path: name, directory: Directory.Data, encoding: 'utf8' });
      return JSON.parse(r.data);
    }
    const v = localStorage.getItem(`tuneline:${name}`);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
const pendingSave = new Map();
export function saveJson(name, data) {
  clearTimeout(pendingSave.get(name));
  pendingSave.set(name, setTimeout(async () => {
    const text = JSON.stringify(data);
    if (native) await Filesystem.writeFile({ path: name, data: text, directory: Directory.Data, encoding: 'utf8', recursive: true });
    else localStorage.setItem(`tuneline:${name}`, text);
  }, 300));
}
