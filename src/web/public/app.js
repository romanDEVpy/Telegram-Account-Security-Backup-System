// ==================== State ====================
let currentChatId = null;
let currentChatTitle = "";
let dialogs = [];
let oldestLoadedMsgId = 0;
let replyToId = null;
let folders = [];
let currentFolderId = "all";
let folderDialogIds = {}; // folderId -> [chatId, ...]

// ==================== Helpers ====================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

async function api(method, path, body) {
  const opts = { method, headers: { "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch("/api" + path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function toast(msg, ms = 3000) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), ms);
}

function confirm(text) {
  return new Promise((resolve) => {
    $("#confirm-text").textContent = text;
    $("#confirm-overlay").classList.remove("hidden");
    const yes = $("#confirm-yes");
    const no = $("#confirm-no");
    const cleanup = () => {
      $("#confirm-overlay").classList.add("hidden");
      yes.onclick = null;
      no.onclick = null;
    };
    yes.onclick = () => { cleanup(); resolve(true); };
    no.onclick = () => { cleanup(); resolve(false); };
  });
}

function formatTime(ts) {
  const d = new Date(ts * 1000);
  const now = new Date();
  const hm = d.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return hm;
  if (now.getTime() - d.getTime() < 7 * 86400000) {
    return d.toLocaleDateString("ru", { weekday: "short" });
  }
  return d.toLocaleDateString("ru", { day: "numeric", month: "short" });
}

function formatFullTime(ts) {
  return new Date(ts * 1000).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
}

const COLORS = [
  "#e17076", "#7bc862", "#e5ca77", "#65aadd",
  "#a695e7", "#ee7aae", "#6ec9cb", "#faa774",
];

function avatarColor(id) { return COLORS[Math.abs(id) % COLORS.length]; }
function initials(name) {
  const parts = name.split(" ").filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (name[0] || "?").toUpperCase();
}

// ==================== Folders ====================
async function loadFolders() {
  try {
    folders = await api("GET", "/folders");
    renderFolderTabs();
  } catch {
    // Folders not supported or not available
  }
}

function renderFolderTabs() {
  const el = $("#folder-tabs");
  el.innerHTML = '<div class="folder-tab active" data-folder="all">Все</div>';
  for (const f of folders) {
    const tab = document.createElement("div");
    tab.className = "folder-tab" + (currentFolderId === String(f.id) ? " active" : "");
    tab.dataset.folder = String(f.id);
    tab.textContent = (f.emoticon ? f.emoticon + " " : "") + f.title;
    el.appendChild(tab);
  }
  // Click handlers
  el.querySelectorAll(".folder-tab").forEach((tab) => {
    tab.onclick = async () => {
      currentFolderId = tab.dataset.folder;
      el.querySelectorAll(".folder-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      await applyFolderFilter();
    };
  });
}

async function applyFolderFilter() {
  if (currentFolderId === "all") {
    renderDialogs(dialogs);
    return;
  }
  const fId = Number(currentFolderId);
  if (!folderDialogIds[fId]) {
    try {
      folderDialogIds[fId] = await api("GET", `/folders/${fId}/dialogs`);
    } catch {
      folderDialogIds[fId] = [];
    }
  }
  const ids = new Set(folderDialogIds[fId]);
  renderDialogs(dialogs.filter((d) => ids.has(d.id)));
}

// ==================== Chat List ====================
async function loadDialogs() {
  try {
    dialogs = await api("GET", "/dialogs");
    await applyFolderFilter();
  } catch (e) {
    toast("Ошибка загрузки чатов: " + e.message);
  }
}

function renderDialogs(list) {
  const el = $("#chat-list");
  el.innerHTML = "";
  for (const d of list) {
    const item = document.createElement("div");
    item.className = "chat-item" + (d.id === currentChatId ? " active" : "");
    item.dataset.id = d.id;

    const icon = d.isUser ? "👤" : d.isGroup ? "👥" : "📡";
    const preview = d.lastMessage ? d.lastMessage.text.substring(0, 50) : "";
    const time = d.lastMessage ? formatTime(d.lastMessage.date) : "";

    item.innerHTML = `
      <div class="chat-avatar" style="background:${avatarColor(d.id)}">${initials(d.title)}</div>
      <div class="chat-info">
        <div class="chat-info-top">
          <div class="chat-name">${icon} ${esc(d.title)}</div>
          <div class="chat-time">${time}</div>
        </div>
        <div class="chat-info-bottom">
          <div class="chat-preview">${esc(preview)}</div>
          ${d.unreadCount ? `<div class="chat-badge">${d.unreadCount}</div>` : ""}
        </div>
      </div>
    `;
    item.onclick = () => openChat(d.id, d.title, d);
    el.appendChild(item);
  }
}

function esc(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

// Search
$("#search-input").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase();
  if (!q) return renderDialogs(dialogs);
  renderDialogs(dialogs.filter((d) => d.title.toLowerCase().includes(q)));
});

// ==================== Messages ====================
async function openChat(chatId, title, dialogInfo) {
  currentChatId = chatId;
  currentChatTitle = title;
  replyToId = null;
  oldestLoadedMsgId = 0;

  // Update UI
  $("#empty-state").classList.add("hidden");
  $("#chat-view").classList.remove("hidden");
  $("#chat-header-name").textContent = title;

  let status = "";
  if (dialogInfo) {
    if (dialogInfo.isUser) {
      if (dialogInfo.online) status = "в сети";
      else if (dialogInfo.lastSeen) status = "был(а) " + new Date(dialogInfo.lastSeen).toLocaleString("ru");
    } else {
      status = dialogInfo.isGroup ? "группа" : "канал";
    }
  }
  $("#chat-header-status").textContent = status;

  // Mark active in list
  $$(".chat-item").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.id) === chatId);
  });

  // Load pinned messages
  loadPinnedMessages(chatId);

  // Load messages
  await loadMessages(chatId);
}

