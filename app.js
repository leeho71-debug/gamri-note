import { db, uid, exportAll, importAll } from './db.js';
import { ROLES, RESULTS, defaultTemplates } from './templates.js';
import { LAWS, lawUrl, lawSearchUrl } from './laws.js';

// ================= 공통 도우미 =================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDT = iso => iso ? new Date(iso).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) : '';
const go = h => { location.hash = h; };
const urls = new Set();
const objURL = b => { const u = URL.createObjectURL(b); urls.add(u); return u; };
function freeURLs() { urls.forEach(u => URL.revokeObjectURL(u)); urls.clear(); }

function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, ms);
}
function setTitle(t, back = true) { $('#title').textContent = t; $('#back').style.visibility = back ? 'visible' : 'hidden'; document.title = t + ' - 감리노트'; }
function modal(html) { const m = $('#modal'); m.innerHTML = `<div class="box">${html}</div>`; m.hidden = false; return m; }
function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }

async function getTemplates() { return (await db.getSetting('templates')) || defaultTemplates(); }

// 음성 입력 (지원 브라우저만)
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function micBtn(target) { return SR ? `<button type="button" class="btn sm mic" data-mic="${target}" title="음성 입력">🎤</button>` : ''; }
function bindMics(root = view) {
  $$('[data-mic]', root).forEach(b => b.onclick = () => {
    const ta = root.querySelector(b.dataset.mic) || document.querySelector(b.dataset.mic);
    const r = new SR(); r.lang = 'ko-KR'; r.interimResults = false;
    b.textContent = '⏺'; r.start();
    r.onresult = e => { const txt = e.results[0][0].transcript; ta.value = (ta.value ? ta.value + ' ' : '') + txt; ta.dispatchEvent(new Event('input')); };
    r.onend = () => { b.textContent = '🎤'; };
    r.onerror = () => { b.textContent = '🎤'; toast('음성 인식을 사용할 수 없습니다.'); };
  });
}

// ================= 사진 처리 =================
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
async function processPhoto(file, stampLines) {
  const src = URL.createObjectURL(file);
  let img;
  try { img = await loadImg(src); } catch (e) { throw new Error('사진을 읽을 수 없습니다(HEIC 등 지원되지 않는 형식일 수 있음): ' + file.name); } finally { URL.revokeObjectURL(src); }
  const MAX = 1600; const sc = Math.min(1, MAX / Math.max(img.width, img.height));
  const w = Math.round(img.width * sc), h = Math.round(img.height * sc);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
  // 자동 표기 (날짜·공사명·위치·공종)
  const fs = Math.max(16, Math.round(w / 45)); const pad = fs * 0.5;
  const lines = stampLines.filter(Boolean);
  const bh = lines.length * fs * 1.3 + pad * 2;
  g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, h - bh, w, bh);
  g.fillStyle = '#fff'; g.font = `bold ${fs}px sans-serif`; g.textBaseline = 'top';
  lines.forEach((l, i) => g.fillText(l, pad, h - bh + pad + i * fs * 1.3));
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
  if (!blob) throw new Error('사진 변환에 실패했습니다.');
  return blob;
}

async function addPhotos(files, meta) {
  const p = await db.get('projects', meta.pid);
  const out = [];
  for (const f of files) {
    const when = new Date(f.lastModified || Date.now());
    const loc = [meta.dong, meta.floor, meta.trade].filter(Boolean).join(' · ');
    const stamp = [`${when.toLocaleString('ko-KR')}`, p?.name || '', loc];
    let blob;
    try { blob = await processPhoto(f, stamp); } catch (e) { toast(e.message, 4000); continue; }
    out.push(await db.put('photos', { ...meta, blob, orig: blob, memo: '', takenAt: when.toISOString() }));
  }
  return out;
}

function photoEditor(photo, onSave) {
  const m = modal(`
    <div class="row"><strong class="grow">사진 편집</strong><button class="btn sm" id="pClose">닫기</button></div>
    <div class="row" style="margin:8px 0">
      <span class="muted">펜 색상</span>
      ${['#e53935', '#fdd835', '#1e88e5', '#000000', '#ffffff'].map((c, i) => `<button class="btn sm pc" data-c="${c}" style="background:${c};width:34px;${i === 0 ? 'outline:3px solid #333' : ''}"></button>`).join('')}
      <button class="btn sm" id="pUndo">되돌리기</button>
      <button class="btn sm" id="pReset">원본으로</button>
    </div>
    <canvas id="pc"></canvas>
    <label>메모</label>
    <div class="row"><textarea id="pMemo" class="grow">${esc(photo.memo)}</textarea>${micBtn('#pMemo')}</div>
    <div class="row" style="margin-top:10px"><button class="btn pri grow" id="pSave">저장</button></div>`);
  const cv = $('#pc', m), g = cv.getContext('2d');
  let color = '#e53935', drawing = false, hist = [];
  const draw = async b => { const u = URL.createObjectURL(b); const im = await loadImg(u); URL.revokeObjectURL(u); cv.width = im.width; cv.height = im.height; g.drawImage(im, 0, 0); };
  draw(photo.blob);
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.onpointerdown = e => { drawing = true; hist.push(g.getImageData(0, 0, cv.width, cv.height)); if (hist.length > 5) hist.shift(); const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y);
    g.strokeStyle = color; g.lineWidth = Math.max(4, cv.width / 250); g.lineCap = 'round'; g.lineJoin = 'round'; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => { if (!drawing) return; const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); };
  cv.onpointerup = cv.onpointercancel = () => { drawing = false; };
  $$('.pc', m).forEach(b => b.onclick = () => { color = b.dataset.c; $$('.pc', m).forEach(x => x.style.outline = ''); b.style.outline = '3px solid #333'; });
  $('#pUndo', m).onclick = () => { const s = hist.pop(); if (s) g.putImageData(s, 0, 0); };
  $('#pReset', m).onclick = () => { hist = []; draw(photo.orig || photo.blob); };
  $('#pClose', m).onclick = closeModal;
  bindMics(m);
  $('#pSave', m).onclick = async () => {
    const nb = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    if (!nb) return toast('저장에 실패했습니다.');
    photo.blob = nb;
    photo.memo = $('#pMemo', m).value;
    await db.put('photos', photo); closeModal(); toast('사진을 저장했습니다.'); onSave && onSave();
  };
}

function photoViewer(photo) {
  const m = modal(`<div class="row"><strong class="grow">${esc(photo.trade || '사진')}</strong><button class="btn sm" id="vClose">닫기</button></div>
    <img src="${objURL(photo.blob)}" style="width:100%;margin-top:8px;border-radius:8px">
    ${photo.memo ? `<p>${esc(photo.memo)}</p>` : ''}`);
  $('#vClose', m).onclick = closeModal;
}

