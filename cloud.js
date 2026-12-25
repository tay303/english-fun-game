/* English Fun Game — school app layer: sign-in, cloud saves, school leaderboards, teacher tools, multi-device rooms.
   Works with Firebase (window.FB + window.FIREBASE_CONFIG) or, for testing, a local mock (#localtest). */
(() => {
'use strict';
const CFG = window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey ? window.FIREBASE_CONFIG : null;
const MOCK = /[#&?]localtest|[?&]mock/.test(location.href);
const SDOM = 'students.efg-tps.app';          // synthetic e-mail domain for student-ID accounts (never receives mail)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = s => document.querySelector(s);
const clean = o => JSON.parse(JSON.stringify(o ?? null));
const thaiDigits = s => String(s).replace(/[๐-๙]/g, d => '๐๑๒๓๔๕๖๗๘๙'.indexOf(d));
const normSid = s => thaiDigits(s).trim().toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9._-]/g, '');
const sidEmail = sid => `${normSid(sid)}@${SDOM}`;
const newPin = () => String(Math.floor(100000 + Math.random() * 900000));
const GT = g => `ป.${g}`;

/* ======================= backends ======================= */
function firebaseBackend() {
  const F = window.FB, app = F.initializeApp(CFG);
  let auth;
  try { auth = F.initializeAuth(app, { persistence: [F.indexedDBLocalPersistence, F.browserLocalPersistence], popupRedirectResolver: F.browserPopupRedirectResolver }); }
  catch (e) { auth = F.getAuth(app); }
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) }); }
  catch (e) { db = F.initializeFirestore(app, { localCache: F.memoryLocalCache() }); }
  const D = p => F.doc(db, ...p.split('/')), C = p => F.collection(db, ...p.split('/'));
  const userOf = u => u && { uid: u.uid, email: u.email || '', name: u.displayName || '', provider: (u.providerData[0] || {}).providerId === 'google.com' ? 'google' : 'password' };
  let side = null;
  const sideAuth = () => { if (!side) { const a2 = F.initializeApp(CFG, 'side'); side = F.initializeAuth(a2, { persistence: F.inMemoryPersistence }); } return side; };
  return {
    kind: 'firebase',
    onAuth: cb => F.onAuthStateChanged(auth, u => cb(userOf(u))),
    signInStudent: (sid, pw) => F.signInWithEmailAndPassword(auth, sidEmail(sid), pw),
    signInGoogle: () => { const p = new F.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' }); return F.signInWithPopup(auth, p); },
    signOut: () => F.signOut(auth),
    async createStudent(sid, pw) { const a = sideAuth(); const c = await F.createUserWithEmailAndPassword(a, sidEmail(sid), pw); const uid = c.user.uid; await F.signOut(a); return uid; },
    async changeStudentPw(sid, oldPw, newPw) { const a = sideAuth(); const c = await F.signInWithEmailAndPassword(a, sidEmail(sid), oldPw); await F.updatePassword(c.user, newPw); await F.signOut(a); },
    async get(p) { const s = await F.getDoc(D(p)); return s.exists() ? s.data() : null; },
    set: (p, d, merge = true) => F.setDoc(D(p), clean(d), { merge }),
    del: p => F.deleteDoc(D(p)),
    async add(c, d) { const r = await F.addDoc(C(c), clean(d)); return r.id; },
    async where(c, f, v) { const s = await F.getDocs(F.query(C(c), F.where(f, '==', v))); return s.docs.map(x => ({ id: x.id, ...x.data() })); },
    async all(c) { const s = await F.getDocs(C(c)); return s.docs.map(x => ({ id: x.id, ...x.data() })); },
    watch: (p, cb) => F.onSnapshot(D(p), s => cb(s.exists() ? s.data() : null), () => {}),
    watchCol: (c, cb) => F.onSnapshot(C(c), s => cb(s.docChanges().map(ch => ({ type: ch.type, id: ch.doc.id, data: ch.doc.data() }))), () => {}),
    tx: (p, fn) => F.runTransaction(db, async t => { const s = await t.get(D(p)); const next = fn(s.exists() ? s.data() : null); if (next) t.set(D(p), clean(next)); })
  };
}

// Local stand-in used for tests on one computer: localStorage + BroadcastChannel, one signed-in user per tab.
function mockBackend() {
  const K = 'mockdb:', bc = new BroadcastChannel('mockdb'), watchers = new Set();
  const read = p => { try { return JSON.parse(localStorage.getItem(K + p)); } catch (e) { return null; } };
  const notify = p => { bc.postMessage(p); fire(p); };
  const fire = p => watchers.forEach(w => w(p));
  bc.onmessage = e => fire(e.data);
  const write = (p, d) => { if (d === null) localStorage.removeItem(K + p); else localStorage.setItem(K + p, JSON.stringify(d)); notify(p); };
  const list = c => Object.keys(localStorage).filter(k => k.startsWith(K + c + '/') && !k.slice(K.length + c.length + 1).includes('/')).map(k => ({ id: k.slice(K.length + c.length + 1), ...JSON.parse(localStorage.getItem(k)) }));
  const uid = () => 'u' + Math.random().toString(36).slice(2, 12);
  let authCb = null;
  const sess = () => { try { return JSON.parse(sessionStorage.getItem('mocksess')); } catch (e) { return null; } };
  const setSess = u => { sessionStorage.setItem('mocksess', JSON.stringify(u)); setTimeout(() => authCb && authCb(u), 10); };
  const err = code => Object.assign(new Error(code), { code });
  return {
    kind: 'mock',
    onAuth(cb) { authCb = cb; setTimeout(() => cb(sess()), 30); return () => {}; },
    async signInStudent(sid, pw) { const a = read('auth/' + sidEmail(sid)); if (!a || a.pw !== pw) throw err('auth/invalid-credential'); setSess({ uid: a.uid, email: sidEmail(sid), name: '', provider: 'password' }); },
    async signInGoogle() { const email = window.__mockGoogleEmail || 'teacher@school.test'; let a = read('auth/' + email); if (!a) { a = { uid: uid(), pw: null }; write('auth/' + email, a); } setSess({ uid: a.uid, email, name: email.split('@')[0], provider: 'google' }); },
    async signOut() { sessionStorage.removeItem('mocksess'); setTimeout(() => authCb && authCb(null), 10); },
    async createStudent(sid, pw) { const e = sidEmail(sid); if (read('auth/' + e)) throw err('auth/email-already-in-use'); const a = { uid: uid(), pw }; write('auth/' + e, a); return a.uid; },
    async changeStudentPw(sid, oldPw, newPw) { const e = sidEmail(sid), a = read('auth/' + e); if (!a || a.pw !== oldPw) throw err('auth/invalid-credential'); write('auth/' + e, { ...a, pw: newPw }); },
    async get(p) { return read(p); },
    async set(p, d, merge = true) { const cur = merge ? read(p) || {} : {}; write(p, merge ? deepMerge(cur, clean(d)) : clean(d)); },
    async del(p) { write(p, null); },
    async add(c, d) { const id = uid(); write(c + '/' + id, clean(d)); return id; },
    async where(c, f, v) { return list(c).filter(x => x[f] === v); },
    async all(c) { return list(c); },
    watch(p, cb) { const w = q => { if (q === p) cb(read(p)); }; watchers.add(w); setTimeout(() => cb(read(p)), 5); return () => watchers.delete(w); },
    watchCol(c, cb) { const seen = new Map(); const scan = () => { const ch = []; for (const x of list(c)) { const j = JSON.stringify(x); if (!seen.has(x.id)) ch.push({ type: 'added', id: x.id, data: x }); else if (seen.get(x.id) !== j) ch.push({ type: 'modified', id: x.id, data: x }); seen.set(x.id, j); } for (const id of [...seen.keys()]) if (!read(c + '/' + id)) { seen.delete(id); ch.push({ type: 'removed', id, data: {} }); } if (ch.length) cb(ch); };
      const w = q => { if (q.startsWith(c + '/')) scan(); }; watchers.add(w); setTimeout(scan, 5); return () => watchers.delete(w); },
    async tx(p, fn) { const next = fn(read(p)); if (next) write(p, clean(next)); }
  };
}
function deepMerge(a, b) { for (const k in b) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) a[k] = deepMerge(a[k], b[k]); else a[k] = b[k]; } return a; }

