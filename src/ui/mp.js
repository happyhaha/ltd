// Устойчивый мультиплеер на двоих через PeerJS (4-значный код комнаты).
// Использует Google/Cloudflare STUN + рабочие TURN-релеи OpenRelay (UDP/TCP/TLS 80/443),
// так как встроенные TURN-домены PeerJS закрыты (ENOTFOUND).
// Переживает сворачивание браузера (WhatsApp) с принудительным обновлением «залипшего»
// вебсокета хоста без смены кода комнаты и возвратом в текущую волну без сброса партии.
const MP = (function () {
  'use strict';

  const NET_VER = 'v3';
  const OPENRELAY_SECRET = 'openrelayprojectsecret';

  // Компактный синхронный HMAC-SHA1 -> Base64 для динамических TURN-учёток Coturn (RFC 5389/5766)
  function sha1Bytes(bytes) {
    const ml = bytes.length * 8;
    const len = ((bytes.length + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(len);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(len - 8, Math.floor(ml / 0x100000000), false);
    dv.setUint32(len - 4, ml >>> 0, false);

    let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
    const w = new Int32Array(80);
    for (let i = 0; i < len; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = dv.getInt32(i + t * 4, false);
      for (let t = 16; t < 80; t++) {
        const n = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16];
        w[t] = (n << 1) | (n >>> 31);
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let t = 0; t < 80; t++) {
        let f, k;
        if (t < 20) { f = (b & c) | ((~b) & d); k = 0x5a827999; }
        else if (t < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
        else if (t < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
        else { f = b ^ c ^ d; k = 0xca62c1d6; }
        const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) | 0;
        e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = tmp;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    const out = new Uint8Array(20);
    const odv = new DataView(out.buffer);
    odv.setInt32(0, h0, false); odv.setInt32(4, h1, false); odv.setInt32(8, h2, false);
    odv.setInt32(12, h3, false); odv.setInt32(16, h4, false);
    return out;
  }

  function strToUtf8(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 128) out.push(c);
      else if (c < 2048) { out.push(192 | (c >> 6), 128 | (c & 63)); }
      else { out.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); }
    }
    return new Uint8Array(out);
  }

  function bytesToBase64(bytes) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let res = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      const n = (a << 16) | (b << 8) | c;
      res += chars[(n >> 18) & 63] + chars[(n >> 12) & 63]
        + (i + 1 < bytes.length ? chars[(n >> 6) & 63] : '=')
        + (i + 2 < bytes.length ? chars[n & 63] : '=');
    }
    return res;
  }

  function hmacSha1Base64(keyStr, msgStr) {
    let key = strToUtf8(keyStr);
    if (key.length > 64) key = sha1Bytes(key);
    const ipad = new Uint8Array(64);
    const opad = new Uint8Array(64);
    ipad.fill(0x36);
    opad.fill(0x5c);
    for (let i = 0; i < key.length; i++) {
      ipad[i] ^= key[i];
      opad[i] ^= key[i];
    }
    const msg = strToUtf8(msgStr);
    const inner = new Uint8Array(64 + msg.length);
    inner.set(ipad);
    inner.set(msg, 64);
    const innerHash = sha1Bytes(inner);
    const outer = new Uint8Array(84);
    outer.set(opad);
    outer.set(innerHash, 64);
    return bytesToBase64(sha1Bytes(outer));
  }

  function buildIceServers() {
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const username = exp + ':cooptd';
    const credential = hmacSha1Base64(OPENRELAY_SECRET, username);
    return [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'turn:staticauth.openrelay.metered.ca:80', username, credential },
      { urls: 'turn:staticauth.openrelay.metered.ca:80?transport=tcp', username, credential },
      { urls: 'turn:staticauth.openrelay.metered.ca:443', username, credential },
      { urls: 'turn:staticauth.openrelay.metered.ca:443?transport=tcp', username, credential },
      { urls: 'turns:staticauth.openrelay.metered.ca:443?transport=tcp', username, credential },
    ];
  }

  let peer = null;
  let peerReady = false;
  let peerCreatedAt = 0;
  let conn = null;
  let connStartedAt = 0;
  let role = null; // 'host' | 'guest'
  let code = null;
  let mapId = 'circle';
  let creepLimit = 80;
  let difficulty = 'normal';
  let seed = 12345;
  let hooks = null;

  let closed = true;
  let linked = false;
  let matchStarted = false;
  let matchStartedAt = 0;
  let codeLocked = false;
  let lastRecvAt = 0;
  let wasHidden = false;
  let lastDiag = '';

  let retryTimer = null;
  let dialWatchdog = null;
  let reopenTimer = null;
  let hbTimer = null;
  let lifecycleBound = false;

  const newCode = () => String(1000 + Math.floor(Math.random() * 9000));
  const peerIdFor = c => 'cooptd-v1-' + String(c).trim();
  const shareUrl = c => location.href.split('#')[0] + '#r-' + c;

  function emitDiag(text) {
    lastDiag = text || '';
    if (hooks && hooks.onDiag) hooks.onDiag(lastDiag, NET_VER);
  }

  function clearTimers() {
    clearTimeout(retryTimer); retryTimer = null;
    clearTimeout(dialWatchdog); dialWatchdog = null;
    clearTimeout(reopenTimer); reopenTimer = null;
  }

  function stopHeartbeat() {
    clearInterval(hbTimer);
    hbTimer = null;
  }

  // Явно задаём STUN + рабочие TURN-серверы OpenRelay (т.к. встроенные TURN PeerJS закрыты).
  function peerOpts() {
    const q = new URLSearchParams(location.search);
    const base = {
      config: { iceServers: buildIceServers() },
    };
    if (q.get('peerhost')) {
      base.host = q.get('peerhost');
      base.port = +q.get('peerport') || 9000;
      base.path = '/';
      base.secure = false;
    }
    return base;
  }

  function destroyPeerOnly() {
    clearTimeout(reopenTimer); reopenTimer = null;
    peerReady = false;
    peerCreatedAt = 0;
    const oldPeer = peer;
    peer = null;
    if (oldPeer) {
      try { oldPeer.removeAllListeners && oldPeer.removeAllListeners(); } catch (e) {}
      try { oldPeer.destroy(); } catch (e) {}
    }
  }

  function closeConnOnly() {
    clearTimeout(dialWatchdog); dialWatchdog = null;
    const oldConn = conn;
    conn = null;
    connStartedAt = 0;
    linked = false;
    if (oldConn) {
      try { oldConn.close(); } catch (e) {}
    }
  }

  function leave() {
    closed = true;
    linked = false;
    peerReady = false;
    peerCreatedAt = 0;
    matchStarted = false;
    matchStartedAt = 0;
    codeLocked = false;
    lastDiag = '';
    clearTimers();
    stopHeartbeat();
    closeConnOnly();
    destroyPeerOnly();
    role = null;
    code = null;
    try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) {}
  }

  function send(msg) {
    if (conn && conn.open) {
      try { conn.send(msg); return true; } catch (e) {}
    }
    return false;
  }

  function sendHostStartOrResume() {
    if (role !== 'host' || !conn || !conn.open) return '';
    if (!matchStarted) {
      matchStarted = true;
      matchStartedAt = Date.now();
      seed = 1000 + Math.floor(Math.random() * 900000);
      send({ t: 'start', mapId, seed, code, creepLimit, difficulty });
      if (hooks && hooks.onStart) hooks.onStart({ role: 'host', mapId, seed, code, creepLimit, difficulty });
      return 'start';
    }
    const snap = hooks && hooks.getResumeSnap ? hooks.getResumeSnap() : null;
    send({ t: 'resume', mapId, seed, code, creepLimit, difficulty, snap });
    return 'resume';
  }

  function scheduleDial(delayMs) {
    if (closed || role !== 'guest') return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!closed && role === 'guest' && !linked) {
        if (!peer || peer.destroyed) openGuestPeer();
        else if (peer.disconnected) {
          peerReady = false;
          try { peer.reconnect(); } catch (e) { openGuestPeer(); }
          scheduleDial(2200);
        } else if (peerReady) {
          dialGuest();
        }
      }
    }, delayMs);
  }

  function attachConn(c) {
    if (!c) return;
    if (conn && conn !== c) {
      const old = conn;
      conn = null;
      try { old.close(); } catch (e) {}
    }
    conn = c;
    connStartedAt = Date.now();
    clearTimeout(dialWatchdog);

    if (role === 'guest') {
      // 12с достаточно для мобильного TURN-рукопожатия, но не даёт зависнуть навсегда если хост в WhatsApp
      dialWatchdog = setTimeout(() => {
        dialWatchdog = null;
        if (conn === c && !c.open && !closed) {
          emitDiag('Таймаут канала — пробуем снова…');
          closeConnOnly();
          if (hooks && hooks.onStatus) hooks.onStatus('waiting');
          scheduleDial(1800);
        }
      }, 12000);
    }

    let opened = false;
    let connSynced = false;
    let connResumed = false;
    let hostReconnectedNotified = false;
    const onOpen = () => {
      if (opened || conn !== c || closed) return;
      opened = true;
      clearTimeout(dialWatchdog); dialWatchdog = null;
      clearTimeout(retryTimer); retryTimer = null;
      linked = true;
      lastRecvAt = Date.now();
      emitDiag('Канал открыт — запуск игры…');

      if (role === 'host') {
        const kind = sendHostStartOrResume();
        if (kind === 'resume' && !hostReconnectedNotified) {
          hostReconnectedNotified = true;
          if (hooks && hooks.onStatus) hooks.onStatus('reconnected');
        }
      } else if (role === 'guest') {
        if (!connSynced) send({ t: 'hello', started: matchStarted });
      }
      if (hooks && hooks.onStatus) hooks.onStatus('connected');
    };

    c.on('open', onOpen);

    c.on('iceStateChanged', st => {
      if (conn !== c || closed) return;
      if (!linked) emitDiag('Шаг 3/3: канал WebRTC (' + st + ')');
      if (role === 'guest' && !linked && st === 'failed') {
        emitDiag('Канал ICE не прошёл — повторяем…');
        closeConnOnly();
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        scheduleDial(1200);
      }
    });

    c.on('data', d => {
      if (conn !== c || !d || typeof d !== 'object') return;
      lastRecvAt = Date.now();
      if (d.t === 'ping') {
        send({ t: 'pong', ts: d.ts });
        return;
      }
      if (d.t === 'pong') return;

      if (d.t === 'hello' && role === 'host') {
        if (!matchStarted) {
          sendHostStartOrResume();
        } else if (!d.started && (Date.now() - matchStartedAt < 5000)) {
          // Гость не успел принять самый первый пакет start при открытии канала — дублируем его
          send({ t: 'start', mapId, seed, code, creepLimit, difficulty });
        } else {
          const snap = hooks && hooks.getResumeSnap ? hooks.getResumeSnap() : null;
          send({ t: 'resume', mapId, seed, code, creepLimit, difficulty, snap });
          if (!hostReconnectedNotified) {
            hostReconnectedNotified = true;
            if (hooks && hooks.onStatus) hooks.onStatus('reconnected');
          }
        }
        return;
      }

      if (d.t === 'start' && role === 'guest') {
        connSynced = true;
        if (matchStarted && seed === d.seed) return;
        mapId = d.mapId || 'circle';
        creepLimit = Number(d.creepLimit) || 80;
        difficulty = d.difficulty || 'normal';
        seed = d.seed || 12345;
        matchStarted = true;
        try { history.replaceState(null, '', shareUrl(code)); } catch (e) {}
        if (hooks && hooks.onStart) hooks.onStart({ role: 'guest', mapId, seed, code, creepLimit, difficulty });
      } else if (d.t === 'resume' && role === 'guest') {
        connSynced = true;
        if (connResumed) return;
        connResumed = true;
        mapId = d.mapId || mapId;
        creepLimit = Number(d.creepLimit) || creepLimit;
        difficulty = d.difficulty || difficulty;
        seed = d.seed || seed;
        const wasInMatch = matchStarted;
        matchStarted = true;
        try { history.replaceState(null, '', shareUrl(code)); } catch (e) {}
        if (hooks && hooks.onResume) {
          hooks.onResume({ role: 'guest', mapId, seed, code, creepLimit, difficulty, snap: d.snap, wasInMatch });
        }
      } else if (d.t === 'snap' && role === 'guest') {
        if (hooks && hooks.onSnap) hooks.onSnap(d.snap);
      } else if (d.t === 'cmd' && role === 'host') {
        if (hooks && hooks.onGuestCmd) hooks.onGuestCmd(d.act);
      } else if (d.t === 'restart' && role === 'guest') {
        creepLimit = Number(d.creepLimit) || creepLimit;
        difficulty = d.difficulty || difficulty;
        seed = d.seed || seed;
        matchStarted = true;
        if (hooks && hooks.onRestart) hooks.onRestart(d.mapId, d.seed, creepLimit, difficulty);
      }
    });

    const handleDrop = err => {
      if (conn !== c) return;
      if (err && !linked) emitDiag('Канал сброшен: ' + (err.type || err.message || 'error'));
      clearTimeout(dialWatchdog); dialWatchdog = null;
      const wasLinked = linked;
      linked = false;
      conn = null;
      connStartedAt = 0;
      if (closed) return;
      if (wasLinked && hooks && hooks.onStatus) hooks.onStatus('disconnected');
      if (role === 'guest') {
        scheduleDial(wasLinked ? 1200 : 2000);
      }
    };

    c.on('close', () => handleDrop(null));
    c.on('error', err => handleDrop(err));
    if (c.open) onOpen();
  }

  function openHostPeer() {
    if (closed || role !== 'host') return;
    destroyPeerOnly();
    emitDiag('Подключаем комнату к серверу…');

    if (typeof Peer === 'undefined') {
      emitDiag('PeerJS не загрузился');
      if (hooks && hooks.onError) hooks.onError('PeerJS не загрузился');
      return;
    }

    let p;
    try {
      p = new Peer(peerIdFor(code), peerOpts());
    } catch (e) {
      emitDiag('Ошибка запуска сети — повторяем…');
      if (!closed) {
        reopenTimer = setTimeout(() => openHostPeer(), 2200);
      }
      return;
    }
    peer = p;
    peerReady = false;
    peerCreatedAt = Date.now();

    p.on('open', () => {
      if (peer !== p || closed) return;
      peerReady = true;
      emitDiag('Комната в сети — ждём друга');
      const firstTime = !codeLocked;
      codeLocked = true;
      if (firstTime && hooks && hooks.onHostReady) {
        hooks.onHostReady(code, mapId, creepLimit, difficulty);
      } else if (!firstTime && hooks && hooks.onStatus) {
        hooks.onStatus('signaling_ready');
      }
    });

    p.on('connection', c => {
      if (peer !== p || closed) return;
      const oldHealthy = matchStarted && conn && conn.open && (Date.now() - lastRecvAt < 2500);
      if (oldHealthy && c.peer !== conn.peer) {
        try { c.close(); } catch (e) {}
        return;
      }
      emitDiag('Друг подключается — открываем канал…');
      attachConn(c);
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      emitDiag('Переподключаем комнату к серверу…');
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        if (peer !== p || closed) return;
        try {
          if (!p.destroyed && p.disconnected) p.reconnect();
        } catch (e) {
          openHostPeer();
        }
      }, 1000);
    });

    p.on('close', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      emitDiag('Соединение закрыто — восстанавливаем…');
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => openHostPeer(), 1800);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'unavailable-id') {
        peerReady = false;
        if (!codeLocked) {
          code = newCode();
          openHostPeer();
        } else {
          // Возврат из WhatsApp: ждём освобождения того же кода на сервере PeerJS
          emitDiag('Освобождаем код ' + code + ' после возврата…');
          clearTimeout(reopenTimer);
          reopenTimer = setTimeout(() => openHostPeer(), 2500);
        }
        return;
      }
      emitDiag('Ошибка сервера: ' + (t || 'peer'));
      if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'disconnected') {
        peerReady = false;
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          if (peer === p && !closed) {
            if (!p.destroyed && p.disconnected) {
              try { p.reconnect(); return; } catch (err) {}
            }
            openHostPeer();
          }
        }, 2000);
        return;
      }
      if (hooks && hooks.onError) hooks.onError('Ошибка сети: ' + (t || 'peer'));
    });
  }

  function dialGuest() {
    if (closed || role !== 'guest' || linked) return;
    if (!peer || peer.destroyed) { openGuestPeer(); return; }
    if (peer.disconnected) {
      peerReady = false;
      emitDiag('Восстанавливаем связь с сервером…');
      try { peer.reconnect(); } catch (e) { openGuestPeer(); }
      scheduleDial(2000);
      return;
    }
    if (!peerReady) {
      // Сигналинг ещё открывается — дождёмся события p.on('open'), оно само вызовет dialGuest()
      return;
    }
    if (conn && !conn.open) {
      return;
    }
    emitDiag('Шаг 2/3: запрос в комнату ' + code + '…');
    try {
      attachConn(peer.connect(peerIdFor(code), { reliable: true }));
    } catch (e) {
      emitDiag('Ошибка вызова комнаты — повторяем…');
      scheduleDial(2000);
    }
  }

  function openGuestPeer() {
    if (closed || role !== 'guest') return;
    destroyPeerOnly();
    emitDiag('Шаг 1/3: подключение к серверу…');

    if (typeof Peer === 'undefined') {
      emitDiag('PeerJS не загрузился');
      if (hooks && hooks.onError) hooks.onError('PeerJS не загрузился');
      return;
    }

    let p;
    try {
      p = new Peer(peerOpts());
    } catch (e) {
      emitDiag('Ошибка запуска сети — повторяем…');
      scheduleDial(2000);
      return;
    }
    peer = p;
    peerReady = false;
    peerCreatedAt = Date.now();

    p.on('open', () => {
      if (peer !== p || closed) return;
      peerReady = true;
      emitDiag('Шаг 2/3: сервер готов, ищем ' + code + '…');
      if (hooks && hooks.onStatus) hooks.onStatus('connecting');
      dialGuest();
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      emitDiag('Сервер отключился — переподключаемся…');
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        if (peer !== p || closed) return;
        try {
          if (!p.destroyed && p.disconnected) p.reconnect();
        } catch (e) {
          openGuestPeer();
        }
      }, 1000);
    });

    p.on('close', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      emitDiag('Канал закрыт — пробуем снова…');
      scheduleDial(1800);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'peer-unavailable') {
        emitDiag('Комната ' + code + ' не в сети — ждём хоста…');
        closeConnOnly();
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        scheduleDial(2200);
        return;
      }
      emitDiag('Ошибка сети: ' + (t || 'peer') + ' — повторяем…');
      if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'disconnected') {
        peerReady = false;
        closeConnOnly();
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          if (peer === p && !closed) openGuestPeer();
        }, 2200);
        return;
      }
      if (hooks && hooks.onStatus) hooks.onStatus('waiting');
      scheduleDial(2500);
    });
  }

  function startHeartbeat() {
    stopHeartbeat();
    hbTimer = setInterval(() => {
      if (closed || !role) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const now = Date.now();
      if (linked && conn && conn.open) {
        if (role === 'guest' && !matchStarted) {
          send({ t: 'hello', started: false });
        }
        send({ t: 'ping', ts: now });
        if (lastRecvAt > 0 && now - lastRecvAt > 8500) {
          closeConnOnly();
          if (hooks && hooks.onStatus) hooks.onStatus('disconnected');
          if (role === 'guest') scheduleDial(600);
          else revive(true);
        }
        return;
      }

      if (!peer || peer.destroyed) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
      } else if (peer.disconnected) {
        peerReady = false;
        try { peer.reconnect(); } catch (e) {
          if (role === 'host') openHostPeer();
          else openGuestPeer();
        }
      } else if (!peerReady && peerCreatedAt > 0 && (now - peerCreatedAt > 12000)) {
        // Сигналинг завис при открытии — пересоздаём подключение
        if (role === 'host') openHostPeer();
        else openGuestPeer();
      } else if (role === 'guest' && peerReady && !conn) {
        dialGuest();
      }
    }, 2200);
  }

  function revive(force) {
    if (closed || !role) return;
    if (linked) {
      lastRecvAt = Math.min(lastRecvAt || Date.now(), Date.now() - 4500);
      send({ t: 'ping', ts: Date.now() });
    }
    if (!peer || peer.destroyed) {
      if (role === 'host') openHostPeer();
      else openGuestPeer();
      return;
    }
    if (peer.disconnected) {
      peerReady = false;
      try {
        peer.reconnect();
      } catch (e) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
        return;
      }
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        if (!closed && peer && peer.disconnected) {
          if (role === 'host') openHostPeer();
          else openGuestPeer();
        }
      }, 3000);
      return;
    }
    if (!peerReady) {
      if (force || (peerCreatedAt > 0 && Date.now() - peerCreatedAt > 8000)) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
      }
      return;
    }
    if (role === 'host' && !linked) {
      // На телефоне после возврата из WhatsApp вебсокет часто «залипает» (disconnected=false).
      // Принудительно освежаем сигналинг с тем же 4-значным кодом комнаты.
      if (typeof peer.disconnect === 'function') {
        const p = peer;
        peerReady = false;
        emitDiag('Обновляем связь комнаты…');
        try { p.disconnect(); } catch (e) {}
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          if (peer === p && !closed && !p.destroyed) {
            try { p.reconnect(); } catch (e) { openHostPeer(); }
          }
        }, 350);
      }
      return;
    }
    if (role === 'guest' && !linked) {
      // Не обрываем свежую попытку подключения (меньше 5с), если только пользователь не нажал «Попробовать сейчас»
      const connFresh = conn && !conn.open && connStartedAt > 0 && (Date.now() - connStartedAt < 5000);
      if (force || !connFresh) {
        closeConnOnly();
        scheduleDial(350);
      }
    }
  }

  function bindLifecycle() {
    if (lifecycleBound || typeof window === 'undefined') return;
    lifecycleBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        wasHidden = true;
      } else if (wasHidden) {
        wasHidden = false;
        revive(false);
      }
    });
    window.addEventListener('pageshow', e => {
      if (e && e.persisted) revive(false);
    });
    window.addEventListener('online', () => revive(true));
  }

  function init(h) {
    hooks = h;
    bindLifecycle();
  }

  function hostRoom(chosenMap, desiredCode, chosenLimit, chosenDiff) {
    leave();
    closed = false;
    role = 'host';
    mapId = chosenMap || 'circle';
    creepLimit = Number(chosenLimit) || 80;
    difficulty = chosenDiff || 'normal';
    code = desiredCode || newCode();
    codeLocked = false;
    matchStarted = false;
    matchStartedAt = 0;
    lastRecvAt = Date.now();
    openHostPeer();
    startHeartbeat();
    return code;
  }

  function joinRoom(inputCode) {
    const clean = String(inputCode || '').replace(/\D/g, '').slice(0, 4);
    if (clean.length !== 4) {
      if (hooks && hooks.onError) hooks.onError('Введи 4 цифры кода');
      return;
    }
    leave();
    closed = false;
    role = 'guest';
    code = clean;
    matchStarted = false;
    matchStartedAt = 0;
    lastRecvAt = Date.now();
    openGuestPeer();
    startHeartbeat();
  }

  function sendSnap(snap) {
    if (role === 'host') send({ t: 'snap', snap });
  }

  function sendCmd(act) {
    if (role === 'guest') return send({ t: 'cmd', act });
    return false;
  }

  function sendRestart(newMapId, newSeed, newLimit, newDiff) {
    if (role === 'host') {
      mapId = newMapId;
      creepLimit = Number(newLimit) || creepLimit;
      difficulty = newDiff || difficulty;
      seed = newSeed;
      matchStarted = true;
      matchStartedAt = Date.now();
      send({ t: 'restart', mapId: newMapId, seed: newSeed, creepLimit, difficulty });
    }
  }

  return {
    init,
    newCode,
    shareUrl,
    hostRoom,
    joinRoom,
    leave,
    revive,
    sendSnap,
    sendCmd,
    sendRestart,
    isConnected: () => linked,
    isPeerReady: () => peerReady,
    isMatchStarted: () => matchStarted,
    getRole: () => role,
    getCode: () => code,
    getDiag: () => lastDiag,
    getNetVer: () => NET_VER,
  };
})();
