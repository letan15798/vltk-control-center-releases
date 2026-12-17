// ==UserScript==
// @name         VLTK Safari - Chan doan frame
// @namespace    vn.vltk.mobile.safari
// @version      0.2.0
// @description  Chan doan iframe/host/world cua game, chi doc, chua chay Auto.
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
  const VERSION = '0.2.0';
  const okHost = h => h === 'vltkh5.zalogames.me' || h === 'vltkh5.zagoo.vn' ||
    h.endsWith('.vltkh5.zagoo.vn') || h === 'vltk-h5.z-cdn.me';
  const allowed = value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && (!u.port || u.port === '443') && okHost(u.hostname);
    } catch { return false; }
  };
  if (!allowed(location.href) || window.__vltkSafariProbeV2) return;
  window.__vltkSafariProbeV2 = true;
  const isTop = window === window.top;
  const frameId = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');
  const flags = w => {
    try { return { action: !!w.Action, socket: !!w.net?.socket, connected: w.net?.socket?.connected === true }; }
    catch { return { action: false, socket: false, connected: false }; }
  };
  // Which JS world is this script in? An inline <script> always runs in the page world:
  // if we see its global, we are in the page world; if only its DOM attribute appears, we are isolated;
  // if neither appears, inline scripts are blocked (likely CSP) and the world is unknown.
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
  const snapshot = () => ({ type: 'vltk-safari-probe-v2', id: frameId, main: isTop, world, ...flags(window) });
  const WORLDS = ['page', 'isolated', 'blocked'];

  let timer, remaining = 0, summary;
  const records = new Map();
  const accept = (data, host) => {
    if (!data || data.type !== 'vltk-safari-probe-v2' || !/^[a-f0-9]{16}$/.test(data.id) || !WORLDS.includes(data.world) ||
        !['main', 'action', 'socket', 'connected'].every(k => typeof data[k] === 'boolean')) return;
    if (!records.has(data.id) && records.size >= 32) return;
    records.set(data.id, { host, main: data.main, world: data.world, action: data.action, socket: data.socket, connected: data.connected, at: Date.now() });
    render();
  };
  // Top frame DOM scan: hostnames only (no path/query), bounded, read-only.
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
      out.push({ host, same, direct, visible: box.width * box.height > 100000 }); // ~ game-sized, not ads/default 300x150
    }
    return out;
  };
  const yes = v => v ? 'ĐÃ THẤY' : 'chưa thấy';
  const worldText = w => w === 'page' ? 'page' : w === 'isolated' ? 'isolated (không thấy biến game)' : 'không rõ (inline bị chặn)';
  const render = () => {
    if (!summary) return;
    const active = [...records.values()].filter(r => Date.now() - r.at < 15000);
    const iframes = scanIframes();
    const any = k => active.some(r => r[k]) || iframes.some(f => f.direct?.[k]);
    const childHosts = new Set(active.filter(r => !r.main).map(r => r.host));
    const lines = [
      'v' + VERSION + ' · world top: ' + worldText(world),
      'Frame phản hồi: ' + active.length + ' (iframe: ' + active.filter(r => !r.main).length + ')',
      'Runtime: ' + yes(any('action')) + ' · Socket: ' + yes(any('socket')) + ' · Kết nối: ' + yes(any('connected')),
      'Iframe trong trang: ' + iframes.length + (window.frames.length !== iframes.length ? ' (frames: ' + window.frames.length + ')' : '')
    ];
    const hints = new Set();
    iframes.forEach((f, i) => {
      const script = childHosts.has(f.host);
      const rt = f.direct ? (f.direct.action ? 'runtime ✓' : 'runtime ✗') :
        script ? (active.some(r => !r.main && r.host === f.host && r.action) ? 'runtime ✓' : 'runtime ✗') : 'runtime ?';
      lines.push(' ' + (i + 1) + '. ' + f.host + (f.visible ? ' [lớn]' : '') + ' · ' + (f.same ? 'cùng nguồn' : 'khác nguồn') +
        ' · ' + (f.same ? 'đọc trực tiếp' : script ? 'có script' : 'CHƯA có script') + ' · ' + rt);
      if (!f.same && !script) hints.add(okHost(f.host) ? 'Cấp quyền Userscripts cho ' + f.host + ' rồi tải lại.' : 'Host ' + f.host + ' ngoài danh sách @match: gửi ảnh này cho dev.');
    });
    active.filter(r => !r.main && r.world !== 'page').forEach(r => hints.add('Iframe ' + r.host + ' world=' + r.world + ': cần xem lại cách tiêm.'));
    if (world !== 'page') hints.add('Script top không ở page world: runtime không đọc được dù có game.');
    if (hints.size) lines.push('Gợi ý:', ...[...hints].slice(0, 4).map(h => '- ' + h));
    lines.push('Chỉ kiểm tra · chưa chạy Auto');
    summary.textContent = lines.join('\n');
  };
  const send = () => {
    const data = snapshot();
    if (isTop) accept(data, location.hostname);
    else window.top.postMessage(data, '*'); // Only booleans + world label; host is derived by receiver from event.origin.
  };
  const arm = () => {
    clearInterval(timer); remaining = 30; send();
    timer = setInterval(() => {
      if (document.hidden || --remaining <= 0) { clearInterval(timer); render(); return; }
      send(); if (isTop) render();
    }, 2000);
  };
  window.addEventListener('message', e => {
    if (!allowed(e.origin)) return;
    if (isTop && e.source !== window) accept(e.data, new URL(e.origin).hostname);
    if (!isTop && e.source === window.top && e.data?.type === 'vltk-safari-probe-sample-v2') arm();
  });
  const check = () => {
    records.clear(); arm();
    const queue = [window]; let count = 0;
    while (queue.length && count++ < 32) {
      const f = queue.shift();
      try {
        for (let i = 0; i < Math.min(f.frames.length, 32); i++) {
          const child = f.frames[i];
          child.postMessage({ type: 'vltk-safari-probe-sample-v2' }, '*');
          queue.push(child);
        }
      } catch { /* Cross-origin traversal remains restricted; no bypass. */ }
    }
    render();
  };
  if (isTop) {
    const box = document.createElement('section'); box.id = 'vltk-safari-probe-v2';
    box.style.cssText = 'position:fixed;top:env(safe-area-inset-top,8px);right:6px;z-index:2147483647;background:#101b2b;color:#fff;border:1px solid #d7b369;border-radius:10px;padding:10px;font:13px system-ui;max-width:300px;max-height:70vh;overflow:auto;box-shadow:0 2px 12px #0008';
    const title = document.createElement('strong'); title.textContent = 'VLTK Safari · chẩn đoán frame';
    summary = document.createElement('pre'); summary.style.cssText = 'white-space:pre-wrap;word-break:break-word;font:12px system-ui;margin:8px 0';
    const button = document.createElement('button'); button.textContent = 'Kiểm tra lại';
    button.style.cssText = 'padding:8px;margin-right:6px'; button.onclick = check;
    const hide = document.createElement('button'); hide.textContent = 'Thu gọn'; hide.style.padding = '8px';
    hide.onclick = () => { const small = summary.hidden = !summary.hidden; button.hidden = small; hide.textContent = small ? 'Mở' : 'Thu gọn'; };
    box.append(title, summary, button, hide); (document.body || document.documentElement).append(box);
  }
  arm();
  if (isTop) setTimeout(check, 1500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInterval(timer);
    else { records.clear(); arm(); }
  });
  window.addEventListener('pagehide', () => clearInterval(timer), { once: true });
})();