async function loadMessages(chatId, append = false) {
  try {
    const params = new URLSearchParams({ limit: "50" });
    if (append && oldestLoadedMsgId) params.set("offsetId", oldestLoadedMsgId);

    const messages = await api("GET", `/messages/${chatId}?${params}`);
    renderMessages(messages, append);

    if (messages.length > 0) {
      const oldest = messages[messages.length - 1];
      oldestLoadedMsgId = oldest.id;
      $("#btn-load-more").classList.toggle("hidden", messages.length < 50);
    } else {
      $("#btn-load-more").classList.add("hidden");
    }
  } catch (e) {
    toast("Ошибка загрузки сообщений: " + e.message);
  }
}

function renderMessages(messages, append) {
  const el = $("#messages-list");
  if (!append) el.innerHTML = "";

  // Messages come newest-first, reverse for display
  const sorted = [...messages].reverse();

  const fragment = document.createDocumentFragment();
  for (const m of sorted) {
    const div = document.createElement("div");
    div.className = "message " + (m.out ? "out" : "in");
    div.dataset.id = m.id;

    let inner = "";

    if (!m.out && m.senderName) {
      inner += `<div class="sender">${esc(m.senderName)}</div>`;
    }

    if (m.replyToMsgId) {
      inner += `<div class="reply-badge">↩ Ответ на #${m.replyToMsgId}</div>`;
    }

    if (m.forwardFrom) {
      inner += `<div class="media-badge">↗ Переслано от ${esc(m.forwardFrom)}</div>`;
    }

    if (m.mediaType) {
      const labels = {
        photo: "📷 Фото",
        video: "🎬 Видео",
        voice: "🎤 Голосовое",
        video_note: "📹 Видеосообщение",
        document: "📎 Документ",
        sticker: "🏷 Стикер",
        other: "📦 Медиа",
      };
      inner += `<div class="media-badge">${labels[m.mediaType] || m.mediaType}</div>`;
    }

    if (m.text) {
      inner += `<div class="text">${esc(m.text)}</div>`;
    }

    inner += `<div class="meta"><span class="time">${formatFullTime(m.date)}</span></div>`;

    div.innerHTML = inner;

    // Context menu
    div.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showContextMenu(e.pageX, e.pageY, m);
    });

    fragment.appendChild(div);
  }

  if (append) {
    el.insertBefore(fragment, el.firstChild);
  } else {
    el.appendChild(fragment);
    // Scroll to bottom
    const container = $("#messages-container");
    container.scrollTop = container.scrollHeight;
  }
}

