// IndexedDB 간단 래퍼 — 모든 데이터는 이 기기 안에만 저장됩니다.
const DB_NAME = 'gamri-note';
const DB_VER = 1;
const STORES = {
  projects: null,          // 공사
  checks: 'pid',           // 단계별/공종별 체크리스트 기록
  photos: 'pid',           // 사진 (Blob)
  notes: 'pid',            // 감리일지 특기사항, 협의 메모
  reviews: null,           // 검토의견 체크리스트 항목
  settings: null,          // 설정 (key-value)
};

let _db;
function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, idx] of Object.entries(STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          const st = db.createObjectStore(name, { keyPath: 'id' });
          if (idx) st.createIndex(idx, idx);
        }
      }
    };
    req.onsuccess = () => { _db = req.result; res(_db); };
    req.onerror = () => rej(req.error);
  });
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const st = t.objectStore(store);
    let out;
    Promise.resolve(fn(st)).then(r => { out = r; }, err => { try { t.abort(); } catch (_) {} rej(err); });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}
const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  get: (store, id) => tx(store, 'readonly', st => wrap(st.get(id))),
  all: (store) => tx(store, 'readonly', st => wrap(st.getAll())),
  byPid: (store, pid) => tx(store, 'readonly', st => wrap(st.index('pid').getAll(pid))),
  put: (store, obj) => {
    if (!obj.id) obj.id = uid();
    obj.updatedAt = new Date().toISOString();
    if (!obj.createdAt) obj.createdAt = obj.updatedAt;
    return tx(store, 'readwrite', st => wrap(st.put(obj))).then(() => obj);
  },
  del: (store, id) => tx(store, 'readwrite', st => wrap(st.delete(id))),
  clear: (store) => tx(store, 'readwrite', st => wrap(st.clear())),
  async getSetting(key, def = null) {
    const r = await this.get('settings', key);
    return r ? r.value : def;
  },
  setSetting(key, value) { return tx('settings', 'readwrite', st => wrap(st.put({ id: key, value }))); },
  async deleteProject(pid) {
    for (const s of ['checks', 'photos', 'notes']) {
      const rows = await this.byPid(s, pid);
      for (const r of rows) await this.del(s, r.id);
    }
    await this.del('projects', pid);
  },
};

// ---------- 백업 / 복원 ----------
const blobToDataURL = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
const dataURLToBlob = async d => (await fetch(d)).blob();

export async function exportAll() {
  // 모든 저장소를 한 번의 읽기 트랜잭션으로 읽어 같은 시점의 자료를 백업
  const names = Object.keys(STORES);
  const d = await open();
  const snap = await new Promise((res, rej) => {
    const t = d.transaction(names, 'readonly'); const out = {};
    names.forEach(n => { t.objectStore(n).getAll().onsuccess = e => { out[n] = e.target.result; }; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
  });
  for (const p of snap.photos) {
    p.blob = p.blob ? await blobToDataURL(p.blob) : null;
    p.orig = p.orig && p.orig !== p.blob ? await blobToDataURL(p.orig) : null;
  }
  return { app: 'gamri-note', version: 1, exportedAt: new Date().toISOString(), data: snap };
}

export async function importAll(json) {
  if (!json || json.app !== 'gamri-note' || !json.data) throw new Error('감리노트 백업 파일이 아닙니다.');
  // 1) 먼저 모든 사진을 변환·검증 (실패하면 기존 자료는 그대로)
  const photos = [];
  for (const r of json.data.photos || []) {
    const blob = r.blob ? await dataURLToBlob(r.blob) : null;
    photos.push({ ...r, blob, orig: r.orig ? await dataURLToBlob(r.orig) : blob });
  }
  const restore = { ...json.data, photos };
  const names = Object.keys(STORES);
  const keep = ['templates', 'profile', 'lawMemos'];
  // 2) 하나의 쓰기 트랜잭션으로 지우고 넣기 — 중간에 실패하면 전체 취소되어 기존 자료 유지
  const d = await open();
  await new Promise((res, rej) => {
    const t = d.transaction(names, 'readwrite');
    for (const n of names) {
      const st = t.objectStore(n);
      if (n === 'settings') { for (const r of restore.settings || []) if (keep.includes(r.id)) st.put(r); continue; }
      st.clear();
      for (const r of restore[n] || []) st.put(r);
    }
    t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('복원이 취소되었습니다.'));
  });
}
