// DiziBrowser Watch Party & Kalkan — Universal All-Frames Content Script (PC)
(function () {
  if (window.__diziBrowserPcLoaded) return;
  window.__diziBrowserPcLoaded = true;

  const isTopFrame = (window === window.top);
  let suppressLocalUntil = 0;
  let isWatchTab = false;
  let autoNextEnabled = true;
  let adblockEnabled = true;
  let keepalivePort = null;
  let countdownRequested = false;

  function safeSendRuntime(payload, cb) {
    try {
      chrome.runtime.sendMessage(payload, function (resp) {
        void chrome.runtime.lastError;
        if (cb) cb(resp);
      });
    } catch (_) {}
  }

  function refreshTabStatus() {
    safeSendRuntime({ type: "IS_WATCH_TAB" }, function (resp) {
      if (!resp) return;
      isWatchTab = !!resp.isWatchTab;
      autoNextEnabled = resp.autoNextEnabled !== false;
      adblockEnabled = resp.adblockEnabled !== false;

      if (isTopFrame) {
        if (adblockEnabled && isWatchTab) {
          injectCosmeticAdHide();
        }
        if (isWatchTab && !keepalivePort) {
          connectKeepalivePort();
        } else if (!isWatchTab && keepalivePort) {
          try { keepalivePort.disconnect(); } catch (_) {}
          keepalivePort = null;
        }
      }
    });
  }

  function connectKeepalivePort() {
    try {
      keepalivePort = chrome.runtime.connect({ name: "dizi_wp_keepalive" });
      keepalivePort.onDisconnect.addListener(function () {
        keepalivePort = null;
        if (isWatchTab) {
          setTimeout(connectKeepalivePort, 2000);
        }
      });
    } catch (_) {
      keepalivePort = null;
    }
  }

  function injectCosmeticAdHide() {
    if (document.getElementById("__db_pc_cosmetic")) return;
    if (!document.head) return;
    const style = document.createElement("style");
    style.id = "__db_pc_cosmetic";
    style.textContent = `
      iframe[src*="ads"], iframe[src*="doubleclick"],
      div[class*="rek-"], div[id*="reklam"], .reklam-alani, .ads-banner,
      a[href*="bet"], a[href*="casino"] {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `;
    document.head.appendChild(style);
  }

  function showBanner(text) {
    if (!isTopFrame || !text) return;
    let b = document.getElementById("__db_pc_wp_banner");
    if (!b) {
      b = document.createElement("div");
      b.id = "__db_pc_wp_banner";
      b.style.cssText =
        "position:fixed;top:18px;right:18px;z-index:2147483647;" +
        "background:rgba(22,27,34,0.94);color:#fff;padding:10px 16px;" +
        "border-radius:10px;border:1px solid #D2A8FF;" +
        "font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:13px;font-weight:600;" +
        "box-shadow:0 6px 20px rgba(0,0,0,0.55);pointer-events:none;transition:opacity 0.25s ease;";
      (document.fullscreenElement || document.documentElement).appendChild(b);
    } else {
      const host = document.fullscreenElement || document.documentElement;
      if (b.parentElement !== host) {
        host.appendChild(b);
      }
    }
    b.textContent = text;
    b.style.opacity = "1";
    clearTimeout(b.__hideTimer);
    b.__hideTimer = setTimeout(function () {
      b.style.opacity = "0";
    }, 3400);
  }

  function broadcastToChildFrames(msg) {
    for (let i = 0; i < window.frames.length; i++) {
      try {
        window.frames[i].postMessage(msg, "*");
      } catch (_) {}
    }
  }

  function applySyncToVideos(cmd) {
    broadcastToChildFrames({
      __dbPcApplySync: true,
      action: cmd.action,
      playing: !!cmd.playing,
      pos: Number(cmd.pos) || 0
    });

    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      const r = v.getBoundingClientRect();
      const inFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      if (!inFs && r.width < 150 && r.height < 100) continue;

      suppressLocalUntil = Date.now() + 2400;
      const targetTime = Number(cmd.pos) || 0;

      if (cmd.action === "PAUSE" || cmd.playing === false) {
        if (targetTime > 0.5 && Math.abs(v.currentTime - targetTime) > 1.2) {
          try { v.currentTime = targetTime; } catch (_) {}
        }
        if (!v.paused) {
          try { v.pause(); } catch (_) {}
        }
      } else if (cmd.action === "PLAY" || cmd.action === "SEEK" || cmd.action === "STATE_SYNC") {
        if (targetTime > 0.5 && Math.abs(v.currentTime - targetTime) > 2.0) {
          try { v.currentTime = targetTime; } catch (_) {}
        }
        if (cmd.playing && v.paused) {
          v.play().catch(function () {
            v.muted = true;
            v.play().catch(function () {});
          });
        }
      } else if (cmd.action === "HEARTBEAT" && cmd.playing && !v.paused) {
        if (targetTime > 1.0 && Math.abs(v.currentTime - targetTime) > 4.2) {
          try { v.currentTime = targetTime; } catch (_) {}
        }
      }
    }
  }

  function bindVideoListeners() {
    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      if (v.__dbPcBound) continue;
      v.__dbPcBound = true;

      v.addEventListener("play", function () {
        if (Date.now() <= suppressLocalUntil || v.currentTime < 0.5) return;
        safeSendRuntime({
          type: "LOCAL_VIDEO_EVENT",
          action: "PLAY",
          pos: v.currentTime,
          playing: true
        });
      });

      v.addEventListener("pause", function () {
        if (Date.now() <= suppressLocalUntil || v.ended || v.currentTime < 0.5) return;
        safeSendRuntime({
          type: "LOCAL_VIDEO_EVENT",
          action: "PAUSE",
          pos: v.currentTime,
          playing: false
        });
      });

      v.addEventListener("seeked", function () {
        if (Date.now() <= suppressLocalUntil || v.currentTime < 0.5) return;
        safeSendRuntime({
          type: "LOCAL_VIDEO_EVENT",
          action: "SEEK",
          pos: v.currentTime,
          playing: !v.paused
        });
      });

      v.addEventListener("ended", function () {
        if (!autoNextEnabled || countdownRequested) return;
        if (isFinite(v.duration) && v.duration >= 600) {
          countdownRequested = true;
          try {
            window.top.postMessage({ __dbPcTriggerNext: true }, "*");
          } catch (_) {}
        }
      });
    }
  }

  function skipInPlayerAds() {
    if (!adblockEnabled) return;
    try {
      const skipBtns = document.querySelectorAll(
        '.jw-skip, .vjs-skip-ad-button, [class*="skip-ad" i], [class*="ad-skip" i]'
      );
      for (let i = 0; i < skipBtns.length; i++) {
        const b = skipBtns[i];
        if (b.disabled) continue;
        const r = b.getBoundingClientRect();
        if (r.width > 10 && r.height > 10) b.click();
      }
    } catch (_) {}
  }

  function findNextEpisodeLink() {
    if (!isTopFrame) return null;
    const keywords = [
      "sonraki bölüm", "sonraki bolum", "gelecek bölüm",
      "sıradaki bölüm", "next episode", "sonraki >", "sonraki »"
    ];
    const candidates = document.querySelectorAll(
      'a[href], button, [role="button"], .next-episode, .sonraki-bolum, [class*="next-ep"]'
    );
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const text = ((el.innerText || el.textContent || "") + " " + (el.getAttribute("title") || "")).toLowerCase().trim();
      for (let k = 0; k < keywords.length; k++) {
        if (text.indexOf(keywords[k]) !== -1) {
          return { el: el, url: el.href || "", label: text.substring(0, 40) };
        }
      }
    }
    return null;
  }

  function showNextEpisodeCard(nextInfo) {
    if (!isTopFrame || !nextInfo) return;
    if (document.getElementById("__db_pc_next_card")) return;
    let remaining = 10;
    const card = document.createElement("div");
    card.id = "__db_pc_next_card";
    card.style.cssText =
      "position:fixed;bottom:24px;right:24px;z-index:2147483647;" +
      "background:#161B22F5;border:1px solid #00E5FF;border-radius:12px;" +
      "padding:14px 18px;color:#fff;font-family:system-ui,sans-serif;width:300px;" +
      "box-shadow:0 8px 24px rgba(0,0,0,0.65);";
    card.innerHTML =
      `<div style="font-weight:700;color:#00E5FF;font-size:13px;margin-bottom:4px;">⏭️ SIRADAKİ BÖLÜM</div>` +
      `<div id="__db_pc_next_sub" style="font-size:12px;color:#C9D1D9;margin-bottom:10px;">${remaining} sn sonra otomatik geçilecek</div>` +
      `<div style="display:flex;gap:8px;">` +
      `<button id="__db_pc_go_next" style="flex:1;background:#238636;color:#fff;border:none;padding:7px 10px;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">▶ Şimdi Geç</button>` +
      `<button id="__db_pc_cancel_next" style="background:#30363D;color:#fff;border:none;padding:7px 10px;border-radius:6px;cursor:pointer;font-size:12px;">İptal</button>` +
      `</div>`;
    (document.fullscreenElement || document.documentElement).appendChild(card);

    function goNext() {
      clearInterval(timer);
      card.remove();
      if (nextInfo.url && nextInfo.url.startsWith("http")) {
        location.href = nextInfo.url;
      } else if (nextInfo.el) {
        nextInfo.el.click();
      }
    }

    const timer = setInterval(function () {
      remaining--;
      const sub = document.getElementById("__db_pc_next_sub");
      if (sub) sub.textContent = remaining + " sn sonra otomatik geçilecek";
      if (remaining <= 0) goNext();
    }, 1000);

    document.getElementById("__db_pc_go_next").onclick = goNext;
    document.getElementById("__db_pc_cancel_next").onclick = function () {
      clearInterval(timer);
      card.remove();
    };
  }

  // Background Service Worker'dan gelen mesajlar
  chrome.runtime.onMessage.addListener(function (msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "WP_BANNER" && isTopFrame) {
      showBanner(msg.text);
    } else if (msg.type === "WP_APPLY_SYNC") {
      if (isTopFrame && msg.banner) {
        showBanner(msg.banner);
      }
      applySyncToVideos(msg);
    }
  });

  // Üst/alt frame arası postMessage
  window.addEventListener("message", function (e) {
    const d = e.data;
    if (!d || typeof d !== "object") return;
    if (d.__dbPcApplySync) {
      applySyncToVideos(d);
    } else if (isTopFrame && d.__dbPcTriggerNext && autoNextEnabled) {
      const next = findNextEpisodeLink();
      if (next) showNextEpisodeCard(next);
    }
  });

  // Periyodik video tarama, snapshot ve Service Worker keepalive
  setInterval(function () {
    bindVideoListeners();
    skipInPlayerAds();

    if (keepalivePort) {
      try { keepalivePort.postMessage({ ping: true }); } catch (_) {}
    }

    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      const r = v.getBoundingClientRect();
      const inFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      if (!inFs && r.width < 150 && r.height < 100) continue;

      if (v.currentTime > 0.5 && Date.now() > suppressLocalUntil) {
        safeSendRuntime({
          type: "LOCAL_VIDEO_SNAPSHOT",
          pos: v.currentTime,
          playing: !v.paused && !v.ended
        });
      }
      break;
    }
  }, 2000);

  // İlk durum sorgusu + storage değişince anında güncelle
  refreshTabStatus();
  try {
    chrome.storage.onChanged.addListener(function (changes) {
      if (changes && changes.wp_state) {
        refreshTabStatus();
      }
    });
  } catch (_) {}
})();