// ================= 서명 =================
async function signFlow(check, project, startIdx = 0, onDone) {
  let idx = startIdx;
  const show = () => {
    const role = ROLES[idx];
    const def = check.sigs?.[role]?.name || project.people?.[role]?.name || '';
    const m = modal(`
      <div class="row"><strong class="grow">서명 받기 (${idx + 1}/${ROLES.length}) · ${role}</strong><button class="btn sm" id="sClose">닫기</button></div>
      <label>성명</label><input id="sName" value="${esc(def)}">
      <label>아래 상자에 서명하세요</label>
      <canvas id="sc" width="600" height="240"></canvas>
      <div class="row" style="margin-top:8px">
        <button class="btn sm" id="sClear">지우기</button><span class="grow"></span>
        ${idx > 0 ? '<button class="btn sm" id="sPrev">이전</button>' : ''}
        <button class="btn sm" id="sSkip">건너뛰기</button>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn grow" id="sSaveClose">저장 후 닫기</button>
        ${idx < ROLES.length - 1 ? '<button class="btn pri grow" id="sSaveNext">저장 후 다음서명</button>' : ''}
      </div>`);
    const cv = $('#sc', m), g = cv.getContext('2d'); let drawing = false, dirty = false;
    g.lineWidth = 3; g.lineCap = 'round'; g.strokeStyle = '#000';
    const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.onpointerdown = e => { drawing = true; dirty = true; const [x, y] = pos(e); g.beginPath(); g.moveTo(x, y); cv.setPointerCapture(e.pointerId); };
    cv.onpointermove = e => { if (drawing) { const [x, y] = pos(e); g.lineTo(x, y); g.stroke(); } };
    cv.onpointerup = cv.onpointercancel = () => { drawing = false; };
    $('#sClear', m).onclick = () => { g.clearRect(0, 0, cv.width, cv.height); dirty = false; };
    $('#sClose', m).onclick = () => { closeModal(); onDone && onDone(); };
    if ($('#sPrev', m)) $('#sPrev', m).onclick = () => { idx--; show(); };
    $('#sSkip', m).onclick = () => { if (idx < ROLES.length - 1) { idx++; show(); } else { closeModal(); onDone && onDone(); } };
    const save = async next => {
      if (dirty) {
        const cur = await db.get('checks', check.id);
        if (!cur || cur.status !== 'done') { closeModal(); toast('체크리스트가 수정되어 서명을 저장하지 않았습니다.'); onDone && onDone(); return; }
        cur.sigs = cur.sigs || {};
        cur.sigs[role] = { name: $('#sName', m).value.trim(), img: cv.toDataURL('image/png'), at: new Date().toISOString(), ver: cur.updatedAt };
        await db.put('checks', cur); check.sigs = cur.sigs;
      }
      if (next && idx < ROLES.length - 1) { idx++; show(); } else { closeModal(); toast('서명을 저장했습니다.'); onDone && onDone(); }
    };
    $('#sSaveClose', m).onclick = () => save(false);
    if ($('#sSaveNext', m)) $('#sSaveNext', m).onclick = () => save(true);
  };
  show();
}
function sigCount(c) { return Object.keys(c.sigs || {}).length; }

// ================= 화면: 홈 =================
async function homeView(tab = 'active') {
  setTitle('내 감리노트', false);
  const all = (await db.all('projects')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const active = all.filter(p => p.status !== 'closed'), closed = all.filter(p => p.status === 'closed');
  const list = tab === 'active' ? active : closed;
  const last = await db.getSetting('lastBackup');
  const days = last ? (Date.now() - new Date(last)) / 864e5 : Infinity;
  const covers = {};
  for (const p of list) if (p.cover) { const ph = await db.get('photos', p.cover); if (ph) covers[p.id] = objURL(ph.blob); }
  view.innerHTML = `
    ${all.length && days > 7 ? `<div class="warn">⚠ ${last ? `마지막 백업이 ${Math.floor(days)}일 전입니다.` : '아직 백업한 적이 없습니다.'} 휴대폰 브라우저는 저장 데이터를 지울 수 있으니 <a href="#settings">백업</a>해 두세요.</div>` : ''}
    <div class="tabs"><button data-t="active" class="${tab === 'active' ? 'on' : ''}">감리 진행중 (${active.length})</button>
      <button data-t="closed" class="${tab === 'closed' ? 'on' : ''}">종료된 감리 (${closed.length})</button></div>
    <a class="btn pri block" href="#new">＋ 새 공사 등록하기</a>
    <div class="card list" style="margin-top:12px">
      ${list.length ? list.map(p => `<div class="item" data-id="${p.id}">
        ${covers[p.id] ? `<img src="${covers[p.id]}">` : '<img alt="">'}
        <div class="grow"><strong>${esc(p.name)}</strong><div class="muted">${esc(p.location || '')} ${p.start ? '· ' + esc(p.start) : ''}</div></div>›</div>`).join('')
        : `<p class="muted">${tab === 'active' ? '등록된 공사가 없습니다. “새 공사 등록하기”로 시작하세요.' : '종료된 감리가 없습니다.'}</p>`}
    </div>
    <div class="grid">
      <a class="tile" href="#law"><span class="ic">⚖️</span>법규 빠른 찾기</a>
      <a class="tile" href="#review"><span class="ic">📋</span>검토의견 체크리스트</a>
      <a class="tile" href="#settings"><span class="ic">💾</span>백업 · 설정</a>
      <a class="tile" href="lotto.html"><span class="ic">🎱</span>로또 번호 추출</a>
    </div>`;
  $$('.tabs button').forEach(b => b.onclick = () => homeView(b.dataset.t));
  $$('.item', view).forEach(i => i.onclick = () => go('p/' + i.dataset.id));
}

// ================= 화면: 공사 등록/수정 =================
async function projectForm(pid) {
  const p = pid ? await db.get('projects', pid) : { people: {}, dongs: [], status: 'active' };
  setTitle(pid ? '공사 정보 수정' : '새 공사 등록');
  const f = (k, l, t = 'text') => `<div><label>${l}</label><input name="${k}" type="${t}" value="${esc(p[k] || '')}"></div>`;
  view.innerHTML = `<form class="card" id="pf">
    <label>공사명 *</label><input name="name" required value="${esc(p.name || '')}">
    ${f('location', '대지위치')}
    <div class="two">${f('purpose', '용도')}${f('structure', '구조')}</div>
    <div class="two">${f('area', '연면적(㎡)')}${f('floors', '층수 (예: 지하1/지상5)')}</div>
    <div class="two">${f('start', '착공일', 'date')}${f('end', '준공예정일', 'date')}</div>
    <div class="two">${f('designer', '설계자')}${f('contractor', '시공자')}</div>
    <label>동 (여러 동이면 쉼표로 구분, 예: 101동,102동)</label><input name="dongs" value="${esc((p.dongs || []).join(','))}">
    <label>층 목록 (쉼표 구분, 비우면 기본값)</label><input name="floorList" placeholder="B1,1F,2F,3F,옥탑" value="${esc((p.floorList || []).join(','))}">
    <h3>관계자 (서명 시 이름 자동 입력)</h3>
    ${ROLES.map(r => `<div class="two"><div><label>${r} 성명</label><input name="pn_${r}" value="${esc(p.people?.[r]?.name || '')}"></div>
      <div><label>연락처</label><input name="pp_${r}" type="tel" value="${esc(p.people?.[r]?.phone || '')}"></div></div>`).join('')}
    <label>대표사진</label><input type="file" name="cover" accept="image/*">
    <div class="row" style="margin-top:14px"><button class="btn pri grow" type="submit">저장하기</button></div>
  </form>`;
  $('#pf').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    for (const k of ['name', 'location', 'purpose', 'structure', 'area', 'floors', 'start', 'end', 'designer', 'contractor']) p[k] = fd.get(k).trim();
    p.dongs = fd.get('dongs').split(',').map(s => s.trim()).filter(Boolean);
    p.floorList = fd.get('floorList').split(',').map(s => s.trim()).filter(Boolean);
    p.people = {}; ROLES.forEach(r => { p.people[r] = { name: fd.get('pn_' + r).trim(), phone: fd.get('pp_' + r).trim() }; });
    await db.put('projects', p);
    const file = fd.get('cover');
    if (file && file.size) { const [ph] = await addPhotos([file], { pid: p.id, trade: '대표사진' }); p.cover = ph.id; await db.put('projects', p); }
    toast('저장했습니다.'); go('p/' + p.id);
  };
}

