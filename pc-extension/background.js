// DiziBrowser Watch Party (PC <-> TV) MV3 Service Worker
// TV WatchPartyManager.kt ile %100 uyumlu ntfy.sh protokolü

const NTFY_BASE = "https://ntfy.sh";
const ALARM_KEEPALIVE = "dizi_wp_keepalive";

let state = {
  active: false,
  roomCode: "",
  watchTabId: null,
  clientId: "",
  lastUrl: "",
  lastPos: 0,
  lastPlaying: false,
  lastStatusText: "Oda bağlı değil",
  connected: false,
  adblockEnabled: true,
  autoNextEnabled: true,
  lastPublishedAt: 0,
  lastPublishedAction: "",
  lastPublishedPos: -1
};

let streamAbortController = null;
let streamReconnectTimer = null;
let heartbeatTimer = null;
const activePorts = new Set();

function generateClientId() {
  return "pc_" + Math.random().toString(36).substring(2, 10);
}

function getTopicName(code) {
  return "dizibrowser_wp_" + String(code || "").trim().toLowerCase();
}

function sanitizeCode(code) {
  return String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

async function saveState() {
  try {
    await chrome.storage.local.set({
      wp_state: {
        active: state.active,
        roomCode: state.roomCode,
        watchTabId: state.watchTabId,
        clientId: state.clientId,
        lastUrl: state.lastUrl,
        lastPos: state.lastPos,
        lastPlaying: state.lastPlaying,
        lastStatusText: state.lastStatusText,
        adblockEnabled: state.adblockEnabled,
        autoNextEnabled: state.autoNextEnabled
      }
    });
  } catch (_) {}
  updateBadge();
}

async function loadState() {
  try {
    const res = await chrome.storage.local.get(["wp_state"]);
    if (res && res.wp_state) {
      Object.assign(state, res.wp_state);
    }
  } catch (_) {}
  if (!state.clientId) {
    state.clientId = generateClientId();
  }
  updateBadge();
  await applyAdblockToggle(state.adblockEnabled);
  if (state.active && state.roomCode) {
    ensureStreamRunning();
  }
}

function updateBadge() {
  try {
    if (state.active && state.roomCode) {
      chrome.action.setBadgeText({ text: "ON" });
      chrome.action.setBadgeBackgroundColor({ color: "#238636" });
    } else {
      chrome.action.setBadgeText({ text: "" });
    }
  } catch (_) {}
}

async function applyAdblockToggle(enabled) {
  state.adblockEnabled = !!enabled;
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: state.adblockEnabled ? ["adblock_rules"] : [],
      disableRulesetIds: state.adblockEnabled ? [] : ["adblock_rules"]
    });
  } catch (_) {}
}

async function sendToWatchTab(message) {
  if (!state.watchTabId) return;
  try {
    await chrome.tabs.sendMessage(state.watchTabId, message);
  } catch (_) {}
}

async function publishEvent(action, episodeUrl, isPlaying, positionSec, force = false) {
  if (!state.active || !state.roomCode) return;
  const now = Date.now();
  const pos = Math.round((Number(positionSec) || 0) * 10) / 10;

  if (
    !force &&
    action === state.lastPublishedAction &&
    now - state.lastPublishedAt < 900 &&
    Math.abs(pos - state.lastPublishedPos) < 1.5
  ) {
    return;
  }

  state.lastPublishedAt = now;
  state.lastPublishedAction = action;
  state.lastPublishedPos = pos;

  if (episodeUrl && episodeUrl.startsWith("http")) {
    state.lastUrl = episodeUrl;
  }
  if (action === "PLAY" || action === "PAUSE" || action === "SEEK" || action === "STATE_SYNC" || action === "HEARTBEAT") {
    state.lastPlaying = !!isPlaying;
    state.lastPos = pos;
  }

  const payload = JSON.stringify({
    sender: state.clientId,
    action: action,
    url: episodeUrl || "",
    playing: !!isPlaying,
    pos: pos,
    ts: now
  });

  try {
    await fetch(`${NTFY_BASE}/${getTopicName(state.roomCode)}`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache"
      },
      body: payload
    });
  } catch (_) {}
}

