// Устойчивый мультиплеер на двоих (4-значный код комнаты).
// Основной канал: PeerJS WebRTC P2P (быстрые STUN-серверы Google/Cloudflare + постоянный host-токен,
// который мгновенно перехватывает «залипший» вебсокет хоста на 0.peerjs.com без 60-секундной блокировки ID-TAKEN).
// Резервный канал: автоматический MQTT-over-WSS релей (EMQX / HiveMQ), который включается сам,
// если прямой WebRTC заблокирован мобильным CGNAT / симметричным NAT / файрволом или сервер PeerJS завис.
const MP = (function () {
  'use strict';

  const NET_VER = 'v4';
  const RELAY_BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
  ];
  const RELAY_PREFIX = 'cooptd-ltd-v4';

  function buildIceServers() {
    return [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
  }

  // ---------- Компактный MQTT 3.1.1 поверх браузерного WebSocket (0 зависимостей) ----------
  function utf8Encode(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const c2 = str.charCodeAt(++i);
        const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function utf8Decode(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
    let s = '';
    for (let i = 0; i < bytes.length; ) {
      const b = bytes[i++];
      if (b < 0x80) s += String.fromCharCode(b);
      else if (b < 0xe0) s += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
      else if (b < 0xf0) s += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
      else {
        const cp = (((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000;
        s += String.fromCharCode(0xd800 | (cp >> 10), 0xdc00 | (cp & 0x3ff));
      }
    }
    return s;
  }

  function mqttEncLen(n) {
    const out = [];
    do {
      let b = n % 128;
      n = Math.floor(n / 128);
      if (n > 0) b |= 0x80;
      out.push(b);
    } while (n > 0);
    return out;
  }

  function mqttConcat(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], off);
      off += parts[i].length;
    }
    return out;
  }

  function mqttStr(s) {
    const b = utf8Encode(s);
    const out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 0xff;
    out[1] = b.length & 0xff;
    out.set(b, 2);
    return out;
  }

  function mqttPacket(headerByte, body) {
    const lenBytes = new Uint8Array(mqttEncLen(body.length));
    const out = new Uint8Array(1 + lenBytes.length + body.length);
    out[0] = headerByte;
    out.set(lenBytes, 1);
    out.set(body, 1 + lenBytes.length);
    return out;
  }

  function mqttConnectPkt(clientId) {
    const vh = mqttConcat([mqttStr('MQTT'), new Uint8Array([4, 2, 0, 30])]);
    const pl = mqttStr(clientId);
    return mqttPacket(0x10, mqttConcat([vh, pl]));
  }

  function mqttSubscribePkt(pid, topic) {
    const body = mqttConcat([new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]), mqttStr(topic), new Uint8Array([0])]);
    return mqttPacket(0x82, body);
  }

  function mqttPublishPkt(topic, text) {
    const body = mqttConcat([mqttStr(topic), utf8Encode(text)]);
    return mqttPacket(0x30, body);
  }

  const MQTT_PINGREQ = new Uint8Array([0xc0, 0x00]);
  const MQTT_DISCONNECT = new Uint8Array([0xe0, 0x00]);

  function randId(prefix) {
    return (prefix || '') + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  let peer = null;
  let peerReady = false;
  let peerConnectingAt = 0;
  let hostToken = '';
  let senderId = '';
  let remoteSenderId = '';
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
  let activeTransport = ''; // '' | 'p2p' | 'relay'
  let activeRelayIdx = -1;
  let matchStarted = false;
  let matchStartedAt = 0;
  let codeLocked = false;
  let lastRecvAt = 0;
  let joinStartedAt = 0;
  let relayFallbackEngaged = false;
  let relayResumed = false;
  let hostReconnectedNotified = false;
  let wasHidden = false;
  let lastDiag = '';

  let retryTimer = null;
  let dialWatchdog = null;
  let reopenTimer = null;
  let relayWarmTimer = null;
  let hostFallbackReadyTimer = null;
  let hbTimer = null;
  let lifecycleBound = false;

  // Массив резервных MQTT-WSS подключений (по одному на брокер)
  let relays = [];

  const newCode = () => String(1000 + Math.floor(Math.random() * 9000));
  const peerIdFor = c => 'cooptd-v1-' + String(c).trim();
  const shareUrl = c => location.href.split('#')[0] + '#r-' + c;
  const relayTopicH2G = c => `${RELAY_PREFIX}/${String(c).trim()}/h2g`;
  const relayTopicG2H = c => `${RELAY_PREFIX}/${String(c).trim()}/g2h`;

  function queryParam(name) {
    try {
      return new URLSearchParams(location.search || '').get(name);
    } catch (e) {
      return null;
    }
  }

  function relayAllowed() {
    if (typeof WebSocket === 'undefined') return false;
    if (queryParam('peerhost')) return false;
    if (queryParam('relay') === '0') return false;
    return true;
  }

  function forceRelayOnly() {
    return queryParam('relay') === '1';
  }

  function emitDiag(text) {
    lastDiag = text || '';
    if (hooks && hooks.onDiag) hooks.onDiag(lastDiag, NET_VER);
  }

  function clearTimers() {
    clearTimeout(retryTimer); retryTimer = null;
    clearTimeout(dialWatchdog); dialWatchdog = null;
    clearTimeout(reopenTimer); reopenTimer = null;
    clearTimeout(relayWarmTimer); relayWarmTimer = null;
    clearTimeout(hostFallbackReadyTimer); hostFallbackReadyTimer = null;
  }

  function stopHeartbeat() {
    clearInterval(hbTimer);
    hbTimer = null;
  }

  function peerOpts() {
    const base = {
      config: {
        iceServers: buildIceServers(),
        sdpSemantics: 'unified-plan',
      },
    };
    if (role === 'host' && hostToken) {
      base.token = hostToken;
    }
    const ph = queryParam('peerhost');
    if (ph) {
      base.host = ph;
      base.port = +queryParam('peerport') || 9000;
      base.path = '/';
      base.secure = false;
    }
    return base;
  }

  function destroyPeerOnly() {
    clearTimeout(reopenTimer); reopenTimer = null;
    peerReady = false;
    peerConnectingAt = 0;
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
    if (activeTransport === 'p2p') {
      linked = false;
      activeTransport = '';
    }
    if (oldConn) {
      try { oldConn.close(); } catch (e) {}
    }
  }

  // ---------- Резервный транспорт MQTT-over-WSS ----------
  function closeRelay(r) {
    if (!r) return;
    r.ready = false;
    r.closed = true;
    clearInterval(r.pingTimer);
    r.pingTimer = null;
    const ws = r.ws;
    r.ws = null;
    if (ws) {
      try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; } catch (e) {}
      try { if (ws.readyState === 1) ws.send(MQTT_DISCONNECT); } catch (e) {}
      try { ws.close(); } catch (e) {}
    }
  }

  function closeAllRelays() {
    for (let i = 0; i < relays.length; i++) closeRelay(relays[i]);
    relays = [];
    if (activeTransport === 'relay') {
      linked = false;
      activeTransport = '';
      activeRelayIdx = -1;
    }
  }

  function anyRelayReady() {
    for (let i = 0; i < relays.length; i++) {
      if (relays[i] && relays[i].ready && relays[i].ws && relays[i].ws.readyState === 1) return true;
    }
    return false;
  }

  function sendViaRelay(idx, msg) {
    const r = relays[idx];
    if (!r || !r.ready || !r.ws || r.ws.readyState !== 1) return false;
    try {
      const env = JSON.stringify({ s: senderId, d: msg });
      r.ws.send(mqttPublishPkt(r.pubTopic, env));
      return true;
    } catch (e) {
      return false;
    }
  }

  function broadcastRelay(msg) {
    let sent = false;
    for (let i = 0; i < relays.length; i++) {
      if (sendViaRelay(i, msg)) sent = true;
    }
    return sent;
  }

  function openSingleRelay(idx) {
    if (closed || !code || !relayAllowed()) return;
    if (relays[idx]) closeRelay(relays[idx]);
    const url = RELAY_BROKERS[idx];
    if (!url) return;

    const subTopic = role === 'host' ? relayTopicG2H(code) : relayTopicH2G(code);
    const pubTopic = role === 'host' ? relayTopicH2G(code) : relayTopicG2H(code);
    const r = {
      idx,
      url,
      subTopic,
      pubTopic,
      ws: null,
      ready: false,
      closed: false,
      buf: new Uint8Array(0),
      openedAt: Date.now(),
      pingTimer: null,
    };
    relays[idx] = r;

    let ws;
    try {
      ws = new WebSocket(url, 'mqtt');
    } catch (e) {
      return;
    }
    ws.binaryType = 'arraybuffer';
    r.ws = ws;

    ws.onopen = () => {
      if (r.closed || closed || relays[idx] !== r) return;
      try {
        ws.send(mqttConnectPkt('ctd_' + randId('')));
      } catch (e) {}
    };

    ws.onmessage = ev => {
      if (r.closed || closed || relays[idx] !== r) return;
      let chunk;
      if (ev.data instanceof ArrayBuffer) chunk = new Uint8Array(ev.data);
      else if (ArrayBuffer.isView(ev.data)) chunk = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength);
      else return;

      r.buf = r.buf.length ? mqttConcat([r.buf, chunk]) : chunk;

      while (r.buf.length >= 2) {
        let mult = 1, remLen = 0, pos = 1, completeLen = false;
        while (pos < r.buf.length && pos <= 4) {
          const b = r.buf[pos++];
          remLen += (b & 0x7f) * mult;
          if ((b & 0x80) === 0) { completeLen = true; break; }
          mult *= 128;
        }
        if (!completeLen) break;
        const pktEnd = pos + remLen;
        if (r.buf.length < pktEnd) break;

        const pkt = r.buf.subarray(0, pktEnd);
        r.buf = pktEnd < r.buf.length ? r.buf.slice(pktEnd) : new Uint8Array(0);

        const pktType = pkt[0] >> 4;
        if (pktType === 2) {
          // CONNACK
          if (remLen >= 2 && pkt[pos + 1] === 0) {
            try { ws.send(mqttSubscribePkt(1, r.subTopic)); } catch (e) {}
          } else {
            closeRelay(r);
            break;
          }
        } else if (pktType === 9) {
          // SUBACK
          r.ready = true;
          clearInterval(r.pingTimer);
          r.pingTimer = setInterval(() => {
            if (r.closed || !r.ws || r.ws.readyState !== 1) return;
            try { r.ws.send(MQTT_PINGREQ); } catch (e) {}
          }, 15000);

          if (role === 'host') {
            if (!codeLocked) {
              codeLocked = true;
              clearTimeout(hostFallbackReadyTimer); hostFallbackReadyTimer = null;
              emitDiag('Комната в сети (резерв) — ждём друга');
              if (hooks && hooks.onHostReady) hooks.onHostReady(code, mapId, creepLimit, difficulty);
            } else if (!linked) {
              emitDiag(peerReady ? 'Комната в сети (P2P + резерв) — ждём друга' : 'Комната в сети (резерв) — ждём друга');
            }
          } else if (role === 'guest' && !linked && relayFallbackEngaged) {
            emitDiag('Резервный канал готов — вызываем комнату ' + code + '…');
            sendViaRelay(idx, { t: 'hello', started: matchStarted });
          }
        } else if (pktType === 3) {
          // PUBLISH
          const qos = (pkt[0] >> 1) & 3;
          let p = pos;
          if (p + 2 > pktEnd) continue;
          const tLen = (pkt[p] << 8) | pkt[p + 1];
          p += 2 + tLen;
          if (qos > 0) p += 2;
          if (p > pktEnd) continue;
          try {
            const env = JSON.parse(utf8Decode(pkt.subarray(p, pktEnd)));
            if (env && env.d && typeof env.d === 'object' && env.s !== senderId) {
              handleRelayMessage(idx, env.s || '', env.d);
            }
          } catch (e) {}
        }
      }
    };

    const onRelayDrop = () => {
      if (r.closed || relays[idx] !== r) return;
      const wasActive = activeTransport === 'relay' && activeRelayIdx === idx;
      r.ready = false;
      clearInterval(r.pingTimer); r.pingTimer = null;
      r.ws = null;
      if (wasActive && linked && !closed) {
        linked = false;
        activeTransport = '';
        activeRelayIdx = -1;
        if (hooks && hooks.onStatus) hooks.onStatus('disconnected');
        if (role === 'guest') {
          relayFallbackEngaged = true;
          scheduleDial(1000);
        }
      }
    };
    ws.onclose = onRelayDrop;
    ws.onerror = onRelayDrop;
  }

  function ensureRelays(forceReopen) {
    if (closed || !code || !relayAllowed()) return;
    for (let i = 0; i < RELAY_BROKERS.length; i++) {
      const r = relays[i];
      const alive = r && !r.closed && r.ws && (r.ws.readyState === 0 || r.ws.readyState === 1);
      const stuckConnecting = r && !r.ready && r.ws && r.ws.readyState === 0 && (Date.now() - r.openedAt > 7000);
      if (forceReopen || !alive || stuckConnecting) {
        openSingleRelay(i);
      }
    }
  }

  function engageRelayFallback(reasonText) {
    if (closed || role !== 'guest' || linked || !relayAllowed()) return;
    const firstEngage = !relayFallbackEngaged;
    relayFallbackEngaged = true;
    ensureRelays(false);
    if (firstEngage && reasonText) emitDiag(reasonText);
    if (anyRelayReady()) {
      emitDiag('Подключаемся через резервный канал…');
      broadcastRelay({ t: 'hello', started: matchStarted });
    }
  }

  function leave() {
    closed = true;
    linked = false;
    activeTransport = '';
    activeRelayIdx = -1;
    peerReady = false;
    peerConnectingAt = 0;
    hostToken = '';
    senderId = '';
    remoteSenderId = '';
    matchStarted = false;
    matchStartedAt = 0;
    codeLocked = false;
    joinStartedAt = 0;
    relayFallbackEngaged = false;
    relayResumed = false;
    hostReconnectedNotified = false;
    lastDiag = '';
    clearTimers();
    stopHeartbeat();
    closeConnOnly();
    destroyPeerOnly();
    closeAllRelays();
    role = null;
    code = null;
    try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) {}
  }

  function send(msg) {
    if (activeTransport === 'p2p' && conn && conn.open) {
      try { conn.send(msg); return true; } catch (e) {}
    } else if (activeTransport === 'relay' && activeRelayIdx >= 0) {
      return sendViaRelay(activeRelayIdx, msg);
    }
    return false;
  }

  function sendHostStartOrResume() {
    if (role !== 'host' || !linked) return '';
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

  function handleAppData(d, state) {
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
        // Гость не успел принять самый первый пакет start — дублируем его
        send({ t: 'start', mapId, seed, code, creepLimit, difficulty });
      } else {
        const snap = hooks && hooks.getResumeSnap ? hooks.getResumeSnap() : null;
        send({ t: 'resume', mapId, seed, code, creepLimit, difficulty, snap });
        if (!state.hostReconnectedNotified) {
          state.hostReconnectedNotified = true;
          if (hooks && hooks.onStatus) hooks.onStatus('reconnected');
        }
      }
      return;
    }

    if (d.t === 'start' && role === 'guest') {
      state.connSynced = true;
      if (matchStarted && seed === d.seed) return;
      mapId = d.mapId || 'circle';
      creepLimit = Number(d.creepLimit) || 80;
      difficulty = d.difficulty || 'normal';
      seed = d.seed || 12345;
      matchStarted = true;
      try { history.replaceState(null, '', shareUrl(code)); } catch (e) {}
      if (hooks && hooks.onStart) hooks.onStart({ role: 'guest', mapId, seed, code, creepLimit, difficulty });
    } else if (d.t === 'resume' && role === 'guest') {
      state.connSynced = true;
      if (state.connResumed) return;
      state.connResumed = true;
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
  }

  function handleRelayMessage(idx, fromSender, d) {
    if (closed || !role) return;

    if (role === 'host') {
      if (linked && activeTransport === 'p2p') {
        const p2pHealthy = conn && conn.open && (Date.now() - lastRecvAt < 2500);
        if (p2pHealthy) return;
        // P2P-канал завис, гость перешёл на резерв — принимаем переключение
        closeConnOnly();
      }
      if (linked && activeTransport === 'relay' && activeRelayIdx !== idx) {
        if (Date.now() - lastRecvAt < 2500) return;
      }
      if (linked && remoteSenderId && fromSender && fromSender !== remoteSenderId) {
        if (matchStarted && Date.now() - lastRecvAt < 2500) return;
      }

      if (!linked) {
        if (d.t !== 'hello') return;
        linked = true;
        activeTransport = 'relay';
        activeRelayIdx = idx;
        remoteSenderId = fromSender;
        hostReconnectedNotified = false;
        lastRecvAt = Date.now();
        closeConnOnly();
        clearTimeout(retryTimer); retryTimer = null;
        emitDiag('Резервный канал открыт — запуск игры…');
        const state = { connSynced: false, connResumed: false, hostReconnectedNotified: false };
        handleAppData(d, state);
        hostReconnectedNotified = state.hostReconnectedNotified;
        if (hooks && hooks.onStatus) hooks.onStatus('connected');
        return;
      }

      activeRelayIdx = idx;
      if (fromSender) remoteSenderId = fromSender;
      const state = { connSynced: true, connResumed: false, hostReconnectedNotified };
      handleAppData(d, state);
      hostReconnectedNotified = state.hostReconnectedNotified;
      return;
    }

    if (role === 'guest') {
      if (linked && activeTransport === 'p2p') return;
      if (linked && activeTransport === 'relay' && activeRelayIdx !== idx) {
        if (Date.now() - lastRecvAt < 2500) return;
      }
      if (!linked) {
        if (d.t !== 'start' && d.t !== 'resume') return;
        linked = true;
        activeTransport = 'relay';
        activeRelayIdx = idx;
        remoteSenderId = fromSender;
        relayResumed = false;
        lastRecvAt = Date.now();
        closeConnOnly();
        clearTimeout(retryTimer); retryTimer = null;
        clearTimeout(dialWatchdog); dialWatchdog = null;
        emitDiag('Резервный канал открыт — запуск игры…');
        const state = { connSynced: false, connResumed: false, hostReconnectedNotified: false };
        handleAppData(d, state);
        relayResumed = state.connResumed;
        if (hooks && hooks.onStatus) hooks.onStatus('connected');
        return;
      }
      if (remoteSenderId && fromSender && fromSender !== remoteSenderId && Date.now() - lastRecvAt < 2500) {
        return;
      }
      activeRelayIdx = idx;
      if (fromSender) remoteSenderId = fromSender;
      const state = { connSynced: true, connResumed: relayResumed, hostReconnectedNotified: false };
      handleAppData(d, state);
      relayResumed = state.connResumed;
    }
  }

  function scheduleDial(delayMs) {
    if (closed || role !== 'guest' || forceRelayOnly()) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!closed && role === 'guest' && !linked) {
        if (!peer || peer.destroyed) openGuestPeer();
        else if (peer.disconnected) {
          peerReady = false;
          peerConnectingAt = Date.now();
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
    if (linked && activeTransport === 'relay') {
      try { c.close(); } catch (e) {}
      return;
    }
    if (conn && conn !== c) {
      const old = conn;
      conn = null;
      try { old.close(); } catch (e) {}
    }
    conn = c;
    connStartedAt = Date.now();
    clearTimeout(dialWatchdog);

    let iceActive = false;

    if (role === 'guest') {
      // Фаза 1 (сигналинг OFFER -> ANSWER): если за 4.5с хост не ответил — сразу подключаем резерв и пробуем новый OFFER
      dialWatchdog = setTimeout(() => {
        dialWatchdog = null;
        if (conn === c && !c.open && !closed && !linked) {
          if (!iceActive) {
            engageRelayFallback('Хост не ответил по P2P — пробуем резерв…');
            closeConnOnly();
            if (hooks && hooks.onStatus) hooks.onStatus('waiting');
            scheduleDial(1800);
          }
        }
      }, 4500);
    }

    let opened = false;
    const state = { connSynced: false, connResumed: false, hostReconnectedNotified: false };
    const onOpen = () => {
      if (opened || conn !== c || closed) return;
      if (linked && activeTransport === 'relay') {
        try { c.close(); } catch (e) {}
        return;
      }
      opened = true;
      clearTimeout(dialWatchdog); dialWatchdog = null;
      clearTimeout(retryTimer); retryTimer = null;
      linked = true;
      activeTransport = 'p2p';
      activeRelayIdx = -1;
      lastRecvAt = Date.now();
      emitDiag('Прямой канал P2P открыт — запуск игры…');

      if (role === 'host') {
        const kind = sendHostStartOrResume();
        if (kind === 'resume' && !state.hostReconnectedNotified) {
          state.hostReconnectedNotified = true;
          if (hooks && hooks.onStatus) hooks.onStatus('reconnected');
        }
      } else if (role === 'guest') {
        if (!state.connSynced) send({ t: 'hello', started: matchStarted });
      }
      if (hooks && hooks.onStatus) hooks.onStatus('connected');
    };

    c.on('open', onOpen);

    c.on('iceStateChanged', st => {
      if (conn !== c || closed || linked) return;
      if (st === 'checking' || st === 'connected' || st === 'completed') {
        if (!iceActive) {
          iceActive = true;
          emitDiag('Шаг 3/3: канал WebRTC (' + st + ')');
          if (role === 'guest') {
            // Фаза 2 (ICE): даём WebRTC время, но через 4с параллельно включаем резерв
            clearTimeout(dialWatchdog);
            dialWatchdog = setTimeout(() => {
              if (conn === c && !c.open && !closed && !linked) {
                engageRelayFallback('Прямой канал WebRTC занят — включаем резерв…');
                dialWatchdog = setTimeout(() => {
                  dialWatchdog = null;
                  if (conn === c && !c.open && !closed && !linked) {
                    closeConnOnly();
                    if (hooks && hooks.onStatus) hooks.onStatus('waiting');
                    scheduleDial(2500);
                  }
                }, 8000);
              }
            }, 4000);
          }
        } else {
          emitDiag('Шаг 3/3: канал WebRTC (' + st + ')');
        }
      } else if (role === 'guest' && st === 'failed') {
        emitDiag('Прямой WebRTC недоступен — подключаем резерв…');
        closeConnOnly();
        engageRelayFallback('Прямой WebRTC недоступен — подключаем резерв…');
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        scheduleDial(3000);
      }
    });

    c.on('data', d => {
      if (conn !== c || !d || typeof d !== 'object') return;
      if (activeTransport !== 'p2p') {
        if (linked) return;
        onOpen();
      }
      handleAppData(d, state);
    });

    const handleDrop = err => {
      if (conn !== c) return;
      if (err && !linked) emitDiag('P2P сброшен: ' + (err.type || err.message || 'error'));
      clearTimeout(dialWatchdog); dialWatchdog = null;
      const wasLinked = linked && activeTransport === 'p2p';
      if (wasLinked) {
        linked = false;
        activeTransport = '';
      }
      conn = null;
      connStartedAt = 0;
      if (closed) return;
      if (wasLinked && hooks && hooks.onStatus) hooks.onStatus('disconnected');
      if (role === 'guest' && !linked) {
        if (wasLinked || (joinStartedAt > 0 && Date.now() - joinStartedAt > 4000)) {
          engageRelayFallback('Переключаемся на резервный канал…');
        }
        scheduleDial(wasLinked ? 1200 : 2000);
      }
    };

    c.on('close', () => handleDrop(null));
    c.on('error', err => handleDrop(err));
    if (c.open) onOpen();
  }

  function openHostPeer() {
    if (closed || role !== 'host' || forceRelayOnly()) return;
    destroyPeerOnly();
    emitDiag('Подключаем комнату к серверу…');

    if (typeof Peer === 'undefined') {
      emitDiag('PeerJS не загрузился — используем резерв…');
      if (!codeLocked && relayAllowed()) {
        codeLocked = true;
        ensureRelays(false);
        if (hooks && hooks.onHostReady) hooks.onHostReady(code, mapId, creepLimit, difficulty);
      } else if (hooks && hooks.onError) {
        hooks.onError('PeerJS не загрузился');
      }
      return;
    }

    let p;
    try {
      p = new Peer(peerIdFor(code), peerOpts());
    } catch (e) {
      emitDiag('Ошибка запуска P2P — пробуем резерв…');
      if (!closed) {
        reopenTimer = setTimeout(() => { reopenTimer = null; openHostPeer(); }, 2500);
      }
      return;
    }
    peer = p;
    peerReady = false;
    peerConnectingAt = Date.now();

    p.on('open', () => {
      if (peer !== p || closed) return;
      peerReady = true;
      clearTimeout(reopenTimer); reopenTimer = null;
      clearTimeout(hostFallbackReadyTimer); hostFallbackReadyTimer = null;
      const firstTime = !codeLocked;
      codeLocked = true;
      ensureRelays(false);
      emitDiag(anyRelayReady() ? 'Комната в сети (P2P + резерв) — ждём друга' : 'Комната в сети — ждём друга');
      if (firstTime && hooks && hooks.onHostReady) {
        hooks.onHostReady(code, mapId, creepLimit, difficulty);
      } else if (!firstTime && hooks && hooks.onStatus) {
        hooks.onStatus('signaling_ready');
      }
    });

    p.on('connection', c => {
      if (peer !== p || closed) return;
      if (linked && activeTransport === 'relay') {
        const relayHealthy = Date.now() - lastRecvAt < 2500;
        if (relayHealthy) {
          try { c.close(); } catch (e) {}
          return;
        }
        linked = false;
        activeTransport = '';
        activeRelayIdx = -1;
      }
      const oldHealthy = matchStarted && activeTransport === 'p2p' && conn && conn.open && (Date.now() - lastRecvAt < 2500);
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
      peerConnectingAt = Date.now();
      emitDiag(anyRelayReady() ? 'Комната в сети (резерв) — обновляем P2P…' : 'Переподключаем комнату к серверу…');
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        reopenTimer = null;
        if (peer !== p || closed) return;
        peerConnectingAt = Date.now();
        try {
          if (!p.destroyed && p.disconnected) p.reconnect();
          else if (!p.destroyed && !peerReady) openHostPeer();
        } catch (e) {
          openHostPeer();
        }
      }, 1000);
    });

    p.on('close', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      peerConnectingAt = Date.now();
      emitDiag(anyRelayReady() ? 'Комната в сети (резерв) — восстанавливаем P2P…' : 'Соединение закрыто — восстанавливаем…');
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => { reopenTimer = null; openHostPeer(); }, 1800);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'unavailable-id') {
        peerReady = false;
        if (!codeLocked) {
          code = newCode();
          hostToken = randId('ht_');
          openHostPeer();
        } else {
          emitDiag(anyRelayReady() ? 'Комната в сети (резерв) — освобождаем P2P…' : 'Освобождаем код ' + code + ' после возврата…');
          clearTimeout(reopenTimer);
          reopenTimer = setTimeout(() => { reopenTimer = null; openHostPeer(); }, 2500);
        }
        return;
      }
      emitDiag('P2P ошибка: ' + (t || 'peer'));
      if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'disconnected') {
        peerReady = false;
        peerConnectingAt = Date.now();
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          reopenTimer = null;
          if (peer === p && !closed) {
            if (!p.destroyed && p.disconnected) {
              peerConnectingAt = Date.now();
              try { p.reconnect(); return; } catch (err) {}
            }
            openHostPeer();
          }
        }, 2000);
        return;
      }
      if (!anyRelayReady() && hooks && hooks.onError) hooks.onError('Ошибка сети: ' + (t || 'peer'));
    });
  }

  function dialGuest() {
    if (closed || role !== 'guest' || linked || forceRelayOnly()) return;
    if (!peer || peer.destroyed) { openGuestPeer(); return; }
    if (peer.disconnected) {
      peerReady = false;
      peerConnectingAt = Date.now();
      emitDiag('Восстанавливаем связь с сервером…');
      try { peer.reconnect(); } catch (e) { openGuestPeer(); }
      scheduleDial(2000);
      return;
    }
    if (!peerReady) {
      return;
    }
    if (conn && !conn.open) {
      return;
    }
    emitDiag('Шаг 2/3: запрос в комнату ' + code + '…');
    try {
      attachConn(peer.connect(peerIdFor(code), { reliable: true }));
    } catch (e) {
      emitDiag('Ошибка вызова комнаты — пробуем резерв…');
      engageRelayFallback('Подключаемся через резервный канал…');
      scheduleDial(2000);
    }
  }

  function openGuestPeer() {
    if (closed || role !== 'guest' || forceRelayOnly()) return;
    destroyPeerOnly();
    emitDiag('Шаг 1/3: подключение к серверу…');

    if (typeof Peer === 'undefined') {
      if (relayAllowed()) {
        engageRelayFallback('Подключаемся через резервный канал…');
      } else if (hooks && hooks.onError) {
        hooks.onError('PeerJS не загрузился');
      }
      return;
    }

    let p;
    try {
      p = new Peer(peerOpts());
    } catch (e) {
      emitDiag('Ошибка запуска P2P — пробуем резерв…');
      engageRelayFallback('Подключаемся через резервный канал…');
      scheduleDial(2000);
      return;
    }
    peer = p;
    peerReady = false;
    peerConnectingAt = Date.now();

    p.on('open', () => {
      if (peer !== p || closed || linked) return;
      peerReady = true;
      clearTimeout(reopenTimer); reopenTimer = null;
      emitDiag('Шаг 2/3: сервер готов, ищем ' + code + '…');
      if (hooks && hooks.onStatus) hooks.onStatus('connecting');
      dialGuest();
    });

    p.on('disconnected', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      peerConnectingAt = Date.now();
      if (!linked) emitDiag('Сервер отключился — переподключаемся…');
      clearTimeout(reopenTimer);
      reopenTimer = setTimeout(() => {
        reopenTimer = null;
        if (peer !== p || closed) return;
        peerConnectingAt = Date.now();
        try {
          if (!p.destroyed && p.disconnected) p.reconnect();
          else if (!p.destroyed && !peerReady) openGuestPeer();
        } catch (e) {
          openGuestPeer();
        }
      }, 1000);
    });

    p.on('close', () => {
      if (peer !== p || closed) return;
      peerReady = false;
      if (!linked) emitDiag('Канал закрыт — пробуем снова…');
      scheduleDial(1800);
    });

    p.on('error', e => {
      if (peer !== p || closed) return;
      const t = e && e.type;
      if (t === 'peer-unavailable') {
        closeConnOnly();
        if (!linked) {
          engageRelayFallback('P2P комната ' + code + ' не видна — проверяем резерв…');
          if (!anyRelayReady()) emitDiag('Комната ' + code + ' не в сети — ждём хоста…');
          if (hooks && hooks.onStatus) hooks.onStatus('waiting');
          scheduleDial(2200);
        }
        return;
      }
      if (!linked) emitDiag('P2P ошибка: ' + (t || 'peer') + ' — пробуем резерв…');
      if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed' || t === 'disconnected') {
        peerReady = false;
        closeConnOnly();
        if (!linked) {
          engageRelayFallback('Сервер P2P недоступен — подключаем резерв…');
          if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        }
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(() => {
          reopenTimer = null;
          if (peer === p && !closed && !linked) openGuestPeer();
        }, 2500);
        return;
      }
      if (!linked) {
        engageRelayFallback('Пробуем резервный канал…');
        if (hooks && hooks.onStatus) hooks.onStatus('waiting');
        scheduleDial(2500);
      }
    });
  }

  function startHeartbeat() {
    stopHeartbeat();
    hbTimer = setInterval(() => {
      if (closed || !role) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const now = Date.now();
      if (linked) {
        const transportAlive = activeTransport === 'p2p'
          ? !!(conn && conn.open)
          : (activeTransport === 'relay' && activeRelayIdx >= 0 && relays[activeRelayIdx] && relays[activeRelayIdx].ready);

        if (transportAlive) {
          if (role === 'guest' && !matchStarted) {
            send({ t: 'hello', started: false });
          }
          send({ t: 'ping', ts: now });
          if (lastRecvAt > 0 && now - lastRecvAt > 8500) {
            if (activeTransport === 'p2p') {
              closeConnOnly();
            } else {
              linked = false;
              activeTransport = '';
              activeRelayIdx = -1;
            }
            if (hooks && hooks.onStatus) hooks.onStatus('disconnected');
            if (role === 'guest') {
              relayFallbackEngaged = true;
              ensureRelays(false);
              broadcastRelay({ t: 'hello', started: matchStarted });
              scheduleDial(600);
            } else {
              revive(true);
            }
          }
          return;
        }
        // Активный канал отвалился
        linked = false;
        activeTransport = '';
        activeRelayIdx = -1;
        if (hooks && hooks.onStatus) hooks.onStatus('disconnected');
      }

      // Пока связи нет — поддерживаем оба транспорта в рабочем состоянии
      if (role === 'host' && codeLocked) {
        ensureRelays(false);
      } else if (role === 'guest') {
        if (relayFallbackEngaged || (joinStartedAt > 0 && now - joinStartedAt >= 4500)) {
          relayFallbackEngaged = true;
          ensureRelays(false);
          if (anyRelayReady()) {
            broadcastRelay({ t: 'hello', started: matchStarted });
          }
        }
      }

      if (forceRelayOnly()) return;

      if (!peer || peer.destroyed) {
        if (!reopenTimer) {
          if (role === 'host') openHostPeer();
          else openGuestPeer();
        }
      } else if (peer.disconnected) {
        if (!reopenTimer) {
          peerReady = false;
          peerConnectingAt = now;
          try { peer.reconnect(); } catch (e) {
            if (role === 'host') openHostPeer();
            else openGuestPeer();
          }
        }
      } else if (!peerReady && !reopenTimer && peerConnectingAt > 0 && (now - peerConnectingAt > 10000)) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
      } else if (role === 'guest' && peerReady && !conn && !retryTimer) {
        dialGuest();
      }
    }, 2200);
  }

  function revive(force) {
    if (closed || !role) return;
    const now = Date.now();

    if (linked) {
      lastRecvAt = Math.min(lastRecvAt || now, now - 4500);
      if (activeTransport === 'relay') {
        const r = relays[activeRelayIdx];
        if (!r || !r.ready || !r.ws || r.ws.readyState !== 1) {
          linked = false;
          activeTransport = '';
          activeRelayIdx = -1;
          ensureRelays(true);
          if (role === 'guest') {
            relayFallbackEngaged = true;
            scheduleDial(500);
          }
          return;
        }
      }
      send({ t: 'ping', ts: now });
      return;
    }

    // Не связаны: освежаем резервный релей
    if (role === 'host') {
      if (codeLocked) ensureRelays(!!force);
    } else if (role === 'guest') {
      if (force || relayFallbackEngaged || (joinStartedAt > 0 && now - joinStartedAt >= 3000)) {
        relayFallbackEngaged = true;
        ensureRelays(!!force);
        if (anyRelayReady()) broadcastRelay({ t: 'hello', started: matchStarted });
      }
    }

    if (forceRelayOnly()) return;

    if (!peer || peer.destroyed) {
      if (role === 'host') openHostPeer();
      else openGuestPeer();
      return;
    }
    if (peer.disconnected) {
      peerReady = false;
      peerConnectingAt = now;
      clearTimeout(reopenTimer);
      try {
        peer.reconnect();
      } catch (e) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
        return;
      }
      reopenTimer = setTimeout(() => {
        reopenTimer = null;
        if (!closed && peer && (peer.disconnected || !peerReady)) {
          if (role === 'host') openHostPeer();
          else openGuestPeer();
        }
      }, 3500);
      return;
    }
    if (!peerReady) {
      if (force || (peerConnectingAt > 0 && now - peerConnectingAt > 7000)) {
        if (role === 'host') openHostPeer();
        else openGuestPeer();
      }
      return;
    }
    if (role === 'host' && !linked) {
      // Пересоздаём Peer с тем же hostToken — сервер 0.peerjs.com мгновенно заменяет
      // «залипший» сокет после WhatsApp на новый без 60-секундной ошибки ID-TAKEN.
      emitDiag('Обновляем связь комнаты…');
      openHostPeer();
      return;
    }
    if (role === 'guest' && !linked) {
      const connFresh = conn && !conn.open && connStartedAt > 0 && (now - connStartedAt < 4000);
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
    hostToken = randId('ht_');
    senderId = randId('hs_');
    remoteSenderId = '';
    codeLocked = false;
    matchStarted = false;
    matchStartedAt = 0;
    lastRecvAt = Date.now();

    if (forceRelayOnly()) {
      codeLocked = true;
      emitDiag('Подключаем резервный канал комнаты…');
      ensureRelays(false);
    } else {
      openHostPeer();
      // Если 0.peerjs.com не отвечает 3с — фиксируем код и открываем комнату через резервный релей
      if (relayAllowed()) {
        hostFallbackReadyTimer = setTimeout(() => {
          hostFallbackReadyTimer = null;
          if (!closed && role === 'host' && !codeLocked) {
            codeLocked = true;
            ensureRelays(false);
            if (hooks && hooks.onHostReady) hooks.onHostReady(code, mapId, creepLimit, difficulty);
          }
        }, 3000);
      }
    }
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
    senderId = randId('gs_');
    remoteSenderId = '';
    matchStarted = false;
    matchStartedAt = 0;
    joinStartedAt = Date.now();
    relayFallbackEngaged = forceRelayOnly();
    lastRecvAt = Date.now();

    if (forceRelayOnly()) {
      emitDiag('Подключаемся к комнате ' + code + ' (резерв)…');
      ensureRelays(false);
    } else {
      openGuestPeer();
      // Тихо прогреваем резервный канал через 1.5с, чтобы при сбое WebRTC переключиться мгновенно
      if (relayAllowed()) {
        relayWarmTimer = setTimeout(() => {
          relayWarmTimer = null;
          if (!closed && role === 'guest' && !linked) ensureRelays(false);
        }, 1500);
      }
    }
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
    isPeerReady: () => peerReady || anyRelayReady(),
    isMatchStarted: () => matchStarted,
    getTransport: () => activeTransport,
    getRole: () => role,
    getCode: () => code,
    getDiag: () => lastDiag,
    getNetVer: () => NET_VER,
  };
})();
