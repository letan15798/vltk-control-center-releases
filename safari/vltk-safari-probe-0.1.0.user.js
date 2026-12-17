// ==UserScript==
// @name         VLTK Safari - Kiem tra runtime
// @namespace    vn.vltk.mobile.safari
// @version      0.1.0
// @description  Kiem tra runtime/socket trong game, chua chay Auto.
// @match        https://vltkh5.zalogames.me/*
// @match        https://vltkh5.zagoo.vn/*
// @match        https://*.vltkh5.zagoo.vn/*
// @match        https://vltk-h5.z-cdn.me/*
// @run-at       document-end
// @inject-into  page
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  const allowed = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && (!u.port || u.port === '443') && (
        u.hostname === 'vltkh5.zalogames.me' || u.hostname === 'vltkh5.zagoo.vn' ||
        u.hostname.endsWith('.vltkh5.zagoo.vn') || u.hostname === 'vltk-h5.z-cdn.me');
    } catch { return false; }
  };
  if (!allowed(location.href) || window.__vltkSafariProbeV1) return;
  window.__vltkSafariProbeV1 = true;
  const isTop = window === window.top;
  const records = new Map();
  const frameId = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');
  let timer, remaining = 0, box, summary;
  const snapshot = () => ({ type: 'vltk-safari-probe-v1', id: frameId,
    main: isTop, action: !!window.Action, socket: !!window.net?.socket,
    connected: window.net?.socket?.connected === true });
  const accept = data => {
    if (!data || data.type !== 'vltk-safari-probe-v1' || !/^[a-f0-9]{16}$/.test(data.id) ||
        !['main', 'action', 'socket', 'connected'].every(k => typeof data[k] === 'boolean')) return;
    if (!records.has(data.id) && records.size >= 32) return;
    records.set(data.id, { main: data.main, action: data.action, socket: data.socket, connected: data.connected, at: Date.now() });
    render();
  };
  const render = () => {
    if (!summary) return;
    const active = [...records.values()].filter(r => Date.now() - r.at < 15000);
    const yes = key => active.some(r => r[key]) ? 'ĐÃ THẤY' : 'chưa thấy';
    summary.textContent = 'Frame phản hồi: ' + active.length + ' (iframe: ' + active.filter(r => !r.main).length + ')' +
      '\nRuntime: ' + yes('action') + '\nSocket: ' + yes('socket') + '\nKết nối: ' + yes('connected') +
      '\nChỉ kiểm tra · chưa chạy Auto';
  };
  const send = () => {
    const data = snapshot();
    if (isTop) accept(data);
    else window.top.postMessage(data, '*'); // Only the non-sensitive booleans above; no URLs/IDs/cookies from game.
  };
  const arm = () => {
    clearInterval(timer); remaining = 30; send();
    timer = setInterval(() => {
      if (document.hidden || --remaining <= 0) { clearInterval(timer); render(); return; }
      send();
    }, 2000);
  };
  window.addEventListener('message', e => {
    if (!allowed(e.origin)) return;
    if (isTop && e.source !== window) accept(e.data);
    if (!isTop && e.source === window.top && e.data?.type === 'vltk-safari-probe-sample-v1') arm();
  });
  const check = () => {
    records.clear(); arm();
    const queue = [window]; let count = 0;
    while (queue.length && count++ < 32) {
      const f = queue.shift();
      try {
        for (let i = 0; i < Math.min(f.frames.length, 32); i++) {
          const child = f.frames[i];
          child.postMessage({ type: 'vltk-safari-probe-sample-v1' }, '*');
          queue.push(child);
        }
      } catch { /* Cross-origin traversal remains restricted; no bypass. */ }
    }
  };
  if (isTop) {
    box = document.createElement('section'); box.id = 'vltk-safari-probe-v1';
    box.style.cssText = 'position:fixed;top:env(safe-area-inset-top,8px);right:6px;z-index:2147483647;background:#101b2b;color:#fff;border:1px solid #d7b369;border-radius:10px;padding:10px;font:13px system-ui;max-width:260px;box-shadow:0 2px 12px #0008';
    const title = document.createElement('strong'); title.textContent = 'VLTK Safari · thử kết nối';
    summary = document.createElement('pre'); summary.style.cssText = 'white-space:pre-wrap;font:12px system-ui;margin:8px 0';
    const button = document.createElement('button'); button.textContent = 'Kiểm tra lại';
    button.style.cssText = 'padding:8px;margin-right:6px'; button.onclick = check;
    const hide = document.createElement('button'); hide.textContent = 'Thu gọn'; hide.style.padding = '8px';
    hide.onclick = () => { const small = summary.hidden = !summary.hidden; button.hidden = small; hide.textContent = small ? 'Mở' : 'Thu gọn'; };
    box.append(title, summary, button, hide); (document.body || document.documentElement).append(box);
  }
  arm();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInterval(timer);
    else { records.clear(); arm(); }
  });
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
