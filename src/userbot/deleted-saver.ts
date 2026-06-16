import * as fs from "fs";
import * as path from "path";
import { Api } from "telegram";
import { NewMessage, NewMessageEvent } from "telegram/events";
import { Raw } from "telegram/events/Raw";
import bigInt from "big-integer";
import { getClient } from "./client";
import { logger } from "../shared/logger";

const STATE_FILE = path.resolve("./deleted-saver-state.json");
const MAX_CACHE = 500;

interface SaverState {
  enabled: boolean;
  groupId: string | null;
}

interface CachedMsg {
  chatTitle: string;
  fromName: string;
  date: number;
  text: string;
  mediaType: string | null;
}

let state: SaverState = { enabled: false, groupId: null };

// Non-channel msgs (DMs + legacy groups): msgId → cached
const msgCache = new Map<number, CachedMsg>();
// Supergroup msgs: `${channelId}:${msgId}` → cached
const channelMsgCache = new Map<string, CachedMsg>();
// Per-chat info cache to avoid repeated getEntity calls: chatKey → {title, memberCount, ts}
const chatInfoCache = new Map<string, { title: string; memberCount: number; ts: number }>();

let running = false;
let newMsgHandlerFn: ((evt: NewMessageEvent) => Promise<void>) | null = null;
let rawHandlerFn: ((update: unknown) => Promise<void>) | null = null;
let newMsgFilter: NewMessage | null = null;
let rawFilter: Raw | null = null;

// ── State persistence ──────────────────────────────────────────────────────

function loadState(): void {
  try {
    if (fs.existsSync(STATE_FILE)) {
      state = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
    }
  } catch {
    state = { enabled: false, groupId: null };
  }
}