// ================= 화면: 공사 메인 =================
async function projectHub(pid) {
  const p = await db.get('projects', pid); if (!p) return go('');
  setTitle(p.name);
  const checks = await db.byPid('checks', pid);
  const photos = await db.byPid('photos', pid);
  const st = checks.filter(c => c.kind === 'stage'), tr = checks.filter(c => c.kind === 'trade');
  const bad = checks.reduce((n, c) => n + c.items.filter(i => i.result === '부적합' && !i.action).length, 0);
  view.innerHTML = `
    <div class="card"><h2>${esc(p.name)} ${p.status === 'closed' ? '<span class="badge">종료</span>' : ''}</h2>
      <div class="muted">${esc(p.location || '')}<br>${esc([p.purpose, p.structure, p.floors].filter(Boolean).join(' · '))}</div>
      ${bad ? `<div class="warn" style="margin:10px 0 0">조치사항이 비어 있는 부적합 항목이 ${bad}건 있습니다.</div>` : ''}
    </div>
    <div class="grid">
      <a class="tile" href="#p/${pid}/stage"><span class="ic">✅</span>단계별 체크리스트<small>${st.length}건</small></a>
      <a class="tile" href="#p/${pid}/trade"><span class="ic">🧱</span>공종별 체크리스트<small>${tr.length}건</small></a>
      <a class="tile" href="#p/${pid}/log"><span class="ic">📓</span>감리일지<small>자동 생성</small></a>
      <a class="tile" href="#p/${pid}/gallery"><span class="ic">📷</span>공사 갤러리<small>${photos.length}장</small></a>
      <a class="tile" href="#p/${pid}/summary"><span class="ic">📊</span>총괄표</a>
      <a class="tile" href="#p/${pid}/memo"><span class="ic">📝</span>협의사항 메모</a>
      <a class="tile" href="#p/${pid}/print"><span class="ic">🖨️</span>출력 · PDF · 공유</a>
      <a class="tile" href="#p/${pid}/edit"><span class="ic">✏️</span>공사 정보 수정</a>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn grow" id="toggle">${p.status === 'closed' ? '진행중으로 되돌리기' : '감리업무 종료'}</button>
      <button class="btn danger" id="del">공사 삭제</button>
    </div>`;
  $('#toggle').onclick = async () => { p.status = p.status === 'closed' ? 'active' : 'closed'; await db.put('projects', p); toast(p.status === 'closed' ? '종료 처리했습니다.' : '진행중으로 되돌렸습니다.'); projectHub(pid); };
  $('#del').onclick = async () => {
    if (prompt(`삭제하면 사진·서명·체크리스트가 모두 지워지고 복원할 수 없습니다.\n삭제하려면 공사명을 입력하세요:\n${p.name}`) !== p.name) return toast('취소했습니다.');
    await db.deleteProject(pid); toast('삭제했습니다.'); go('');
  };
}

// ================= 체크리스트 목록 =================
async function checkList(pid, kind) {
  const p = await db.get('projects', pid);
  setTitle((kind === 'stage' ? '단계별' : '공종별') + ' 체크리스트');
  const rows = (await db.byPid('checks', pid)).filter(c => c.kind === kind).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  view.innerHTML = `
    <a class="btn pri block" href="#p/${pid}/${kind}/new">＋ ${kind === 'stage' ? '단계별' : '공종별'} 체크리스트 작성</a>
    <div class="card list" style="margin-top:12px">${rows.length ? rows.map(c => {
      const bad = c.items.filter(i => i.result === '부적합').length;
      return `<div class="item" data-id="${c.id}"><div class="grow"><strong>${esc(c.date)} · ${esc(kind === 'stage' ? c.stage : c.trade)}</strong>
        <div class="muted">${esc([c.dong, c.floor].filter(Boolean).join(' '))}
        ${c.status === 'done' ? '<span class="badge ok">작성완료</span>' : '<span class="badge">임시저장</span>'}
        <span class="badge">서명 ${sigCount(c)}/${ROLES.length}</span>${bad ? `<span class="badge bad">부적합 ${bad}</span>` : ''}</div></div>›</div>`;
    }).join('') : '<p class="muted">작성된 체크리스트가 없습니다.</p>'}</div>`;
  $$('.item', view).forEach(i => i.onclick = () => go(`p/${pid}/${kind}/${i.dataset.id}`));
}