const B = MOCK ? mockBackend() : CFG && window.FB ? firebaseBackend() : null;
window.__cloud = { B, get user() { return ME; } };

/* ======================= multi-device room on the backend ======================= */
function makeRoom() {
  return { async join(name) {
    const me = Math.random().toString(36).slice(2, 10), base = 'rooms/' + name.replace(/[^a-zA-Z0-9_-]/g, ''), t0 = Date.now() - 3000;
    const subs = {}, unsubs = [], peers = new Map(), peerSubs = []; let myP = {}, hb = null;
    const fireTopic = (topic, data, peer, sameTab) => (subs[topic] || []).forEach(f => f({ topic, data, peer, sameTab, isMe: sameTab }));
    unsubs.push(B.watch(base + '/ev/st', d => { if (d && d.peer !== me && d.at >= t0) fireTopic('st', d.data, d.peer, false); }));
    const watched = {}; // event collections (ans, ps, …) are watched only once someone listens to them
    const watchTopic = topic => { const col = topic.replace(/[^a-z]/g, ''); if (watched[col]) return; watched[col] = 1;
      unsubs.push(B.watchCol(base + '/' + col, ch => ch.forEach(c => { if (c.type === 'added' && c.data.peer !== me && c.data.at >= t0) fireTopic(topic, c.data.data, c.data.peer, false); }))); };
    const firePeers = (joined = [], left = []) => { const ps = [...peers.values()]; peerSubs.forEach(f => f({ peers: ps, joined, left, updated: [] })); };
    unsubs.push(B.watchCol(base + '/peers', ch => { const j = [], l = []; for (const c of ch) { if (c.id === me) continue; if (c.type === 'removed' || (c.data.at || 0) < Date.now() - 60000) { if (peers.delete(c.id)) l.push(c.id); } else { const isNew = !peers.has(c.id); const p = { peer: c.id, presence: c.data.p || {}, sameTab: false }; peers.set(c.id, p); if (isNew) j.push(p); } } firePeers(j, l); }));
    return {
      emit: async (topic, data) => { const rec = { data: clean(data), peer: me, at: Date.now() }; fireTopic(topic, data, me, true); if (topic === 'st') await B.set(base + '/ev/st', rec, false); else await B.add(base + '/' + topic.replace(/[^a-z]/g, ''), rec); },
      on: (topic, fn) => { (subs[topic] = subs[topic] || []).push(fn); if (topic !== 'st') watchTopic(topic); return () => {}; },
      put: (key, data) => B.set(base + '/kv/' + key.replace(/[^a-zA-Z0-9_-]/g, ''), { data: clean(data), peer: me, at: Date.now() }, false),
      onKey: (key, fn) => { unsubs.push(B.watch(base + '/kv/' + key.replace(/[^a-zA-Z0-9_-]/g, ''), d => { if (d && d.peer !== me && d.at >= t0) fn(d.data); })); },
      presence: async p => { myP = { ...myP, ...p }; await B.set(base + '/peers/' + me, { p: myP, at: Date.now() }, false); clearInterval(hb); hb = setInterval(() => B.set(base + '/peers/' + me, { p: myP, at: Date.now() }, false).catch(() => {}), 20000); },
      onPeers: fn => { peerSubs.push(fn); setTimeout(() => firePeers([...peers.values()], []), 50); return () => {}; },
      peers: () => [...peers.values()],
      leave: async () => { clearInterval(hb); unsubs.forEach(u => { try { u(); } catch (e) {} }); try { await B.del(base + '/peers/' + me); } catch (e) {} },
      connected: () => navigator.onLine !== false
    };
  } };
}

