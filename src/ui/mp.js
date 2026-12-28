// Устойчивый мультиплеер на двоих через PeerJS (4-значный код комнаты).
// Переживает сворачивание браузера (уход в WhatsApp/мессенджер, переключение вкладок,
// кратковременную потерю сети): сохраняет тот же код комнаты, автоматически
// переподключает сигналинг и WebRTC, и возвращает игрока в текущую волну без сброса партии.
const MP = (function () {
  'use strict';

  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  let peer = null;
  let conn = null;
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
  let codeLocked = false; // true как только код показан хосту — больше не меняем его при реконнекте
  let lastRecvAt = 0;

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

  function peerOpts() {
    const q = new URLSearchParams(location.search);
    const base = {
      pingInterval: 5000,
      config: { iceServers: ICE_SERVERS },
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
    linked = false;
    if (oldConn) {
      try { oldConn.close(); } catch (e) {}
    }
  }

  function leave() {
    closed = true;
    linked = false;
    matchStarted = false;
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

  function scheduleDial(delayMs) {
    if (closed || role !== 'guest') return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!closed && role === 'guest' && !linked) {
        if (!peer || peer.destroyed) openGuestPeer();
        else if (peer.disconnected) {
          try { peer.reconnect(); } catch (e) { openGuestPeer(); }
          scheduleDial(1800);
        } else {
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
    clearTimeout(dialWatchdog);

    if (role === 'guest') {
      // Если хост сейчас в WhatsApp или ICE завис — не висим вечно, перезапускаем попытку
      dialWatchdog = setTimeout(() => {
        dialWatchdog = null;
        if (conn === c && !c.open && !closed) {
          closeConnOnly();
          if (hooks && hooks.onStatus) hooks.onStatus('waiting');
          scheduleDial(1400);
        }
      }, 5500);
    }

    let opened = false;
    const onOpen = () => {
      if (opened || conn !== c || closed) return;
      opened = true;
      clearTimeout(dialWatchdog); dialWatchdog = null;
      clearTimeout(retryTimer); retryTimer = null;
      linked = true;
      lastRecvAt = Date.now();

      if (role === 'guest') {
        send({ t: 'hello' });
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
          matchStarted = true;
          seed = 1000 + Math.floor(Math.random() * 900000);
          send({ t: 'start', mapId, seed, code, creepLimit, difficulty });
          if (hooks && hooks.onStart) hooks.onStart({ role: 'host', mapId, seed, code, creepLimit, difficulty });
        } else {
          // Возврат напарника в уже идущую партию — без сброса волн!
          const snap = hooks && hooks.getResumeSnap ? hooks.getResumeSnap() : null;
          send({ t: 'resume', mapId, seed, code, creepLimit, difficulty, snap });
          if (hooks && hooks.onStatus) hooks.onStatus('reconnected');
        }
        return;
      }

      if (d.t === 'start' && role === 'guest') {
        mapId = d.mapId || 'circle';
        creepLimit = Number(d.creepLimit) || 80;
        difficulty = d.difficulty || 'normal';
        seed = d.seed || 12345;
        matchStarted = true;
        try { history.replaceState(null, '', shareUrl(code)); } catch (e) {}
        if (hooks && hooks.onStart) hooks.onStart({ role: 'guest', mapId, seed, code, creepLimit, difficulty });
      } else if (d.t === 'resume' && role === 'guest') {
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
      if (closed) return;
      if (wasLinked && hooks && hooks.onStatus) hooks.onStatus('disconnected');
      if (role === 'guest') {
        scheduleDial(wasLinked ? 1000 : 1800);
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

    p.on('open', () => {
      if (peer !== p || closed) return;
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
      // Принимаем новое подключение, если старое мертво или молчит >4.5с (напарник вернулся из WhatsApp!)
      const oldHealthy = conn && conn.open && (Date.now() - lastRecvAt < 4500);
      if (oldHealthy && c.peer !== conn.peer) {
        try { c.close(); } catch (e) {}
        return;
      }
      attachConn(c);
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      // Браузер вернулся из фона или мигнула сеть — пытаемся вернуть тот же Peer ID
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        if (peer !== p || closed) return;
        try {
          if (!p.destroyed && p.disconnected) p.reconnect();
        } catch (e) {
          openHostPeer();
        }
      }, 900);
    });

    p.on('close', () => {
      if (peer !== p || closed) return;
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => openHostPeer(), 1600);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'unavailable-id') {
        if (!codeLocked) {
          // Самый первый старт — редкое совпадение кода, берём другой
          code = newCode();
          openHostPeer();
        } else {
          // После возврата из WhatsApp старый сокет ещё висит на сервере PeerJS пару секунд — ждём тот же код!
          clearTimeout(reopenTimer);
          reopenTimer = setTimeout(() => openHostPeer(), 2500);
        }
        return;
      }
      if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'disconnected') {
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          if (peer === p && !closed) {
            if (!p.destroyed && p.disconnected) {
              try { p.reconnect(); return; } catch (err) {}
            }
            openHostPeer();
          }
        }, 1800);
        return;
      }
      if (hooks && hooks.onError) hooks.onError('Ошибка сети: ' + (t || 'peer'));
    });
  }

  function dialGuest() {
    if (closed || role !== 'guest' || linked) return;
    if (!peer || peer.destroyed) { openGuestPeer(); return; }
    if (peer.disconnected) {
      try { peer.reconnect(); } catch (e) { openGuestPeer(); }
      scheduleDial(1800);
      return;
    }
    if (conn && !conn.open) {
      // Предыдущая попытка ещё не открылась — не дублируем, её страхует dialWatchdog
      return;
    }
    try {
      attachConn(peer.connect(peerIdFor(code), { reliable: true }));
    } catch (e) {
      scheduleDial(1800);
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

    p.on('open', () => {
      if (peer !== p || closed) return;
      if (hooks && hooks.onStatus) hooks.onStatus('connecting');
      dialGuest();
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        if (peer !== p || closed) return;
        try {
          if (!p.destroyed && p.disconnected) p.reconnect();
        } catch (e) {
          openGuestPeer();
        }
      }, 900);
    });

    p.on('close', () => {
      if (peer !== p || closed) return;
      scheduleDial(1600);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'peer-unavailable') {
        closeConnOnly();
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        scheduleDial(2000);
        return;
      }
      if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'disconnected') {
        closeConnOnly();
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          if (peer === p && !closed) openGuestPeer();
        }, 2000);
        return;
      }
      if (hooks && hooks.onStatus) hooks.onStatus('waiting');
      scheduleDial(2400);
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
          send({ t: 'hello' });
        }
        send({ t: 'ping', ts: now });
        if (lastRecvAt > 0 && now - lastRecvAt > 7500) {
          // «Зомби»-канал после сворачивания телефона — сбрасываем и переподключаемся
          closeConnOnly();
          if (hooks && hooks.onStatus) hooks.onStatus('disconnected');
          if (role === 'guest') scheduleDial(500);
          else revive();
        }
        return;
      }

      // Пока связи нет — убеждаемся, что сигналинг жив
      if (!peer || peer.destroyed) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
      } else if (peer.disconnected) {
        try { peer.reconnect(); } catch (e) {
          if (role === 'host') openHostPeer();
          else openGuestPeer();
        }
      } else if (role === 'guest' && !conn) {
        dialGuest();
      }
    }, 2000);
  }

  function revive() {
    if (closed || !role) return;
    // Даём 3.5с после возврата на экран, чтобы живой канал успел ответить на ping
    if (linked) {
      lastRecvAt = Math.min(lastRecvAt || Date.now(), Date.now() - 4000);
      send({ t: 'ping', ts: Date.now() });
    }
    if (!peer || peer.destroyed) {
      if (role === 'host') openHostPeer();
      else openGuestPeer();
      return;
    }
    if (peer.disconnected) {
      try {
        peer.reconnect();
      } catch (e) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
        return;
      }
      // Если reconnect() завис (бывает в iOS Safari после WhatsApp) — через 2.8с пересоздаём peer с тем же кодом
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        if (!closed && peer && peer.disconnected) {
          if (role === 'host') openHostPeer();
          else openGuestPeer();
        }
      }, 2800);
    }
    if (role === 'guest' && !linked) {
      closeConnOnly();
      scheduleDial(400);
    }
  }

  function bindLifecycle() {
    if (lifecycleBound || typeof window === 'undefined') return;
    lifecycleBound = true;
    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      revive();
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('pageshow', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);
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
    isMatchStarted: () => matchStarted,
    getRole: () => role,
    getCode: () => code,
  };
})();