async function handleIncomingNtfyEnvelope(rawLine, isHistorical) {
  try {
    const envelope = JSON.parse(rawLine);
    if (!envelope || envelope.event !== "message") return false;
    const msgStr = envelope.message || "";
    if (!msgStr.startsWith("{")) return false;

    const data = JSON.parse(msgStr);
    if (!data || !data.sender || data.sender === state.clientId) return false;

    const action = String(data.action || "");
    const epUrl = String(data.url || "");
    const playing = !!data.playing;
    const pos = Number(data.pos) || 0;
    const sentTs = Number(data.ts) || Date.now();

    // Eğer oynatılıyorsa ağ gecikmesini telafi et (tarihsel mesajlarda)
    let adjustedPos = pos;
    if (playing && isHistorical && sentTs > 0) {
      const elapsedSec = Math.max(0, (Date.now() - sentTs) / 1000);
      if (elapsedSec < 3600) {
        adjustedPos = Math.round((pos + elapsedSec) * 10) / 10;
      }
    }

    if (action === "JOIN_REQUEST") {
      if (!isHistorical) {
        state.lastStatusText = "👥 Arkadaşınız odaya katıldı! Sahne eşitleniyor...";
        await saveState();
        await sendToWatchTab({
          type: "WP_BANNER",
          text: "👥 Arkadaşınız odaya katıldı! Mevcut bölüm ve saniye eşitleniyor..."
        });
        let curUrl = state.lastUrl;
        if (state.watchTabId) {
          try {
            const tab = await chrome.tabs.get(state.watchTabId);
            if (tab && tab.url && tab.url.startsWith("http")) {
              curUrl = tab.url;
            }
          } catch (_) {}
        }
        await publishEvent("STATE_SYNC", curUrl, state.lastPlaying, state.lastPos, true);
      }
      return false;
    }

    // Bölüm URL'si farklıysa yalnızca bağlı Watch Party sekmesini o bölüme yönlendir
    if (epUrl.startsWith("http") && state.watchTabId) {
      try {
        const tab = await chrome.tabs.get(state.watchTabId);
        const cleanRemote = epUrl.replace(/[#\/]+$/, "").toLowerCase();
        const cleanLocal = String(tab.url || "").replace(/[#\/]+$/, "").toLowerCase();
        if (cleanRemote && cleanRemote !== cleanLocal) {
          state.lastUrl = epUrl;
          state.lastPos = adjustedPos;
          state.lastPlaying = playing;
          state.lastStatusText = "👥 Arkadaşınızın açtığı bölüm yükleniyor...";
          await saveState();
          await sendToWatchTab({
            type: "WP_BANNER",
            text: "👥 Birlikte İzle: Arkadaşınızın açtığı bölüme geçiliyor..."
          });
          await chrome.tabs.update(state.watchTabId, { url: epUrl });
          return true;
        }
      } catch (_) {}
    }

    // Video Play / Pause / Seek / Heartbeat eşitleme
    if (action === "PLAY" || action === "PAUSE" || action === "SEEK" || action === "STATE_SYNC" || action === "HEARTBEAT") {
      state.lastPos = adjustedPos;
      state.lastPlaying = playing;

      const tStr = formatTime(adjustedPos);
      let banner = "";
      if (action === "PAUSE") banner = `👥 Birlikte İzle: Duraklatıldı (${tStr})`;
      else if (action === "PLAY") banner = `👥 Birlikte İzle: Başlatıldı (${tStr})`;
      else if (action === "SEEK") banner = `👥 Birlikte İzle: ${tStr} konumuna sarıldı`;
      else if (action === "STATE_SYNC") banner = `👥 Birlikte İzle: Senkronize edildi (${tStr})`;

      if (banner) {
        state.lastStatusText = banner;
      }

      await sendToWatchTab({
        type: "WP_APPLY_SYNC",
        action: action,
        playing: playing,
        pos: adjustedPos,
        banner: banner
      });
    }

    return true;
  } catch (_) {
    return false;
  }
}

async function fetchRecentRoomHistory(code) {
  const topic = getTopicName(code);
  try {
    const resp = await fetch(`${NTFY_BASE}/${topic}/json?poll=1&since=15m`, {
      cache: "no-store"
    });
    if (!resp.ok) return;
    const text = await resp.text();
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const applied = await handleIncomingNtfyEnvelope(lines[i], true);
      if (applied) break;
    }
  } catch (_) {}
}

function stopStream() {
  if (streamReconnectTimer) {
    clearTimeout(streamReconnectTimer);
    streamReconnectTimer = null;
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (streamAbortController) {
    try { streamAbortController.abort(); } catch (_) {}
    streamAbortController = null;
  }
  state.connected = false;
  try { chrome.alarms.clear(ALARM_KEEPALIVE); } catch (_) {}
}

async function runStreamLoop(code) {
  if (!state.active || state.roomCode !== code) return;
  if (streamAbortController) {
    try { streamAbortController.abort(); } catch (_) {}
  }

  const controller = new AbortController();
  streamAbortController = controller;
  const topic = getTopicName(code);

  try {
    const resp = await fetch(`${NTFY_BASE}/${topic}/json`, {
      signal: controller.signal,
      headers: { Accept: "application/x-ndjson, application/json" },
      cache: "no-store"
    });

    if (!resp.ok || !resp.body) {
      throw new Error("Stream HTTP " + resp.status);
    }

    state.connected = true;
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (state.active && state.roomCode === code) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nlIdx;
      while ((nlIdx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (line) {
          await handleIncomingNtfyEnvelope(line, false);
        }
      }
    }
  } catch (_) {
    // Bağlantı koptu veya iptal edildi
  } finally {
    if (streamAbortController === controller) {
      streamAbortController = null;
      state.connected = false;
    }
    if (state.active && state.roomCode === code) {
      streamReconnectTimer = setTimeout(() => {
        runStreamLoop(code);
      }, 1500);
    }
  }
}

function ensureStreamRunning() {
  if (!state.active || !state.roomCode) return;
  try {
    chrome.alarms.create(ALARM_KEEPALIVE, { periodInMinutes: 0.4 });
  } catch (_) {}
  if (!streamAbortController) {
    runStreamLoop(state.roomCode);
  }
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      if (state.active && state.roomCode && state.lastPlaying && state.lastPos > 1) {
        publishEvent("HEARTBEAT", state.lastUrl, true, state.lastPos, false);
      }
    }, 10000);
  }
}

async function joinOrCreateRoom(code, isCreator, tabId, tabUrl) {
  const cleanCode = sanitizeCode(code);
  if (cleanCode.length < 4) {
    return { ok: false, error: "Oda kodu en az 4 karakter olmalıdır." };
  }

  stopStream();

  state.active = true;
  state.roomCode = cleanCode;
  state.watchTabId = tabId || state.watchTabId;
  state.lastUrl = (tabUrl && tabUrl.startsWith("http")) ? tabUrl : "";
  state.lastPos = 0;
  state.lastPlaying = false;
  state.lastStatusText = isCreator
    ? `🟢 Oda Kuruldu (${cleanCode}) • Arkadaşınız katılabilir`
    : `🟢 Odaya Bağlanıldı (${cleanCode}) • Senkronize ediliyor...`;

  await saveState();
  await fetchRecentRoomHistory(cleanCode);
  ensureStreamRunning();

  if (isCreator) {
    await sendToWatchTab({
      type: "WP_BANNER",
      text: `👥 Oda Kuruldu (Kod: ${cleanCode}) • Arkadaşınız bu kodla katılabilir`
    });
    if (state.lastUrl) {
      await publishEvent("URL_CHANGE", state.lastUrl, false, 0, true);
    }
  } else {
    await sendToWatchTab({
      type: "WP_BANNER",
      text: `👥 Odaya Bağlanıldı (Kod: ${cleanCode}) • Eşitleniyor...`
    });
    await publishEvent("JOIN_REQUEST", "", false, 0, true);
  }

  return { ok: true, state: getPublicState() };
}

async function leaveRoom() {
  const prevTab = state.watchTabId;
  stopStream();
  state.active = false;
  state.roomCode = "";
  state.watchTabId = null;
  state.lastStatusText = "Oda bağlı değil";
  await saveState();
  if (prevTab) {
    try {
      await chrome.tabs.sendMessage(prevTab, {
        type: "WP_BANNER",
        text: "👥 Watch Party odasından çıkıldı"
      });
    } catch (_) {}
  }
  return { ok: true, state: getPublicState() };
}

function getPublicState() {
  return {
    active: state.active,
    roomCode: state.roomCode,
    watchTabId: state.watchTabId,
    lastUrl: state.lastUrl,
    lastPos: state.lastPos,
    lastPlaying: state.lastPlaying,
    lastStatusText: state.lastStatusText,
    connected: state.connected,
    adblockEnabled: state.adblockEnabled,
    autoNextEnabled: state.autoNextEnabled
  };
}

// Bağlı sekmede yeni bölüme geçildiğinde otomatik odaya duyur
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!state.active || !state.roomCode || tabId !== state.watchTabId) return;
  if (changeInfo.status === "complete" && tab.url && tab.url.startsWith("http")) {
    const cleanNew = tab.url.replace(/[#\/]+$/, "").toLowerCase();
    const cleanOld = String(state.lastUrl || "").replace(/[#\/]+$/, "").toLowerCase();
    if (cleanNew && cleanNew !== cleanOld) {
      state.lastUrl = tab.url;
      state.lastPos = 0;
      state.lastPlaying = false;
      saveState();
      publishEvent("URL_CHANGE", tab.url, false, 0, true);
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === state.watchTabId) {
    state.watchTabId = null;
    saveState();
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_KEEPALIVE && state.active && state.roomCode) {
    ensureStreamRunning();
  }
});

// Content script'ten gelen kalıcı keepalive portu (Service Worker'ı uyanık tutar)
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "dizi_wp_keepalive") {
    activePorts.add(port);
    port.onMessage.addListener(() => {
      if (state.active && state.roomCode) {
        ensureStreamRunning();
      }
    });
    port.onDisconnect.addListener(() => {
      activePorts.delete(port);
    });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (!state.clientId) await loadState();

    switch (msg && msg.type) {
      case "GET_STATE": {
        sendResponse({ ok: true, state: getPublicState() });
        break;
      }
      case "CREATE_ROOM": {
        const code = String(Math.floor(10000 + Math.random() * 90000));
        const res = await joinOrCreateRoom(code, true, msg.tabId, msg.tabUrl);
        sendResponse(res);
        break;
      }
      case "JOIN_ROOM": {
        const res = await joinOrCreateRoom(msg.code, false, msg.tabId, msg.tabUrl);
        sendResponse(res);
        break;
      }
      case "BIND_CURRENT_TAB": {
        state.watchTabId = msg.tabId;
        if (msg.tabUrl && msg.tabUrl.startsWith("http")) {
          state.lastUrl = msg.tabUrl;
        }
        await saveState();
        sendResponse({ ok: true, state: getPublicState() });
        break;
      }
      case "FORCE_SYNC": {
        let curUrl = msg.tabUrl || state.lastUrl;
        if (state.watchTabId && (!curUrl || !curUrl.startsWith("http"))) {
          try {
            const t = await chrome.tabs.get(state.watchTabId);
            if (t && t.url && t.url.startsWith("http")) curUrl = t.url;
          } catch (_) {}
        }
        await publishEvent("STATE_SYNC", curUrl, state.lastPlaying, state.lastPos, true);
        await sendToWatchTab({
          type: "WP_BANNER",
          text: `👥 Mevcut bölüm ve saniye (${formatTime(state.lastPos)}) odaya gönderildi!`
        });
        sendResponse({ ok: true, state: getPublicState() });
        break;
      }
      case "LEAVE_ROOM": {
        const res = await leaveRoom();
        sendResponse(res);
        break;
      }
      case "SET_ADBLOCK": {
        await applyAdblockToggle(msg.enabled);
        await saveState();
        sendResponse({ ok: true, state: getPublicState() });
        break;
      }
      case "SET_AUTONEXT": {
        state.autoNextEnabled = !!msg.enabled;
        await saveState();
        sendResponse({ ok: true, state: getPublicState() });
        break;
      }
      case "IS_WATCH_TAB": {
        const tabId = sender && sender.tab ? sender.tab.id : null;
        sendResponse({
          isWatchTab: !!(state.active && tabId && tabId === state.watchTabId),
          active: state.active,
          roomCode: state.roomCode,
          adblockEnabled: state.adblockEnabled,
          autoNextEnabled: state.autoNextEnabled
        });
        break;
      }
      case "LOCAL_VIDEO_EVENT": {
        const tabId = sender && sender.tab ? sender.tab.id : null;
        if (state.active && state.roomCode && tabId === state.watchTabId) {
          const tabUrl = (sender.tab && sender.tab.url && sender.tab.url.startsWith("http"))
            ? sender.tab.url
            : state.lastUrl;
          await publishEvent(msg.action, tabUrl, msg.playing, msg.pos, true);
        }
        sendResponse({ ok: true });
        break;
      }
      case "LOCAL_VIDEO_SNAPSHOT": {
        const tabId = sender && sender.tab ? sender.tab.id : null;
        if (state.active && tabId === state.watchTabId) {
          state.lastPos = Number(msg.pos) || 0;
          state.lastPlaying = !!msg.playing;
          if (sender.tab && sender.tab.url && sender.tab.url.startsWith("http")) {
            state.lastUrl = sender.tab.url;
          }
        }
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false });
    }
  })();
  return true;
});

chrome.runtime.onStartup.addListener(() => {
  loadState();
});

chrome.runtime.onInstalled.addListener(() => {
  loadState();
});

loadState();