/* ======================= styles ======================= */
const css = document.createElement('style');
css.textContent = `
.gate{position:fixed;inset:0;z-index:9999;background:linear-gradient(90deg,#FFC81E 0 50%,#FF6FB5 50% 100%);display:flex;align-items:center;justify-content:center;padding:16px;overflow:auto;font-family:Mitr,system-ui,sans-serif;color:#2b2350}
.gate .gc{background:#fff;border-radius:28px;box-shadow:0 10px 0 rgba(0,0,0,.15);padding:22px 22px 18px;width:min(440px,100%);text-align:center}
.gate img.crest{width:96px;height:104px;object-fit:contain}
.gate h1{font-size:26px;margin:4px 0 0;line-height:1.2}.gate .sub{margin:2px 0 14px;color:#6b6390;font-size:15px}
.gate .tabs{display:flex;gap:6px;background:#f3efff;border-radius:16px;padding:5px;margin-bottom:14px}
.gate .tabs button{flex:1;border:0;border-radius:12px;padding:9px 4px;font:500 15px Mitr;background:transparent;color:#2b2350;cursor:pointer}
.gate .tabs button.on{background:#2b2350;color:#fff}
.gate label{display:block;text-align:left;font-size:15px;margin:8px 2px 4px}
.gate input,.gate select,.tdash input,.tdash select,.tdash textarea{width:100%;font:500 20px Mitr;padding:10px 14px;border-radius:14px;border:3px solid #ddd6f7;background:#fff;color:#2b2350}
.gate input:focus,.tdash input:focus,.tdash textarea:focus{outline:none;border-color:#7b61ff}
.gate .pw{letter-spacing:6px;text-align:center;font-size:26px}
.gbtn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:16px;padding:12px 18px;font:500 18px Mitr;cursor:pointer;background:#22b573;color:#fff;box-shadow:0 4px 0 rgba(0,0,0,.18)}
.gbtn.full{width:100%;margin-top:14px}.gbtn.alt{background:#f3efff;color:#2b2350}.gbtn.dark{background:#2b2350}.gbtn.warn{background:#ff4d5e}.gbtn.sm{font-size:15px;padding:8px 12px;border-radius:12px}
.gbtn:disabled{opacity:.5;cursor:default}
.gbtn.google{background:#fff;color:#2b2350;border:3px solid #ddd6f7;box-shadow:none}
.gate .msg{min-height:22px;margin-top:10px;font-size:15px;color:#e0314a}
.gate .note{font-size:13px;color:#6b6390;margin-top:12px}
.gate .grades{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:6px}
.gate .grades button{border:3px solid #ddd6f7;background:#fff;border-radius:14px;padding:10px;font:600 20px Mitr;color:#2b2350;cursor:pointer}
.gate .grades button.on{background:#2b2350;color:#fff;border-color:#2b2350}
.gate .boot{font-size:18px;padding:30px 0}
#acct{position:fixed;top:10px;right:10px;z-index:900;font-family:Mitr,system-ui,sans-serif;display:flex;gap:6px;align-items:flex-start}
#acct>#instB{border:0;border-radius:99px;padding:8px 14px;font:600 15px Mitr;background:#22c55e;color:#fff;box-shadow:0 3px 0 #15803d;cursor:pointer}
body.inrun #acct>#instB,body.inbattle #acct>#instB{display:none}
#acct .menu{top:44px}
.instm{position:fixed;inset:0;z-index:10000;background:rgba(20,14,50,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:Mitr,system-ui,sans-serif;color:#2b2350}
.instc{background:#fff;border-radius:26px;padding:20px;width:min(420px,100%);text-align:center;box-shadow:0 10px 0 rgba(0,0,0,.15)}
.instc img{border-radius:18px}.instc h3{margin:6px 0 4px;font-size:22px}
.instc ol{text-align:left;margin:8px 0 12px;padding-left:22px;line-height:1.6;font-size:16px}
.instl{display:flex;gap:6px;margin-bottom:10px}.instl input{flex:1;min-width:0;font:14px Mitr;padding:8px 10px;border-radius:12px;border:2px solid #ddd6f7}
#acct>button{border:0;background:#fff;color:#2b2350;border-radius:999px;padding:6px 14px;font:500 15px Mitr;box-shadow:0 3px 0 rgba(0,0,0,.18);cursor:pointer;max-width:60vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#acct .menu{position:absolute;right:0;top:44px;background:#fff;border-radius:18px;box-shadow:0 8px 30px rgba(0,0,0,.25);padding:8px;min-width:230px;display:none}
#acct.open .menu{display:block}
#acct .menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:10px 12px;border-radius:12px;font:500 16px Mitr;color:#2b2350;cursor:pointer}
#acct .menu button:hover{background:#f3efff}
#acct .who{padding:8px 12px 10px;font-size:14px;color:#6b6390;border-bottom:2px solid #f3efff;margin-bottom:4px}
body.authed .row:has(#pn),body.authed #rName,body.authed #aName{display:none!important}
body.inrun #acct,body.inbattle #acct{display:none}
.tdash{position:fixed;inset:0;z-index:950;background:#FFF8EC;overflow:auto;font-family:Mitr,system-ui,sans-serif;color:#2b2350}
.tdash .top{position:sticky;top:0;background:#2b2350;color:#fff;display:flex;align-items:center;gap:10px;padding:10px 14px;z-index:2;flex-wrap:wrap}
.tdash .top h2{margin:0;font-size:20px;flex:1;min-width:160px}
.tdash .tabs{display:flex;gap:6px;flex-wrap:wrap}
.tdash .tabs button{border:0;border-radius:12px;padding:8px 12px;font:500 15px Mitr;background:rgba(255,255,255,.12);color:#fff;cursor:pointer}
.tdash .tabs button.on{background:#FFC81E;color:#2b2350}
.tdash .body{padding:16px;max-width:1100px;margin:0 auto}
.tdash .box{background:#fff;border-radius:20px;padding:16px;margin-bottom:16px;box-shadow:0 4px 0 rgba(0,0,0,.06)}
.tdash .box h3{margin:0 0 8px;font-size:19px}
.tdash textarea{font-size:16px;min-height:150px;font-family:Mitr,monospace}
.tdash table{width:100%;border-collapse:collapse;font-size:15px}
.tdash th,.tdash td{padding:8px 6px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}
.tdash th{background:#f3efff;position:sticky;top:0}
.tdash .tw{overflow:auto;max-height:65vh;border-radius:14px;border:2px solid #f3efff}
.tdash .bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}
.tdash .bar select{width:auto;font-size:16px;padding:6px 10px}
.tdash .muted{color:#6b6390;font-size:14px}
.tdash .ok{color:#159a5c}.tdash .bad{color:#e0314a}
.tdash code{background:#f3efff;padding:2px 6px;border-radius:6px;font-size:15px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}
.lcard{border:2px dashed #b9b0dd;border-radius:14px;padding:10px 12px;break-inside:avoid;background:#fff}
.lcard b{font-size:17px}.lcard .k{font:600 20px Mitr;letter-spacing:2px}
@media print{body>*:not(.printzone){display:none!important}.printzone{display:block!important;position:static}.printzone .noprint{display:none}}
.printzone{display:none;font-family:Mitr,system-ui,sans-serif;color:#000;padding:10px}
`;
document.head.appendChild(css);

/* ======================= PWA install ======================= */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderAcct(); const b = $('#gInstall'); if (b) b.hidden = false; });
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const inApp = /Line\/|FBAN|FBAV|Instagram|TikTok|Messenger/i.test(navigator.userAgent);
const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');
window.addEventListener('appinstalled', () => { installEvt = null; renderAcct(); const b = $('#gInstall'); if (b) b.hidden = true; });
async function doInstall() {
  if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; renderAcct(); return; }
  let m = $('#instM'); if (m) m.remove();
  m = document.createElement('div'); m.id = 'instM'; m.className = 'instm';
  const steps = inApp ? `<li>แอปนี้เปิดอยู่ในเบราว์เซอร์ของ LINE / Facebook ซึ่งติดตั้งไม่ได้</li><li>กดปุ่ม <b>⋮</b> หรือ <b>⋯</b> มุมจอ แล้วเลือก <b>"เปิดในเบราว์เซอร์" / "Open in Chrome / Safari"</b></li><li>แล้วกด "ติดตั้งแอป" อีกครั้ง</li>`
    : isIOS ? `<li>เปิดลิงก์นี้ใน <b>Safari</b></li><li>กดปุ่ม <b>แชร์</b> (สี่เหลี่ยมมีลูกศรชี้ขึ้น) ด้านล่างจอ</li><li>เลื่อนลงแล้วเลือก <b>"เพิ่มไปยังหน้าจอโฮม"</b> → กด <b>เพิ่ม</b></li>`
    : `<li>เปิดลิงก์นี้ใน <b>Chrome</b> (หรือ Edge บนคอมพิวเตอร์)</li><li>กดปุ่ม <b>⋮</b> มุมขวาบน</li><li>เลือก <b>"ติดตั้งแอป"</b> หรือ <b>"เพิ่มลงในหน้าจอหลัก"</b></li><li>ถ้าไม่มีเมนูนี้ แปลว่าเครื่องนี้ติดตั้งแอปไว้แล้ว ดูไอคอน English Fun Game ที่หน้าจอหลักได้เลย</li>`;
  m.innerHTML = `<div class="instc" role="dialog" aria-label="วิธีติดตั้งแอป"><img src="icons/icon-192.png" alt="" width="72" height="72"><h3>📲 ติดตั้งแอปลงเครื่อง</h3><ol>${steps}</ol>
    <div class="instl"><input readonly value="${APP_URL}" aria-label="ลิงก์แอป"><button class="gbtn sm" id="instCp">คัดลอกลิงก์</button></div>
    <button class="gbtn alt" id="instX">ปิด</button></div>`;
  document.body.appendChild(m);
  m.onclick = e => { if (e.target === m || e.target.id === 'instX') m.remove(); };
  $('#instCp').onclick = async () => { try { await navigator.clipboard.writeText(APP_URL); $('#instCp').textContent = 'คัดลอกแล้ว ✓'; } catch (e) { m.querySelector('input').select(); } };
}
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !MOCK) navigator.serviceWorker.register('sw.js').catch(() => {});

