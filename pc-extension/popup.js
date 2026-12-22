const inactivePanel = document.getElementById("inactivePanel");
const activePanel = document.getElementById("activePanel");
const statusBadge = document.getElementById("statusBadge");
const roomCodeText = document.getElementById("roomCodeText");
const tabInfoText = document.getElementById("tabInfoText");
const statusText = document.getElementById("statusText");
const codeInput = document.getElementById("codeInput");
const createBtn = document.getElementById("createBtn");
const joinBtn = document.getElementById("joinBtn");
const copyBtn = document.getElementById("copyBtn");
const syncBtn = document.getElementById("syncBtn");
const bindTabBtn = document.getElementById("bindTabBtn");
const leaveBtn = document.getElementById("leaveBtn");
const adblockToggle = document.getElementById("adblockToggle");
const autoNextToggle = document.getElementById("autoNextToggle");

let currentTab = null;

async function getCurrentTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs.length ? tabs[0] : null;
}

function sendBg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      void chrome.runtime.lastError;
      resolve(resp || {});
    });
  });
}

function render(state) {
  if (!state) return;
  adblockToggle.checked = state.adblockEnabled !== false;
  autoNextToggle.checked = state.autoNextEnabled !== false;
  statusText.textContent = state.lastStatusText || "Hazır";

  if (state.active && state.roomCode) {
    inactivePanel.classList.add("hidden");
    activePanel.classList.remove("hidden");
    statusBadge.textContent = "Oda: " + state.roomCode;
    statusBadge.classList.add("active");
    roomCodeText.textContent = state.roomCode;

    if (currentTab && state.watchTabId && currentTab.id !== state.watchTabId) {
      tabInfoText.textContent = "Oda başka bir sekmede bağlı. İsterseniz bu sekmeye taşıyabilirsiniz.";
      bindTabBtn.classList.remove("hidden");
    } else {
      tabInfoText.textContent = "Bu sekme odaya bağlı • Play, Pause ve Sarma anında eşitlenir.";
      bindTabBtn.classList.add("hidden");
    }
  } else {
    activePanel.classList.add("hidden");
    inactivePanel.classList.remove("hidden");
    statusBadge.textContent = "Bağlı Değil";
    statusBadge.classList.remove("active");
  }
}

async function init() {
  currentTab = await getCurrentTab();
  const resp = await sendBg({ type: "GET_STATE" });
  render(resp.state);
}

createBtn.addEventListener("click", async () => {
  currentTab = await getCurrentTab();
  const resp = await sendBg({
    type: "CREATE_ROOM",
    tabId: currentTab ? currentTab.id : null,
    tabUrl: currentTab ? currentTab.url : ""
  });
  if (resp.ok) {
    render(resp.state);
    try {
      await navigator.clipboard.writeText(resp.state.roomCode);
      statusText.textContent = `🎉 Oda kuruldu (${resp.state.roomCode}) ve kod kopyalandı!`;
    } catch (_) {}
  }
});

joinBtn.addEventListener("click", async () => {
  const code = codeInput.value.trim();
  if (code.length < 4) {
    statusText.textContent = "⚠️ Lütfen en az 4 haneli oda kodunu girin.";
    return;
  }
  currentTab = await getCurrentTab();
  const resp = await sendBg({
    type: "JOIN_ROOM",
    code: code,
    tabId: currentTab ? currentTab.id : null,
    tabUrl: currentTab ? currentTab.url : ""
  });
  if (resp.ok) {
    render(resp.state);
  } else {
    statusText.textContent = resp.error || "Bağlantı hatası";
  }
});

codeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") joinBtn.click();
});

copyBtn.addEventListener("click", async () => {
  const code = roomCodeText.textContent.trim();
  if (!code || code === "-----") return;
  try {
    await navigator.clipboard.writeText(code);
    copyBtn.textContent = "✅ Kopyalandı";
    setTimeout(() => { copyBtn.textContent = "📋 Kopyala"; }, 1800);
  } catch (_) {}
});

syncBtn.addEventListener("click", async () => {
  currentTab = await getCurrentTab();
  const resp = await sendBg({
    type: "FORCE_SYNC",
    tabUrl: currentTab ? currentTab.url : ""
  });
  if (resp.ok) {
    statusText.textContent = "🔄 Bölüm ve saniye odaya gönderildi!";
  }
});

bindTabBtn.addEventListener("click", async () => {
  currentTab = await getCurrentTab();
  if (!currentTab) return;
  const resp = await sendBg({
    type: "BIND_CURRENT_TAB",
    tabId: currentTab.id,
    tabUrl: currentTab.url
  });
  if (resp.ok) render(resp.state);
});

leaveBtn.addEventListener("click", async () => {
  const resp = await sendBg({ type: "LEAVE_ROOM" });
  if (resp.ok) render(resp.state);
});

adblockToggle.addEventListener("change", async () => {
  await sendBg({ type: "SET_ADBLOCK", enabled: adblockToggle.checked });
});

autoNextToggle.addEventListener("change", async () => {
  await sendBg({ type: "SET_AUTONEXT", enabled: autoNextToggle.checked });
});

init();
