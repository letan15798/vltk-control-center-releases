// ==UserScript==
// @name         VLTK Safari
// @namespace    vn.vltk.mobile.safari
// @version      1.6.0
// @description  VLTK Auto tren Safari iPhone: dang nhap tai khoan Mobile, chay Auto trong game.
// @match        https://vltkh5.zalogames.me/*
// @match        https://vltkh5.zagoo.vn/*
// @match        https://*.vltkh5.zagoo.vn/*
// @match        https://vltk-h5.z-cdn.me/*
// @run-at       document-end
// @inject-into  content
// @grant        GM.xmlHttpRequest
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @updateURL    https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/vltk-safari.meta.js
// @downloadURL  https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/vltk-safari.user.js
// ==/UserScript==

/* Page-world part. Runs in the game frame (engine host) and in the top page (UI + Auto host logic).
   It never sees the account token or the engine key: those stay in the content-world host below. */
function PAGE(ENV) {
  'use strict';
  const okHost = h => h === 'vltkh5.zalogames.me' || h === 'vltkh5.zagoo.vn' || h.endsWith('.vltkh5.zagoo.vn') || h === 'vltk-h5.z-cdn.me';
  const allowed = value => {
    try { const u = new URL(value); return u.protocol === 'https:' && (!u.port || u.port === '443') && !u.username && !u.password && okHost(u.hostname); }
    catch { return false; }
  };
  if (!allowed(location.href)) return;

  /* ---------------- Game frame: receives the runtime once and runs it from a Blob ---------------- */
  const hostLoad = (script, origin, target) => {
    window.ReactNativeWebView = { postMessage: t => { if (typeof t === 'string' && t.length <= 1048576) target.postMessage({ type: 'vltk-runtime-v1', text: t }, origin); } };
    const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
    const s = document.createElement('script'); s.src = url;
    s.onload = s.onerror = () => { URL.revokeObjectURL(url); s.remove(); };
    (document.head || document.documentElement).append(s);
  };
  if (ENV.role === 'frame') {
    if (window.__vltkSafariFrameV1) return;
    window.__vltkSafariFrameV1 = true;
    let loaded = false;
    const hello = () => { if (window.Action) window.parent.postMessage({ type: 'vltk-frame-hello-v1', nested: window.parent !== window.top, loaded }, '*'); };
    const poll = setInterval(() => { if (window.Action) { hello(); clearInterval(poll); } }, 1000);
    setTimeout(() => clearInterval(poll), 600000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) hello(); });
    window.addEventListener('message', e => {
      if (e.source !== window.parent || !allowed(e.origin)) return;
      const d = e.data;
      if (d?.type === 'vltk-hello-req-v1') hello();
      if (d?.type === 'vltk-load-v1' && typeof d.script === 'string' && d.script.length < 8e6) {
        if (loaded) { window.parent.postMessage({ type: 'vltk-loaded-v1', fresh: false }, e.origin); return; }
        loaded = true; hostLoad(d.script, e.origin, window.parent);
        window.parent.postMessage({ type: 'vltk-loaded-v1', fresh: true }, e.origin);
      }
    });
    return;
  }

  /* ---------------- Top page ---------------- */
  if (window.__vltkSafariTopV1) return;
  window.__vltkSafariTopV1 = true;
  const VERSION = ENV.version;
  const STABLE_USER = ENV.stableBase + 'vltk-safari.user.js', STABLE_META = ENV.stableBase + 'vltk-safari.meta.js';
  const SUPPORT = 'https://zalo.me/g/yv2l4ymwpwjwcd2fjavb';
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

  // RPC to the content-world host (token, network, lease verification, engine decryption).
  const host = (op, args = {}) => new Promise((resolve, reject) => {
    const nonce = uuid();
    const onRes = e => {
      let d; try { d = JSON.parse(e.detail); } catch { return; }
      if (d?.nonce !== nonce) return;
      document.removeEventListener('vltk-host-res-v1', onRes); clearTimeout(t);
      if (d.ok) resolve(d.result); else reject(Object.assign(Error(d.error || 'Không thực hiện được.'), { status: d.status, retrySeconds: d.retrySeconds }));
    };
    const t = setTimeout(() => { document.removeEventListener('vltk-host-res-v1', onRes); reject(Error('Kết nối quá thời gian. Thử lại bằng tay.')); }, 90000);
    document.addEventListener('vltk-host-res-v1', onRes);
    document.dispatchEvent(new CustomEvent('vltk-host-req-v1', { detail: JSON.stringify({ nonce, op, args }) }));
  });

  // ---- policy (port of ios-expo/src/security.ts + profiles.ts) ----
  let UI = null; // {account, panel, policy}
  const accessMode = (lease, now = Date.now()) => {
    if (Date.parse(lease.leaseUntil) <= now) throw Error('Phiên Mobile hết hạn.');
    return lease.freeMode ? 'free' : lease.basicMode ? 'basic' : lease.expiresAt !== null && Date.parse(lease.expiresAt) <= now ? 'free' : 'vip';
  };
  const allows = (lease, policy, method, config) => {
    const mode = accessMode(lease);
    if (!policy.methods.includes(method) || method === 'sendPromotionChat') return false;
    if (mode === 'free' && !policy.eventMethods.includes(method) || mode === 'basic' && !policy.basicMethods.includes(method)) return false;
    if (method !== 'applyAutomationConfig') return true;
    if (!config || !Array.isArray(config.tasks) || config.tasks.length > policy.keys.length) return false;
    const keys = config.tasks.map(t => t?.key);
    return new Set(keys).size === keys.length && keys.every(k => typeof k === 'string' && policy.keys.includes(k) && (mode !== 'free' || policy.eventKeys.includes(k)) && (mode !== 'basic' || policy.basicKeys.includes(k)));
  };
  const capacity = (lease, now = Date.now()) => {
    accessMode(lease, now); let count = Math.max(2, Math.min(10000, Number(lease.profileSlotBaseCount) || 2));
    for (const until of Array.isArray(lease.profileSlotUntil) ? lease.profileSlotUntil : []) if (Date.parse(until) > now) count++;
    if (Date.parse(lease.profileSlotGraceUntil) > now) count = Math.max(count, Number(lease.profileSlotGraceCount) || 0);
    return Math.min(10000, count);
  };
  const configKey = owner => 'vltk.safari.config:' + owner + ':default';
  const loadConfig = owner => { const raw = localStorage.getItem(configKey(owner)); if (!raw) return {}; if (raw.length > 131072) throw Error('Cấu hình quá lớn. Dữ liệu được giữ nguyên.'); return JSON.parse(raw); };
  const cleanConfig = source => {
    const clean = Object.fromEntries(Object.entries(source).filter(([key]) => UI.policy.configKeys.includes(key)));
    if (JSON.stringify(clean).length > 131072) throw Error('Cấu hình quá lớn.'); return clean;
  };
  const persistTicketBudget = (owner,event) => {
    const key=event.settingKey,n=event.remaining;
    if(!['tuTuongTickets','quangMinhDinhTickets','moVeThienBaoKhoTickets','khieuChienTinhNghiaTickets'].includes(key)||!Number.isSafeInteger(n)||n<0||(['tuTuongTickets','quangMinhDinhTickets'].includes(key)&&n>10))return;
    const saved=cleanConfig(loadConfig(owner));saved[key]=n;localStorage.setItem(configKey(owner),JSON.stringify(saved));
  };
  const OPTIONS_KEY = 'vltk.safari.options';
  const loadOptions = () => { try { const o = JSON.parse(localStorage.getItem(OPTIONS_KEY) || '{}'); return { eco: o.eco === true, measure: false, alerts: false }; } catch { return { eco: false, measure: false, alerts: false }; } };
  let options = loadOptions();

  // ---- state ----
  let signedIn = false, accountCache = null, verifiedLease = null, epoch = 0, inFlight = false;
  let run = null, gameFrame = null, frameId = '', session = '', revision = 0, latestEvent = null, panelReady = false, pendingConfig = null;
  let refreshTimer, expiryTimer, statusText = 'VLTK Safari ' + VERSION, latestVersion = null, updateBusy = false, loaderUpdateRequired = false, updateBlocked = true;
  const RESUME = 'vltk.safari.resume';

  // ---- UI ----
  const root = document.createElement('div'); root.id = 'vltk-safari-root';
  root.innerHTML = '<button id="vltk-fab" aria-label="VLTK">VLTK</button>' +
    '<section id="vltk-ov" hidden><header><div id="vltk-head"><b>VLTK Safari ' + VERSION + '</b><button id="vltk-close" aria-label="Đóng">✕</button></div>' +
    '<div id="vltk-status"></div><nav><button data-tab="account">Tài khoản</button><button data-tab="auto">Auto</button><button data-tab="game">Game</button></nav></header>' +
    '<main><div data-pane="account"></div><div data-pane="auto"><p class="vltk-card">Vào nhân vật, rồi bấm <b>Chạy Auto</b> ở tab Game (hoặc Vào game trong Tài khoản).</p></div>' +
    '<div data-pane="game"><pre id="vltk-game-info"></pre><div class="vltk-row"><button id="vltk-run">Chạy Auto</button><button id="vltk-reconnect">Kết nối lại</button>' +
    '<button id="vltk-stop">Dừng phiên</button><button id="vltk-reload">Tải lại game</button><button id="vltk-update">Cập nhật</button></div></div></main></section>';
  const css = document.createElement('style');
  css.textContent = '#vltk-safari-root{all:initial}#vltk-fab{position:fixed;right:4px;top:42%;z-index:2147483646;width:46px;height:46px;border-radius:23px;border:1px solid #d7b369;background:#101b2bcc;color:#f5d28c;font:700 11px system-ui;box-shadow:0 2px 8px #0008}' +
    '#vltk-ov{position:fixed;inset:0;z-index:2147483647;background:#101b29;color:#e0e8ef;display:flex;flex-direction:column;font:13px system-ui}#vltk-ov[hidden]{display:none}' +
    '#vltk-ov header{padding:calc(env(safe-area-inset-top,0px) + 8px) 10px 6px;background:#0c1520}#vltk-head{display:flex;justify-content:space-between;align-items:center;color:#f5d28c;font-size:16px}' +
    '#vltk-status{color:#adc0d2;font-size:12px;margin:6px 0;min-height:16px}#vltk-ov nav{display:flex;gap:6px}#vltk-ov button{padding:10px 12px;background:#23354a;color:#fff;border:0;border-radius:9px;font:13px system-ui}' +
    '#vltk-ov nav button.sel{background:#805526}#vltk-ov main{flex:1;position:relative}#vltk-ov main>div{position:absolute;inset:0;overflow:auto}#vltk-ov main>div[hidden]{display:none}' +
    '#vltk-ov iframe{border:0;width:100%;height:100%;background:#101b29}.vltk-card{padding:18px;line-height:22px}.vltk-row{display:flex;flex-wrap:wrap;gap:8px;padding:12px}#vltk-game-info{white-space:pre-wrap;padding:12px;margin:0;font:13px system-ui;line-height:21px}';
  root.prepend(css);
  (document.body || document.documentElement).append(root);
  const $ = sel => root.querySelector(sel);
  let tab = 'game';
  const setStatus = text => { statusText = text; $('#vltk-status').textContent = text; renderGame(); };
  const showTab = next => {
    tab = next;
    root.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('sel', b.dataset.tab === next));
    root.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== next; });
    accountWin()?.setNativeVisible?.(next === 'account' && !$('#vltk-ov').hidden && !document.hidden);
    if (next === 'account') void ensureAccount();
    renderGame();
  };
  const open = next => { $('#vltk-ov').hidden = false; showTab(next || tab); };
  $('#vltk-fab').onclick = () => open();
  $('#vltk-close').onclick = () => { $('#vltk-ov').hidden = true; accountWin()?.setNativeVisible?.(false); };
  root.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
  const action = async work => {
    if (inFlight) return; inFlight = true;
    try { await work(); } catch (e) { setStatus(e instanceof Error ? e.message : 'Không thực hiện được.'); } finally { inFlight = false; renderGame(); }
  };
  $('#vltk-run').onclick = () => action(openGame);
  $('#vltk-stop').onclick = () => halt('Đã dừng phiên Auto; giữ cấu hình.');
  $('#vltk-reload').onclick = () => { halt('Đang tải lại game…'); location.reload(); };
  $('#vltk-update').onclick = () => loaderUpdateRequired ? window.open(STABLE_USER,'_blank') : action(installUpdate);
  $('#vltk-reconnect').onclick = () => {
    try {
      const r = check(); if (!frameId) throw Error('Chờ engine kết nối.');
      post({ channel: r.channel, kind: 'reconnect', target: frameId }); setStatus('Đang gửi yêu cầu kết nối lại…');
    } catch (e) { setStatus(e instanceof Error ? e.message : 'Chưa kết nối lại được.'); }
  };
  const renderGame = () => {
    const info = $('#vltk-game-info'); if (!info) return;
    let mode = '—'; try { if (run) mode = accessMode(run.lease).toUpperCase(); } catch { /* expired */ }
    info.textContent = 'Khung game: ' + (gameFrame ? 'đã thấy' + (gameFrame.nested ? ' (lồng — chưa hỗ trợ)' : '') : 'chưa thấy (vào nhân vật)') +
      '\nTài khoản Mobile: ' + (signedIn ? 'đã đăng nhập' : 'chưa đăng nhập') +
      '\nPhiên Auto: ' + (run ? mode + (frameId ? ' · engine đã phản hồi' : ' · chờ engine') : 'chưa chạy') +
      (latestVersion && newer(latestVersion, VERSION) ? '\nCÓ BẢN MỚI v' + latestVersion + ' → bấm Cập nhật' : '') +
      '\n\n' + statusText + '\n\nKhi Safari ở nền hoặc khóa màn hình, game và Auto tạm dừng. Mở lại Safari để chạy tiếp.';
    $('#vltk-run').disabled = updateBlocked || updateBusy;
    $('#vltk-update').textContent = updateBusy ? 'Đang cập nhật…' : latestVersion && newer(latestVersion, VERSION) ? (loaderUpdateRequired ? 'Cập nhật bộ nạp' : 'Cập nhật & dùng tiếp') : updateBlocked ? 'Kiểm tra & dùng tiếp' : 'Cập nhật';
    $('#vltk-update').disabled = updateBusy || !!run;
    $('#vltk-update').title = run ? 'Dừng phiên Auto trước khi cập nhật.' : '';
  };

  // ---- update channel (GitHub raw, never our backend) ----
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  const checkUpdate = async force => {
    try {
      const result = await host('checkUpdate',{force:force===true});
      latestVersion = result.version; loaderUpdateRequired = result.requiresLoader === true;
      updateBlocked = result.available || loaderUpdateRequired;
      if (updateBlocked) {
        if (run) halt('Có bản mới bắt buộc. Auto đã dừng; tài khoản và cấu hình được giữ nguyên.');
        open('game');
        setStatus('Cần cập nhật v' + result.version + ' trước khi chạy Auto. Bấm ' + (loaderUpdateRequired ? 'Cập nhật bộ nạp.' : 'Cập nhật & dùng tiếp.'));
      }
      if (force && !updateBlocked) setStatus('Đang dùng bản mới nhất. Có thể chạy Auto.');
      return !updateBlocked;
    } catch (e) { updateBlocked = true; if (run && Date.parse(run.lease.leaseUntil) > Date.now()) return true; open('game'); setStatus('Chưa kiểm tra được cập nhật. Bấm Kiểm tra & dùng tiếp để thử lại. ' + (e instanceof Error ? e.message : '')); return false; }
    renderGame();
  };
  async function installUpdate() {
    if (run) throw Error('Dừng phiên Auto trước khi cập nhật. Tài khoản và cấu hình được giữ nguyên.');
    if (updateBusy) return;
    updateBusy = true; renderGame();
    try {
      const result = await host('applyUpdate');
      if (result.requiresLoader) { loaderUpdateRequired = true; latestVersion = result.version; window.open(STABLE_USER,'_blank'); setStatus('Bản này cần thay bộ nạp; cập nhật đè VLTK Safari trong Userscripts, không xóa dữ liệu. Nếu tab mới bị chặn, bấm Cập nhật bộ nạp.'); }
      else if (result.updated) { setStatus('Đã kiểm chữ ký và lưu bản mới; đang tải lại game.'); location.reload(); }
      else { latestVersion = result.version; updateBlocked = false; setStatus('Đang dùng bản mới nhất. Có thể chạy Auto.'); }
    } finally { updateBusy = false; renderGame(); }
  }

  // ---- account / panel iframes (reuse the app's HTML; same-origin srcdoc) ----
  const shim = kind => '<script>window.ReactNativeWebView={postMessage:function(v){parent.postMessage({__vltkUi:"' + kind + '",v:String(v)},"*")}};</script>';
  const withShim = (html, kind, extra = '') => html.replace(/<head[^>]*>/i, m => m + shim(kind) + extra);
  let accountFrame = null, panelFrame = null;
  const accountWin = () => { try { return accountFrame?.contentWindow || null; } catch { return null; } };
  const ensureUI = async () => {
    if (UI) return UI;
    setStatus('Đang tải gói Safari…');
    UI = await host('assets');
    setStatus('Sẵn sàng.');
    return UI;
  };
  async function ensureAccount() {
    if (accountFrame) return;
    try {
      await ensureUI();
      accountFrame = document.createElement('iframe');
      accountFrame.srcdoc = withShim(UI.account, 'account');
      accountFrame.onload = () => accountWin()?.setNativeVisible?.(tab === 'account' && !$('#vltk-ov').hidden);
      root.querySelector('[data-pane="account"]').append(accountFrame);
    } catch (e) { setStatus(e instanceof Error ? e.message : 'Không tải được tài khoản.'); }
  }
  const replyAccount = (id, result) => { try { accountWin()?.VltkAccount?.onmessage?.({ data: JSON.stringify({ id, result }) }); } catch { /* frame gone */ } };
  const panelHTML = (lease, saved) => {
    const config = Object.fromEntries(Object.entries(saved).filter(([key]) => UI.policy.configKeys.includes(key)));
    config.__automationPaused = config.__androidUserPaused === true;
    const init = 'window.__VLTK_MOBILE_MODE=' + JSON.stringify(accessMode(lease)) + ';localStorage.setItem("vltk-control-settings-v2:default",' + JSON.stringify(JSON.stringify(config)) + ');';
    return withShim(UI.panel, 'panel', '<script>' + init.replace(/</g, '\\u003c') + '</script>');
  };
  const buildPanel = html => {
    panelFrame?.remove(); panelReady = false;
    panelFrame = document.createElement('iframe'); panelFrame.srcdoc = html;
    panelFrame.onload = () => { panelReady = true; if (latestEvent) emit(latestEvent); };
    const pane = root.querySelector('[data-pane="auto"]'); pane.querySelector('.vltk-card').hidden = true; pane.append(panelFrame);
  };
  const dropPanel = () => { panelFrame?.remove(); panelFrame = null; panelReady = false; const card = root.querySelector('[data-pane="auto"] .vltk-card'); if (card) card.hidden = false; };
  const emit = message => { if (panelReady) try { panelFrame?.contentWindow?.__VLTK_NATIVE_EMIT?.({ ...message, profileId: 'default' }); } catch { /* ignore */ } };

  // ---- game frame link ----
  const post = message => { if (gameFrame) gameFrame.win.postMessage(message, gameFrame.origin); };
  const topGame = () => !!window.Action;
  const deliver = script => {
    if (gameFrame?.win === window) { if (gameFrame.loaded) return false; gameFrame.loaded = true; hostLoad(script, location.origin, window); return true; }
    post({ type: 'vltk-load-v1', script }); return true;
  };
  // When the game runs in the top document itself (no game iframe), use it after a grace period.
  setInterval(() => { if (!gameFrame && topGame()) { gameFrame = { win: window, origin: location.origin, nested: false, loaded: false }; renderGame(); maybeResume(); } }, 3000);

  function halt(reason) {
    if (run && frameId) try { post({ channel: run.channel, kind: 'command', target: frameId, command: { id: 'safari-stop', method: 'stopAll', data: {} } }); } catch { /* ignore */ }
    clearTimeout(refreshTimer); clearTimeout(expiryTimer);
    epoch++; run = null; frameId = ''; session = ''; latestEvent = null; pendingConfig = null; dropPanel();
    setStatus(reason);
  }
  function check() {
    const r = run; if (!r) throw Error('Bấm Chạy Auto để xác thực Mobile trước.');
    if (Math.abs((Date.now() - r.clock) - (performance.now() - r.monotonic)) > 60000) { halt('Giờ thiết bị thay đổi. Auto đã dừng. Bấm Chạy Auto lại.'); throw Error('Giờ thiết bị thay đổi.'); }
    accessMode(r.lease); return r;
  }
  function send(method, data = {}) {
    const r = check(); if (!frameId) throw Error('Chưa có phản hồi engine. Vào nhân vật và chờ kết nối.');
    if (!allows(r.lease, UI.policy, method, data.config)) throw Error('Tác vụ không thuộc quyền Mobile hiện tại.');
    if (method === 'applyAutomationConfig') {
      if (!session) throw Error('Chưa có snapshot engine xác nhận phiên.');
      const c = data.config; const desired = Number(c.revision || 0);
      if (!Number.isSafeInteger(desired) || desired < 0) throw Error('Revision không hợp lệ.');
      revision = Math.max(revision + 1, desired);
      data = { ...data, config: { ...c, session, revision } };
      const pending = { session, revision, at: Date.now() }; pendingConfig = pending;
      setStatus('Đã gửi cấu hình • Chờ engine xác nhận.');
      const owner = r.channel;
      setTimeout(() => { if (run?.channel === owner && pendingConfig === pending) setStatus('Chưa có xác nhận cấu hình từ engine. Kiểm tra trạng thái game; không tự gửi lặp.'); }, 8000);
    }
    const id = 'safari-' + uuid();
    post({ channel: r.channel, kind: 'command', target: frameId, command: { id, method, data } });
    return id;
  }
  function armLease() {
    const r = run; if (!r) return; const owner = r.channel;
    clearTimeout(expiryTimer); clearTimeout(refreshTimer);
    expiryTimer = setTimeout(() => { if (run?.channel === owner) halt('Phiên Mobile hết hạn; Auto đã dừng. Bấm Chạy Auto để xác thực lại.'); }, Math.max(0, Date.parse(r.lease.leaseUntil) - Date.now()));
    refreshTimer = setTimeout(() => void renew(owner), Math.max(1000, Math.min(300000, Date.parse(r.lease.leaseUntil) - Date.now() - 60000)));
  }
  async function renew(owner) {
    const r = run; if (!r || r.channel !== owner) return; const ticket = epoch;
    try {
      if (!await checkUpdate(true)) return;
      if (ticket !== epoch || run?.channel !== owner) return;
      const { lease } = await host('authorize', { subject: r.lease.licenseKey });
      if (ticket !== epoch || run?.channel !== owner) return;
      if (Date.parse(lease.issuedAt) < Date.parse(run.lease.issuedAt)) { armLease(); return; }
      if (accessMode(lease) !== accessMode(r.lease)) { halt('Quyền Mobile đã đổi. Bấm Chạy Auto để áp dụng quyền mới.'); return; }
      verifiedLease = lease; run = { ...run, lease, clock: Date.now(), monotonic: performance.now() };
      post({ channel: owner, kind: 'renew', until: Date.parse(lease.leaseUntil) }); armLease(); renderGame();
    } catch (e) {
      if (ticket !== epoch || run?.channel !== owner) return;
      if ([401,403,409,426].includes(e?.status) || Date.parse(run.lease.leaseUntil) <= Date.now()) {
        halt('Phiên xác thực hết hạn; Auto đã dừng. Giữ nguyên game và tài khoản.'); return;
      }
      setStatus('Chưa gia hạn được phiên; giữ Auto trong hạn xác thực và thử lại sau.');
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void renew(owner), Math.max(1000, Math.min(30000, Date.parse(run.lease.leaseUntil) - Date.now())));
    }
  }
  async function openGame() {
    if (run) { open('auto'); return; }
    if (!await checkUpdate(true)) throw Error('Cập nhật bản mới trước khi chạy Auto. Tài khoản và cấu hình được giữ nguyên.');
    if (!signedIn) { open('account'); throw Error('Đăng nhập tài khoản Mobile trước khi chạy Auto.'); }
    if (!gameFrame) throw Error('Chưa thấy khung game. Vào nhân vật rồi bấm lại.');
    if (gameFrame.nested) throw Error('Khung game nằm lồng nhiều lớp; bản Safari này chưa hỗ trợ.');
    if (gameFrame.loaded) { sessionStorage.setItem(RESUME, '1'); setStatus('Đang tải lại game để mở phiên mới…'); location.reload(); return; }
    await ensureUI();
    const ticket = epoch; setStatus('Đang xác thực quyền Mobile…');
    const snap = await accountSnapshot(true);
    const owner = 'ANDROID:' + snap.account.user.id;
    const { lease } = await host('authorize', { subject: owner });
    if (ticket !== epoch) return;
    const channel = uuid();
    setStatus('Đang giải mã engine…');
    const { script } = await host('engine', { channel, observeMs: options.eco ? 8000 : 3000 });
    if (ticket !== epoch) return;
    const saved = loadConfig(owner);
    verifiedLease = lease;
    run = { channel, lease, owner, clock: Date.now(), monotonic: performance.now() };
    frameId = ''; session = ''; revision = 0; latestEvent = null;
    if (!deliver(script)) { run = null; throw Error('Game đã có phiên cũ. Bấm Tải lại game.'); }
    buildPanel(panelHTML(lease, saved)); armLease();
    setStatus('Đã xác thực Mobile ' + accessMode(lease).toUpperCase() + ' • Chờ engine phản hồi.');
    open('auto');
  }
  function maybeResume() {
    if (sessionStorage.getItem(RESUME) !== '1' || !gameFrame || !signedIn || run) return;
    sessionStorage.removeItem(RESUME); void action(openGame);
  }
  function fromGame(raw) {
    if (raw.length > 1048576) return;
    try {
      const r = check(), m = JSON.parse(raw);
      if (m.channel !== r.channel || typeof m.frame !== 'string' || m.frame.length > 32) return;
      if (m.type === 'lease-expired') { halt('Phiên engine hết hạn. Bấm Chạy Auto để xác thực lại.'); return; }
      if (m.type === 'engine-error') { halt('Engine chưa khởi động được trên Safari. Auto đã dừng; liên hệ Hỗ Trợ/Báo Lỗi.'); return; }
      if (m.type === 'engine-ready') {
        if (frameId && frameId !== m.frame) return; frameId = m.frame; setStatus('Engine đã phản hồi • Chờ snapshot xác nhận phiên.'); send('requestAutomationSnapshot');
      } else if (m.type === 'game-event' && m.message && typeof m.message === 'object') {
        const event = m.message;
        if (event.type === 'AUTOMATION_SNAPSHOT') {
          if (typeof event.session !== 'string' || !event.session || event.session.length > 256 || !Number.isSafeInteger(event.revision) || event.revision < 0) return;
          if (frameId && frameId !== m.frame) return; frameId = m.frame;
          if (session !== event.session) { session = event.session; revision = event.revision; } else revision = Math.max(revision, event.revision);
          const pending = pendingConfig, acknowledged = !!pending && event.session === pending.session && event.revision >= pending.revision;
          if (acknowledged) pendingConfig = null;
          latestEvent = event;
          if (!pendingConfig) setStatus(event.paused ? 'Engine xác nhận Auto đang tạm dừng.' : acknowledged ? 'Engine đã nhận cấu hình • Kết quả từng tác vụ ở tab Auto.' : 'Engine đã phản hồi snapshot • Chọn tác vụ ở tab Auto.');
        }
        if (frameId === m.frame) {
          if(event.type==='TICKET_BUDGET_PROGRESS')persistTicketBudget(r.owner,event);
          emit(event);
        }
      } else if (m.type === 'mobile-reconnect-result' && m.frame === frameId) setStatus(m.result === 'sent' ? 'Đã gửi yêu cầu kết nối lại; chờ phản hồi game.' : m.result === 'connecting' ? 'Game đang kết nối.' : 'Chưa gửi được yêu cầu kết nối lại.');
      else if (m.type === 'command' && m.frame === frameId && ['rejected', 'failed'].includes(m.state)) setStatus('Engine từ chối lệnh. Xem trạng thái ở tab Auto.');
    } catch { if (run && Date.parse(run.lease.leaseUntil) <= Date.now()) halt('Phiên Mobile hết hạn. Auto đã dừng.'); }
  }
  function fromPanel(raw) {
    if (raw.length > 524288) return;
    try {
      const r = check(), m = JSON.parse(raw);
      if (m.type === 'mobile-settings' && m.config && typeof m.config === 'object' && !Array.isArray(m.config)) {
        const value = JSON.stringify(cleanConfig(m.config)); if (value.length > 131072) throw Error('Cấu hình quá lớn.');
        localStorage.setItem(configKey(r.owner), value);
      } else if (m.type === 'tool-command' && m.message) {
        const { method, ...data } = m.message; if (typeof method !== 'string') return;
        if (method === 'stopAll') send('applyAutomationConfig', { config: { tasks: [], paused: false } }); else send(method, data);
      } else if (m.type === 'apply-all-automation') send('applyAutomationConfig', { config: m.config });
      else if (m.type === 'tool-connection-probe') { if (latestEvent) emit(latestEvent); send('requestAutomationSnapshot'); }
    } catch (e) { const error = e instanceof Error ? e.message : 'Không gửi được lệnh Auto.'; setStatus(error); emit({ type: 'FEATURE_ERROR', error }); }
  }

  // ---- account actions (port of App.tsx accountAction) ----
  async function accountSnapshot(force = false) {
    if (!signedIn) return { signedIn: false, multiProfile: false, update: { currentVersion: VERSION, status: 'Safari Userscripts' } };
    if (force || !accountCache || Date.now() - accountCache.at > 30000) {
      const { info, catalog } = await host('me');
      accountCache = { info, catalog, at: Date.now() };
    }
    const owner = 'ANDROID:' + accountCache.info.user.id, config = loadConfig(owner);
    const schedules = { default: (UI?.policy.features || []).filter(f => config[f.key] === true).map(f => ({ title: f.title, fixed: !f.scheduled, mode: config[f.key + 'DailyScheduleMode'], time: config[f.key + 'DailyStart'], paused: config.__automationPaused === true })) };
    let runtime; const lease = verifiedLease;
    if (lease?.licenseKey === owner) try { runtime = { mode: accessMode(lease).toUpperCase(), expiresAt: lease.expiresAt, capacity: capacity(lease), adFree: lease.adFree }; } catch { /* expired */ }
    return { signedIn: true, multiProfile: false, account: accountCache.info, catalog: accountCache.catalog,
      profiles: [{ id: 'default', name: 'Safari', storeId: '00000000-0000-4000-8000-000000000001' }], activeProfile: 'default', schedules, runtime, options, resources: {},
      update: { currentVersion: VERSION, status: 'Safari: menu VLTK > Game > Cập nhật', available: !!latestVersion && newer(latestVersion, VERSION) } };
  }
  async function accountAction(name, data) {
    if (name === 'snapshot') return accountSnapshot(data.force === true);
    if (name === 'login' || name === 'register') {
      const result = await host('login', { action: name, data });
      halt('Đã đăng nhập Mobile. Vào nhân vật rồi bấm Chạy Auto.'); accountCache = null; verifiedLease = null; signedIn = true; renderGame(); maybeResume();
      return result;
    }
    if (name === 'reset') return host('reset', { data });
    if (name === 'copy') { if (typeof data.text !== 'string' || data.text.length > 256) throw Error('Nội dung sao chép không hợp lệ.'); await navigator.clipboard.writeText(data.text); return { ok: true }; }
    if (name === 'support') { window.open(SUPPORT, '_blank'); return { ok: true }; }
    if (name === 'update') { showTab('game'); await checkUpdate(true); return { ok: true }; }
    if (name === 'options') {
      if (typeof data.eco === 'boolean') options = { ...options, eco: data.eco };
      localStorage.setItem(OPTIONS_KEY, JSON.stringify({ eco: options.eco }));
      return { ok: true, options };
    }
    if (!signedIn) throw Error('Đăng nhập Mobile trước.');
    if (name === 'logout') {
      halt('Đã đăng xuất Mobile; giữ cấu hình và phiên game.'); accountCache = null; verifiedLease = null;
      await host('logout'); signedIn = false; renderGame(); return { ok: true };
    }
    if (name === 'password') {
      const result = await host('password', { data });
      halt('Đã đổi mật khẩu. Hãy đăng nhập lại Mobile.'); signedIn = false; accountCache = null; verifiedLease = null;
      setTimeout(() => accountWin()?.resetMobileAccount?.(), 100); return result;
    }
    if (name === 'recovery') return host('recovery', { data });
    if (name === 'releaseMachine') {
      halt('Đang đổi thiết bị. Phiên Auto trên máy này đã dừng; cấu hình được giữ nguyên.');
      const result=await host('releaseMachine',{data});accountCache=null;verifiedLease=null;renderGame();return result;
    }
    if (name === 'orders') return host('orders');
    if (name === 'checkout') return host('checkout', { data });
    if (name === 'refresh') { if (run) await renew(run.channel); return accountSnapshot(true); }
    if (name === 'play') { await openGame(); return { ok: true }; }
    if (name === 'profiles') {
      if (data.op === 'select' && data.id === 'default') return { ok: true, profiles: (await accountSnapshot()).profiles, activeProfile: 'default' };
      throw Error('Safari dùng một phiên game: chỉ một acc. Dùng app Android/iPhone để chạy nhiều acc.');
    }
    throw Error('Thao tác Mobile không được hỗ trợ trên Safari.');
  }
  async function fromAccount(raw) {
    if (raw.length > 16384) return;
    let id = '';
    try {
      const message = JSON.parse(raw); id = message.id;
      if (typeof id !== 'string' || id.length > 32 || typeof message.action !== 'string') return;
      const result = await accountAction(message.action, message.data || {});
      replyAccount(id, result);
      if (message.action === 'logout') setTimeout(() => accountWin()?.resetMobileAccount?.(), 0);
    } catch (e) {
      replyAccount(id, { error: e instanceof Error ? e.message : 'Không thực hiện được thao tác Mobile.', ...(e && e.status ? { status: e.status, retrySeconds: e.retrySeconds || 30 } : {}) });
    }
  }

  // ---- messages ----
  window.addEventListener('message', e => {
    const d = e.data;
    if (d && d.__vltkUi === 'account' && accountFrame && e.source === accountFrame.contentWindow && typeof d.v === 'string') { void fromAccount(d.v); return; }
    if (d && d.__vltkUi === 'panel' && panelFrame && e.source === panelFrame.contentWindow && typeof d.v === 'string') { fromPanel(d.v); return; }
    if (!allowed(e.origin)) return;
    if (d?.type === 'vltk-frame-hello-v1' && e.source !== window) {
      const same = gameFrame && gameFrame.win === e.source;
      gameFrame = { win: e.source, origin: e.origin, nested: d.nested === true, loaded: d.loaded === true || (same && gameFrame.loaded) };
      renderGame(); maybeResume(); return;
    }
    if (!gameFrame || e.source !== gameFrame.win) return;
    if (d?.type === 'vltk-loaded-v1') { gameFrame.loaded = true; if (d.fresh === false && run && !frameId) halt('Game đã chạy phiên cũ. Bấm Tải lại game rồi Chạy Auto.'); return; }
    if (d?.type === 'vltk-runtime-v1' && typeof d.text === 'string') fromGame(d.text);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { accountWin()?.setNativeVisible?.(false); return; }
    accountWin()?.setNativeVisible?.(tab === 'account' && !$('#vltk-ov').hidden);
    if (run) { if (Date.parse(run.lease.leaseUntil) <= Date.now()) halt('Phiên hết hạn khi Safari ở nền. Bấm Chạy Auto để tiếp tục.'); else void renew(run.channel); }
  });

  // ---- start ----
  showTab('game'); $('#vltk-ov').hidden = true;
  host('init').then(r => {
    signedIn = r.signedIn === true;
    if (!r.gm) setStatus('Userscripts chưa cho kết nối mạng. Cài lại script và cho phép quyền.');
    renderGame(); maybeResume();
  }).catch(e => setStatus(e instanceof Error ? e.message : 'Không khởi động được.'));
  setTimeout(() => void checkUpdate(true), 2500);
}