/* ======================= gate (sign-in) ======================= */
let ME = null, PROFILE = null, started = false, bootFn = null, boardUnsubs = [];
const CREST = () => (document.querySelector('.schoolLogo') || {}).src || 'icons/icon-192.png';
function gate(html) {
  let g = $('#gate'); if (!g) { g = document.createElement('div'); g.id = 'gate'; g.className = 'gate'; document.body.appendChild(g); }
  g.innerHTML = `<div class="gc"><img class="crest" src="${CREST()}" alt="ตราโรงเรียนไทยประสิทธิ์ศาสตร์"><h1>English Fun Game</h1><p class="sub">โรงเรียนไทยประสิทธิ์ศาสตร์</p>${html}</div>`;
  g.hidden = false; return g;
}
const hideGate = () => { const g = $('#gate'); if (g) g.remove(); };
const errText = e => {
  const c = (e && e.code) || '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'รหัสนักเรียนหรือรหัสผ่านไม่ถูกต้อง ลองอีกครั้งนะ';
  if (/too-many-requests/.test(c)) return 'ลองผิดหลายครั้งเกินไป รอสักครู่แล้วลองใหม่';
  if (/network/.test(c)) return 'ต่ออินเทอร์เน็ตไม่ได้ ตรวจสอบเน็ตแล้วลองใหม่';
  if (/popup-closed|cancelled-popup/.test(c)) return 'ปิดหน้าต่างล็อกอินไปก่อน ลองกดใหม่อีกครั้ง';
  if (/popup-blocked/.test(c)) return 'เบราว์เซอร์บล็อกหน้าต่างล็อกอิน อนุญาตป๊อปอัปแล้วลองใหม่';
  if (/unauthorized-domain/.test(c)) return 'เว็บนี้ยังไม่ได้รับอนุญาตให้ล็อกอินด้วย Google (ครูต้องเพิ่มโดเมนใน Firebase)';
  if (/permission/.test(c)) return 'ไม่มีสิทธิ์ทำรายการนี้';
  return 'เกิดข้อผิดพลาด: ' + (c || (e && e.message) || e);
};
function showLogin(tab = 'student') {
  const g = gate(`<div class="tabs"><button data-gt="student" class="${tab === 'student' ? 'on' : ''}">👦 รหัสนักเรียน</button><button data-gt="google" class="${tab === 'google' ? 'on' : ''}">🔑 บัญชี Google</button></div>
  ${tab === 'student' ? `<form id="gStu" autocomplete="on"><label for="gSid">รหัสนักเรียน</label><input id="gSid" autocomplete="username" inputmode="numeric" placeholder="เช่น 12345" required>
    <label for="gPw">รหัสผ่าน (6 ตัว)</label><input id="gPw" class="pw" type="password" autocomplete="current-password" inputmode="numeric" maxlength="20" required>
    <button class="gbtn full" type="submit">เข้าเล่นเลย ▶</button></form><p class="note">ยังไม่มีรหัส? ขอบัตรล็อกอินจากคุณครู</p>`
  : `<button class="gbtn google full" id="gGoogle" type="button"><svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>เข้าสู่ระบบด้วย Google</button>
    <p class="note">สำหรับคุณครู และนักเรียนที่มีบัญชี Google ของโรงเรียน${isIOS && standalone() ? '<br>ถ้าใช้ iPhone แล้วล็อกอินไม่ได้ ให้เปิดผ่าน Safari แทน' : ''}</p>`}
  <div class="msg" id="gMsg" role="alert"></div>
  <button class="gbtn alt sm" id="gInstall" type="button" ${standalone() ? 'hidden' : ''} style="margin-top:6px">📲 ติดตั้งแอปลงเครื่อง</button>`);
  g.querySelectorAll('[data-gt]').forEach(b => b.onclick = () => showLogin(b.dataset.gt));
  const f = $('#gStu');
  if (f) { setTimeout(() => $('#gSid').focus(), 50); f.onsubmit = async e => { e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true; $('#gMsg').textContent = '';
    try { await B.signInStudent($('#gSid').value, $('#gPw').value.trim()); } catch (er) { $('#gMsg').textContent = errText(er); btn.disabled = false; } }; }
  const gg = $('#gGoogle'); if (gg) gg.onclick = async () => { gg.disabled = true; $('#gMsg').textContent = ''; try { await B.signInGoogle(); } catch (er) { $('#gMsg').textContent = errText(er); gg.disabled = false; } };
  $('#gInstall').onclick = doInstall;
}

async function onboard(u) {
  gate('<p class="boot">กำลังตรวจสอบบัญชี…</p>');
  let t = null; try { t = await B.get('config/teachers'); } catch (e) {}
  const emails = (t && t.emails || []).map(s => s.toLowerCase());
  if (emails.includes((u.email || '').toLowerCase())) { const p = { name: u.name || u.email, role: 'teacher', email: u.email, provider: 'google', created: Date.now() }; await B.set('users/' + u.uid, p); return enter(p); }
  let gsel = 0;
  const g = gate(`<p style="margin:0 0 6px">สวัสดี <b>${esc(u.email)}</b></p>
    <label for="obName">ชื่อที่จะแสดงในเกม</label><input id="obName" maxlength="24" value="${esc(u.name || '')}">
    <label>หนูเรียนชั้นอะไร</label><div class="grades">${[1, 2, 3, 4, 5, 6].map(i => `<button type="button" data-og="${i}">${GT(i)}</button>`).join('')}</div>
    <button class="gbtn full" id="obGo" disabled>เริ่มเล่น ▶</button>
    ${!t ? `<div style="margin-top:16px;padding:12px;border-radius:16px;background:#FFF3B8;text-align:left;font-size:14px"><b>คุณครูผู้ดูแลระบบ?</b><br>ระบบยังไม่มีครูผู้ดูแล บัญชีแรกที่กดปุ่มนี้จะเป็นครูผู้ดูแล<button class="gbtn dark full sm" id="obTeach">ตั้งบัญชีนี้เป็นครูผู้ดูแลคนแรก</button></div>` : ''}
    <div class="msg" id="gMsg"></div><button class="gbtn alt sm" id="obOut" style="margin-top:6px">ใช้บัญชีอื่น</button>`);
  g.querySelectorAll('[data-og]').forEach(b => b.onclick = () => { gsel = +b.dataset.og; g.querySelectorAll('[data-og]').forEach(x => x.classList.toggle('on', x === b)); $('#obGo').disabled = false; });
  $('#obGo').onclick = async () => { const name = $('#obName').value.trim().slice(0, 24) || u.email.split('@')[0]; const p = { name, grade: gsel, role: 'student', email: u.email, provider: 'google', created: Date.now() };
    try { await B.set('users/' + u.uid, p); enter(p); } catch (e) { $('#gMsg').textContent = errText(e); } };
  const tb = $('#obTeach'); if (tb) tb.onclick = async () => { try { await B.set('config/teachers', { emails: [u.email.toLowerCase()] }, false); const p = { name: $('#obName').value.trim() || u.email, role: 'teacher', email: u.email, provider: 'google', created: Date.now() }; await B.set('users/' + u.uid, p); enter(p); } catch (e) { $('#gMsg').textContent = errText(e); } };
  $('#obOut').onclick = () => B.signOut();
}

