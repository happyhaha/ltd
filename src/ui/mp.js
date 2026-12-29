// Устойчивый мультиплеер на двоих через PeerJS (4-значный код комнаты).
// Сохраняет встроенные TURN-серверы PeerJS (критично для мобильного 4G/5G NAT),
// ждёт готовности сигналинга (peerReady), переживает сворачивание браузера (WhatsApp)
// с сохранением того же кода комнаты и возвратом в текущую волну без сброса партии.
const MP = (function () {
  'use strict';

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

  let retryTimer = null;
  let dialWatchdog = null;
  let reopenTimer = null;
  let hbTimer = null;
  let lifecycleBound = false;

  const newCode = () => String(1000 + Math.floor(Math.random() * 9000));
  const peerIdFor = c => 'cooptd-v1-' + String(c).trim();
  const shareUrl = c => location.href.split('#')[0] + '#r-' + c;

  function clearTimers() {
    clearTimeout(retryTimer); retryTimer = null;
    clearTimeout(dialWatchdog); dialWatchdog = null;
    clearTimeout(reopenTimer); reopenTimer = null;
  }

  function stopHeartbeat() {
    clearInterval(hbTimer);
    hbTimer = null;
  }

  // НЕ перезаписываем config.iceServers — оставляем встроенные STUN + TURN релеи PeerJS,
  // без которых мобильный 4G/5G (symmetric NAT) не может пробить WebRTC!
  function peerOpts() {
    const q = new URLSearchParams(location.search);
    if (q.get('peerhost')) {
      return {
        host: q.get('peerhost'),
        port: +q.get('peerport') || 9000,
        path: '/',
        secure: false,
      };
    }
    return {};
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

    const handleDrop = () => {
      if (conn !== c) return;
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

    c.on('close', handleDrop);
    c.on('error', handleDrop);
    if (c.open) onOpen();
  }

  function openHostPeer() {
    if (closed || role !== 'host') return;
    destroyPeerOnly();

    if (typeof Peer === 'undefined') {
      if (hooks && hooks.onError) hooks.onError('PeerJS не загрузился');
      return;
    }

    let p;
    try {
      p = new Peer(peerIdFor(code), peerOpts());
    } catch (e) {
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
      attachConn(c);
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      peerReady = false;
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
          clearTimeout(reopenTimer);
          reopenTimer = setTimeout(() => openHostPeer(), 2500);
        }
        return;
      }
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
    try {
      attachConn(peer.connect(peerIdFor(code), { reliable: true }));
    } catch (e) {
      scheduleDial(2000);
    }
  }

  function openGuestPeer() {
    if (closed || role !== 'guest') return;
    destroyPeerOnly();

    if (typeof Peer === 'undefined') {
      if (hooks && hooks.onError) hooks.onError('PeerJS не загрузился');
      return;
    }

    let p;
    try {
      p = new Peer(peerOpts());
    } catch (e) {
      scheduleDial(2000);
      return;
    }
    peer = p;
    peerReady = false;
    peerCreatedAt = Date.now();

    p.on('open', () => {
      if (peer !== p || closed) return;
      peerReady = true;
      if (hooks && hooks.onStatus) hooks.onStatus('connecting');
      dialGuest();
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      peerReady = false;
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
      scheduleDial(1800);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'peer-unavailable') {
        closeConnOnly();
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        scheduleDial(2200);
        return;
      }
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
  };
})();