// Load more
$("#btn-load-more").onclick = () => {
  if (currentChatId) loadMessages(currentChatId, true);
};

// ==================== Send Message ====================
const input = $("#message-input");
const btnSend = $("#btn-send");

btnSend.onclick = sendMessage;
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// Auto-resize textarea
input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 150) + "px";
});

async function sendMessage() {
  const text = input.value.trim();
  if (!text || !currentChatId) return;

  input.value = "";
  input.style.height = "auto";

  try {
    await api("POST", `/messages/${currentChatId}`, { text, replyTo: replyToId });
    replyToId = null;
    // Reload messages to see the new one
    await loadMessages(currentChatId);
  } catch (e) {
    toast("Ошибка отправки: " + e.message);
  }
}

// ==================== Context Menu ====================
let contextMsg = null;

function showContextMenu(x, y, msg) {
  contextMsg = msg;
  const menu = $("#context-menu");
  menu.classList.remove("hidden");
  menu.style.left = Math.min(x, window.innerWidth - 200) + "px";
  menu.style.top = Math.min(y, window.innerHeight - 100) + "px";
}

document.addEventListener("click", () => {
  $("#context-menu").classList.add("hidden");
});

$$(".ctx-item").forEach((el) => {
  el.onclick = async () => {
    const action = el.dataset.action;
    if (!contextMsg) return;

    if (action === "reply") {
      replyToId = contextMsg.id;
      input.placeholder = `Ответ на #${contextMsg.id}...`;
      input.focus();
    }

    if (action === "delete") {
      const ok = await confirm("Удалить это сообщение?");
      if (!ok) return;
      try {
        await api("POST", `/messages/${currentChatId}/delete`, {
          messageIds: [contextMsg.id],
        });
        toast("Сообщение удалено");
        await loadMessages(currentChatId);
      } catch (e) {
        toast("Ошибка: " + e.message);
      }
    }
  };
});

// ==================== Export Modal ====================
let exportChatId = null;
let exportChatName = "";

$("#btn-export").onclick = () => {
  if (!currentChatId) return;
  exportChatId = currentChatId;
  exportChatName = currentChatTitle;
  $("#export-chat-name").textContent = currentChatTitle;
  // Reset defaults
  $("#exp-text").checked = true;
  $("#exp-photo").checked = true;
  $("#exp-video").checked = true;
  $("#exp-voice").checked = true;
  $("#exp-videonote").checked = true;
  $("#exp-document").checked = true;
  $("#exp-sticker").checked = true;
  $("#exp-incremental").checked = false;
  $("#exp-limit").value = "0";
  $("#export-overlay").classList.remove("hidden");
};

$("#btn-export-cancel").onclick = () => {
  $("#export-overlay").classList.add("hidden");
};