function saveState(): void {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
  } catch (err: any) {
    logger.error("DeletedSaver", "Failed to save state", err.message);
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function getMediaLabel(media: unknown): string | null {
  if (!media) return null;
  if (media instanceof Api.MessageMediaPhoto) return "Фото";
  if (media instanceof Api.MessageMediaDocument) {
    const doc = (media as Api.MessageMediaDocument).document;
    if (doc instanceof Api.Document) {
      for (const attr of doc.attributes) {
        if (attr instanceof Api.DocumentAttributeVideo) {
          return (attr as any).roundMessage ? "Видеосообщение" : "Видео";
        }
        if (attr instanceof Api.DocumentAttributeAudio) {
          return (attr as Api.DocumentAttributeAudio).voice ? "Голосовое" : "Аудио";
        }
        if (attr instanceof Api.DocumentAttributeSticker) return "Стикер";
      }
    }
    return "Документ";
  }
  if (media instanceof Api.MessageMediaGeo || media instanceof Api.MessageMediaGeoLive) return "Геопозиция";
  if (media instanceof Api.MessageMediaContact) return "Контакт";
  return "Медиа";
}

async function getChatInfo(
  peer: Api.TypePeer,
): Promise<{ title: string; memberCount: number } | null> {
  const key =
    peer instanceof Api.PeerUser ? `u${(peer as Api.PeerUser).userId}` :
    peer instanceof Api.PeerChat ? `c${(peer as Api.PeerChat).chatId}` :
    `ch${(peer as Api.PeerChannel).channelId}`;

  const hit = chatInfoCache.get(key);
  if (hit && Date.now() - hit.ts < 3_600_000) {
    return { title: hit.title, memberCount: hit.memberCount };
  }

  try {
    const client = getClient();
    const entity = await client.getEntity(peer);
    let title = "Unknown";
    let memberCount = 0;

    if (entity instanceof Api.User) {
      title = [entity.firstName, entity.lastName].filter(Boolean).join(" ") || "Пользователь";
    } else if (entity instanceof Api.Chat) {
      title = entity.title ?? "Группа";
      memberCount = entity.participantsCount ?? 0;
    } else if (entity instanceof Api.Channel) {
      title = entity.title ?? "Канал";
      memberCount = entity.participantsCount ?? 0;
    }

    chatInfoCache.set(key, { title, memberCount, ts: Date.now() });
    return { title, memberCount };
  } catch {
    return null;
  }
}

async function resolveName(fromId: Api.TypePeer | null | undefined, fallbackPeer: Api.TypePeer | null): Promise<string> {
  const peer = fromId ?? fallbackPeer;
  if (!peer || !(peer instanceof Api.PeerUser)) return "Неизвестно";
  try {
    const client = getClient();
    const user = await client.getEntity((peer as Api.PeerUser).userId) as Api.User;
    return [user.firstName, user.lastName].filter(Boolean).join(" ") || "Пользователь";
  } catch {
    return "Пользователь";
  }
}

function evict(): void {
  while (msgCache.size > MAX_CACHE) {
    msgCache.delete(msgCache.keys().next().value!);
  }
  while (channelMsgCache.size > MAX_CACHE) {
    channelMsgCache.delete(channelMsgCache.keys().next().value!);
  }
}

// ── Archive group ──────────────────────────────────────────────────────────

async function getOrCreateArchiveGroup(): Promise<string | null> {
  const client = getClient();

  if (state.groupId) {
    try {
      await client.getEntity(new Api.PeerChannel({ channelId: bigInt(state.groupId) }));
      return state.groupId;
    } catch {
      state.groupId = null;
    }
  }

  try {
    const result = await client.invoke(
      new Api.channels.CreateChannel({
        title: "🔒 Удалённые сообщения",
        about: "Автоматически создано системой безопасности. Не удаляйте эту группу.",
        megagroup: true,
      }),
    ) as Api.Updates;

    const chat = result.chats?.[0] as Api.Channel;
    if (!chat?.id) throw new Error("No chat returned");

    state.groupId = chat.id.toString();
    saveState();
    logger.info("DeletedSaver", `Archive group created: id=${chat.id}`);
    return state.groupId;
  } catch (err: any) {
    logger.error("DeletedSaver", "Failed to create archive group", err.message);
    return null;
  }
}

async function sendToArchive(msgs: CachedMsg[]): Promise<void> {
  if (!msgs.length) return;
  const client = getClient();
  const groupId = await getOrCreateArchiveGroup();
  if (!groupId) return;

  let peer: unknown;
  try {
    peer = await client.getEntity(new Api.PeerChannel({ channelId: bigInt(groupId) }));
  } catch (err: any) {
    logger.error("DeletedSaver", "Cannot reach archive group", err.message);
    return;
  }

  for (const msg of msgs) {
    const date = new Date(msg.date * 1000).toLocaleString("ru", {
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
    const mediaLine = msg.mediaType ? `\n📎 <i>${msg.mediaType}</i>` : "";
    const body =
      `🗑 <b>Удалённое сообщение</b>\n` +
      `📅 ${date}\n` +
      `👤 ${msg.fromName}\n` +
      `💬 <i>${msg.chatTitle}</i>` +
      mediaLine +
      (msg.text ? `\n\n${msg.text}` : "\n\n<i>— без текста —</i>");

    try {
      await client.sendMessage(peer as any, { message: body, parseMode: "html" });
    } catch (err: any) {
      logger.error("DeletedSaver", "Failed to forward to archive", err.message);
    }
  }
}

// ── Event handlers ─────────────────────────────────────────────────────────

function attachHandlers(): void {
  const client = getClient();

  newMsgHandlerFn = async (evt: NewMessageEvent) => {
    const msg = evt.message;
    if (!(msg instanceof Api.Message)) return;
    const peer = msg.peerId;
    if (!peer) return;

    const isDm = peer instanceof Api.PeerUser;
    const isChannel = peer instanceof Api.PeerChannel;

    const info = await getChatInfo(peer);
    if (!info) return;

    const memberCount = isDm ? 0 : info.memberCount;
    if (!isDm && memberCount >= 100) return;

    const fromName = msg.out ? "Вы" : await resolveName(msg.fromId, isDm ? peer : null);
    const cached: CachedMsg = {
      chatTitle: isDm ? info.title : info.title,
      fromName,
      date: msg.date,
      text: msg.message ?? "",
      mediaType: getMediaLabel(msg.media),
    };

    if (isChannel) {
      channelMsgCache.set(`${(peer as Api.PeerChannel).channelId}:${msg.id}`, cached);
    } else {
      msgCache.set(msg.id, cached);
    }
    evict();
  };

  rawHandlerFn = async (update: unknown) => {
    if (update instanceof Api.UpdateDeleteMessages) {
      const toSave: CachedMsg[] = [];
      for (const id of update.messages) {
        const cached = msgCache.get(id);
        if (cached) { toSave.push(cached); msgCache.delete(id); }
      }
      if (toSave.length) await sendToArchive(toSave);

    } else if (update instanceof Api.UpdateDeleteChannelMessages) {
      const chId = update.channelId.toString();
      const peer = new Api.PeerChannel({ channelId: update.channelId });
      const info = await getChatInfo(peer);
      if (!info || info.memberCount >= 100) return;

      const toSave: CachedMsg[] = [];
      for (const id of update.messages) {
        const key = `${chId}:${id}`;
        const cached = channelMsgCache.get(key);
        if (cached) { toSave.push(cached); channelMsgCache.delete(key); }
      }
      if (toSave.length) await sendToArchive(toSave);
    }
  };

  newMsgFilter = new NewMessage({});
  rawFilter = new Raw({});
  client.addEventHandler(newMsgHandlerFn, newMsgFilter);
  client.addEventHandler(rawHandlerFn, rawFilter);
}

function detachHandlers(): void {
  const client = getClient();
  if (newMsgHandlerFn && newMsgFilter) client.removeEventHandler(newMsgHandlerFn, newMsgFilter);
  if (rawHandlerFn && rawFilter) client.removeEventHandler(rawHandlerFn, rawFilter);
  newMsgHandlerFn = null;
  rawHandlerFn = null;
  newMsgFilter = null;
  rawFilter = null;
}

// ── Public API ─────────────────────────────────────────────────────────────

export function getDeletedSaverStatus() {
  return {
    enabled: state.enabled,
    groupId: state.groupId,
    cachedCount: msgCache.size + channelMsgCache.size,
  };
}

export async function enableDeletedSaver(): Promise<void> {
  if (running) return;
  await getOrCreateArchiveGroup();
  attachHandlers();
  running = true;
  state.enabled = true;
  saveState();
  logger.info("DeletedSaver", "Enabled");
}

export async function disableDeletedSaver(): Promise<void> {
  if (!running) return;
  detachHandlers();
  running = false;
  state.enabled = false;
  saveState();
  msgCache.clear();
  channelMsgCache.clear();
  logger.info("DeletedSaver", "Disabled");
}

export async function initDeletedMessageSaver(): Promise<void> {
  loadState();
  if (state.enabled) {
    attachHandlers();
    running = true;
    logger.info("DeletedSaver", "Restored (was enabled)");
  }
}