// 새 체크리스트: 단계/공종 선택
async function checkNew(pid, kind) {
  const p = await db.get('projects', pid);
  const T = await getTemplates();
  setTitle(kind === 'stage' ? '단계별 체크리스트 작성' : '공종별 체크리스트 작성');
  const floors = p.floorList?.length ? p.floorList : ['B1', '1F', '2F', '3F', '4F', '5F', '지붕층'];
  if (kind === 'stage') {
    view.innerHTML = `<div class="card"><label>공사 단계</label><div class="chips" id="opt">${Object.keys(T.stages).map(s => `<button data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <label>날짜</label><input type="date" id="dt" value="${today()}">
      <button class="btn pri block" id="next" style="margin-top:14px">다음 단계</button></div>`;
  } else {
    view.innerHTML = `<div class="card">
      <label>날짜</label><input type="date" id="dt" value="${today()}">
      ${p.dongs?.length ? `<label>동</label><div class="chips" id="dong">${p.dongs.map(d => `<button data-v="${esc(d)}">${esc(d)}</button>`).join('')}</div>` : ''}
      <label>층</label><div class="chips" id="floor">${floors.map(d => `<button data-v="${esc(d)}">${esc(d)}</button>`).join('')}</div>
      <label>공종</label><div class="chips" id="opt">${Object.keys(T.trades).map(s => `<button data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <button class="btn pri block" id="next" style="margin-top:14px">다음 단계</button></div>`;
  }
  $$('.chips', view).forEach(ch => $$('button', ch).forEach(b => b.onclick = () => { $$('button', ch).forEach(x => x.classList.remove('on')); b.classList.add('on'); }));
  const val = id => $(`#${id} .on`)?.dataset.v || '';
  $('#next').onclick = async () => {
    const sel = val('opt'); if (!sel) return toast(kind === 'stage' ? '공사 단계를 선택하세요.' : '공종을 선택하세요.');
    const c = { pid, kind, date: $('#dt').value, status: 'draft', sigs: {}, items: [] };
    if (kind === 'stage') {
      c.stage = sel;
      for (const [grp, qs] of Object.entries(T.stages[sel])) qs.forEach(q => c.items.push({ group: grp, q, result: '', action: '' }));
    } else {
      c.trade = sel; c.dong = val('dong'); c.floor = val('floor');
      T.trades[sel].forEach(q => c.items.push({ q, result: '', action: '' }));
    }
    await db.put('checks', c);
    history.replaceState(null, '', `#p/${pid}/${kind}/${c.id}`); route();
  };
}

// 체크리스트 작성/수정
async function checkEdit(pid, kind, cid) {
  const p = await db.get('projects', pid);
  const c = await db.get('checks', cid); if (!c) return go(`p/${pid}/${kind}`);
  setTitle(kind === 'stage' ? c.stage : `${c.trade} ${c.floor || ''}`);
  const locked = c.status === 'done';
  const photos = kind === 'trade' ? (await db.byPid('photos', pid)).filter(x => x.checkId === cid) : [];
  const groups = [...new Set(c.items.map(i => i.group || ''))];
  const itemHTML = (it, i) => `<div class="check" data-i="${i}"><div class="q">${i + 1}. ${esc(it.q)}</div>
      <div class="seg">${RESULTS.map(r => `<button type="button" data-v="${r}" class="${it.result === r ? 'on' : ''}" ${locked ? 'disabled' : ''}>${r}</button>`).join('')}</div>
      <div class="row"><textarea class="grow act" id="act${i}" placeholder="검사 결과 및 조치사항" ${locked ? 'readonly' : ''}>${esc(it.action)}</textarea>${locked ? '' : micBtn('#act' + i)}</div></div>`;
  view.innerHTML = `
    <div class="card"><div class="muted">${esc(p.name)} · ${esc(c.date)} ${esc([c.dong, c.floor].filter(Boolean).join(' '))}</div>
      ${locked ? '<div class="warn" style="margin-top:8px">작성완료된 체크리스트입니다. 수정하면 받은 서명이 모두 지워집니다.</div>' : ''}
      ${!locked ? '<div class="row" style="margin-top:8px"><button class="btn sm" id="allOk">모두 적합으로</button></div>' : ''}
      ${groups.map(g => g ? (g === '기본 외 업무' ? `<details><summary>${esc(g)} (감리계약에 따른 추가 업무)</summary>` : `<h3>${esc(g)}</h3>`) : '')
        .map((h, gi) => h + c.items.map((it, i) => (it.group || '') === groups[gi] ? itemHTML(it, i) : '').join('') + (groups[gi] === '기본 외 업무' ? '</details>' : '')).join('')}
      ${!locked ? `<details><summary>＋ 항목 추가</summary><div class="row"><input id="newQ" class="grow" placeholder="검사 항목"><button class="btn sm" id="addQ">추가</button></div></details>` : ''}
    </div>
    ${kind === 'trade' ? `<div class="card"><h2>현장 사진 (${photos.length})</h2>
      <div class="thumbs">${photos.map(ph => `<div class="ph"><img data-id="${ph.id}" src="${objURL(ph.blob)}"></div>`).join('')}</div>
      <div class="row" style="margin-top:10px">
        <label class="btn grow" style="margin:0">📷 사진촬영<input type="file" accept="image/*" capture="environment" id="cam" hidden></label>
        <label class="btn grow" style="margin:0">🖼 사진선택<input type="file" accept="image/*" multiple id="pick" hidden></label>
      </div><p class="muted">사진을 누르면 펜 표시·메모를 할 수 있습니다. 날짜·공사명·위치가 자동 표기됩니다.</p></div>` : ''}
    <div class="card"><h2>서명 (${sigCount(c)}/${ROLES.length})</h2>
      <div class="sigs">${ROLES.map((r, i) => `<div class="sig" data-i="${i}">${c.sigs?.[r] ? `<img src="${c.sigs[r].img}"><div>${esc(c.sigs[r].name)}</div>` : '<div class="empty">서명 전</div>'}<small>${r}</small></div>`).join('')}</div>
      <p class="muted">현장에 없는 관계자는 출력·PDF를 보내 서명 받거나, 다음 방문 때 받으세요.</p>
    </div>
    <div class="row noprint">
      ${locked ? `<button class="btn grow" id="unlock">체크리스트 수정</button><button class="btn pri grow" id="sign">서명받기</button>`
        : `<button class="btn grow" id="save">임시저장</button><button class="btn pri grow" id="done">작성완료</button>`}
    </div>
    <div class="row" style="margin-top:10px"><button class="btn danger sm" id="delC">이 체크리스트 삭제</button></div>`;

  const collect = () => { $$('.check', view).forEach(el => { const it = c.items[+el.dataset.i]; it.result = $('.seg .on', el)?.dataset.v || ''; it.action = $('.act', el).value; }); };
  $$('.seg', view).forEach(s => $$('button', s).forEach(b => b.onclick = () => { $$('button', s).forEach(x => x.classList.remove('on')); b.classList.add('on'); }));
  bindMics();
  const reload = () => checkEdit(pid, kind, cid);
  if ($('#allOk')) $('#allOk').onclick = () => $$('.seg', view).forEach(s => { if (!$('.on', s)) $('[data-v="적합"]', s).classList.add('on'); });
  if ($('#addQ')) $('#addQ').onclick = async () => { const q = $('#newQ').value.trim(); if (!q) return; collect(); c.items.push({ group: kind === 'stage' ? '기본업무' : '', q, result: '', action: '' }); await db.put('checks', c); reload(); };
  if ($('#save')) $('#save').onclick = async () => { collect(); await db.put('checks', c); toast('임시저장했습니다.'); };
  if ($('#done')) $('#done').onclick = async () => {
    collect();
    const empty = c.items.filter(i => !i.result).length;
    if (empty && !confirm(`결과를 선택하지 않은 항목이 ${empty}개 있습니다. 그래도 작성완료할까요?`)) return;
    const badNoAct = c.items.filter(i => i.result === '부적합' && !i.action.trim()).length;
    if (badNoAct && !confirm(`부적합인데 조치사항이 비어 있는 항목이 ${badNoAct}개 있습니다. 계속할까요?`)) return;
    c.status = 'done'; await db.put('checks', c); toast('작성완료. 이제 서명을 받으세요.');
    signFlow(c, p, 0, reload);
  };
  if ($('#unlock')) $('#unlock').onclick = async () => {
    if (sigCount(c) && !confirm('수정하면 받은 서명이 모두 지워지고 다시 받아야 합니다. 계속할까요?')) return;
    c.status = 'draft'; c.sigs = {}; await db.put('checks', c); reload();
  };
  if ($('#sign')) $('#sign').onclick = () => signFlow(c, p, 0, reload);
  $$('.sig', view).forEach(s => s.onclick = () => { if (!locked) return toast('작성완료 후 서명을 받을 수 있습니다.'); signFlow(c, p, +s.dataset.i, reload); });
  $('#delC').onclick = async () => { if (!confirm('이 체크리스트를 삭제할까요? (연결된 사진은 갤러리에 남습니다)')) return; await db.del('checks', cid); go(`p/${pid}/${kind}`); };
  const onFiles = async e => { if (!e.target.files.length) return; collect(); await db.put('checks', c); toast('사진 처리 중...');
    await addPhotos([...e.target.files], { pid, checkId: cid, trade: c.trade, floor: c.floor, dong: c.dong, date: c.date }); reload(); };
  if ($('#cam')) { $('#cam').onchange = onFiles; $('#pick').onchange = onFiles; }
  $$('.thumbs img', view).forEach(im => im.onclick = async () => photoEditor(await db.get('photos', im.dataset.id), reload));
}

// ================= 감리일지 =================
async function logList(pid) {
  setTitle('감리일지');
  const checks = await db.byPid('checks', pid);
  const notes = (await db.byPid('notes', pid)).filter(n => n.type === 'log');
  const dates = [...new Set([...checks.map(c => c.date), ...notes.map(n => n.date)])].filter(Boolean).sort().reverse();
  view.innerHTML = `<div class="card"><p class="muted">공종별·단계별 체크리스트를 작성하면 해당 날짜의 감리일지가 자동으로 만들어집니다.</p>
    <div class="row"><input type="date" id="nd" value="${today()}" class="grow"><button class="btn" id="add">일지 열기</button></div></div>
    <div class="card list">${dates.length ? dates.map(d => { const n = checks.filter(c => c.date === d).length;
      return `<div class="item" data-d="${d}"><div class="grow"><strong>${d}</strong><div class="muted">점검 ${n}건</div></div>›</div>`; }).join('') : '<p class="muted">아직 일지가 없습니다.</p>'}</div>`;
  $$('.item', view).forEach(i => i.onclick = () => go(`p/${pid}/log/${i.dataset.d}`));
  $('#add').onclick = () => go(`p/${pid}/log/${$('#nd').value}`);
}

async function logBody(pid, date) {
  const checks = (await db.byPid('checks', pid)).filter(c => c.date === date);
  const rows = [];
  for (const c of checks) for (const it of c.items) if (it.result) rows.push({ where: c.kind === 'stage' ? c.stage : [c.dong, c.floor, c.trade].filter(Boolean).join(' '), ...it });
  return { checks, rows };
}

async function logEdit(pid, date) {
  setTitle('감리일지 ' + date);
  const { rows } = await logBody(pid, date);
  let n = (await db.byPid('notes', pid)).find(x => x.type === 'log' && x.date === date) || { pid, type: 'log', date, weather: '', work: '', issues: '', results: '' };
  view.innerHTML = `<div class="card"><h2>${date} 감리 내역</h2>
      ${rows.length ? `<table class="t"><tr><th>위치·공종</th><th>점검항목</th><th>결과</th><th>조치</th></tr>${rows.map(r => `<tr><td>${esc(r.where)}</td><td>${esc(r.q)}</td><td>${esc(r.result)}</td><td>${esc(r.action)}</td></tr>`).join('')}</table>` : '<p class="muted">이 날짜에 작성된 체크리스트가 없습니다.</p>'}
    </div>
    <div class="card">
      <div class="two"><div><label>날씨</label><input id="weather" value="${esc(n.weather)}"></div><div><label>주요 작업</label><input id="work" value="${esc(n.work)}"></div></div>
      <label>특기사항 · 지적사항</label><div class="row"><textarea id="issues" class="grow">${esc(n.issues)}</textarea>${micBtn('#issues')}</div>
      <label>처리결과</label><div class="row"><textarea id="results" class="grow">${esc(n.results)}</textarea>${micBtn('#results')}</div>
      <div class="row" style="margin-top:12px"><button class="btn pri grow" id="save">저장</button><a class="btn" href="#p/${pid}/print?w=log&d=${date}">출력</a></div>
    </div>`;
  bindMics();
  $('#save').onclick = async () => { for (const k of ['weather', 'work', 'issues', 'results']) n[k] = $('#' + k).value; n = await db.put('notes', n); toast('저장했습니다.'); };
}

// ================= 갤러리 =================
async function gallery(pid) {
  setTitle('공사 갤러리');
  const photos = (await db.byPid('photos', pid)).sort((a, b) => (b.takenAt || '').localeCompare(a.takenAt || ''));
  const trades = [...new Set(photos.map(p => p.trade || '기타'))];
  view.innerHTML = `<div class="card">
    <div class="row"><label class="btn grow" style="margin:0">📷 사진 업로드<input type="file" accept="image/*" multiple id="up" hidden></label>
      <button class="btn danger" id="delSel">선택 삭제</button></div>
    <p class="muted">공종별 체크리스트에 올린 사진이 자동으로 모입니다. 사진을 누르면 크게 보고 편집할 수 있습니다.</p></div>
    ${trades.map(t => `<div class="card"><h2>${esc(t)}</h2><div class="thumbs">${photos.filter(p => (p.trade || '기타') === t).map(p => `<div class="ph"><input type="checkbox" data-id="${p.id}"><img data-id="${p.id}" src="${objURL(p.blob)}"></div>`).join('')}</div></div>`).join('') || '<p class="muted">사진이 없습니다.</p>'}`;
  $('#up').onchange = async e => { toast('사진 처리 중...'); await addPhotos([...e.target.files], { pid, trade: '기타', date: today() }); gallery(pid); };
  $$('.thumbs img', view).forEach(im => im.onclick = async () => {
    const ph = await db.get('photos', im.dataset.id);
    const m = modal(`<div class="row"><strong class="grow">${esc(ph.trade || '')} ${esc(ph.floor || '')}</strong><button class="btn sm" id="ed">편집</button><button class="btn sm" id="cl">닫기</button></div>
      <img src="${objURL(ph.blob)}" style="width:100%;margin-top:8px;border-radius:8px">${ph.memo ? `<p>${esc(ph.memo)}</p>` : ''}`);
    $('#cl', m).onclick = closeModal; $('#ed', m).onclick = () => photoEditor(ph, () => gallery(pid));
  });
  $('#delSel').onclick = async () => {
    const ids = $$('.thumbs input:checked', view).map(i => i.dataset.id);
    if (!ids.length) return toast('삭제할 사진을 체크하세요.');
    if (!confirm(`사진 ${ids.length}장을 삭제할까요? 삭제된 사진은 복원할 수 없습니다.`)) return;
    for (const id of ids) await db.del('photos', id); gallery(pid);
  };
}

// ================= 협의사항 메모 =================
async function memoView(pid) {
  setTitle('협의사항 메모');
  const notes = (await db.byPid('notes', pid)).filter(n => n.type === 'memo').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  view.innerHTML = `<div class="card"><div class="row"><textarea id="m" class="grow" placeholder="협의 내용, 지시사항, 전화 통화 내용 등"></textarea>${micBtn('#m')}</div>
    <button class="btn pri block" id="add" style="margin-top:8px">메모 추가</button></div>
    <div class="card list">${notes.map(n => `<div class="item" style="cursor:default"><div class="grow"><div class="muted">${fmtDT(n.createdAt)}</div>${esc(n.text).replace(/\n/g, '<br>')}</div><button class="btn sm danger" data-id="${n.id}">삭제</button></div>`).join('') || '<p class="muted">메모가 없습니다.</p>'}</div>`;
  bindMics();
  $('#add').onclick = async () => { const t = $('#m').value.trim(); if (!t) return; await db.put('notes', { pid, type: 'memo', text: t }); memoView(pid); };
  $$('[data-id]', view).forEach(b => b.onclick = async () => { if (confirm('메모를 삭제할까요?')) { await db.del('notes', b.dataset.id); memoView(pid); } });
}

// ================= 총괄표 =================
async function summaryData(pid) {
  const p = await db.get('projects', pid);
  const checks = await db.byPid('checks', pid);
  const photos = await db.byPid('photos', pid);
  const T = await getTemplates();
  const stages = Object.keys(T.stages).map(s => { const cs = checks.filter(c => c.kind === 'stage' && c.stage === s);
    return { s, n: cs.length, done: cs.filter(c => c.status === 'done').length, signed: cs.filter(c => sigCount(c) === ROLES.length).length, last: cs.map(c => c.date).sort().pop() || '' }; });
  const tmap = {};
  checks.filter(c => c.kind === 'trade').forEach(c => { const t = tmap[c.trade] ||= { n: 0, bad: 0, open: 0, last: '' }; t.n++;
    c.items.forEach(i => { if (i.result === '부적합') { t.bad++; if (!i.action.trim()) t.open++; } }); if (c.date > t.last) t.last = c.date; });
  return { p, checks, photos, stages, tmap };
}
function summaryHTML({ p, checks, photos, stages, tmap }) {
  return `<h1>공사감리 총괄표</h1>
    <table class="t">
      <tr><th>공사명</th><td colspan="3">${esc(p.name)}</td></tr>
      <tr><th>대지위치</th><td colspan="3">${esc(p.location)}</td></tr>
      <tr><th>용도</th><td>${esc(p.purpose)}</td><th>구조</th><td>${esc(p.structure)}</td></tr>
      <tr><th>연면적</th><td>${esc(p.area)}</td><th>층수</th><td>${esc(p.floors)}</td></tr>
      <tr><th>착공일</th><td>${esc(p.start)}</td><th>준공예정</th><td>${esc(p.end)}</td></tr>
      <tr><th>설계자</th><td>${esc(p.designer)}</td><th>시공자</th><td>${esc(p.contractor)}</td></tr>
      ${ROLES.map(r => `<tr><th>${r}</th><td colspan="3">${esc(p.people?.[r]?.name)} ${esc(p.people?.[r]?.phone)}</td></tr>`).join('')}
    </table>
    <h3>단계별 체크리스트</h3>
    <table class="t"><tr><th>단계</th><th>작성</th><th>작성완료</th><th>서명완료</th><th>최근일자</th></tr>
      ${stages.map(s => `<tr><td>${esc(s.s)}</td><td>${s.n}</td><td>${s.done}</td><td>${s.signed}</td><td>${s.last}</td></tr>`).join('')}</table>
    <h3>공종별 체크리스트</h3>
    <table class="t"><tr><th>공종</th><th>점검횟수</th><th>부적합</th><th>미조치</th><th>최근일자</th></tr>
      ${Object.entries(tmap).map(([t, v]) => `<tr><td>${esc(t)}</td><td>${v.n}</td><td>${v.bad}</td><td>${v.open}</td><td>${v.last}</td></tr>`).join('') || '<tr><td colspan="5">작성 내역 없음</td></tr>'}</table>
    <p class="muted">체크리스트 ${checks.length}건 · 사진 ${photos.length}장 · 작성일 ${today()}</p>`;
}
async function summaryView(pid) {
  setTitle('총괄표');
  const d = await summaryData(pid);
  view.innerHTML = `<div class="doc">${summaryHTML(d)}</div>
    <div class="row noprint" style="margin-top:12px"><a class="btn grow" href="#p/${pid}/edit">항목 수정</a><a class="btn pri grow" href="#p/${pid}/print?w=summary">출력 · 공유</a></div>`;
}

// ================= 출력 / PDF / 공유 =================
function sigRow(c) { return `<div class="sigrow">${ROLES.map(r => `<div>${r}<br>${c.sigs?.[r] ? `<img src="${c.sigs[r].img}"><br>${esc(c.sigs[r].name)}` : ''}</div>`).join('')}</div>`; }
function checkTable(c) {
  return `<table class="t"><tr><th>No</th><th>검사항목</th><th>결과</th><th>검사결과 및 조치사항</th></tr>
    ${c.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.q)}</td><td>${esc(i.result)}</td><td>${esc(i.action)}</td></tr>`).join('')}</table>`;
}
async function printView(pid, q) {
  setTitle('출력 · PDF · 공유');
  const p = await db.get('projects', pid);
  const w = q.get('w') || '';
  const checks = (await db.byPid('checks', pid)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  if (!w) {
    view.innerHTML = `<div class="card"><h2>무엇을 출력할까요?</h2>
      <div class="grid">
        <a class="tile" href="#p/${pid}/print?w=summary">📊 총괄표</a>
        <a class="tile" href="#p/${pid}/print?w=stage">✅ 단계별 체크리스트 대장</a>
        <a class="tile" href="#p/${pid}/print?w=trade">🧱 공종별 체크리스트 대장</a>
        <a class="tile" href="#p/${pid}/print?w=log">📓 감리일지 (전체)</a>
        <a class="tile" href="#p/${pid}/print?w=photos">📷 사진대지</a>
        <a class="tile" href="#p/${pid}/print?w=all">📚 전체 일괄</a>
      </div></div>
      <div class="card"><h2>공유</h2><p class="muted">PDF는 출력 화면에서 “인쇄 / PDF 저장”을 누른 뒤 프린터를 “PDF로 저장”으로 고르면 만들어집니다. 만든 PDF를 카카오톡·메일로 보내세요.</p>
      <button class="btn block" id="shareTxt">요약을 문자·카톡으로 공유</button></div>`;
    $('#shareTxt').onclick = async () => {
      const d = await summaryData(pid);
      const txt = `[${p.name}] 감리 현황 (${today()})\n` + d.stages.map(s => `- ${s.s}: ${s.done}/${s.n}건 작성완료`).join('\n') + '\n' +
        Object.entries(d.tmap).map(([t, v]) => `- ${t}: 점검 ${v.n}회, 부적합 ${v.bad}건(미조치 ${v.open})`).join('\n');
      if (navigator.share) navigator.share({ title: p.name, text: txt }).catch(() => {}); else { await navigator.clipboard.writeText(txt); toast('클립보드에 복사했습니다.'); }
    };
    return;
  }
  const parts = [];
  const want = k => w === k || w === 'all';
  if (want('summary')) parts.push(`<div class="page">${summaryHTML(await summaryData(pid))}</div>`);
  if (want('stage')) checks.filter(c => c.kind === 'stage').forEach(c => parts.push(`<div class="page"><h1>단계별 체크리스트 대장</h1>
    <p>공사명: ${esc(p.name)} · 단계: ${esc(c.stage)} · 일자: ${esc(c.date)}</p>${checkTable(c)}${sigRow(c)}</div>`));
  if (want('trade')) checks.filter(c => c.kind === 'trade').forEach(c => parts.push(`<div class="page"><h1>공종별 체크리스트 대장</h1>
    <p>공사명: ${esc(p.name)} · 공종: ${esc(c.trade)} · 위치: ${esc([c.dong, c.floor].filter(Boolean).join(' '))} · 일자: ${esc(c.date)}</p>${checkTable(c)}${sigRow(c)}</div>`));
  if (want('log')) {
    const notes = (await db.byPid('notes', pid)).filter(n => n.type === 'log');
    let dates = [...new Set([...checks.map(c => c.date), ...notes.map(n => n.date)])].filter(Boolean).sort();
    if (q.get('d')) dates = [q.get('d')];
    for (const d of dates) {
      const { rows } = await logBody(pid, d); const n = notes.find(x => x.date === d) || {};
      parts.push(`<div class="page"><h1>감리일지</h1><table class="t"><tr><th>공사명</th><td>${esc(p.name)}</td><th>일자</th><td>${d}</td></tr>
        <tr><th>날씨</th><td>${esc(n.weather)}</td><th>주요작업</th><td>${esc(n.work)}</td></tr></table><h3>감리 내역</h3>
        <table class="t"><tr><th>위치·공종</th><th>점검항목</th><th>결과</th><th>조치</th></tr>${rows.map(r => `<tr><td>${esc(r.where)}</td><td>${esc(r.q)}</td><td>${esc(r.result)}</td><td>${esc(r.action)}</td></tr>`).join('') || '<tr><td colspan="4">-</td></tr>'}</table>
        <h3>특기사항 · 지적사항</h3><p>${esc(n.issues).replace(/\n/g, '<br>') || '-'}</p><h3>처리결과</h3><p>${esc(n.results).replace(/\n/g, '<br>') || '-'}</p>
        <p style="text-align:right">감리자: ${esc(p.people?.['공종별 감리자']?.name || p.people?.['총괄 감리자']?.name || '')} (인)</p></div>`);
    }
  }
  if (want('photos')) {
    const photos = (await db.byPid('photos', pid)).filter(x => x.trade !== '대표사진').sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
    for (let i = 0; i < photos.length; i += 6) parts.push(`<div class="page"><h1>사진대지</h1><p>공사명: ${esc(p.name)}</p><div class="photos">${photos.slice(i, i + 6).map(ph =>
      `<figure><img src="${objURL(ph.blob)}"><figcaption>${esc([ph.date, ph.dong, ph.floor, ph.trade].filter(Boolean).join(' · '))}${ph.memo ? '<br>' + esc(ph.memo) : ''}</figcaption></figure>`).join('')}</div></div>`);
  }
  view.innerHTML = `<div class="row noprint" style="margin-bottom:12px"><button class="btn pri grow" id="pr">🖨️ 인쇄 / PDF 저장</button><a class="btn" href="#p/${pid}/print">다른 문서</a></div>
    <div class="doc">${parts.join('') || '<p>출력할 내용이 없습니다.</p>'}</div>`;
  $('#pr').onclick = () => window.print();
}

// ================= 법규 빠른 찾기 =================
async function lawView() {
  setTitle('법규 빠른 찾기');
  const memos = await db.getSetting('lawMemos', {});
  view.innerHTML = `<div class="card"><input id="q" placeholder="예: 조경, 옹벽, 2m, 감리, 83조" autofocus>
    <p class="muted">조문 원문은 국가법령정보센터 최신본으로 열립니다(인터넷 필요). 각 조문에 내 메모를 남길 수 있습니다.</p></div>
    <div class="card list" id="res"></div>`;
  const render = () => {
    const q = $('#q').value.trim().replace(/\s+/g, ' ');
    const words = q.split(' ').filter(Boolean);
    const hit = LAWS.filter(l => { const s = `${l.law} ${l.no} ${l.title} ${l.tags} ${memos[l.law + l.no] || ''}`; return words.every(w => s.includes(w) || s.includes(w.replace('조', '')) ); });
    $('#res').innerHTML = hit.map(l => { const k = l.law + l.no; return `<div class="item" style="display:block;cursor:default">
      <div class="row"><div class="grow"><strong>${esc(l.law)} ${esc(l.no)}</strong> ${esc(l.title)}</div><a class="btn sm" href="${lawUrl(l)}" target="_blank" rel="noopener">원문 보기</a></div>
      <textarea class="lm" data-k="${esc(k)}" placeholder="내 메모 (예: 조경석 2m 초과 시 축조신고 대상 확인)" style="min-height:44px;margin-top:6px">${esc(memos[k] || '')}</textarea></div>`; }).join('')
      + (q ? `<div class="item"><a class="btn block" href="${lawSearchUrl(q)}" target="_blank" rel="noopener">“${esc(q)}” 국가법령정보센터에서 검색</a></div>` : '');
    $$('.lm', view).forEach(t => t.onchange = async () => { memos[t.dataset.k] = t.value; await db.setSetting('lawMemos', memos); toast('메모 저장'); });
  };
  $('#q').oninput = render; render();
}

// ================= 검토의견 체크리스트 =================
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
async function reviewView(setName) {
  setTitle('검토의견 체크리스트');
  const all = await db.all('reviews');
  const sets = [...new Set(all.map(r => r.set))];
  const cur = setName || sets[0];
  const items = all.filter(r => r.set === cur).sort((a, b) => (+a.no || 0) - (+b.no || 0));
  const RS = ['확인필요', '적합', '부적합', '해당없음'];
  const cnt = s => items.filter(i => i.status === s).length;
  view.innerHTML = `
    ${sets.length ? `<div class="chips" style="margin-bottom:10px">${sets.map(s => `<button class="${s === cur ? 'on' : ''}" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
    ${cur ? `<div class="card"><h2>${esc(cur)}</h2><div class="muted">전체 ${items.length} · 적합 ${cnt('적합')} · 부적합 ${cnt('부적합')} · 확인필요 ${items.length - cnt('적합') - cnt('부적합') - cnt('해당없음')}</div>
      <div class="row" style="margin-top:8px"><input id="f" class="grow" placeholder="항목 검색"><label class="row" style="margin:0"><input type="checkbox" id="onlyOpen" style="width:auto"> 미완료만</label></div></div>
      <div class="card" id="ri">${items.map(it => `<div class="check" data-id="${it.id}" data-txt="${esc(`${it.no} ${it.cat} ${it.content} ${it.ref}`)}">
        <div class="q">${esc(it.no)}. ${it.cat ? `[${esc(it.cat)}] ` : ''}${esc(it.content)}</div>
        ${it.ref ? `<div class="muted">근거: ${esc(it.ref)}</div>` : ''}
        <div class="seg">${RS.map(r => `<button data-v="${r}" class="${(it.status || '확인필요') === r ? 'on' : ''}">${r}</button>`).join('')}</div>
        <div class="row"><textarea class="grow rm" id="rm${it.id}" placeholder="확인 내용·메모" style="min-height:44px">${esc(it.memo)}</textarea>${micBtn('#rm' + it.id)}</div></div>`).join('')}</div>` : ''}
    <div class="card"><h2>체크리스트 불러오기</h2>
      <p class="muted">엑셀에서 “번호, 구분, 검토내용, 근거법령” 순서의 열을 CSV로 저장하거나, 엑셀 표를 복사해 아래에 붙여넣으세요. 첫 줄이 제목이면 자동으로 건너뜁니다.</p>
      <label>목록 이름</label><input id="sn" placeholder="예: 건축 검토의견 96항목">
      <label>붙여넣기</label><textarea id="paste" placeholder="1	배치	건축선 후퇴 확인	건축법 제46조"></textarea>
      <div class="row" style="margin-top:8px"><label class="btn grow" style="margin:0">CSV 파일 선택<input type="file" id="csv" accept=".csv,.txt" hidden></label><button class="btn pri grow" id="imp">불러오기</button></div>
      ${cur ? `<button class="btn danger sm" id="delSet" style="margin-top:10px">“${esc(cur)}” 목록 삭제</button>` : ''}
    </div>`;
  $$('.chips button', view).forEach(b => b.onclick = () => reviewView(b.dataset.s));
  bindMics();
  $$('#ri .check', view).forEach(el => {
    const save = async () => { const it = items.find(i => i.id === el.dataset.id); it.status = $('.seg .on', el)?.dataset.v; it.memo = $('.rm', el).value; await db.put('reviews', it); };
    $$('.seg button', el).forEach(b => b.onclick = () => { $$('.seg button', el).forEach(x => x.classList.remove('on')); b.classList.add('on'); save(); });
    $('.rm', el).onchange = save;
  });
  const filt = () => { const f = $('#f')?.value.trim() || ''; const oo = $('#onlyOpen')?.checked;
    $$('#ri .check', view).forEach(el => { const st = $('.seg .on', el)?.dataset.v; el.hidden = (f && !el.dataset.txt.includes(f)) || (oo && (st === '적합' || st === '해당없음')); }); };
  if ($('#f')) { $('#f').oninput = filt; $('#onlyOpen').onchange = filt; }
  $('#csv').onchange = async e => { const f = e.target.files[0]; if (f) { $('#paste').value = await f.text(); if (!$('#sn').value) $('#sn').value = f.name.replace(/\.\w+$/, ''); } };
  $('#imp').onclick = async () => {
    const name = $('#sn').value.trim() || '검토의견 체크리스트';
    let rows = parseCSV($('#paste').value);
    if (rows.length && isNaN(parseInt(rows[0][0]))) rows = rows.slice(1);
    if (!rows.length) return toast('불러올 내용이 없습니다.');
    for (const r of rows) await db.put('reviews', { set: name, no: (r[0] || '').trim(), cat: (r[1] || '').trim(), content: (r[2] || r[1] || '').trim(), ref: (r[3] || '').trim(), status: '확인필요', memo: '' });
    toast(`${rows.length}개 항목을 불러왔습니다.`); reviewView(name);
  };
  if ($('#delSet')) $('#delSet').onclick = async () => { if (!confirm(`“${cur}” 목록을 삭제할까요?`)) return; for (const it of items) await db.del('reviews', it.id); reviewView(); };
}

// ================= 설정 / 백업 =================
async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('gamri:' + s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }

async function settingsView() {
  setTitle('백업 · 설정');
  const last = await db.getSetting('lastBackup');
  const pin = await db.getSetting('pinHash');
  const T = await getTemplates();
  let est = '';
  if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); est = `사용 ${(e.usage / 1048576).toFixed(1)}MB / 가능 ${(e.quota / 1048576 / 1024).toFixed(1)}GB`; }
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  view.innerHTML = `
    <div class="card"><h2>💾 백업 · 복원</h2>
      <p class="muted">모든 자료는 이 기기 안에만 저장됩니다. 백업 파일을 카톡 “나에게 보내기”나 구글드라이브에 보관하고, PC에서는 같은 파일로 복원하면 휴대폰 자료를 그대로 볼 수 있습니다.<br>
      한 번에 한 기기에서만 수정하세요. 복원하면 이 기기의 자료가 백업 내용으로 바뀝니다.</p>
      <div class="muted">마지막 백업: ${last ? fmtDT(last) : '없음'} · ${est} · 영구저장 ${persisted ? '허용됨' : '미허용'}</div>
      <div class="row" style="margin-top:10px"><button class="btn pri grow" id="bk">백업 파일 만들기</button>
        <label class="btn grow" style="margin:0">백업에서 복원<input type="file" id="rs" accept=".json,application/json" hidden></label></div>
    </div>
    <div class="card"><h2>🔒 잠금 비밀번호</h2>
      <p class="muted">앱을 열 때 숫자 비밀번호를 묻습니다. 기기 분실 시 서명·사진 보호용입니다. 비밀번호를 잊으면 자료를 열 수 없으니 백업해 두세요.</p>
      <div class="row"><input id="pin" type="password" inputmode="numeric" placeholder="새 비밀번호 (4자리 이상)" class="grow"><button class="btn" id="setPin">${pin ? '변경' : '설정'}</button>${pin ? '<button class="btn danger" id="rmPin">해제</button>' : ''}</div>
    </div>
    <div class="card"><h2>📝 체크리스트 템플릿</h2>
      <p class="muted">항목은 한 줄에 하나씩 씁니다. 바꾼 내용은 새로 작성하는 체크리스트부터 적용됩니다.</p>
      <label>종류</label><select id="tk">
        ${Object.keys(T.stages).flatMap(s => Object.keys(T.stages[s]).map(g => `<option value="stages|${esc(s)}|${esc(g)}">단계별 · ${esc(s)} · ${esc(g)}</option>`)).join('')}
        ${Object.keys(T.trades).map(t => `<option value="trades|${esc(t)}">공종별 · ${esc(t)}</option>`).join('')}
      </select>
      <textarea id="tt" style="min-height:180px;margin-top:8px"></textarea>
      <div class="row" style="margin-top:8px"><button class="btn pri grow" id="tSave">저장</button><button class="btn" id="tNew">공종 추가</button><button class="btn danger" id="tReset">기본값으로</button></div>
    </div>
    <div class="card"><h2>📱 휴대폰에 앱 설치</h2><p class="muted">
      안드로이드(크롬): 메뉴 ⋮ → “홈 화면에 추가” 또는 “앱 설치”<br>
      아이폰(사파리): 공유 버튼 → “홈 화면에 추가”<br>
      PC(크롬·엣지): 주소창 오른쪽 설치 아이콘<br>
      설치 후에는 인터넷이 없어도 열립니다.</p></div>`;
  $('#bk').onclick = async () => {
    toast('백업 파일 만드는 중...');
    const data = await exportAll();
    const name = `감리노트_백업_${today()}.json`;
    const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: name }); }
      catch (e) { if (e.name === 'AbortError') return; dl(file, name); }
    } else dl(file, name);
    function dl(file, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
    await db.setSetting('lastBackup', new Date().toISOString()); toast('백업을 만들었습니다.'); settingsView();
  };
  $('#rs').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (!confirm('이 기기의 현재 자료를 백업 파일 내용으로 바꿉니다. 계속할까요?')) return;
    try { await importAll(JSON.parse(await f.text())); toast('복원했습니다.'); go(''); } catch (err) { alert('복원 실패: ' + err.message); }
  };
  $('#setPin').onclick = async () => { const v = $('#pin').value.trim(); if (!/^\d{4,}$/.test(v)) return toast('숫자 4자리 이상으로 입력하세요.'); await db.setSetting('pinHash', await sha(v)); sessionStorage.setItem('unlocked', '1'); toast('비밀번호를 설정했습니다.'); settingsView(); };
  if ($('#rmPin')) $('#rmPin').onclick = async () => { await db.setSetting('pinHash', null); toast('잠금을 해제했습니다.'); settingsView(); };
  const getArr = k => { const [a, b, c] = k.split('|'); return a === 'stages' ? T.stages[b][c] : T.trades[b]; };
  const load = () => { $('#tt').value = getArr($('#tk').value).join('\n'); };
  $('#tk').onchange = load; load();
  $('#tSave').onclick = async () => { const [a, b, c] = $('#tk').value.split('|'); const arr = $('#tt').value.split('\n').map(s => s.trim()).filter(Boolean);
    if (a === 'stages') T.stages[b][c] = arr; else T.trades[b] = arr; await db.setSetting('templates', T); toast('템플릿을 저장했습니다.'); };
  $('#tNew').onclick = async () => { const n = prompt('새 공종 이름'); if (!n) return; T.trades[n] = ['검사 항목을 입력하세요']; await db.setSetting('templates', T); settingsView(); };
  $('#tReset').onclick = async () => { if (!confirm('모든 템플릿을 기본값으로 되돌릴까요?')) return; await db.setSetting('templates', null); settingsView(); };
}

// ================= 잠금 화면 =================
async function lockScreen() {
  setTitle('감리노트', false);
  view.innerHTML = `<div class="pin"><p>🔒 비밀번호를 입력하세요</p><input id="pv" type="password" inputmode="numeric" autofocus><button class="btn pri block" id="ok" style="margin-top:12px">열기</button></div>`;
  const tryIt = async () => { if (await sha($('#pv').value) === await db.getSetting('pinHash')) { sessionStorage.setItem('unlocked', '1'); route(); } else { toast('비밀번호가 다릅니다.'); $('#pv').value = ''; } };
  $('#ok').onclick = tryIt; $('#pv').onkeydown = e => { if (e.key === 'Enter') tryIt(); };
}

// ================= 라우터 =================
async function route() {
  freeURLs(); closeModal(); window.scrollTo(0, 0);
  if ((await db.getSetting('pinHash')) && !sessionStorage.getItem('unlocked')) return lockScreen();
  const [path, qs] = location.hash.slice(1).split('?');
  const q = new URLSearchParams(qs || '');
  const s = path.split('/').filter(Boolean);
  try {
    if (!s.length) return homeView();
    if (s[0] === 'new') return projectForm();
    if (s[0] === 'law') return lawView();
    if (s[0] === 'review') return reviewView();
    if (s[0] === 'settings') return settingsView();
    if (s[0] === 'p') {
      const pid = s[1];
      if (!s[2]) return projectHub(pid);
      if (s[2] === 'edit') return projectForm(pid);
      if (s[2] === 'stage' || s[2] === 'trade') return s[3] === 'new' ? checkNew(pid, s[2]) : s[3] ? checkEdit(pid, s[2], s[3]) : checkList(pid, s[2]);
      if (s[2] === 'log') return s[3] ? logEdit(pid, s[3]) : logList(pid);
      if (s[2] === 'gallery') return gallery(pid);
      if (s[2] === 'memo') return memoView(pid);
      if (s[2] === 'summary') return summaryView(pid);
      if (s[2] === 'print') return printView(pid, q);
    }
    go('');
  } catch (e) { console.error(e); view.innerHTML = `<div class="card">오류가 발생했습니다: ${esc(e.message)}</div>`; }
}

$('#back').onclick = () => {
  const s = location.hash.slice(1).split('?')[0].split('/').filter(Boolean);
  if (s[0] === 'p' && s.length > 2) { s.pop(); if (s[2] === 'stage' || s[2] === 'trade' || s.length > 2) {} go(s.join('/')); }
  else if (s[0] === 'p') go(''); else history.length > 1 ? history.back() : go('');
};
$('#settingsBtn').onclick = () => go('settings');
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