/* Content-world host: owns the account token, device id, network (GM.xmlHttpRequest),
   lease signature verification and engine decryption. The page world only gets results. */
(() => {
  'use strict';
  if (window.__vltkSafariHostV1) return;
  window.__vltkSafariHostV1 = true;
  const VERSION = '1.6.0';
  const STABLE_BASE = 'https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/';
  const API = 'https://vltk-commercial.vltk-commercial-backend.workers.dev/api/mobile';
  const ASSETS_URL = 'https://raw.githubusercontent.com/letan15798/vltk-control-center-releases/main/safari/assets/vltk-safari-assets-98d3a87692aa8009.json';
  const ASSETS_SHA256 = '98d3a87692aa8009bc9ae3144e34f83394ecb21386762a0623e82baf24012c43';
  const PUBLIC_JWK = {"x":"GTNFNwei2ynBEuupdXC3zs60Z0G1Rdz7H7ZGJHubm0k","y":"4xKefgAUxGIJBprJx7xXhr7Djp_5eHSmVGYia0Pb8F0"};
  const UPDATE_PUBLIC_JWK = {"kty":"EC","crv":"P-256","x":"_oVbvL76zfAsrmG8MXnWL-l0nmxbHceW9jsR4_7tEQM","y":"voybI5wwZTZSs_QgE-DsEtD60HFZNsukWLbWPj6IouQ"};
  const okHost = h => h === 'vltkh5.zalogames.me' || h === 'vltkh5.zagoo.vn' || h.endsWith('.vltkh5.zagoo.vn') || h === 'vltk-h5.z-cdn.me';
  if (location.protocol !== 'https:' || !okHost(location.hostname)) return;
  const inject = env => {
    const s = document.createElement('script');
    s.textContent = '(' + PAGE.toString() + ')(' + JSON.stringify(env) + ');';
    (document.head || document.documentElement).append(s); s.remove();
  };
  if (window !== window.top) { inject({ role: 'frame' }); return; }

  let gmx = null;
  try { if (typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function') gmx = o => GM.xmlHttpRequest(o); } catch { /* ignore */ }
  try { if (!gmx && typeof GM_xmlhttpRequest === 'function') gmx = o => GM_xmlhttpRequest(o); } catch { /* ignore */ }
  const hasGMStore = (() => { try { return typeof GM !== 'undefined' && typeof GM.getValue === 'function' && typeof GM.setValue === 'function'; } catch { return false; } })();
  const LS = 'vltk.safari.host.';
  const storageError = () => Error('Không đọc/lưu được phiên Userscripts. Giữ nguyên dữ liệu, tải lại Safari rồi thử lại; không xóa script hoặc dữ liệu trang.');
  const persisted = async (k, v) => {
    if (!hasGMStore) throw storageError();
    try { await GM.setValue(k, v); if (await GM.getValue(k, null) !== v) throw storageError(); }
    catch { throw storageError(); }
  };
  const store = {
    async get(k) {
      if (!hasGMStore) throw storageError();
      let value; try { value = await GM.getValue(k, null); } catch { throw storageError(); }
      if (value !== null && value !== undefined) return value;
      // Old releases could write here after a temporary GM error. Recover only the
      // requested known key; do not rotate a saved device or scan unrelated data.
      let legacy; try { legacy = localStorage.getItem(LS + k); } catch { return null; }
      if (legacy === null) return null;
      const valid = k === 'device' ? /^[A-F0-9]{64}$/.test(legacy) : (k === 'token' || /^session\.ANDROID_\d+$/.test(k)) && legacy.length > 0 && legacy.length <= 256;
      if (!valid) throw storageError();
      await persisted(k, legacy); return legacy;
    },
    async set(k, v) { await persisted(k, v); },
    async del(k) {
      // Existing explicit logout/password flows only. A tombstone prevents an
      // old localStorage fallback from resurrecting an intentionally ended session.
      await persisted(k, '');
    }
  };
  class ApiError extends Error { constructor(m, status, retry) { super(m); this.status = status; this.retrySeconds = retry; } }
  const request = (method, url, { body, token, timeout = 20000 } = {}) => new Promise((resolve, reject) => {
    if (!gmx) { reject(Error('Userscripts chưa cho kết nối mạng (GM.xmlHttpRequest).')); return; }
    try {
      gmx({ method, url, timeout,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        data: body === undefined ? undefined : JSON.stringify(body),
        onload: r => resolve({ status: r.status, text: String(r.responseText || ''), headers: String(r.responseHeaders || '') }),
        onerror: () => reject(Error('Không kết nối được máy chủ. Kiểm tra mạng.')),
        ontimeout: () => reject(Error('Kết nối quá thời gian. Thử lại bằng tay.')) });
    } catch { reject(Error('Không kết nối được máy chủ.')); }
  });
  const PATHS = /^\/api\/v1\/(account\/(register|login|reset-password|change-password|recovery-code|release-machine|me|logout)|store\/(config|direct-checkouts)|device\/(connect|heartbeat))$/;
  const api = async (path, body, token) => {
    if (!PATHS.test(path)) throw Error('API không được phép.');
    const r = await request(body === undefined ? 'GET' : 'POST', API + path, { body, token });
    if (r.text.length > 131072) throw Error('Phản hồi Mobile quá lớn.');
    let j; try { j = JSON.parse(r.text); } catch { throw new ApiError('Phản hồi máy chủ không hợp lệ.', r.status, 30); }
    if (r.status < 200 || r.status >= 300) {
      const m = /retry-after:\s*(\d+)/i.exec(r.headers);
      throw new ApiError(typeof j?.message === 'string' ? j.message : 'Không kết nối được tài khoản Mobile.', r.status, Math.max(1, Math.min(3600, Number(m?.[1]) || 30)));
    }
    return j;
  };
  // ---- crypto (WebCrypto port of ios-expo/src/security.ts) ----
  const b64 = value => { let s = String(value).replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - s.length % 4) % 4); const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  const sha256 = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
  let pub = null;
  const publicKey = () => pub || (pub = crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: PUBLIC_JWK.x, y: PUBLIC_JWK.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
  const accessMode = (lease, now = Date.now()) => {
    if (Date.parse(lease.leaseUntil) <= now) throw Error('Phiên Mobile hết hạn.');
    return lease.freeMode ? 'free' : lease.basicMode ? 'basic' : lease.expiresAt !== null && Date.parse(lease.expiresAt) <= now ? 'free' : 'vip';
  };
  const verifyLease = async (token, subject, device, now = Date.now()) => {
    if (typeof token !== 'string' || token.length > 32768) throw Error('Phiên Mobile quá lớn.');
    const parts = token.split('.'); if (parts.length !== 2) throw Error('Phiên Mobile không hợp lệ.');
    const raw = b64(parts[0]), sig = b64(parts[1]);
    if (sig.length !== 64) throw Error('Chữ ký Mobile không hợp lệ.');
    if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await publicKey(), sig, raw)) throw Error('Không xác minh được chữ ký Mobile.');
    const p = JSON.parse(new TextDecoder().decode(raw));
    if (p.v !== 1 || p.productPlatform !== 'mobile' || p.engineId !== 'mobile-v1' || !/^ANDROID:\d+$/.test(subject) || p.licenseKey !== subject || p.machineId !== device) throw Error('Phiên không thuộc tài khoản hoặc thiết bị Mobile này.');
    if (!Number.isFinite(Date.parse(p.issuedAt)) || !Number.isFinite(Date.parse(p.leaseUntil)) || Date.parse(p.issuedAt) > now + 60000 || Date.parse(p.leaseUntil) <= now || Date.parse(p.leaseUntil) - Date.parse(p.issuedAt) > 600001) throw Error('Phiên Mobile hết hạn. Kết nối lại.');
    if (typeof p.freeMode !== 'boolean' || typeof p.basicMode !== 'boolean' || !Object.prototype.hasOwnProperty.call(p, 'expiresAt') || p.freeMode && p.basicMode) throw Error('Phiên thiếu thông tin quyền.');
    if (p.expiresAt !== null && (!Number.isFinite(Date.parse(p.expiresAt)) || !p.freeMode && Date.parse(p.expiresAt) <= now)) throw Error('Quyền Mobile đã hết hạn.');
    if (typeof p.assetKey !== 'string' || b64(p.assetKey).length !== 32) throw Error('Khóa engine Mobile không hợp lệ.');
    return Object.freeze(p);
  };
  const validVersion = v => typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v);
  const newerVersion = (a,b) => {const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return false;};
  const ACTIVE_UPDATE = 'update.active.v1', CHECKED_UPDATE = 'update.checked.v1';
  let updateVerifier = null, selection = null, A = null, candidate = null, applyingUpdate = false;
  let updateConsentUntil = 0;
  document.addEventListener('click',e=>{
    const button=e.target?.closest?.('#vltk-update');
    if(e.isTrusted&&button&&button===document.querySelector('#vltk-safari-root #vltk-update'))updateConsentUntil=performance.now()+90000;
  },true);
  const verifyUpdate = async envelope => {
    if (!envelope || typeof envelope.payload !== 'string' || envelope.payload.length > 12000 || typeof envelope.signature !== 'string' || envelope.signature.length > 100) throw Error('Gói cập nhật không hợp lệ.');
    const raw=b64(envelope.payload),sig=b64(envelope.signature);
    if(sig.length!==64||raw.length>8192)throw Error('Chữ ký cập nhật không hợp lệ.');
    updateVerifier ||= crypto.subtle.importKey('jwk',UPDATE_PUBLIC_JWK,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},await updateVerifier,sig,raw))throw Error('Không xác minh được chữ ký cập nhật; giữ bản hiện tại.');
    let m;try{m=JSON.parse(new TextDecoder().decode(raw));}catch{throw Error('Manifest cập nhật không hợp lệ.');}
    if(m.v!==1||m.kind!=='vltk-safari-assets-v1'||!validVersion(m.version)||!validVersion(m.minLoader)||!/^vltk-safari-assets-[a-f0-9]{16}\.json$/.test(m.bundle)||!/^[a-f0-9]{64}$/.test(m.bundleSha256)||m.bundle!=='vltk-safari-assets-'+m.bundleSha256.slice(0,16)+'.json'||!Number.isSafeInteger(m.bundleBytes)||m.bundleBytes<1||m.bundleBytes>2097152)throw Error('Manifest cập nhật không hợp lệ.');
    return m;
  };
  const validateBundle = async (text,m) => {
    if(typeof text!=='string'||text.length>2097152||new TextEncoder().encode(text).length!==m.bundleBytes||await sha256(new TextEncoder().encode(text))!==m.bundleSha256)throw Error('Gói cập nhật sai hash hoặc kích thước; giữ bản hiện tại.');
    let a;try{a=JSON.parse(text);}catch{throw Error('Gói Safari không hợp lệ.');}
    if(a.v!==1||a.publicJwk?.x!==PUBLIC_JWK.x||a.publicJwk?.y!==PUBLIC_JWK.y||!a.policy||!Array.isArray(a.policy.keys)||!Array.isArray(a.policy.methods)||!['account','panel','bootstrap','bridge','engine','cipherSha256','plaintextSha256'].every(k=>typeof a[k]==='string'&&a[k].length>0))throw Error('Gói Safari không đúng hợp đồng bộ nạp.');
    const encrypted=b64(a.engine);if(encrypted.length<37||new TextDecoder().decode(encrypted.subarray(0,8))!=='VLTAJS1\0'||await sha256(encrypted)!==a.cipherSha256)throw Error('Engine cập nhật không khớp.');
    return a;
  };
  const readActiveUpdate = async () => {
    const raw=await store.get(ACTIVE_UPDATE);if(raw===null)return null;
    if(typeof raw!=='string'||raw.length>4194304)throw Error('Bản cập nhật đã lưu không đọc được; giữ nguyên dữ liệu.');
    let record;try{record=JSON.parse(raw);}catch{throw Error('Bản cập nhật đã lưu không đọc được; giữ nguyên dữ liệu.');}
    const manifest=await verifyUpdate(record.envelope);
    if(newerVersion(manifest.minLoader,VERSION))throw Error('Bản đã lưu cần bộ nạp mới hơn; cập nhật VLTK Safari qua Userscripts.');
    return {manifest,envelope:record.envelope,text:record.text,assets:await validateBundle(record.text,manifest)};
  };
  const selectAssets = async () => {
    if(selection)return selection;
    const active=await readActiveUpdate();
    if(active&&!newerVersion(VERSION,active.manifest.version)){selection=active;A=active.assets;}
    else selection={manifest:{version:VERSION,bundleSha256:ASSETS_SHA256},text:null};
    return selection;
  };
  const updateSummary = async manifest => {const current=(await selectAssets()).manifest.version;return {version:manifest.version,available:newerVersion(manifest.version,current),requiresLoader:newerVersion(manifest.minLoader,VERSION)};};
  const checkAssetsUpdate = async (force=false) => {
    await selectAssets();
    if(!force){
      const raw=await store.get(CHECKED_UPDATE);if(raw&&raw.length<20000)try{const c=JSON.parse(raw);if(Number.isFinite(c.at)&&c.at<=Date.now()&&Date.now()-c.at<21600000){const m=await verifyUpdate(c.envelope);candidate={envelope:c.envelope,manifest:m};return updateSummary(m);}}catch{/* Re-fetch an invalid check cache; never activate it. */}
    }
    const r=await request('GET',STABLE_BASE+'updates/safari-assets.json'+(force?'?check='+Date.now():''),{timeout:20000});
    if(r.status!==200||r.text.length>20000)throw Error('Không tải được thông tin cập nhật; bản hiện tại giữ nguyên.');
    let envelope;try{envelope=JSON.parse(r.text);}catch{throw Error('Thông tin cập nhật không hợp lệ.');}
    const manifest=await verifyUpdate(envelope);candidate={envelope,manifest};
    try{await store.set(CHECKED_UPDATE,JSON.stringify({at:Date.now(),envelope}));}catch{throw Error('Không lưu được thông tin cập nhật; tài khoản và cấu hình giữ nguyên.');}
    return updateSummary(manifest);
  };
  const requireCurrentAssets = async () => {
    // The existing page check/heartbeat supplies the candidate; refresh before authorizing.
    const state=await checkAssetsUpdate(true);
    if(state.available||state.requiresLoader)throw Error('Cập nhật v'+state.version+' trước khi chạy Auto. Giữ nguyên tài khoản và cấu hình.');
  };
  const applyAssetsUpdate = async () => {
    if(!updateConsentUntil||performance.now()>updateConsentUntil)throw Error('Bấm nút Cập nhật trong tab Game để áp dụng bản mới.');
    updateConsentUntil=0;
    if(applyingUpdate)throw Error('Đang cập nhật; vui lòng chờ.');applyingUpdate=true;
    try{
      await selectAssets();
      if(!candidate||!(await updateSummary(candidate.manifest)).available)await checkAssetsUpdate(true);
      const next=candidate,summary=await updateSummary(next.manifest);
      if(summary.requiresLoader||!summary.available)return {...summary,updated:false};
      const r=await request('GET',STABLE_BASE+'assets/'+next.manifest.bundle,{timeout:60000});
      if(r.status!==200)throw Error('Không tải được bản mới; bản hiện tại giữ nguyên.');
      await validateBundle(r.text,next.manifest);
      const latest=await readActiveUpdate();
      if(latest&&newerVersion(latest.manifest.version,next.manifest.version))throw Error('Tab khác đã có bản mới hơn; tải lại game.');
      // One verified record commits the bundle+signature together; no auth/config key is changed.
      try{await store.set(ACTIVE_UPDATE,JSON.stringify({envelope:next.envelope,text:r.text}));}catch{throw Error('Không lưu được bản cập nhật; bản đang chạy, tài khoản và cấu hình giữ nguyên. Thử lại bằng tay.');}
      return {...summary,updated:true};
    }finally{applyingUpdate=false;}
  };
  const assets = async () => {
    await selectAssets();
    if (A) return A;
    const r = await request('GET', ASSETS_URL, { timeout: 90000 });
    if (r.status !== 200) throw Error('Không tải được gói Safari (' + r.status + ').');
    if (await sha256(new TextEncoder().encode(r.text)) !== ASSETS_SHA256) throw Error('Gói Safari không khớp bản đã kiểm. Bấm Cập nhật script.');
    const j = JSON.parse(r.text);
    if (j.publicJwk?.x !== PUBLIC_JWK.x || j.publicJwk?.y !== PUBLIC_JWK.y) throw Error('Khóa xác minh không khớp.');
    A = j; return A;
  };
  const decryptEngine = async lease => {
    accessMode(lease);
    const a = await assets(), bytes = b64(a.engine), key = b64(lease.assetKey);
    if (bytes.length < 37 || await sha256(bytes) !== a.cipherSha256 || new TextDecoder().decode(bytes.subarray(0, 8)) !== 'VLTAJS1\0') throw Error('Gói engine Mobile không khớp bản đã kiểm.');
    const sealed = new Uint8Array(bytes.length - 20); sealed.set(bytes.subarray(36)); sealed.set(bytes.subarray(20, 36), bytes.length - 36);
    let plain;
    try {
      const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
      plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(8, 20), additionalData: bytes.subarray(0, 8), tagLength: 128 }, k, sealed));
    } catch { throw Error('Không giải mã được engine Mobile.'); } finally { key.fill(0); }
    try {
      if (await sha256(plain) !== a.plaintextSha256) throw Error('Engine Mobile sai nguồn.');
      return new TextDecoder().decode(plain);
    } finally { plain.fill(0); }
  };
  // ---- host state ----
  let owner = null, lease = null, sessionGeneration=0, deviceChanging=false;
  let sessionCommit=Promise.resolve();
  const commitDevice=fn=>{const result=sessionCommit.then(fn);sessionCommit=result.catch(()=>{});return result;};
  const need = async () => { const t = await store.get('token'); if (!t) throw Error('Đăng nhập Mobile trước.'); return t; };
  const deviceId = async () => {
    const saved = await store.get('device');
    if (saved !== null && saved !== undefined) {
      if (typeof saved === 'string' && /^[A-F0-9]{64}$/.test(saved)) return saved;
      throw storageError(); // Never silently replace an existing malformed identity.
    }
    const next = hex(crypto.getRandomValues(new Uint8Array(32))).toUpperCase(); await store.set('device', next); return next;
  };
  const sessionKey = o => 'session.' + o.replace(/[^A-Za-z0-9_-]/g, '_');
  const publicLease = l => { const { assetKey, ...rest } = l; return rest; };
  const ops = {
    async init() { return { signedIn: !!(await store.get('token')), gm: !!gmx, version: (await selectAssets()).manifest.version }; },
    async checkUpdate({force}) { return checkAssetsUpdate(force===true); },
    async applyUpdate() { return applyAssetsUpdate(); },
    async assets() { const { account, panel, policy } = await assets(); return { account, panel, policy }; },
    async login({ action, data }) {
      sessionGeneration++;
      if (action !== 'login' && action !== 'register') throw Error('Thao tác không hợp lệ.');
      const r = await api('/api/v1/account/' + action, data);
      if (typeof r.token !== 'string' || r.token.length > 256) throw Error('Phiên đăng nhập không hợp lệ.');
      await store.set('token', r.token); owner = null; lease = null;
      return { ok: true, ...(r.recoveryCode ? { recoveryCode: r.recoveryCode } : {}) };
    },
    async reset({ data }) { return api('/api/v1/account/reset-password', data); },
    async me() {
      const t = await need();
      const [info, catalog] = await Promise.all([api('/api/v1/account/me', undefined, t), api('/api/v1/store/config')]);
      if (!Number.isSafeInteger(info?.user?.id) || info.user.id <= 0 || !catalog?.packages || typeof catalog.packages !== 'object') throw Error('Phản hồi tài khoản Mobile không hợp lệ.');
      owner = 'ANDROID:' + info.user.id; return { info, catalog };
    },
    async logout() {
      sessionGeneration++;
      const t = await store.get('token');
      if (owner) {const previousOwner=owner;await commitDevice(()=>store.del(sessionKey(previousOwner)));}
      await store.del('token'); owner = null; lease = null;
      if (t) api('/api/v1/account/logout', {}, t).catch(() => {});
      return { ok: true };
    },
    async password({ data }) { sessionGeneration++;const r = await api('/api/v1/account/change-password', data, await need()); await store.del('token'); owner = null; lease = null; return r; },
    async releaseMachine({data}) {
      if(deviceChanging)throw Error('Đang đổi thiết bị.');
      deviceChanging=true;const ticket=++sessionGeneration;
      try{const t=await need();if(!owner)await ops.me();const previousOwner=owner;
        const result=await api('/api/v1/account/release-machine',data,t);
        if(ticket!==sessionGeneration)throw Error('Phiên tài khoản đã thay đổi.');
        await commitDevice(async()=>{if(ticket!==sessionGeneration)throw Error('Phiên tài khoản đã thay đổi.');if(previousOwner)await store.del(sessionKey(previousOwner));lease=null;});return result;
      }finally{deviceChanging=false;}
    },
    async recovery({ data }) { return api('/api/v1/account/recovery-code', data, await need()); },
    async orders() { return api('/api/v1/store/direct-checkouts', undefined, await need()); },
    async checkout({ data }) { return api('/api/v1/store/direct-checkouts', data, await need()); },
    async authorize({ subject }) {
      if(deviceChanging)throw Error('Đang đổi thiết bị.');const ticket=sessionGeneration;
      await requireCurrentAssets();
      const token = await need();
      if (!owner) await ops.me();
      if (subject !== owner) throw Error('Phiên không thuộc tài khoản Mobile đang đăng nhập.');
      const authorizedOwner=owner,device = await deviceId(), previous = await store.get(sessionKey(authorizedOwner));
      const body = { engineId: 'mobile-v1', machineId: device, machineName: 'Mobile · Safari', appVersion: (await selectAssets()).manifest.version, profileCount: 1, supportSyncVersion: 0, toolbarSyncVersion: 0, backgroundSyncVersion: 1 };
      let result;
      try { result = await api('/api/v1/device/' + (previous ? 'heartbeat' : 'connect'), body, previous || token); }
      catch (e) { if (previous && e instanceof ApiError && e.status === 401) result = await api('/api/v1/device/connect', body, token); else throw e; }
      const next = await verifyLease(result.leaseToken, authorizedOwner, device);
      if(deviceChanging||ticket!==sessionGeneration)throw Error('Phiên thiết bị đã thay đổi.');
      if (result.licenseKey !== authorizedOwner) throw Error('Phiên trả về không khớp tài khoản Mobile đang đăng nhập.');
      await commitDevice(async()=>{
        if(deviceChanging||ticket!==sessionGeneration||owner!==authorizedOwner)throw Error('Phiên thiết bị đã thay đổi.');
        if (typeof result.deviceToken === 'string' && result.deviceToken.length <= 256) await store.set(sessionKey(authorizedOwner), result.deviceToken);
        else if (!previous) throw Error('Thiếu phiên thiết bị Mobile.');
        if(deviceChanging||ticket!==sessionGeneration)throw Error('Phiên thiết bị đã thay đổi.');lease=next;
      });return { lease: publicLease(next) };
    },
    async engine({ channel, observeMs }) {
      if(!candidate)throw Error('Kiểm tra cập nhật trước khi chạy Auto.');
      const state=await updateSummary(candidate.manifest);
      if(state.available||state.requiresLoader)throw Error('Cập nhật bản mới trước khi chạy Auto.');
      if (!lease) throw Error('Chưa xác thực phiên Mobile.');
      if (typeof channel !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(channel)) throw Error('Kênh không hợp lệ.');
      const a = await assets(), engine = await decryptEngine(lease);
      const source = a.bootstrap.replace('/*__MOBILE_BRIDGE__*/', () => a.bridge).replace('/*__MOBILE_ENGINE__*/', () => engine);
      return { script: '(()=>{' + source + '\nbootstrap(' + [channel, Date.parse(lease.leaseUntil), observeMs === 8000 ? 8000 : 3000].map(x => JSON.stringify(x)).join(',') + ');})();' };
    }
  };
  document.addEventListener('vltk-host-req-v1', async e => {
    let q; try { q = JSON.parse(e.detail); } catch { return; }
    if (!q || typeof q.nonce !== 'string' || q.nonce.length > 64 || !Object.prototype.hasOwnProperty.call(ops, q.op)) return;
    let reply;
    try { reply = { nonce: q.nonce, ok: true, result: await ops[q.op](q.args || {}) }; }
    catch (err) { reply = { nonce: q.nonce, ok: false, error: err instanceof Error ? err.message : 'Không thực hiện được.', status: err?.status, retrySeconds: err?.retrySeconds }; }
    document.dispatchEvent(new CustomEvent('vltk-host-res-v1', { detail: JSON.stringify(reply) }));
  });
  selectAssets().then(s=>inject({role:'top',version:s.manifest.version,stableBase:STABLE_BASE})).catch(()=>inject({role:'top',version:VERSION,stableBase:STABLE_BASE}));
})();
