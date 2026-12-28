// Мультиплеер на двоих через PeerJS (4-значный код комнаты).
// Хост выбирает карту, сложность и лимит, запускает симуляцию и рассылает снимки (~14 Гц); гость шлёт команды.
const MP = (function () {
  'use strict';

  let peer = null;
  let conn = null;
  let role = null; // 'host' | 'guest'
  let code = null;
  let mapId = 'circle';
  let creepLimit = 80;
  let difficulty = 'normal';
  let hooks = null;
  let retryTimer = null;
  let closed = false;
  let linked = false;

  const newCode = () => String(1000 + Math.floor(Math.random() * 9000));
  const peerIdFor = c => 'cooptd-v1-' + String(c).trim();
  const shareUrl = c => location.href.split('#')[0] + '#r-' + c;

  function init(h) {
    hooks = h;
  }

  function peerOpts() {
    const q = new URLSearchParams(location.search);
    return q.get('peerhost')
      ? { host: q.get('peerhost'), port: +q.get('peerport') || 9000, path: '/', secure: false }
      : {};
  }

  function leave() {
    closed = true;
    linked = false;
    clearTimeout(retryTimer);
    retryTimer = null;
    try { conn && conn.close(); } catch (e) {}
    try { peer && peer.destroy(); } catch (e) {}
    conn = null;
    peer = null;
    role = null;
    code = null;
    try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) {}
  }

  function attachConn(c) {
    if (conn && conn !== c) {
      try { conn.close(); } catch (e) {}
    }
    conn = c;
    c.on('open', () => {
      if (conn !== c) return;
      linked = true;
      if (role === 'host') {
        const seed = 1000 + Math.floor(Math.random() * 900000);
        send({ t: 'start', mapId, seed, code, creepLimit, difficulty });
        if (hooks && hooks.onStart) hooks.onStart({ role: 'host', mapId, seed, code, creepLimit, difficulty });
      }
      if (hooks && hooks.onStatus) hooks.onStatus('connected');
    });
    c.on('data', d => {
      if (conn !== c || !d || typeof d !== 'object') return;
      if (d.t === 'start' && role === 'guest') {
        mapId = d.mapId || 'circle';
        creepLimit = Number(d.creepLimit) || 80;
        difficulty = d.difficulty || 'normal';
        if (hooks && hooks.onStart) hooks.onStart({ role: 'guest', mapId, seed: d.seed || 12345, code, creepLimit, difficulty });
      } else if (d.t === 'snap' && role === 'guest') {
        if (hooks && hooks.onSnap) hooks.onSnap(d.snap);
      } else if (d.t === 'cmd' && role === 'host') {
        if (hooks && hooks.onGuestCmd) hooks.onGuestCmd(d.act);
      } else if (d.t === 'restart' && role === 'guest') {
        creepLimit = Number(d.creepLimit) || creepLimit;
        difficulty = d.difficulty || difficulty;
        if (hooks && hooks.onRestart) hooks.onRestart(d.mapId, d.seed, creepLimit, difficulty);
      }
    });
    c.on('close', () => {
      if (conn !== c) return;
      linked = false;
      conn = null;
      if (!closed && hooks && hooks.onStatus) hooks.onStatus('disconnected');
      if (!closed && role === 'guest') {
        retryTimer = setTimeout(() => dialGuest(), 2000);
      }
    });
    c.on('error', () => {});
  }

  function hostRoom(chosenMap, desiredCode, chosenLimit, chosenDiff) {
    leave();
    closed = false;
    role = 'host';
    mapId = chosenMap || 'circle';
    creepLimit = Number(chosenLimit) || 80;
    difficulty = chosenDiff || 'normal';
    code = desiredCode || newCode();

    if (typeof Peer === 'undefined') {
      if (hooks && hooks.onError) hooks.onError('PeerJS не загрузился');
      return code;
    }

    try {
      peer = new Peer(peerIdFor(code), peerOpts());
    } catch (e) {
      if (hooks && hooks.onError) hooks.onError('Не удалось создать комнату');
      return code;
    }

    peer.on('open', () => {
      if (hooks && hooks.onHostReady) hooks.onHostReady(code, mapId, creepLimit, difficulty);
    });
    peer.on('connection', c => {
      if (conn && conn.open) {
        try { c.close(); } catch (e) {}
        return;
      }
      attachConn(c);
    });
    peer.on('error', e => {
      if (closed) return;
      if (e && e.type === 'unavailable-id') {
        hostRoom(mapId, newCode(), creepLimit, difficulty);
        return;
      }
      if (hooks && hooks.onError) hooks.onError('Ошибка сети: ' + (e.type || 'peer'));
    });
    return code;
  }

  function dialGuest() {
    if (closed || !peer || peer.destroyed || (conn && conn.open)) return;
    try {
      attachConn(peer.connect(peerIdFor(code), { reliable: true }));
    } catch (e) {}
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

    if (typeof Peer === 'undefined') {
      if (hooks && hooks.onError) hooks.onError('PeerJS не загрузился');
      return;
    }

    try {
      peer = new Peer(peerOpts());
    } catch (e) {
      if (hooks && hooks.onError) hooks.onError('Не удалось подключиться');
      return;
    }

    peer.on('open', () => {
      if (hooks && hooks.onStatus) hooks.onStatus('connecting');
      dialGuest();
    });
    peer.on('error', e => {
      if (closed) return;
      if (e && e.type === 'peer-unavailable') {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => dialGuest(), 2200);
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        return;
      }
      if (hooks && hooks.onError) hooks.onError('Не удалось найти комнату ' + code);
    });
  }

  function send(msg) {
    if (conn && conn.open) {
      try { conn.send(msg); return true; } catch (e) {}
    }
    return false;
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
    sendSnap,
    sendCmd,
    sendRestart,
    isConnected: () => linked,
    getRole: () => role,
    getCode: () => code,
  };
})();