/* ======================= signed in ======================= */
const WALLET_KEYS = ['coins', 'owned', 'skin', 'acc'];
const BOARD_RE = /^(board|runboard|arc_boss|arc_sky|arc_snake)([1-6])$/;
const lsGet = k => { try { return JSON.parse(localStorage.getItem('efg2:' + k)); } catch (e) { return null; } };
const lsSet = k => v => { try { localStorage.setItem('efg2:' + k, JSON.stringify(v)); } catch (e) {} };

function enter(p) {
  PROFILE = p; try { localStorage.setItem('efg2:profile:' + ME.uid, JSON.stringify(p)); } catch (e) {}
  hideGate(); document.body.classList.add('authed');
  const E = window.__efg;
  if (E) { E.st.player = p.name; lsSet('player')(p.name); }
  renderAcct();
  if (started) return;                       // a later refresh of the profile only updates the name chip
  // wallet: cloud wins when it exists, else upload this device's
  if (p.wallet) { for (const k of WALLET_KEYS) if (p.wallet[k] != null) lsSet(k)(p.wallet[k]); }
  else { const w = {}; for (const k of WALLET_KEYS) { const v = lsGet(k); if (v != null) w[k] = v; } if (Object.keys(w).length) B.set('users/' + ME.uid, { wallet: w }).catch(() => {}); }
  // school-wide leaderboards mirror into the local keys the game reads
  for (const kind of ['board', 'runboard', 'arc_boss', 'arc_sky', 'arc_snake']) for (let g = 1; g <= 6; g++) { const k = kind + g; boardUnsubs.push(B.watch('boards/' + k, d => { if (d && Array.isArray(d.list)) lsSet(k)(d.list); })); }
  window.__room = makeRoom();
  boardUnsubs.push(B.watch('config/features', d => { const on = !(d && d.battle === false); document.body.classList.toggle('battle-off', !on); try { localStorage.setItem('efg2:battleOn', JSON.stringify(on)); } catch (e) {} }));
  B.set('users/' + ME.uid, { lastSeen: Date.now() }).catch(() => {});
  started = true; bootFn && bootFn();
  if (p.role === 'student' && p.grade && E) setTimeout(() => { try { E.grade(p.grade); } catch (e) {} }, 0);
}

const pending = {};
window.__onStore = (k, v) => {
  if (!ME || !PROFILE) return;
  if (WALLET_KEYS.includes(k)) { clearTimeout(pending.w); pending.w = setTimeout(() => { const w = {}; for (const x of WALLET_KEYS) { const val = x === k ? v : lsGet(x); if (val != null) w[x] = val; } B.set('users/' + ME.uid, { wallet: w }).catch(() => {}); }, 700); return; }
  const m = BOARD_RE.exec(k); if (!m || !Array.isArray(v)) return;
  const prev = new Set((lsGet(k) || []).map(r => r.id)), fresh = v.filter(r => !prev.has(r.id)).map(r => ({ ...r, uid: ME.uid, sid: PROFILE.sid || '' }));
  if (!fresh.length) return;
  const byScore = m[1] !== 'board';
  const cmp = byScore ? (x, y) => y.score - x.score : (x, y) => y.right / y.total - x.right / x.total || y.right - x.right || x.id - y.id;
  B.tx('boards/' + k, cur => { const list = (cur && cur.list || []).filter(r => !fresh.some(f => f.id === r.id)).concat(fresh); list.sort(cmp); return { list: list.slice(0, 10) }; }).catch(() => {});
};
window.__onResult = r => {
  if (!ME || !PROFILE) return;
  B.add('scores', { uid: ME.uid, name: PROFILE.name, sid: PROFILE.sid || '', grade: r.g, homeGrade: PROFILE.grade || 0, room: PROFILE.room || '', mode: r.mode,
    score: r.score ?? null, right: r.right ?? null, total: r.total ?? null, wrong: r.wrong ?? null, at: Date.now() }).catch(() => {});
};

function renderAcct() {
  if (!PROFILE) return;
  let a = $('#acct'); if (!a) { a = document.createElement('div'); a.id = 'acct'; document.body.appendChild(a); document.addEventListener('click', e => { if (!a.contains(e.target)) a.classList.remove('open'); }); }
  const teacher = PROFILE.role === 'teacher';
  a.innerHTML = `${standalone() ? '' : '<button id="instB" type="button">📲 ติดตั้งแอป</button>'}<button id="acB" aria-haspopup="true">${teacher ? '👩‍🏫' : '👤'} ${esc(PROFILE.name)}${PROFILE.grade ? ' · ' + GT(PROFILE.grade) : ''}</button>
  <div class="menu" role="menu"><div class="who">${teacher ? 'ครู' : 'นักเรียน'}${PROFILE.sid ? ' · รหัส ' + esc(PROFILE.sid) : ''}${PROFILE.email && !PROFILE.sid ? '<br>' + esc(PROFILE.email) : ''}</div>
    ${PROFILE.grade ? `<button data-ac="mygrade">📚 ไปที่ชั้น ${GT(PROFILE.grade)}</button>` : ''}
    ${teacher ? '<button data-ac="teacher">🧑‍🏫 หน้าครู (นักเรียน · คะแนน)</button>' : ''}
    ${standalone() ? '' : '<button data-ac="install">📲 ติดตั้งแอปลงเครื่อง</button>'}
    <button data-ac="out">🚪 ออกจากระบบ</button></div>`;
  $('#acB').onclick = () => a.classList.toggle('open'); if ($('#instB')) $('#instB').onclick = doInstall;
  a.querySelectorAll('[data-ac]').forEach(b => b.onclick = () => { a.classList.remove('open'); const x = b.dataset.ac;
    if (x === 'out') { if (confirm('ออกจากระบบใช่ไหม?')) B.signOut(); }
    if (x === 'install') doInstall();
    if (x === 'teacher') openTeacher();
    if (x === 'mygrade') window.__efg && window.__efg.grade(PROFILE.grade); });
}

