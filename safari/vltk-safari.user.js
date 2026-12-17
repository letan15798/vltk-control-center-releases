// ==UserScript==
// @name         VLTK Safari
// @namespace    vn.vltk.mobile.safari
// @version      0.3.1
// @description  Chan doan frame + thu 1 lenh doc vo hai (danh sach boss nho). Chua chay Auto.
// @match        https://vltkh5.zalogames.me/*
// @match        https://vltkh5.zagoo.vn/*
// @match        https://*.vltkh5.zagoo.vn/*
// @match        https://vltk-h5.z-cdn.me/*
// @run-at       document-end
// @inject-into  page
// @grant        none
// @updateURL    https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/vltk-safari.meta.js
// @downloadURL  https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/vltk-safari.user.js
// ==/UserScript==

(() => {
  'use strict';
  const VERSION = '0.3.1';
  const STABLE_USER = 'https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/vltk-safari.user.js';
  const STABLE_META = 'https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/vltk-safari.meta.js';
  const HEALTH = 'https://vltk-commercial.vltk-commercial-backend.workers.dev/health';
  const okHost = h => h === 'vltkh5.zalogames.me' || h === 'vltkh5.zagoo.vn' ||
    h.endsWith('.vltkh5.zagoo.vn') || h === 'vltk-h5.z-cdn.me';
  const allowed = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && (!u.port || u.port === '443') && okHost(u.hostname);
    } catch { return false; }
  };
  if (!allowed(location.href) || window.__vltkSafariProbeV3 || window.__vltkSafariProbeV31) return;
  window.__vltkSafariProbeV31 = window.__vltkSafariProbeV3 = true;
  const isTop = window === window.top;
  const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
  const frameId = hex(8);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const flags = w => {
    try { return { action: !!w.Action, socket: !!w.net?.socket, connected: w.net?.socket?.connected === true }; }
    catch { return { action: false, socket: false, connected: false }; }
  };
  // Inline <script> always runs in the page world: global visible => page world; only DOM attr => isolated; neither => inline blocked.
  const detectWorld = () => {
    const key = '__vltkSafariWorld' + frameId, attr = 'data-vltk-world-' + frameId;
    try {
      const s = document.createElement('script');
      s.textContent = 'window["' + key + '"]=1;document.documentElement.setAttribute("' + attr + '","1");';
      (document.head || document.documentElement).append(s); s.remove();
    } catch { /* ignore */ }
    const sawAttr = document.documentElement.getAttribute(attr) === '1';
    document.documentElement.removeAttribute(attr);
    const sawGlobal = window[key] === 1;
    try { delete window[key]; } catch { /* ignore */ }
    return sawGlobal ? 'page' : sawAttr ? 'isolated' : 'blocked';
  };
  const world = detectWorld();
  const WORLDS = ['page', 'isolated', 'blocked'];
  const snapshot = () => ({ type: 'vltk-safari-probe-v3', id: frameId, main: isTop, world, ...flags(window) });

  // ---- Test run inside the frame that owns the game runtime (user-triggered only). ----
  const missionsFingerprint = () => {
    try {
      const items = window.LittleBoss?.getMissions?.()?.items;
      if (!Array.isArray(items)) return null;
      return { count: items.length, fp: JSON.stringify(items.slice(0, 40).map(i => [i?.id, i?.enterCount, i?.restTime?.time ?? null])) };
    } catch { return null; }
  };
  const runTest = async () => {
    const r = { eval: 'blocked', blob: 'blocked', fetch: 'blocked', game: 'unavailable', connectedAfter: false, missions: -1, changed: false };
    try { r.eval = new Function('return 7')() === 7 ? 'ok' : 'blocked'; } catch { r.eval = 'blocked'; }
    let cspFetch = false;
    const onCsp = e => { if (String(e.blockedURI || '').startsWith('https://vltk-commercial.')) cspFetch = true; };
    document.addEventListener('securitypolicyviolation', onCsp);
    // Blob script: how a protected engine would be loaded after decryption.
    try {
      const key = '__vltkBlob' + hex(4);
      const url = URL.createObjectURL(new Blob(['window["' + key + '"]=1;'], { type: 'text/javascript' }));
      const s = document.createElement('script'); s.src = url;
      const done = new Promise(res => { s.onload = () => res('load'); s.onerror = () => res('error'); setTimeout(() => res('timeout'), 2000); });
      (document.head || document.documentElement).append(s);
      const how = await done; s.remove(); URL.revokeObjectURL(url);
      r.blob = window[key] === 1 ? 'ok' : how === 'timeout' ? 'timeout' : 'blocked';
      try { delete window[key]; } catch { /* ignore */ }
    } catch { r.blob = 'blocked'; }
    // One no-cors GET to the existing /health route: proves the page may reach our backend (CSP connect-src). No data sent.
    try { await fetch(HEALTH, { mode: 'no-cors', cache: 'no-store', credentials: 'omit' }); r.fetch = 'ok'; }
    catch { await sleep(200); r.fetch = cspFetch ? 'csp' : 'blocked'; } // violation event fires after the rejection
    document.removeEventListener('securitypolicyviolation', onCsp);
    // Harmless read-type game request: refresh little-boss mission list (the desktop engine issues the same call periodically).
    const lb = window.LittleBoss;
    if (typeof lb?.requestServerMissions === 'function' && window.net?.socket?.connected === true) {
      const before = missionsFingerprint();
      const beforeObj = (() => { try { return lb.getMissions?.(); } catch { return null; } })();
      try { lb.requestServerMissions(); r.game = 'sent'; } catch { r.game = 'error'; }
      if (r.game === 'sent') {
        await sleep(3000);
        const after = missionsFingerprint();
        const afterObj = (() => { try { return lb.getMissions?.(); } catch { return null; } })();
        r.missions = after ? after.count : -1;
        r.changed = !!after && (!before || after.fp !== before.fp || afterObj !== beforeObj);
      }
    } else if (lb && typeof lb.requestServerMissions === 'function') r.game = 'offline';
    r.connectedAfter = window.net?.socket?.connected === true;
    return r;
  };
  const RESULT_ENUMS = { eval: ['ok', 'blocked'], blob: ['ok', 'blocked', 'timeout'], fetch: ['ok', 'csp', 'blocked'], game: ['unavailable', 'offline', 'sent', 'error'] };
  const validResult = r => r && Object.entries(RESULT_ENUMS).every(([k, v]) => v.includes(r[k])) &&
    typeof r.connectedAfter === 'boolean' && typeof r.changed === 'boolean' && Number.isInteger(r.missions) && r.missions >= -1 && r.missions < 1000;

  // ---- Update channel (top frame only; GitHub raw, never our backend; cached 6h, manual button forces) ----
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  let latest = null, updateState = null;
  const checkUpdate = async force => {
    const KEY = 'vltkSafariUpdateV1';
    try { const c = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!force && c && /^\d+\.\d+\.\d+$/.test(c.v) && Date.now() - c.at < 6 * 3600e3) { latest = c.v; return; } } catch { /* ignore */ }
    updateState = force ? 'checking' : null; render();
    try {
      const text = (await (await fetch(STABLE_META, { cache: 'no-store', credentials: 'omit' })).text()).slice(0, 4000);
      const v = /@version\s+(\d+\.\d+\.\d+)/.exec(text)?.[1];
      if (!v) throw Error('no version');
      latest = v; updateState = force ? 'checked' : null;
      try { localStorage.setItem(KEY, JSON.stringify({ v, at: Date.now() })); } catch { /* ignore */ }
    } catch { updateState = force ? 'failed' : null; }
    render();
  };
  const updateText = () => latest && newer(latest, VERSION) ? ['CÓ BẢN MỚI v' + latest + ' → bấm "Cập nhật"'] :
    updateState === 'checking' ? ['Đang kiểm tra bản mới…'] : updateState === 'checked' ? ['Đang dùng bản mới nhất'] :
    updateState === 'failed' ? ['Không kiểm tra được bản mới (mạng/CSP)'] : [];

  // ---- Top frame HUD ----
  let timer, remaining = 0, summary, testBtn, updBtn, testState = null, testNonce = null, lastTest = 0;
  const records = new Map();
  const accept = (data, host) => {
    if (!data || data.type !== 'vltk-safari-probe-v3' || !/^[a-f0-9]{16}$/.test(data.id) || !WORLDS.includes(data.world) ||
        !['main', 'action', 'socket', 'connected'].every(k => typeof data[k] === 'boolean')) return;
    if (!records.has(data.id) && records.size >= 32) return;
    records.set(data.id, { host, main: data.main, world: data.world, action: data.action, socket: data.socket, connected: data.connected, at: Date.now() });
    render();
  };
  const scanIframes = () => {
    const out = [];
    for (const el of Array.from(document.querySelectorAll('iframe')).slice(0, 12)) {
      const src = el.getAttribute('src');
      let host;
      if (el.hasAttribute('srcdoc')) host = '(srcdoc)';
      else if (!src || src === 'about:blank') host = '(about:blank)';
      else {
        try {
          const u = new URL(src, location.href);
          host = u.protocol === 'https:' || u.protocol === 'http:' ? u.hostname.slice(0, 64) : '(' + u.protocol.replace(':', '') + ')';
        } catch { host = '(không đọc được)'; }
      }
      let same = false, direct = null;
      try { if (el.contentWindow?.document) { same = true; direct = flags(el.contentWindow); } } catch { /* cross-origin */ }
      const box = el.getBoundingClientRect();
      out.push({ host, same, direct, visible: box.width * box.height > 100000 });
    }
    return out;
  };
  const yes = v => v ? 'ĐÃ THẤY' : 'chưa thấy';
  const worldText = w => w === 'page' ? 'page' : w === 'isolated' ? 'isolated' : 'không rõ (inline bị chặn)';
  const testText = () => {
    if (!testState) return [];
    if (testState === 'running') return ['Thử lệnh: đang chạy (~5s)…'];
    if (testState === 'noframe') return ['Thử lệnh: không frame nào trả lời (chưa vào game?)'];
    const r = testState, ok = v => v === 'ok' ? '✓' : v === 'csp' ? '✗ CSP' : v === 'timeout' ? '✗ hết giờ' : '✗';
    const game = r.game === 'sent' ? 'đã gửi' + (r.changed ? ' · DỮ LIỆU ĐÃ CẬP NHẬT' : ' · dữ liệu không đổi (chưa kết luận)') +
      ' · boss: ' + (r.missions >= 0 ? r.missions : '?') : r.game === 'offline' ? 'mất kết nối, không gửi' : r.game === 'error' ? 'LỖI khi gọi' : 'không có hàm';
    return ['Thử lệnh:', ' eval ' + ok(r.eval) + ' · blob ' + ok(r.blob) + ' · gọi backend ' + ok(r.fetch),
      ' Lệnh game: ' + game, ' Sau lệnh: ' + (r.connectedAfter ? 'vẫn kết nối ✓' : 'MẤT KẾT NỐI ✗')];
  };
  const render = () => {
    if (!summary) return;
    const active = [...records.values()].filter(r => Date.now() - r.at < 15000);
    const iframes = scanIframes();
    const children = active.filter(r => !r.main);
    const any = k => active.some(r => r[k]) || iframes.some(f => f.direct?.[k]);
    const lines = [
      'v' + VERSION + ' · world top: ' + worldText(world),
      'Frame phản hồi: ' + active.length + ' (iframe: ' + children.length + ')',
      'Runtime: ' + yes(any('action')) + ' · Socket: ' + yes(any('socket')) + ' · Kết nối: ' + yes(any('connected')),
      'Iframe trong trang: ' + iframes.length + (window.frames.length !== iframes.length ? ' (frames: ' + window.frames.length + ')' : '')
    ];
    iframes.forEach((f, i) => lines.push(' ' + (i + 1) + '. ' + f.host + (f.visible ? ' [lớn]' : '') + ' · ' +
      (f.same ? 'cùng nguồn · runtime ' + (f.direct?.action ? '✓' : '✗') : 'khác nguồn')));
    // Responses are keyed by the real origin of the replying frame (src may redirect to another subdomain).
    const byHost = new Map();
    children.forEach(r => byHost.set(r.host, (byHost.get(r.host) || false) || r.action));
    byHost.forEach((rt, h) => lines.push(' ↳ script chạy ở ' + h + ' · runtime ' + (rt ? '✓' : '✗')));
    const hints = new Set();
    const crossNoScript = iframes.filter(f => !f.same).length > 0 && children.length === 0;
    if (crossNoScript) iframes.filter(f => !f.same).forEach(f => hints.add(okHost(f.host) ?
      'Iframe ' + f.host + ' chưa chạy script: Cài đặt > Safari > Tiện ích > Userscripts > Các trang web khác: Cho phép.' :
      'Host ' + f.host + ' ngoài danh sách @match: gửi ảnh này cho dev.'));
    children.filter(r => r.world !== 'page').forEach(r => hints.add('Iframe ' + r.host + ' world=' + r.world + ': cần xem lại cách tiêm.'));
    if (world !== 'page') hints.add('Script top không ở page world.');
    if (hints.size) lines.push('Gợi ý:', ...[...hints].slice(0, 4).map(h => '- ' + h));
    lines.push(...testText(), ...updateText());
    if (updBtn) updBtn.textContent = latest && newer(latest, VERSION) ? 'Cập nhật v' + latest : 'Cập nhật';
    lines.push('Chỉ kiểm tra · chưa chạy Auto');
    summary.textContent = lines.join('\n');
  };
  const send = () => {
    const data = snapshot();
    if (isTop) accept(data, location.hostname);
    else window.top.postMessage(data, '*'); // Booleans + world label only; receiver derives host from event.origin.
  };
  const arm = () => {
    clearInterval(timer); remaining = 30; send();
    timer = setInterval(() => {
      if (document.hidden || --remaining <= 0) { clearInterval(timer); render(); return; }
      send(); if (isTop) render();
    }, 2000);
  };
  const eachFrame = fn => {
    const queue = [window]; let count = 0;
    while (queue.length && count++ < 32) {
      const f = queue.shift();
      try {
        for (let i = 0; i < Math.min(f.frames.length, 32); i++) { fn(f.frames[i]); queue.push(f.frames[i]); }
      } catch { /* Cross-origin traversal remains restricted; no bypass. */ }
    }
  };
  let testing = false;
  window.addEventListener('message', async e => {
    if (!allowed(e.origin)) return;
    const d = e.data;
    if (isTop && e.source !== window) {
      if (d?.type === 'vltk-safari-probe-result-v3') {
        if (d.nonce === testNonce && validResult(d.result)) { testState = d.result; testNonce = null; if (testBtn) testBtn.disabled = false; render(); }
        return;
      }
      accept(d, new URL(e.origin).hostname);
      return;
    }
    if (isTop || e.source !== window.top) return;
    if (d?.type === 'vltk-safari-probe-sample-v3') arm();
    // Only the frame that actually owns the runtime answers; one run at a time.
    if (d?.type === 'vltk-safari-probe-test-v3' && /^[a-f0-9]{16}$/.test(d.nonce) && window.Action && !testing) {
      testing = true;
      try { window.top.postMessage({ type: 'vltk-safari-probe-result-v3', nonce: d.nonce, result: await runTest() }, '*'); }
      finally { testing = false; }
    }
  });
  const check = () => { records.clear(); arm(); eachFrame(f => f.postMessage({ type: 'vltk-safari-probe-sample-v3' }, '*')); render(); };
  const test = async () => {
    if (Date.now() - lastTest < 10000) return; // manual, rate-limited: at most one game request per 10s
    lastTest = Date.now(); testState = 'running'; testBtn.disabled = true; render();
    if (window.Action) { testState = await runTest(); testBtn.disabled = false; render(); return; }
    testNonce = hex(8);
    const nonce = testNonce;
    eachFrame(f => f.postMessage({ type: 'vltk-safari-probe-test-v3', nonce }, '*'));
    await sleep(9000);
    if (testNonce === nonce) { testNonce = null; testState = 'noframe'; testBtn.disabled = false; render(); }
  };
  if (isTop) {
    const box = document.createElement('section'); box.id = 'vltk-safari-probe-v3';
    box.style.cssText = 'position:fixed;top:env(safe-area-inset-top,8px);right:6px;z-index:2147483647;background:#101b2b;color:#fff;border:1px solid #d7b369;border-radius:10px;padding:10px;font:13px system-ui;max-width:300px;max-height:70vh;overflow:auto;box-shadow:0 2px 12px #0008';
    const title = document.createElement('strong'); title.textContent = 'VLTK Safari v' + VERSION;
    summary = document.createElement('pre'); summary.style.cssText = 'white-space:pre-wrap;word-break:break-word;font:12px system-ui;margin:8px 0';
    const mk = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'padding:8px;margin:0 6px 6px 0'; b.onclick = fn; return b; };
    const button = mk('Kiểm tra lại', check);
    testBtn = mk('Thử lệnh', test);
    // Opening the stable .user.js makes Userscripts show its install/update prompt for the same script.
    updBtn = mk('Cập nhật', () => latest && newer(latest, VERSION) ? window.open(STABLE_USER, '_blank') : checkUpdate(true));
    const hide = mk('Thu gọn', () => { const small = summary.hidden = !summary.hidden; button.hidden = testBtn.hidden = updBtn.hidden = small; hide.textContent = small ? 'Mở' : 'Thu gọn'; });
    box.append(title, summary, button, testBtn, updBtn, hide); (document.body || document.documentElement).append(box);
  }
  arm();
  if (isTop) { setTimeout(check, 1500); setTimeout(() => checkUpdate(false), 2500); }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInterval(timer);
    else { records.clear(); arm(); }
  });
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
