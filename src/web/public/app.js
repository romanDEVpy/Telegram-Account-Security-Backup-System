// ==================== Particle Background ====================
(function initParticles() {
  const canvas = document.getElementById("particle-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  let w, h, particles;

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener("resize", resize);

  function createParticles() {
    const count = Math.floor((w * h) / 18000);
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: Math.random() * 1.5 + 0.5,
        dx: (Math.random() - 0.5) * 0.3,
        dy: (Math.random() - 0.5) * 0.3,
        o: Math.random() * 0.5 + 0.1,
      });
    }
  }
  createParticles();

  function draw() {
    ctx.clearRect(0, 0, w, h);
    for (const p of particles) {
      p.x += p.dx;
      p.y += p.dy;
      if (p.x < 0) p.x = w;
      if (p.x > w) p.x = 0;
      if (p.y < 0) p.y = h;
      if (p.y > h) p.y = 0;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(106, 178, 242, ${p.o})`;
      ctx.fill();
    }
    // Draw connections
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = dx * dx + dy * dy;
        if (dist < 12000) {
          ctx.beginPath();
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.strokeStyle = `rgba(82, 136, 193, ${0.08 * (1 - dist / 12000)})`;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }
    }
    requestAnimationFrame(draw);
  }
  draw();
})();

// ==================== State ====================
let currentChatId = null;
let currentChatTitle = "";
let currentDialogInfo = null;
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
  el.classList.remove("hidden", "toast-out");
  clearTimeout(el._t);
  clearTimeout(el._t2);
  el._t = setTimeout(() => {
    el.classList.add("toast-out");
    el._t2 = setTimeout(() => el.classList.add("hidden"), 300);
  }, ms);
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
      <div class="chat-avatar-wrap">
        <div class="chat-avatar" style="background:${avatarColor(d.id)}">${initials(d.title)}</div>
        ${d.isUser && d.online ? '<div class="avatar-online-dot"></div>' : ''}
      </div>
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
    item.style.animationDelay = `${list.indexOf(d) * 30}ms`;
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
  currentDialogInfo = dialogInfo ?? null;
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

function formatMessageText(text) {
  let s = esc(text);
  // Code blocks: ```...```
  s = s.replace(/```([\s\S]*?)```/g, '<pre>$1</pre>');
  // Inline code: `...`
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold: **...**
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  // Italic: __...__
  s = s.replace(/__(.+?)__/g, '<em>$1</em>');
  // URLs
  s = s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  return s;
}

function renderMessages(messages, append) {
  const el = $("#messages-list");
  if (!append) el.innerHTML = "";

  // Messages come newest-first, reverse for display
  const sorted = [...messages].reverse();

  const fragment = document.createDocumentFragment();
  let lastDateStr = null;

  for (const m of sorted) {
    // Date separator
    const msgDate = new Date(m.date * 1000);
    const dateStr = msgDate.toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" });
    if (dateStr !== lastDateStr) {
      lastDateStr = dateStr;
      const sep = document.createElement("div");
      sep.className = "date-separator";
      sep.innerHTML = `<span>${dateStr}</span>`;
      fragment.appendChild(sep);
    }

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
      inner += `<div class="text">${formatMessageText(m.text)}</div>`;
    }

    inner += `<div class="meta"><span class="time">${formatFullTime(m.date)}</span></div>`;

    div.innerHTML = inner;

    div.style.animationDelay = `${sorted.indexOf(m) * 25}ms`;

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
  const activeTab = document.querySelector(".settings-tab.active");
  if (activeTab) {
    loadTabData(activeTab.dataset.tab);
  } else {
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

// ==================== 1. Keyboard Shortcuts ====================
document.addEventListener("keydown", (e) => {
  // Ctrl+K — focus search
  if (e.ctrlKey && e.key === "k") {
    e.preventDefault();
    $("#search-input").focus();
    return;
  }
  // Ctrl+, — open settings
  if (e.ctrlKey && e.key === ",") {
    e.preventDefault();
    $("#settings-overlay").classList.remove("hidden");
    loadAllSettings();
    return;
  }
  // Ctrl+/ — show shortcuts
  if (e.ctrlKey && e.key === "/") {
    e.preventDefault();
    $("#shortcuts-overlay").classList.toggle("hidden");
    return;
  }
  // F11 — fullscreen
  if (e.key === "F11") {
    e.preventDefault();
    toggleFullscreen();
    return;
  }
  // Escape — close overlays
  if (e.key === "Escape") {
    if (!$("#shortcuts-overlay").classList.contains("hidden")) {
      $("#shortcuts-overlay").classList.add("hidden"); return;
    }
    if (!$("#emoji-picker").classList.contains("hidden")) {
      $("#emoji-picker").classList.add("hidden"); return;
    }
    if (!$("#sort-dropdown").classList.contains("hidden")) {
      $("#sort-dropdown").classList.add("hidden"); return;
    }
    if (multiSelectActive) {
      exitMultiSelect(); return;
    }
    if (!$("#export-overlay").classList.contains("hidden")) {
      $("#export-overlay").classList.add("hidden"); return;
    }
    if (!$("#settings-overlay").classList.contains("hidden")) {
      $("#settings-overlay").classList.add("hidden"); return;
    }
    if ($("#chat-info-panel").classList.contains("open")) {
      $("#chat-info-panel").classList.remove("open"); return;
    }
    return;
  }
  // Alt+Up/Down — navigate chats
  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    const items = [...$$(".chat-item")];
    if (items.length === 0) return;
    const activeIdx = items.findIndex((el) => el.classList.contains("active"));
    let nextIdx;
    if (e.key === "ArrowUp") nextIdx = activeIdx <= 0 ? items.length - 1 : activeIdx - 1;
    else nextIdx = activeIdx >= items.length - 1 ? 0 : activeIdx + 1;
    items[nextIdx].click();
    items[nextIdx].scrollIntoView({ block: "nearest" });
    return;
  }
});

// Shortcuts overlay close on backdrop click
$("#shortcuts-overlay").onclick = (e) => {
  if (e.target === $("#shortcuts-overlay")) $("#shortcuts-overlay").classList.add("hidden");
};

// ==================== 2. Scroll-to-bottom FAB ====================
const messagesContainer = $("#messages-container");
const btnScrollBottom = $("#btn-scroll-bottom");

messagesContainer.addEventListener("scroll", () => {
  const { scrollTop, scrollHeight, clientHeight } = messagesContainer;
  const fromBottom = scrollHeight - scrollTop - clientHeight;
  btnScrollBottom.classList.toggle("visible", fromBottom > 200);
});

btnScrollBottom.onclick = () => {
  messagesContainer.scrollTo({ top: messagesContainer.scrollHeight, behavior: "smooth" });
};

// ==================== 3. Copy to clipboard (context menu) ====================
$$(".ctx-item").forEach((el) => {
  el.onclick = async () => {
    const action = el.dataset.action;
    if (!contextMsg) return;
    if (action === "copy") {
      try {
        await navigator.clipboard.writeText(contextMsg.text || "");
        toast("Скопировано");
      } catch { toast("Ошибка копирования"); }
      return;
    }
    if (action === "select") {
      if (!multiSelectActive) enterMultiSelect();
      const msgEl = $(`.message[data-id="${contextMsg.id}"]`);
      if (msgEl) toggleMessageSelect(msgEl);
      return;
    }
  };
});

// ==================== 4. Drag-to-resize sidebar ====================
const sidebar = $("#sidebar");
const resizeHandle = $("#sidebar-resize");
let isResizing = false;

resizeHandle.addEventListener("mousedown", (e) => {
  isResizing = true;
  resizeHandle.classList.add("dragging");
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";
  e.preventDefault();
});

document.addEventListener("mousemove", (e) => {
  if (!isResizing) return;
  const newWidth = Math.max(240, Math.min(600, e.clientX));
  sidebar.style.width = newWidth + "px";
});

document.addEventListener("mouseup", () => {
  if (isResizing) {
    isResizing = false;
    resizeHandle.classList.remove("dragging");
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }
});

// ==================== 5. Chat info panel ====================
$("#btn-chat-info").onclick = () => {
  const panel = $("#chat-info-panel");
  panel.classList.toggle("open");
  if (panel.classList.contains("open")) renderChatInfo();
};

$("#chat-header-info").onclick = () => {
  const panel = $("#chat-info-panel");
  panel.classList.toggle("open");
  if (panel.classList.contains("open")) renderChatInfo();
};

$("#btn-close-info").onclick = () => {
  $("#chat-info-panel").classList.remove("open");
};

function renderChatInfo() {
  const el = $("#info-panel-content");
  if (!currentChatId || !currentDialogInfo) {
    el.innerHTML = '<div class="loading">Нет данных</div>';
    return;
  }
  const d = currentDialogInfo;
  const type = d.isUser ? "Личный чат" : d.isGroup ? "Группа" : "Канал";
  let statusText = "";
  if (d.isUser) {
    statusText = d.online ? "в сети" : d.lastSeen ? "был(а) " + new Date(d.lastSeen).toLocaleString("ru") : "давно";
  }

  el.innerHTML = `
    <div class="info-avatar" style="background:${avatarColor(d.id)}">${initials(d.title)}</div>
    <div class="info-name">${esc(d.title)}</div>
    <div class="info-status-line">${statusText || type}</div>
    <div class="info-section">
      <div class="info-section-title">Информация</div>
      <div class="info-row"><span class="info-label">Тип</span><span class="info-value">${type}</span></div>
      <div class="info-row"><span class="info-label">ID</span><span class="info-value">${d.id}</span></div>
      ${d.unreadCount ? `<div class="info-row"><span class="info-label">Непрочитанных</span><span class="info-value">${d.unreadCount}</span></div>` : ""}
    </div>
    <div class="info-section">
      <div class="info-section-title">Действия</div>
      <button class="action-btn" onclick="document.getElementById('btn-export').click()" style="width:100%;margin-top:4px">📦 Экспорт</button>
      <button class="action-btn" onclick="document.getElementById('btn-pinned').click()" style="width:100%;margin-top:4px">📌 Закреплённые</button>
    </div>
  `;
}

// ==================== 6. Multi-select messages ====================
let multiSelectActive = false;
let selectedMessageIds = new Set();

$("#btn-multi-select").onclick = () => {
  if (multiSelectActive) exitMultiSelect();
  else enterMultiSelect();
};

function enterMultiSelect() {
  multiSelectActive = true;
  selectedMessageIds.clear();
  $("#messages-list").classList.add("multi-select-active");
  $("#multi-select-bar").classList.add("visible");
  updateMultiSelectCount();

  $$(".message").forEach((el) => {
    el.classList.add("multi-select-mode");
    el._msHandler = () => toggleMessageSelect(el);
    el.addEventListener("click", el._msHandler);
  });
}

function exitMultiSelect() {
  multiSelectActive = false;
  selectedMessageIds.clear();
  $("#messages-list").classList.remove("multi-select-active");
  $("#multi-select-bar").classList.remove("visible");

  $$(".message").forEach((el) => {
    el.classList.remove("multi-select-mode", "selected");
    if (el._msHandler) {
      el.removeEventListener("click", el._msHandler);
      delete el._msHandler;
    }
  });
}

function toggleMessageSelect(el) {
  const id = Number(el.dataset.id);
  if (selectedMessageIds.has(id)) {
    selectedMessageIds.delete(id);
    el.classList.remove("selected");
  } else {
    selectedMessageIds.add(id);
    el.classList.add("selected");
  }
  updateMultiSelectCount();
}

function updateMultiSelectCount() {
  $("#multi-select-count").textContent = `${selectedMessageIds.size} выбрано`;
}

$("#btn-multi-cancel").onclick = exitMultiSelect;

$("#btn-multi-delete").onclick = async () => {
  if (selectedMessageIds.size === 0) return;
  const ok = await confirm(`Удалить ${selectedMessageIds.size} сообщений?`);
  if (!ok) return;
  try {
    await api("POST", `/messages/${currentChatId}/delete`, {
      messageIds: [...selectedMessageIds],
    });
    toast(`Удалено ${selectedMessageIds.size} сообщений`);
    exitMultiSelect();
    await loadMessages(currentChatId);
  } catch (e) {
    toast("Ошибка: " + e.message);
  }
};

// ==================== 7. Emoji picker ====================
const EMOJI_DATA = {
  smileys: ["😊","😂","🤣","😍","😘","😜","😎","🤗","🤔","😴","😱","😡","🥳","🤩","😇","🙃","😏","🥲","😤","🤯","🥺","😈","💀","🤡","👻","😺","🙈"],
  gestures: ["👍","👎","👋","🤝","✌","🤞","🤟","👊","✊","👏","🙏","💪","🫶","🤙","👌","🖐","☝","👆","👇","👈","👉","🫡","🫣","🤷"],
  hearts: ["❤","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣","💕","💞","💓","💗","💖","💘","💝","💟","♥"],
  animals: ["🐱","🐶","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🐔","🐧","🐦","🦅","🦋","🐝","🐛","🦄","🐍"],
  food: ["🍕","🍔","🍟","🌭","🍿","🧀","🥚","🍳","🥞","🧇","🥩","🍗","🍖","🌮","🍱","🍣","🍜","🍝","🍰","🍩","🍪","🎂","🍫","☕","🍺"],
  objects: ["💡","🔑","🔒","📱","💻","⌨","🖥","📷","🎵","🎮","🏆","⚽","🎯","🚀","✈","🚗","🏠","💰","💎","⭐","🔥","💧","❄","⚡"],
  symbols: ["✨","💫","⭕","❌","✅","❓","❗","💯","🔴","🟢","🔵","🟡","🟠","🟣","⬛","⬜","▶","⏸","⏹","🔁","🔄","➕","➖","➗"],
};

let currentEmojiCategory = "smileys";

$("#btn-emoji").onclick = (e) => {
  e.stopPropagation();
  const picker = $("#emoji-picker");
  picker.classList.toggle("hidden");
  if (!picker.classList.contains("hidden")) renderEmojis(currentEmojiCategory);
};

function renderEmojis(category) {
  currentEmojiCategory = category;
  const grid = $("#emoji-grid");
  const emojis = EMOJI_DATA[category] || [];
  grid.innerHTML = emojis.map((e) => `<div class="emoji-item">${e}</div>`).join("");

  // Update tabs
  $$(".emoji-tab").forEach((t) => t.classList.toggle("active", t.dataset.category === category));

  // Click handler for emojis
  grid.querySelectorAll(".emoji-item").forEach((el) => {
    el.onclick = () => {
      const input = $("#message-input");
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const emoji = el.textContent;
      input.value = input.value.substring(0, start) + emoji + input.value.substring(end);
      input.selectionStart = input.selectionEnd = start + emoji.length;
      input.focus();
      updateCharCounter();
    };
  });
}

// Emoji tabs
$$(".emoji-tab").forEach((tab) => {
  tab.onclick = (e) => {
    e.stopPropagation();
    renderEmojis(tab.dataset.category);
  };
});

// Emoji search
$("#emoji-search-input").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase();
  if (!q) { renderEmojis(currentEmojiCategory); return; }
  const all = Object.values(EMOJI_DATA).flat();
  // Simple filter: show all if search is too short
  const grid = $("#emoji-grid");
  grid.innerHTML = all.map((e) => `<div class="emoji-item">${e}</div>`).join("");
  grid.querySelectorAll(".emoji-item").forEach((el) => {
    el.onclick = () => {
      const input = $("#message-input");
      input.value += el.textContent;
      input.focus();
      updateCharCounter();
    };
  });
});

// Close emoji picker on outside click
document.addEventListener("click", (e) => {
  if (!e.target.closest("#emoji-picker") && !e.target.closest("#btn-emoji")) {
    $("#emoji-picker").classList.add("hidden");
  }
});

// ==================== 8. Fullscreen toggle ====================
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {});
    $("#btn-fullscreen").textContent = "⛶";
  } else {
    document.exitFullscreen().catch(() => {});
    $("#btn-fullscreen").textContent = "⛶";
  }
}
$("#btn-fullscreen").onclick = toggleFullscreen;

// ==================== 9. Sort chats ====================
let currentSort = "date";

$("#btn-sort").onclick = (e) => {
  e.stopPropagation();
  $("#sort-dropdown").classList.toggle("hidden");
};

document.addEventListener("click", (e) => {
  if (!e.target.closest("#sort-dropdown") && !e.target.closest("#btn-sort")) {
    $("#sort-dropdown").classList.add("hidden");
  }
});

$$(".sort-option").forEach((opt) => {
  opt.onclick = () => {
    currentSort = opt.dataset.sort;
    $$(".sort-option").forEach((o) => o.classList.toggle("active", o === opt));
    $("#sort-dropdown").classList.add("hidden");
    applySortAndRender();
  };
});

function applySortAndRender() {
  let sorted = [...dialogs];
  if (currentSort === "name") {
    sorted.sort((a, b) => a.title.localeCompare(b.title));
  } else if (currentSort === "unread") {
    sorted.sort((a, b) => (b.unreadCount || 0) - (a.unreadCount || 0));
  }
  // "date" is default server order
  renderDialogs(currentFolderId === "all" ? sorted : sorted.filter((d) => {
    const fId = Number(currentFolderId);
    return folderDialogIds[fId] && new Set(folderDialogIds[fId]).has(d.id);
  }));
}

// ==================== 10. Character counter ====================
function updateCharCounter() {
  const len = $("#message-input").value.length;
  const counter = $("#char-counter");
  if (len === 0) { counter.textContent = ""; return; }
  counter.textContent = len;
  counter.className = len > 4000 ? "danger" : len > 3500 ? "warn" : "";
}

$("#message-input").addEventListener("input", updateCharCounter);

// ==================== 11. Back-to-top in settings ====================
const settingsContent = $("#settings-content");
const btnSettingsTop = $("#btn-settings-top");

if (settingsContent && btnSettingsTop) {
  settingsContent.addEventListener("scroll", () => {
    btnSettingsTop.classList.toggle("visible", settingsContent.scrollTop > 200);
  });
  btnSettingsTop.onclick = () => {
    settingsContent.scrollTo({ top: 0, behavior: "smooth" });
  };
}

// ==================== Settings Tabs ====================
document.querySelectorAll(".settings-tab").forEach((tab) => {
  tab.onclick = () => {
    document.querySelectorAll(".settings-tab").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".settings-tab-content").forEach(c => c.classList.remove("active"));
    tab.classList.add("active");
    const content = document.querySelector(`.settings-tab-content[data-tab="${tab.dataset.tab}"]`);
    if (content) content.classList.add("active");
    // Load tab-specific data
    loadTabData(tab.dataset.tab);
  };
});

function loadTabData(tab) {
  switch(tab) {
    case "status": loadStatus(); loadDiskInfo(); loadExportJobs(); break;
    case "config": loadConfig(); loadStealthPresets(); break;
    case "accounts": loadAccountsList(); break;
    case "honeypot": loadHoneypotTemplates(); loadDeletedSaverStatus(); break;
    case "sessions": loadSessions(); break;
    case "privacy": loadPrivacy(); break;
    case "data": loadGifts(); loadActivity(); loadDrafts(); loadBlocked(); loadScheduled(); break;
    case "ai": loadLastAiAnalysis(); break;
  }
}

// ==================== Configuration (.env editor) ====================
let configData = null;
let currentConfigCategory = "all";

async function loadConfig() {
  try {
    configData = await api("GET", "/settings");
    renderConfigCategories();
    renderConfigFields();
  } catch(e) {
    toast("Ошибка загрузки настроек: " + e.message);
  }
}

function renderConfigCategories() {
  const el = document.getElementById("config-categories");
  if (!el || !configData) return;
  let html = '<button class="config-cat-btn active" data-cat="all">Все</button>';
  for (const cat of configData.categories) {
    html += `<button class="config-cat-btn" data-cat="${cat.id}">${cat.icon} ${cat.label}</button>`;
  }
  el.innerHTML = html;
  el.querySelectorAll(".config-cat-btn").forEach(btn => {
    btn.onclick = () => {
      currentConfigCategory = btn.dataset.cat;
      el.querySelectorAll(".config-cat-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderConfigFields();
    };
  });
}

function renderConfigFields() {
  const el = document.getElementById("config-fields");
  if (!el || !configData) return;
  const fields = currentConfigCategory === "all"
    ? configData.settings
    : configData.settings.filter(f => f.category === currentConfigCategory);

  el.innerHTML = fields.map(f => {
    const inputType = f.type === "password" ? "password" : f.type === "number" ? "number" : "text";
    const isJson = f.type === "json";
    return `
      <div class="config-field" data-key="${f.key}">
        <label>${f.label}${f.required ? '<span class="field-required">*</span>' : ''}</label>
        <div class="field-desc">${f.description}</div>
        ${isJson
          ? `<textarea data-key="${f.key}">${esc(f.value)}</textarea>`
          : `<input type="${inputType}" data-key="${f.key}" value="${esc(f.value)}" placeholder="${f.key}">`
        }
      </div>
    `;
  }).join("");
}

document.getElementById("btn-save-config")?.addEventListener("click", async () => {
  const fields = document.querySelectorAll("#config-fields [data-key]");
  const updates = {};
  fields.forEach(el => {
    if (el.tagName === "DIV") return; // Skip container divs
    const key = el.dataset.key;
    const val = el.value;
    if (val && !val.startsWith("••")) {
      updates[key] = val;
    }
  });

  if (Object.keys(updates).length === 0) {
    toast("Нет изменений для сохранения");
    return;
  }

  try {
    const result = await api("PUT", "/settings", { updates });
    const statusEl = document.getElementById("config-save-status");
    if (statusEl) {
      statusEl.textContent = "✅ " + result.message;
      statusEl.classList.remove("hidden");
      setTimeout(() => statusEl.classList.add("hidden"), 5000);
    }
    toast("Настройки сохранены");
  } catch(e) {
    toast("Ошибка сохранения: " + e.message);
  }
});

// ==================== Stealth Presets ====================
async function loadStealthPresets() {
  try {
    const presets = await api("GET", "/settings/stealth-presets");
    const el = document.getElementById("stealth-presets");
    if (!el) return;

    const icons = {
      iphone: "📱", android: "🤖", desktop_win: "🖥️",
      desktop_mac: "🍎", web: "🌐", bot: "🤖", linux: "🐧"
    };

    el.innerHTML = '<div class="stealth-preset-grid">' +
      Object.entries(presets).map(([key, p]) => `
        <div class="stealth-preset-card" data-preset="${key}">
          <div class="preset-icon">${icons[key] || "📱"}</div>
          <div class="preset-name">${p.sessionName}</div>
          <div class="preset-detail">${p.deviceModel} / ${p.systemVersion}</div>
        </div>
      `).join("") + '</div>';

    el.querySelectorAll(".stealth-preset-card").forEach(card => {
      card.onclick = async () => {
        const ok = await confirm(`Применить пресет "${card.querySelector(".preset-name").textContent}"?`);
        if (!ok) return;
        try {
          await api("POST", `/settings/stealth-presets/${card.dataset.preset}`);
          toast("Пресет применён. Перезапустите для активации.");
          loadConfig();
        } catch(e) {
          toast("Ошибка: " + e.message);
        }
      };
    });
  } catch(e) {
    // Stealth presets not critical
  }
}

// ==================== Account Switcher ====================
async function loadAccounts() {
  try {
    const accounts = await api("GET", "/accounts");
    renderAccountSwitcher(accounts);
    return accounts;
  } catch {
    return [];
  }
}

function renderAccountSwitcher(accounts) {
  const label = document.getElementById("active-account-label");
  const dot = document.getElementById("active-account-dot");
  const list = document.getElementById("account-list");
  if (!label || !list) return;

  const active = accounts.find(a => a.isActive);
  if (active) {
    label.textContent = active.label;
    dot.className = "status-dot" + (active.connected ? "" : " offline");
  }

  list.innerHTML = accounts.map(a => `
    <div class="account-item ${a.isActive ? "active" : ""}" data-id="${a.id}">
      <span class="status-dot ${a.connected ? "" : "offline"}"></span>
      <span>${esc(a.label)}</span>
      <span class="acc-phone">${a.phone}</span>
    </div>
  `).join("");

  list.querySelectorAll(".account-item").forEach(item => {
    item.onclick = async () => {
      try {
        await api("POST", `/accounts/${item.dataset.id}/activate`);
        document.getElementById("account-dropdown").classList.add("hidden");
        document.getElementById("account-switcher").classList.remove("open");
        toast("Аккаунт переключён");
        loadAccounts();
        // Reload dialogs for new account
        loadDialogs();
      } catch(e) {
        toast("Ошибка: " + e.message);
      }
    };
  });
}

document.getElementById("active-account")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const dd = document.getElementById("account-dropdown");
  const sw = document.getElementById("account-switcher");
  dd.classList.toggle("hidden");
  sw.classList.toggle("open");
  if (!dd.classList.contains("hidden")) loadAccounts();
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#account-switcher")) {
    document.getElementById("account-dropdown")?.classList.add("hidden");
    document.getElementById("account-switcher")?.classList.remove("open");
  }
});

document.getElementById("btn-open-add-account")?.addEventListener("click", () => {
  document.getElementById("account-dropdown").classList.add("hidden");
  document.getElementById("account-switcher").classList.remove("open");
  // Open settings on accounts tab
  document.getElementById("settings-overlay").classList.remove("hidden");
  document.querySelector('.settings-tab[data-tab="accounts"]')?.click();
});

// ==================== Accounts Management (in settings) ====================
async function loadAccountsList() {
  try {
    const accounts = await api("GET", "/accounts");
    const el = document.getElementById("accounts-list");
    if (!el) return;

    if (accounts.length === 0) {
      el.innerHTML = '<div style="color:var(--text-secondary);font-size:13px;padding:8px 0">Нет аккаунтов</div>';
      return;
    }

    const colors = ["#e17076","#7bc862","#e5ca77","#65aadd","#a695e7","#ee7aae"];

    el.innerHTML = accounts.map((a, i) => `
      <div class="account-card ${a.isActive ? "active-account" : ""}">
        <div class="acc-avatar" style="background:${colors[i % colors.length]}">${(a.label || "?")[0].toUpperCase()}</div>
        <div class="acc-info">
          <div class="acc-name">${esc(a.label)}${a.isActive ? " (активный)" : ""}</div>
          <div class="acc-detail">${a.phone} | ID: ${a.userId}</div>
        </div>
        <span class="acc-status ${a.connected ? "connected" : "disconnected"}">${a.connected ? "Online" : "Offline"}</span>
        <div class="acc-actions">
          ${!a.isActive ? `<button title="Активировать" data-action="activate" data-id="${a.id}">✓</button>` : ""}
          ${!a.connected ? `<button title="Подключить" data-action="connect" data-id="${a.id}">⚡</button>` :
            `<button title="Отключить" data-action="disconnect" data-id="${a.id}">⏹</button>`}
          <button title="Удалить" data-action="remove" data-id="${a.id}">✕</button>
        </div>
      </div>
    `).join("");

    el.querySelectorAll(".acc-actions button").forEach(btn => {
      btn.onclick = async () => {
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        try {
          if (action === "activate") {
            await api("POST", `/accounts/${id}/activate`);
            toast("Аккаунт активирован");
          } else if (action === "connect") {
            await api("POST", `/accounts/${id}/connect`);
            toast("Подключено");
          } else if (action === "disconnect") {
            await api("POST", `/accounts/${id}/disconnect`);
            toast("Отключено");
          } else if (action === "remove") {
            const ok = await confirm("Удалить этот аккаунт?");
            if (!ok) return;
            await api("DELETE", `/accounts/${id}`);
            toast("Аккаунт удалён");
          }
          loadAccountsList();
          loadAccounts();
        } catch(e) {
          toast("Ошибка: " + e.message);
        }
      };
    });
  } catch(e) {
    const el = document.getElementById("accounts-list");
    if (el) el.textContent = "Ошибка: " + e.message;
  }
}

// Add account form
document.getElementById("btn-add-account")?.addEventListener("click", () => {
  document.getElementById("add-account-form")?.classList.remove("hidden");
});

document.getElementById("btn-cancel-account")?.addEventListener("click", () => {
  document.getElementById("add-account-form")?.classList.add("hidden");
});

document.getElementById("btn-save-account")?.addEventListener("click", async () => {
  const phone = document.getElementById("acc-phone")?.value.trim();
  const userId = document.getElementById("acc-user-id")?.value.trim();
  const label = document.getElementById("acc-label")?.value.trim();
  const deviceModel = document.getElementById("acc-device")?.value.trim();

  if (!phone || !userId) {
    toast("Заполните телефон и User ID");
    return;
  }

  try {
    await api("POST", "/accounts", { phone, userId, label, deviceModel });
    toast("Аккаунт добавлен");
    document.getElementById("add-account-form")?.classList.add("hidden");
    // Clear form
    ["acc-phone","acc-user-id","acc-label","acc-device"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    loadAccountsList();
    loadAccounts();
  } catch(e) {
    toast("Ошибка: " + e.message);
  }
});

// ==================== Honeypot Templates ====================
async function loadHoneypotTemplates() {
  try {
    const templates = await api("GET", "/honeypot/templates");
    const el = document.getElementById("honeypot-templates");
    if (!el) return;

    const icons = {
      gift: "🎁", premium: "⭐", security: "🔒",
      reward: "💫", contest: "🏆", wallet: "💎"
    };

    el.innerHTML = '<div class="honeypot-grid">' + templates.map(t => `
      <div class="honeypot-card" data-id="${t.id}">
        <div class="hp-icon">${icons[t.category] || "📋"}</div>
        <div class="hp-info">
          <div class="hp-name">${esc(t.name)}</div>
          <div class="hp-desc">${esc(t.description)}</div>
        </div>
        <div class="hp-cat">${t.category}</div>
      </div>
    `).join("") + '</div>';

    el.querySelectorAll(".honeypot-card").forEach(card => {
      card.onclick = async () => {
        try {
          const preview = await api("GET", `/honeypot/templates/${card.dataset.id}/preview`);
          const previewEl = document.getElementById("honeypot-preview");
          const titleEl = document.getElementById("honeypot-preview-title");
          const bodyEl = document.getElementById("honeypot-preview-body");
          if (previewEl && titleEl && bodyEl) {
            titleEl.textContent = "👁 " + preview.name;
            // Convert markdown bold to HTML
            let text = esc(preview.text)
              .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
              .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
            bodyEl.innerHTML = text + '\n\n<div style="margin-top:12px;padding:8px 16px;background:var(--gradient-accent);border-radius:8px;text-align:center;color:#fff;font-weight:500">' + esc(preview.buttonText) + '</div>';
            previewEl.classList.remove("hidden");
          }
        } catch(e) {
          toast("Ошибка: " + e.message);
        }
      };
    });
  } catch(e) {
    const el = document.getElementById("honeypot-templates");
    if (el) el.textContent = "Ошибка: " + e.message;
  }
}

document.getElementById("btn-close-honeypot-preview")?.addEventListener("click", () => {
  document.getElementById("honeypot-preview")?.classList.add("hidden");
});

// ==================== Deleted Message Saver ====================
async function loadDeletedSaverStatus() {
  const statusEl = document.getElementById("deleted-saver-status");
  const toggleBtn = document.getElementById("btn-deleted-saver-toggle");
  const hintEl = document.getElementById("deleted-saver-group-hint");
  if (!statusEl || !toggleBtn) return;

  try {
    const s = await api("GET", "/deleted-saver/status");
    renderDeletedSaverStatus(s);
  } catch(e) {
    statusEl.textContent = "Ошибка: " + e.message;
  }
}

function renderDeletedSaverStatus(s) {
  const statusEl = document.getElementById("deleted-saver-status");
  const toggleBtn = document.getElementById("btn-deleted-saver-toggle");
  const hintEl = document.getElementById("deleted-saver-group-hint");
  if (!statusEl || !toggleBtn) return;

  if (s.enabled) {
    statusEl.innerHTML =
      `✅ <b>Активно</b> · Кешировано сообщений: <b>${s.cachedCount}</b>` +
      (s.groupId ? ` · Группа создана` : "");
    toggleBtn.textContent = "⏹ Выключить";
    toggleBtn.className = "action-btn danger-btn";
    if (hintEl) hintEl.textContent = s.groupId
      ? "Архив находится в Telegram: «🔒 Удалённые сообщения»"
      : "";
  } else {
    statusEl.innerHTML = `⏸ <b>Выключено</b>`;
    toggleBtn.textContent = "▶ Включить";
    toggleBtn.className = "action-btn";
    if (hintEl) hintEl.textContent = "При включении будет автоматически создана приватная группа-архив";
  }
}

document.getElementById("btn-deleted-saver-toggle")?.addEventListener("click", async () => {
  const toggleBtn = document.getElementById("btn-deleted-saver-toggle");
  if (!toggleBtn) return;

  const wasEnabled = toggleBtn.textContent.includes("Выключить");
  toggleBtn.disabled = true;
  toggleBtn.textContent = "⏳ Подождите...";

  try {
    const s = await api("POST", wasEnabled ? "/deleted-saver/disable" : "/deleted-saver/enable");
    renderDeletedSaverStatus(s);
    toast(wasEnabled ? "Автосохранение выключено" : "Автосохранение включено");
  } catch(e) {
    toast("Ошибка: " + e.message);
    loadDeletedSaverStatus();
  } finally {
    toggleBtn.disabled = false;
  }
});

// ==================== AI Chat Analyzer ====================
let aiAnalyzing = false;

document.getElementById("btn-ai-analyze")?.addEventListener("click", async () => {
  if (aiAnalyzing) return;
  aiAnalyzing = true;

  const btn = document.getElementById("btn-ai-analyze");
  const statusEl = document.getElementById("ai-status");
  const resultsEl = document.getElementById("ai-results");
  if (btn) btn.textContent = "⏳ Анализирую...";
  if (btn) btn.disabled = true;
  if (statusEl) {
    statusEl.classList.remove("hidden");
    statusEl.innerHTML = '<div class="ai-analyzing">Анализирую чаты через AI... Это может занять 10-30 секунд</div>';
  }
  if (resultsEl) resultsEl.innerHTML = "";

  try {
    const topN = Number(document.getElementById("ai-top-n")?.value) || 20;
    const result = await api("POST", "/analyze/quick", { topN });
    renderAiResults(result);
  } catch(e) {
    if (statusEl) {
      statusEl.innerHTML = `<div style="color:var(--danger)">${esc(e.message)}</div>`;
    }
  } finally {
    aiAnalyzing = false;
    if (btn) { btn.textContent = "🧠 Запустить анализ"; btn.disabled = false; }
  }
});

function renderAiResults(result) {
  const statusEl = document.getElementById("ai-status");
  const resultsEl = document.getElementById("ai-results");
  const lastEl = document.getElementById("ai-last-result");
  const lastMetaEl = document.getElementById("ai-last-meta");
  const lastChatsEl = document.getElementById("ai-last-chats");

  if (statusEl) {
    statusEl.classList.remove("hidden");
    const secs = (result.durationMs / 1000).toFixed(1);
    statusEl.innerHTML = `✅ Проанализировано <b>${result.totalAnalyzed}</b> чатов за <b>${secs}с</b> | Модель: <b>${esc(result.model)}</b>`;
  }

  if (resultsEl) {
    resultsEl.innerHTML = result.chats.map((c, i) => {
      const flagHtml = c.flags.map(f => `<span class="ai-tag flag-${f}">${f}</span>`).join("");
      const topicHtml = c.topics.map(t => `<span class="ai-tag">${esc(t)}</span>`).join("");
      return `
        <div class="ai-chat-card" style="animation-delay:${i * 50}ms">
          <div class="ai-score ${c.importance}">${c.score}</div>
          <div class="ai-info">
            <div class="ai-title">
              ${esc(c.chatTitle)}
              <span class="ai-importance ${c.importance}">${c.importance}</span>
            </div>
            <div class="ai-summary">${esc(c.summary)}</div>
            <div class="ai-tags">${flagHtml}${topicHtml}</div>
          </div>
        </div>
      `;
    }).join("");
  }

  // Also show in last result section
  if (lastEl) lastEl.classList.remove("hidden");
  if (lastMetaEl) {
    lastMetaEl.innerHTML = `${new Date(result.timestamp).toLocaleString("ru")} | ${result.totalAnalyzed} чатов | ${result.model}`;
  }
  if (lastChatsEl) {
    // Summary table
    const critical = result.chats.filter(c => c.importance === "critical").length;
    const high = result.chats.filter(c => c.importance === "high").length;
    const medium = result.chats.filter(c => c.importance === "medium").length;
    const low = result.chats.filter(c => c.importance === "low").length;
    lastChatsEl.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px">
        <div style="text-align:center;padding:8px;border-radius:8px;background:rgba(224,84,84,0.1)">
          <div style="font-size:20px;font-weight:700;color:#ff6b6b">${critical}</div>
          <div style="font-size:11px;color:var(--text-secondary)">Critical</div>
        </div>
        <div style="text-align:center;padding:8px;border-radius:8px;background:rgba(240,180,41,0.1)">
          <div style="font-size:20px;font-weight:700;color:#f0b429">${high}</div>
          <div style="font-size:11px;color:var(--text-secondary)">High</div>
        </div>
        <div style="text-align:center;padding:8px;border-radius:8px;background:rgba(82,136,193,0.1)">
          <div style="font-size:20px;font-weight:700;color:var(--text-link)">${medium}</div>
          <div style="font-size:11px;color:var(--text-secondary)">Medium</div>
        </div>
        <div style="text-align:center;padding:8px;border-radius:8px;background:rgba(112,132,153,0.1)">
          <div style="font-size:20px;font-weight:700;color:var(--text-secondary)">${low}</div>
          <div style="font-size:11px;color:var(--text-secondary)">Low</div>
        </div>
      </div>
    `;
  }
}

async function loadLastAiAnalysis() {
  try {
    const result = await api("GET", "/analyze/last");
    renderAiResults(result);
  } catch {
    // No previous analysis — that's fine
  }
}

// ==================== Init ====================
loadFolders();
loadDialogs();
loadAccounts();