/* ======================= teacher dashboard ======================= */
let TD = { tab: 'students', grade: 0, students: null, secrets: {} };
async function loadStudents() {
  const list = await B.where('users', 'role', 'student');
  let sec = []; try { sec = await B.all('secrets'); } catch (e) {}
  TD.secrets = Object.fromEntries(sec.map(s => [s.id, s]));
  TD.students = list.sort((a, b) => (a.grade || 0) - (b.grade || 0) || String(a.room || '').localeCompare(String(b.room || '')) || String(a.sid || a.name).localeCompare(String(b.sid || b.name), 'th', { numeric: true }));
  return TD.students;
}
function openTeacher(tab) {
  if (tab) TD.tab = tab;
  let d = $('#tdash'); if (!d) { d = document.createElement('div'); d.id = 'tdash'; d.className = 'tdash'; document.body.appendChild(d); }
  d.innerHTML = `<div class="top"><h2>🧑‍🏫 หน้าครู · English Fun Game</h2><div class="tabs">
    <button data-tt="students" class="${TD.tab === 'students' ? 'on' : ''}">👦 นักเรียน</button><button data-tt="scores" class="${TD.tab === 'scores' ? 'on' : ''}">📊 คะแนน</button><button data-tt="settings" class="${TD.tab === 'settings' ? 'on' : ''}">⚙️ ตั้งค่า</button></div>
    <button class="gbtn sm alt" id="tdClose">✕ กลับไปเกม</button></div><div class="body" id="tdBody"><p>กำลังโหลด…</p></div>`;
  d.querySelectorAll('[data-tt]').forEach(b => b.onclick = () => openTeacher(b.dataset.tt));
  $('#tdClose').onclick = () => d.remove();
  ({ students: tStudents, scores: tScores, settings: tSettings })[TD.tab]().catch(e => { $('#tdBody').innerHTML = `<div class="box bad">${esc(errText(e))}</div>`; });
}
const gradeSel = (id, v, all = true) => `<select id="${id}">${all ? `<option value="0"${!v ? ' selected' : ''}>ทุกชั้น</option>` : ''}${[1, 2, 3, 4, 5, 6].map(i => `<option value="${i}"${+v === i ? ' selected' : ''}>${GT(i)}</option>`).join('')}</select>`;
function download(name, rows) {
  const csv = '\ufeff' + rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function parseLines(text) {
  return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/\t|,|;/).map(x => x.trim()))
    .filter(c => c[0] && !/รหัส|id/i.test(c[0]))
    .map(c => { const sid = normSid(c[0]); let grade = parseInt(thaiDigits(c[2] || '').replace(/[^0-9]/g, '')) || TD.grade || 0; return { sid, name: (c[1] || '').slice(0, 40), grade: Math.min(6, Math.max(0, grade)), room: (c[3] || '').slice(0, 10), pw: thaiDigits(c[4] || '').trim() }; });
}
async function tStudents() {
  const all = TD.students || await loadStudents();
  const list = TD.grade ? all.filter(s => s.grade === TD.grade) : all;
  const body = $('#tdBody'); if (!body) return;
  body.innerHTML = `<div class="box"><h3>➕ เพิ่มนักเรียน</h3>
    <p class="muted" style="margin:0 0 8px">วางรายชื่อจาก Excel ได้เลย บรรทัดละ 1 คน: <code>รหัสนักเรียน · ชื่อ-นามสกุล · ชั้น (1–6) · ห้อง · รหัสผ่าน (ไม่บังคับ)</code> คั่นด้วย Tab หรือจุลภาค ถ้าไม่ระบุรหัสผ่าน ระบบจะออกรหัส 6 หลักให้อัตโนมัติ</p>
    <textarea id="tdImp" placeholder="12345	ด.ช. สมชาย ใจดี	3	1&#10;12346	ด.ญ. สมหญิง รักเรียน	3	1"></textarea>
    <div class="bar"><label class="muted" for="tdPw">รหัสผ่านเดียวกันทุกคนในรายการนี้ (ไม่ใส่ = สุ่มให้แต่ละคน):</label><input id="tdPw" inputmode="numeric" autocomplete="off" maxlength="20" placeholder="อย่างน้อย 6 ตัว" style="max-width:220px;font-size:16px"></div>
    <div class="bar"><label class="muted" for="tdFile">หรือเลือกไฟล์ CSV:</label><input type="file" id="tdFile" accept=".csv,.txt" style="width:auto;font-size:14px;padding:4px"><button class="gbtn" id="tdCreate">สร้างบัญชี</button><span id="tdProg" class="muted"></span></div></div>
  <div class="box"><h3>👦 รายชื่อนักเรียน (${list.length} คน)</h3>
    <div class="bar">${gradeSel('tdG', TD.grade)}<button class="gbtn sm dark" id="tdPrint">🖨️ พิมพ์บัตรล็อกอิน</button><button class="gbtn sm alt" id="tdCsv">⬇️ ดาวน์โหลด CSV</button><button class="gbtn sm alt" id="tdReload">🔄 รีเฟรช</button>
    <label class="muted"><input type="checkbox" id="tdShow" style="width:auto"> แสดงรหัสผ่าน</label></div>
    <div class="tw"><table><thead><tr><th>รหัส</th><th>ชื่อ</th><th>ชั้น/ห้อง</th><th>รหัสผ่าน</th><th>ใช้งานล่าสุด</th><th></th></tr></thead><tbody>
    ${list.map(s => { const sec = TD.secrets[s.id]; return `<tr data-u="${esc(s.id)}"><td>${esc(s.sid || '—')}</td><td>${esc(s.name)}</td><td>${s.grade ? GT(s.grade) : '—'}${s.room ? '/' + esc(s.room) : ''}</td>
      <td>${s.provider === 'google' ? '<span class="muted">Google</span>' : sec ? `<span class="pwc" data-pw="${esc(sec.pw)}">••••••</span>` : '<span class="muted">—</span>'}</td>
      <td class="muted">${s.lastSeen ? new Date(s.lastSeen).toLocaleDateString('th-TH') : 'ยังไม่เคย'}</td>
      <td style="white-space:nowrap">${sec ? '<button class="gbtn sm alt" data-act="reset">ออกรหัสใหม่</button>' : ''} <button class="gbtn sm warn" data-act="del" aria-label="ลบ ${esc(s.name)}">ลบ</button></td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">ยังไม่มีนักเรียน</td></tr>'}
    </tbody></table></div></div>`;
  $('#tdG').onchange = e => { TD.grade = +e.target.value; tStudents(); };
  $('#tdReload').onclick = async () => { TD.students = null; await loadStudents(); tStudents(); };
  $('#tdShow').onchange = e => body.querySelectorAll('.pwc').forEach(x => x.textContent = e.target.checked ? x.dataset.pw : '••••••');
  $('#tdFile').onchange = async e => { const f = e.target.files[0]; if (f) $('#tdImp').value = await f.text(); };
  $('#tdCsv').onclick = () => download(`นักเรียน${TD.grade ? '_ป' + TD.grade : ''}.csv`, [['รหัสนักเรียน', 'ชื่อ', 'ชั้น', 'ห้อง', 'รหัสผ่าน'], ...list.map(s => [s.sid, s.name, s.grade, s.room, (TD.secrets[s.id] || {}).pw || (s.provider === 'google' ? 'Google' : '')])]);
  $('#tdPrint').onclick = () => printCards(list);
  $('#tdCreate').onclick = () => { const all = thaiDigits($('#tdPw').value).trim(); createStudents(parseLines($('#tdImp').value).map(r => ({ ...r, pw: r.pw || all }))); };
  body.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
    const uid = b.closest('tr').dataset.u, s = TD.students.find(x => x.id === uid), sec = TD.secrets[uid];
    if (b.dataset.act === 'reset') {
      if (!confirm(`ออกรหัสผ่านใหม่ให้ ${s.name}?`)) return; b.disabled = true;
      try { const pw = newPin(); await B.changeStudentPw(s.sid, sec.pw, pw); await B.set('secrets/' + uid, { pw }); TD.secrets[uid].pw = pw; alert(`รหัสผ่านใหม่ของ ${s.name}: ${pw}`); tStudents(); } catch (e) { alert(errText(e)); b.disabled = false; }
    } else {
      if (!confirm(`ลบ ${s.name} ออกจากรายชื่อ? (คะแนนเดิมยังอยู่ และรหัสนักเรียนนี้จะเข้าเล่นไม่ได้อีก)`)) return;
      try { await B.del('users/' + uid); if (sec) await B.del('secrets/' + uid); if (s.sid) await B.del('sids/' + s.sid); TD.students = TD.students.filter(x => x.id !== uid); tStudents(); } catch (e) { alert(errText(e)); }
    }
  });
}
async function createStudents(rows) {
  const prog = $('#tdProg'), btn = $('#tdCreate');
  if (!rows.length) { prog.textContent = 'ยังไม่มีรายชื่อ'; return; }
  const bad = rows.filter(r => !r.sid || !r.name || !r.grade);
  if (bad.length) { prog.innerHTML = `<span class="bad">มี ${bad.length} บรรทัดที่ข้อมูลไม่ครบ (ต้องมีรหัส ชื่อ และชั้น 1–6)</span>`; return; }
  const shortPw = rows.filter(r => r.pw && r.pw.length < 6);
  if (shortPw.length) { prog.innerHTML = `<span class="bad">รหัสผ่านต้องยาวอย่างน้อย 6 ตัว (มี ${shortPw.length} คนที่สั้นเกินไป)</span>`; return; }
  btn.disabled = true; let ok = 0, skip = 0, fail = 0; const made = [];
  for (const [i, r] of rows.entries()) {
    prog.textContent = `กำลังสร้าง ${i + 1}/${rows.length}…`;
    try {
      if (await B.get('sids/' + r.sid)) { skip++; continue; }
      const pw = r.pw || newPin(), uid = await B.createStudent(r.sid, pw);
      await B.set('users/' + uid, { name: r.name, grade: r.grade, room: r.room, sid: r.sid, role: 'student', provider: 'password', created: Date.now() });
      await B.set('secrets/' + uid, { sid: r.sid, pw }); await B.set('sids/' + r.sid, { uid });
      ok++; made.push({ ...r, id: uid, pw });
    } catch (e) {
      if (/email-already-in-use/.test(e.code || '')) skip++;
      else { fail++; if (/too-many-requests|quota/.test(e.code || '')) { prog.innerHTML = `<span class="bad">Firebase จำกัดจำนวนการสร้างบัญชีต่อชั่วโมง สร้างได้ ${ok} คน รอสักครู่แล้วกดสร้างอีกครั้ง (คนที่สร้างแล้วจะถูกข้าม)</span>`; break; } }
    }
  }
  btn.disabled = false; TD.students = null; await loadStudents(); await tStudents();
  $('#tdProg').innerHTML = `<span class="ok">สร้างใหม่ ${ok} คน</span>${skip ? ` · มีอยู่แล้ว ${skip}` : ''}${fail ? ` · <span class="bad">ไม่สำเร็จ ${fail}</span>` : ''}${made.length ? ' · <button class="gbtn sm dark" id="tdPrintNew">🖨️ พิมพ์บัตรของคนที่เพิ่งสร้าง</button>' : ''}`;
  const pn = $('#tdPrintNew'); if (pn) pn.onclick = () => printCards(made.map(m => ({ ...m, provider: 'password' })), true);
}
function printCards(list, fresh) {
  const rows = list.filter(s => s.provider !== 'google').map(s => ({ ...s, pw: fresh ? s.pw : (TD.secrets[s.id] || {}).pw }));
  let z = $('.printzone'); if (!z) { z = document.createElement('div'); z.className = 'printzone'; document.body.appendChild(z); }
  z.innerHTML = `<div class="cards">${rows.map(s => `<div class="lcard"><div style="display:flex;gap:8px;align-items:center"><img src="${CREST()}" alt="" style="width:34px;height:36px;object-fit:contain"><div><b>English Fun Game</b><div style="font-size:11px">โรงเรียนไทยประสิทธิ์ศาสตร์</div></div></div>
    <div style="margin-top:6px">${esc(s.name)} · ${GT(s.grade)}${s.room ? '/' + esc(s.room) : ''}</div>
    <div>รหัสนักเรียน: <span class="k">${esc(s.sid)}</span></div><div>รหัสผ่าน: <span class="k">${esc(s.pw || '—')}</span></div>
    <div style="font-size:11px;margin-top:4px;word-break:break-all">${esc(APP_URL)}</div></div>`).join('')}</div>`;
  setTimeout(() => window.print(), 100);
}
const MODES = [['practice', 'ฝึกเดี่ยว', 'pct'], ['spell', 'Spelling', 'pct'], ['story', 'เรื่องสั้น', 'pct'], ['speak', 'พูด', 'pct'], ['run', 'Runner', 'score'], ['boss', 'Boss', 'score'], ['sky', 'Sky', 'score'], ['snake', 'Snake', 'score']];
async function tScores() {
  if (!TD.grade) TD.grade = 1;
  const body = $('#tdBody'); body.innerHTML = '<p>กำลังโหลดคะแนน…</p>';
  const [studs, sc] = await Promise.all([TD.students || loadStudents(), B.where('scores', 'grade', TD.grade)]);
  const per = new Map();
  for (const s of studs.filter(s => s.grade === TD.grade)) per.set(s.id, { s, plays: 0, last: 0, best: {}, right: 0, total: 0 });
  for (const r of sc) {
    if (!per.has(r.uid)) per.set(r.uid, { s: { id: r.uid, name: r.name, sid: r.sid, grade: r.homeGrade }, plays: 0, last: 0, best: {}, right: 0, total: 0 });
    const p = per.get(r.uid); p.plays++; p.last = Math.max(p.last, r.at || 0);
    if (r.total) { p.right += r.right || 0; p.total += r.total; }
    const val = r.total ? Math.round(100 * r.right / r.total) : r.score; if (val != null && (p.best[r.mode] == null || val > p.best[r.mode])) p.best[r.mode] = val;
  }
  const rows = [...per.values()].sort((a, b) => String(a.s.sid || a.s.name).localeCompare(String(b.s.sid || b.s.name), 'th', { numeric: true }));
  const fmt = (m, v) => v == null ? '<span class="muted">–</span>' : m[2] === 'pct' ? v + '%' : v.toLocaleString();
  body.innerHTML = `<div class="box"><h3>📊 คะแนนนักเรียน ${GT(TD.grade)}</h3>
    <div class="bar">${gradeSel('tdG2', TD.grade, false)}<button class="gbtn sm alt" id="tdCsv2">⬇️ ดาวน์โหลด CSV</button><span class="muted">ใช้ข้อมูลการเล่นทั้งหมด ${sc.length} ครั้ง · ฝึกเดี่ยว/สะกด/เรื่องสั้น/พูด = % ถูกสูงสุด · เกม 3D = คะแนนสูงสุด</span></div>
    <div class="tw"><table><thead><tr><th>รหัส</th><th>ชื่อ</th><th>เล่น (ครั้ง)</th><th>ตอบถูกรวม</th>${MODES.map(m => `<th>${m[1]}</th>`).join('')}<th>เล่นล่าสุด</th></tr></thead><tbody>
    ${rows.map(p => `<tr><td>${esc(p.s.sid || '—')}</td><td>${esc(p.s.name)}</td><td>${p.plays}</td><td>${p.total ? Math.round(100 * p.right / p.total) + '%' : '–'}</td>${MODES.map(m => `<td>${fmt(m, p.best[m[0]])}</td>`).join('')}<td class="muted">${p.last ? new Date(p.last).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : 'ยังไม่เคยเล่น'}</td></tr>`).join('') || `<tr><td colspan="${MODES.length + 5}" class="muted">ยังไม่มีข้อมูล</td></tr>`}
    </tbody></table></div></div>`;
  $('#tdG2').onchange = e => { TD.grade = +e.target.value; tScores(); };
  $('#tdCsv2').onclick = () => download(`คะแนน_ป${TD.grade}.csv`, [['รหัส', 'ชื่อ', 'เล่น(ครั้ง)', 'ตอบถูกรวม%', ...MODES.map(m => m[1]), 'เล่นล่าสุด'], ...rows.map(p => [p.s.sid, p.s.name, p.plays, p.total ? Math.round(100 * p.right / p.total) : '', ...MODES.map(m => p.best[m[0]] ?? ''), p.last ? new Date(p.last).toLocaleString('th-TH') : ''])]);
}
async function tSettings() {
  const t = await B.get('config/teachers') || { emails: [] };
  const body = $('#tdBody');
  const feat0 = await B.get('config/features').catch(() => null) || {}, feat = { ...feat0, battle: feat0.battle !== false };
  body.innerHTML = `<div class="box"><h3>⚡ Quick Answer · แข่งกีฬาสี</h3><p class="muted" style="margin:0 0 8px">ตอนนี้${feat.battle ? '<b class="ok">เปิดอยู่</b> (ทุกเครื่องเห็นปุ่มแข่ง)' : '<b>ซ่อนอยู่</b> (นักเรียนไม่เห็น)'} เปิดเฉพาะวันที่จะใช้แข่งขัน</p>
    <button class="gbtn sm ${feat.battle ? 'warn' : ''}" id="tdBattle">${feat.battle ? 'ซ่อนโหมดกีฬาสี' : 'เปิดโหมดกีฬาสี'}</button></div>
    <div class="box"><h3>👩‍🏫 บัญชีครู (Google)</h3><p class="muted" style="margin:0 0 8px">อีเมล Google ในรายการนี้เข้าหน้าครูได้ (ครูคนใหม่ต้องออกจากระบบแล้วเข้าใหม่หนึ่งครั้ง)</p>
    <ul>${t.emails.map(e => `<li style="margin:4px 0">${esc(e)} ${e === (ME.email || '').toLowerCase() ? '<span class="muted">(คุณ)</span>' : `<button class="gbtn sm warn" data-rm="${esc(e)}">ลบ</button>`}</li>`).join('')}</ul>
    <div class="bar"><input id="tdEm" type="email" placeholder="อีเมล Google ของครู" style="max-width:360px;font-size:16px"><button class="gbtn sm" id="tdAddEm">เพิ่มครู</button></div></div>
    <div class="box"><h3>🔗 ลิงก์แอปสำหรับนักเรียน</h3><p><code id="tdUrl">${esc(APP_URL)}</code> <button class="gbtn sm alt" id="tdCopy">คัดลอก</button></p>
    <p class="muted">นักเรียนเปิดลิงก์นี้ แล้วกด "ติดตั้งแอป" (Android / คอมพิวเตอร์) หรือ "แชร์ → เพิ่มไปยังหน้าจอโฮม" (iPhone)</p></div>`;
  $('#tdBattle').onclick = async () => { await B.set('config/features', { battle: !feat.battle }); tSettings(); };
  body.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { await B.set('config/teachers', { emails: t.emails.filter(e => e !== b.dataset.rm) }, false); tSettings(); });
  $('#tdAddEm').onclick = async () => { const e = $('#tdEm').value.trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(e)) return alert('ใส่อีเมลให้ถูกต้อง'); if (!t.emails.includes(e)) await B.set('config/teachers', { emails: [...t.emails, e] }, false); tSettings(); };
  $('#tdCopy').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(APP_URL); $('#tdCopy').textContent = 'คัดลอกแล้ว ✓'; };
}

/* ======================= start ======================= */
window.__beforeBoot = go => {
  bootFn = go;
  if (!B) { go(); return; }            // no Firebase config: plain offline game
  gate('<p class="boot">กำลังโหลด… ⏳</p>');
  B.onAuth(async u => {
    if (!u) { ME = null; PROFILE = null; window.__room = null; document.body.classList.remove('authed'); const a = $('#acct'); if (a) a.remove(); const td = $('#tdash'); if (td) td.remove(); if (started) { location.reload(); return; } showLogin(); return; }
    ME = u;
    let cached = null; try { cached = JSON.parse(localStorage.getItem('efg2:profile:' + u.uid)); } catch (e) {}
    if (cached) enter(cached);
    let p = null;
    try { p = await B.get('users/' + u.uid); } catch (e) { if (cached) return; gate(`<p class="msg">${esc(errText(e))}</p><button class="gbtn full" onclick="location.reload()">ลองใหม่</button>`); return; }
    if (p) { if (!cached || JSON.stringify(cached) !== JSON.stringify(p)) enter(p); return; }
    if (u.provider === 'google') return onboard(u);
    gate(`<p class="msg">บัญชีนี้ถูกลบออกจากรายชื่อแล้ว ติดต่อคุณครู</p><button class="gbtn full" id="gOut">ตกลง</button>`); $('#gOut').onclick = () => B.signOut();
  });
};
})();