$("#btn-export-start").onclick = async () => {
  const mediaTypes = [];
  if ($("#exp-photo").checked) mediaTypes.push("photo");
  if ($("#exp-video").checked) mediaTypes.push("video");
  if ($("#exp-voice").checked) mediaTypes.push("voice");
  if ($("#exp-videonote").checked) mediaTypes.push("videoNote");
  if ($("#exp-document").checked) mediaTypes.push("document");
  if ($("#exp-sticker").checked) mediaTypes.push("sticker");

  const opts = {
    chatName: exportChatName,
    includeText: $("#exp-text").checked,
    mediaTypes,
    messageLimit: Number($("#exp-limit").value) || 0,
    incremental: $("#exp-incremental").checked,
  };

  $("#export-overlay").classList.add("hidden");

  try {
    const result = await api("POST", `/export/${exportChatId}`, opts);
    toast(`Экспорт запущен (ID: ${result.jobId})`);
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

// ==================== Chat Actions ====================

$("#btn-delete-my").onclick = async () => {
  if (!currentChatId) return;
  const ok = await confirm("Удалить ВСЕ ваши сообщения в этом чате?");
  if (!ok) return;
  try {
    const result = await api("POST", `/chats/${currentChatId}/delete-my-messages`);
    toast(`Удалено ${result.count} сообщений`);
    await loadMessages(currentChatId);
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

$("#btn-delete-chat").onclick = async () => {
  if (!currentChatId) return;
  const ok = await confirm("УДАЛИТЬ этот чат полностью? Это необратимо!");
  if (!ok) return;
  try {
    await api("DELETE", `/chats/${currentChatId}`);
    toast("Чат удалён");
    currentChatId = null;
    $("#chat-view").classList.add("hidden");
    $("#empty-state").classList.remove("hidden");
    await loadDialogs();
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

// ==================== Settings ====================
$("#btn-settings").onclick = () => {
  $("#settings-overlay").classList.remove("hidden");
  loadAllSettings();
};

$("#btn-close-settings").onclick = () => {
  $("#settings-overlay").classList.add("hidden");
};

$("#settings-overlay").onclick = (e) => {
  if (e.target === $("#settings-overlay")) {
    $("#settings-overlay").classList.add("hidden");
  }
};

async function loadAllSettings() {
  loadDiskInfo();
  loadExportJobs();
  loadStatus();
  loadSessions();
  loadPrivacy();
  loadGifts();
  loadActivity();
  loadDrafts();
  loadBlocked();
  loadScheduled();
}

async function loadStatus() {
  try {
    const s = await api("GET", "/status");
    $("#s-status").innerHTML = `
      <div class="item"><span class="label">Сессия:</span> <span class="val">${s.authState === "authenticated" ? "✅ Активна" : "❌ " + s.authState}</span></div>
      <div class="item"><span class="label">Подключение:</span> <span class="val">${s.connected ? "✅" : "❌"}</span></div>
      <div class="item"><span class="label">Последний бэкап:</span> <span class="val">${s.lastBackup || "нет"}</span></div>
      <div class="item"><span class="label">Чатов экспортировано:</span> <span class="val">${s.backedUpChats}</span></div>
    `;
  } catch (e) {
    $("#s-status").textContent = "Ошибка: " + e.message;
  }
}

async function loadSessions() {
  try {
    const sessions = await api("GET", "/sessions");
    const el = $("#s-sessions");
    el.innerHTML = "";
    for (const s of sessions) {
      const div = document.createElement("div");
      div.className = "session-item";
      const lastActive = new Date(s.dateActive * 1000).toLocaleString("ru");
      div.innerHTML = `
        <div class="session-info">
          <div class="device">${esc(s.deviceModel)} ${s.current ? "(текущая)" : ""}</div>
          <div class="details">${esc(s.appName)} ${s.appVersion} | ${s.platform}</div>
          <div class="details">IP: ${s.ip} | ${s.country} ${s.region}</div>
          <div class="details">Активна: ${lastActive}</div>
        </div>
        ${!s.current ? '<button class="btn-terminate">Завершить</button>' : ""}
      `;
      if (!s.current) {
        div.querySelector(".btn-terminate").onclick = async () => {
          const ok = await confirm("Завершить эту сессию?");
          if (!ok) return;
          try {
            await api("DELETE", `/sessions/${s.hash}`);
            toast("Сессия завершена");
            loadSessions();
          } catch (e) {
            toast("Ошибка: " + e.message);
          }
        };
      }
      el.appendChild(div);
    }
  } catch (e) {
    $("#s-sessions").textContent = "Ошибка: " + e.message;
  }
}

async function loadPrivacy() {
  try {
    const p = await api("GET", "/privacy");
    $("#s-privacy").innerHTML = `
      <div class="item"><span class="label">Номер телефона:</span> <span class="val">${p.phoneNumber}</span></div>
      <div class="item"><span class="label">Был(а) в сети:</span> <span class="val">${p.lastSeen}</span></div>
      <div class="item"><span class="label">Фото профиля:</span> <span class="val">${p.profilePhoto}</span></div>
      <div class="item"><span class="label">Пересылка:</span> <span class="val">${p.forwards}</span></div>
      <div class="item"><span class="label">Группы:</span> <span class="val">${p.groups}</span></div>
      <div class="item"><span class="label">Звонки:</span> <span class="val">${p.calls}</span></div>
      <div class="item"><span class="label">2FA:</span> <span class="val">${p.twoFa.enabled ? "✅ Включена" : "❌ Выключена"}</span></div>
    `;
  } catch (e) {
    $("#s-privacy").textContent = "Ошибка: " + e.message;
  }
}

$("#btn-lockdown").onclick = async () => {
  const ok = await confirm("Установить максимальную приватность? Это изменит все настройки.");
  if (!ok) return;
  try {
    await api("POST", "/privacy/lockdown");
    toast("Приватность установлена на максимум");
    loadPrivacy();
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

async function loadGifts() {
  try {
    const gifts = await api("GET", "/gifts");
    const el = $("#s-gifts");
    if (gifts.length === 0) {
      el.textContent = "Подарков нет";
      return;
    }
    el.innerHTML = gifts.map((g) => `
      <div class="gift-item">
        <div class="gift-title">${g.isUnique ? "💎" : "⭐"} ${esc(g.title)}</div>
        <div>От: ${esc(g.fromUser)} | ${new Date(g.date * 1000).toLocaleDateString("ru")}</div>
        ${g.stars !== "0" ? `<div>Стоимость: ${g.stars} ⭐</div>` : ""}
        ${g.convertStars !== "0" ? `<div>Конвертация: ${g.convertStars} ⭐</div>` : ""}
      </div>
    `).join("");
  } catch (e) {
    $("#s-gifts").textContent = "Ошибка: " + e.message;
  }
}

async function loadActivity() {
  try {
    const events = await api("GET", "/activity");
    const el = $("#s-activity");
    if (events.length === 0) {
      el.textContent = "Нет событий";
      return;
    }
    el.innerHTML = events.slice(-15).map((e) =>
      `<div class="item">[${e.timestamp.substring(11, 19)}] ${esc(e.type)}: ${esc(e.details)}</div>`
    ).join("");
  } catch (e) {
    $("#s-activity").textContent = "Ошибка: " + e.message;
  }
}

$("#btn-activity-start").onclick = async () => {
  try { await api("POST", "/activity/start"); toast("Мониторинг запущен"); }
  catch (e) { toast("Ошибка: " + e.message); }
};

$("#btn-activity-stop").onclick = async () => {
  try { await api("POST", "/activity/stop"); toast("Мониторинг остановлен"); }
  catch (e) { toast("Ошибка: " + e.message); }
};

async function loadDrafts() {
  try {
    const drafts = await api("GET", "/drafts");
    const el = $("#s-drafts");
    if (drafts.length === 0) { el.textContent = "Черновиков нет"; return; }
    el.innerHTML = drafts.slice(0, 15).map((d) =>
      `<div class="item"><b>${esc(d.chatTitle)}</b>: ${esc(d.text.substring(0, 80))}${d.text.length > 80 ? "..." : ""}</div>`
    ).join("");
  } catch (e) {
    $("#s-drafts").textContent = "Ошибка: " + e.message;
  }
}

async function loadBlocked() {
  try {
    const blocked = await api("GET", "/blocked");
    const el = $("#s-blocked");
    if (blocked.length === 0) { el.textContent = "Никого"; return; }
    el.innerHTML = blocked.map((b) =>
      `<div class="item">${esc(b.firstName)} ${esc(b.lastName)}${b.username ? " @" + b.username : ""}</div>`
    ).join("");
  } catch (e) {
    $("#s-blocked").textContent = "Ошибка: " + e.message;
  }
}

async function loadScheduled() {
  try {
    const msgs = await api("GET", "/scheduled");
    const el = $("#s-scheduled");
    if (msgs.length === 0) { el.textContent = "Нет запланированных"; return; }
    el.innerHTML = msgs.slice(0, 15).map((s) =>
      `<div class="item"><b>${esc(s.chatTitle)}</b> (${new Date(s.scheduledDate * 1000).toLocaleString("ru")}): ${esc(s.text.substring(0, 80))}</div>`
    ).join("");
  } catch (e) {
    $("#s-scheduled").textContent = "Ошибка: " + e.message;
  }
}

// Emergency wipe
$("#btn-wipe").onclick = async () => {
  const ok = await confirm("🚨 ЭКСТРЕННАЯ ОЧИСТКА! Это НЕОБРАТИМО! Вы уверены?");
  if (!ok) return;
  const ok2 = await confirm("🚨 ПОСЛЕДНЕЕ ПРЕДУПРЕЖДЕНИЕ! Точно выполнить очистку?");
  if (!ok2) return;
  try {
    const result = await api("POST", "/wipe");
    toast("Очистка выполнена: " + result.results.length + " действий");
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

// ==================== Disk Info ====================
function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return (bytes / Math.pow(k, i)).toFixed(1) + " " + sizes[i];
}

async function loadDiskInfo() {
  try {
    const d = await api("GET", "/disk");
    const pct = d.total > 0 ? ((d.used / d.total) * 100).toFixed(1) : 0;
    const barClass = pct > 90 ? "danger" : pct > 70 ? "warn" : "ok";
    $("#s-disk").innerHTML = `
      <div class="disk-stats">
        Свободно: <b>${formatBytes(d.free)}</b> из ${formatBytes(d.total)} (${pct}% занято)
      </div>
      <div class="disk-bar">
        <div class="disk-bar-fill ${barClass}" style="width:${pct}%"></div>
      </div>
      <div class="disk-stats">
        Папка экспорта: <b>${formatBytes(d.exportSize)}</b>
      </div>
      <div class="disk-stats" style="margin-top:4px;font-size:12px;color:var(--text-secondary)">
        ${esc(d.path)}
      </div>
    `;
    $("#input-export-path").value = d.path;
  } catch (e) {
    $("#s-disk").textContent = "Ошибка: " + e.message;
  }
}

$("#btn-change-path").onclick = async () => {
  const newPath = $("#input-export-path").value.trim();
  if (!newPath) return;
  try {
    await api("POST", "/export-path", { path: newPath });
    toast("Путь экспорта изменён");
    loadDiskInfo();
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

// ==================== Export Jobs ====================
async function loadExportJobs() {
  try {
    const jobs = await api("GET", "/exports");
    const el = $("#s-exports");
    if (jobs.length === 0) {
      el.textContent = "Нет активных экспортов";
      return;
    }
    el.innerHTML = "";
    for (const j of jobs) {
      const div = document.createElement("div");
      div.className = "export-job";
      const statusClass = j.status;
      const statusText = j.status === "running" ? "⏳ Выполняется" :
                         j.status === "completed" ? "✅ Завершён" : "❌ Ошибка";
      let html = `
        <div>
          <span class="job-name">${esc(j.chatName)}</span>
          <span class="job-status ${statusClass}">${statusText}</span>
          ${j.status === "running" ? `<button class="btn-cancel-job" data-job="${j.id}">Отмена</button>` : ""}
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">
          Сообщений: ${j.current} | Медиа: ${j.mediaDownloaded}
          ${j.options.messageLimit > 0 ? ` | Лимит: ${j.options.messageLimit}` : ""}
        </div>
      `;
      if (j.status === "running") {
        html += `<div class="job-progress"><div class="job-progress-bar" style="width:100%;animation:pulse 1.5s infinite"></div></div>`;
      }
      if (j.error) {
        html += `<div style="color:var(--danger);font-size:12px;margin-top:4px">${esc(j.error)}</div>`;
      }
      div.innerHTML = html;

      const cancelBtn = div.querySelector(".btn-cancel-job");
      if (cancelBtn) {
        cancelBtn.onclick = async () => {
          try {
            await api("POST", `/exports/${j.id}/cancel`);
            toast("Экспорт отменён");
            loadExportJobs();
          } catch (e) {
            toast("Ошибка: " + e.message);
          }
        };
      }
      el.appendChild(div);
    }
  } catch (e) {
    $("#s-exports").textContent = "Ошибка: " + e.message;
  }
}

$("#btn-clear-exports").onclick = async () => {
  try {
    await api("POST", "/exports/clear");
    toast("Завершённые экспорты очищены");
    loadExportJobs();
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

// Auto-refresh export jobs when settings open
setInterval(() => {
  if (!$("#settings-overlay").classList.contains("hidden")) {
    loadExportJobs();
    loadDiskInfo();
  }
}, 3000);

// ==================== Auto-refresh ====================
setInterval(async () => {
  if (currentChatId) {
    try {
      const messages = await api("GET", `/messages/${currentChatId}?limit=10`);
      const list = $("#messages-list");
      const existing = new Set();
      list.querySelectorAll(".message").forEach((el) => existing.add(el.dataset.id));

      const newMsgs = messages.filter((m) => !existing.has(String(m.id)));
      if (newMsgs.length > 0) {
        renderMessages(newMsgs, false);
        // Full reload for simplicity
        await loadMessages(currentChatId);
      }
    } catch {}
  }
  // Refresh dialog list
  try {
    dialogs = await api("GET", "/dialogs");
    await applyFolderFilter();
  } catch {}
}, 5000);

// ==================== Pinned Messages ====================
let pinnedMessages = [];
let pinnedExpanded = false;

async function loadPinnedMessages(chatId) {
  pinnedMessages = [];
  pinnedExpanded = false;
  $("#pinned-bar").classList.add("hidden");

  try {
    pinnedMessages = await api("GET", `/pinned/${chatId}`);
    if (pinnedMessages.length > 0) {
      const last = pinnedMessages[0];
      $("#pinned-content").innerHTML = `
        <span class="pinned-label">Закреплено (${pinnedMessages.length})</span>
        <span class="pinned-text">${esc(last.text.substring(0, 80))}${last.text.length > 80 ? "..." : ""}</span>
      `;
      $("#pinned-bar").classList.remove("hidden");
    }
  } catch {
    // No pinned or error — hide bar
  }
}

// Click on pinned bar — toggle expanded list
$("#pinned-bar").onclick = (e) => {
  if (e.target.id === "btn-close-pinned" || e.target.closest("#btn-close-pinned")) return;
  pinnedExpanded = !pinnedExpanded;
  if (pinnedExpanded && pinnedMessages.length > 0) {
    let html = '<div id="pinned-list">';
    for (const p of pinnedMessages) {
      html += `
        <div class="pinned-msg-item" data-msg-id="${p.id}">
          <div class="pinned-msg-sender">${esc(p.senderName || "Unknown")} · ${formatFullTime(p.date)}</div>
          <div class="pinned-msg-text">${esc(p.text.substring(0, 200))}${p.text.length > 200 ? "..." : ""}</div>
        </div>
      `;
    }
    html += "</div>";
    $("#pinned-content").innerHTML = html;

    // Click on a pinned message — scroll to it in chat
    $$("#pinned-list .pinned-msg-item").forEach((el) => {
      el.onclick = (ev) => {
        ev.stopPropagation();
        const msgId = el.dataset.msgId;
        const target = $(`.message[data-id="${msgId}"]`);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
          target.classList.add("selected");
          setTimeout(() => target.classList.remove("selected"), 2000);
        }
        pinnedExpanded = false;
        // Restore compact view
        const last = pinnedMessages[0];
        $("#pinned-content").innerHTML = `
          <span class="pinned-label">Закреплено (${pinnedMessages.length})</span>
          <span class="pinned-text">${esc(last.text.substring(0, 80))}</span>
        `;
      };
    });
  } else {
    // Collapse back
    const last = pinnedMessages[0];
    if (last) {
      $("#pinned-content").innerHTML = `
        <span class="pinned-label">Закреплено (${pinnedMessages.length})</span>
        <span class="pinned-text">${esc(last.text.substring(0, 80))}</span>
      `;
    }
  }
};

$("#btn-close-pinned").onclick = (e) => {
  e.stopPropagation();
  $("#pinned-bar").classList.add("hidden");
};

// Pinned button in header
$("#btn-pinned").onclick = () => {
  if (pinnedMessages.length === 0) {
    toast("Нет закреплённых сообщений");
    return;
  }
  // Toggle pinned bar
  const bar = $("#pinned-bar");
  if (bar.classList.contains("hidden")) {
    const last = pinnedMessages[0];
    $("#pinned-content").innerHTML = `
      <span class="pinned-label">Закреплено (${pinnedMessages.length})</span>
      <span class="pinned-text">${esc(last.text.substring(0, 80))}</span>
    `;
    bar.classList.remove("hidden");
  } else {
    bar.classList.add("hidden");
  }
};

// ==================== Collapsible Sections ====================
document.addEventListener("click", (e) => {
  const h3 = e.target.closest(".collapsible");
  if (!h3) return;
  const targetId = h3.dataset.target;
  if (!targetId) return;
  const content = document.getElementById(targetId);
  if (!content) return;

  h3.classList.toggle("collapsed");
  if (h3.classList.contains("collapsed")) {
    content.classList.add("collapsed-content");
  } else {
    content.classList.remove("collapsed-content");
  }
});

// ==================== Init ====================
loadFolders();
loadDialogs();
