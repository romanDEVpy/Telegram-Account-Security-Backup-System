import { Router, Request, Response } from "express";
import { Api } from "telegram";
import { getClient, isClientConnected } from "../userbot/client";
import { getAuthState } from "../userbot/auth";
import { fetchContacts, fetchContactsDetailed, exportContacts, fetchDialogs } from "../userbot/contacts";
import {
  exportChat, getLastExportedMessageId, startExportJob, getActiveExports,
  getExportJob, cancelExportJob, clearFinishedJobs, getDiskInfo,
  getExportDirSize, getExportBasePath, setExportBasePath,
  ExportOptions,
} from "../userbot/exporter";
import { fetchActiveSessions, terminateSession } from "../userbot/sessions";
import { getPrivacySettings, lockdownPrivacy, check2FAStatus } from "../userbot/privacy";
import { executeWipe, deleteMessagesInChat, deleteChat } from "../userbot/wipe";
import { fetchOwnedChannels, transferChannelOwnership, fetchGroups, leaveGroup, exportGroupMembers } from "../userbot/channels";
import { fetchGifts } from "../userbot/gifts";
import { fetchDrafts, exportDrafts } from "../userbot/drafts";
import { fetchBlockedUsers, exportBlockedUsers } from "../userbot/blocked";
import { fetchScheduledMessages, exportScheduledMessages } from "../userbot/scheduled";
import { getActivityLog, startActivityMonitor, stopActivityMonitor } from "../userbot/activity";
import { getMessagesUnread, sendMessageStealth, deleteMessages } from "../userbot/stealth";
import { config, getSettingsForUI, readEnvFile, writeEnvFile, SETTINGS_SCHEMA, STEALTH_PRESETS } from "../shared/config";
import { logger } from "../shared/logger";
import { dialogsCache, sessionsCache, foldersCache, contactsCache, privacyCache, apiCache } from "../shared/cache";
import { getHoneypotTemplates, getHoneypotTemplate } from "../bot/handlers/trap";
import { analyzeChats, quickAnalyze, getLastAnalysis } from "../userbot/analyzer";
import {
  getAccounts, getAccountState, getActiveAccountId, setActiveAccount,
  addAccount, removeAccount, connectAccount, disconnectAccount,
  checkAccountSession, isAccountConnected, getAccountAuthState,
  AccountConfig,
} from "../userbot/manager";
import fs from "fs";
import path from "path";

// ==================== Input validation helpers ====================
function validateChatId(raw: string): number {
  const id = Number(raw);
  if (isNaN(id) || !isFinite(id)) throw new Error("Invalid chatId");
  return id;
}

function validateLimit(raw: any, defaultVal = 50, max = 500): number {
  if (raw === undefined) return defaultVal;
  const n = Number(raw);
  if (isNaN(n) || n < 1) return defaultVal;
  return Math.min(n, max);
}

// ==================== Sender resolution with cache ====================
const senderNameCache = new Map<string, string>();

async function resolveSenderName(m: Api.Message): Promise<{ senderId: number; senderName: string }> {
  let senderName = "";
  let senderId = 0;
  if (m.senderId) {
    senderId = Number(m.senderId);
    const cacheKey = senderId.toString();
    if (senderNameCache.has(cacheKey)) {
      senderName = senderNameCache.get(cacheKey)!;
    } else {
      try {
        const sender = await m.getSender();
        if (sender && "firstName" in sender) {
          senderName = [sender.firstName, (sender as any).lastName].filter(Boolean).join(" ");
        } else if (sender && "title" in sender) {
          senderName = (sender as any).title || "";
        }
        senderNameCache.set(cacheKey, senderName);
      } catch {}
    }
  }
  return { senderId, senderName };
}

export function createApiRouter(): Router {
  const router = Router();

  // ==================== Health (no auth needed) ====================
  router.get("/health", (_req: Request, res: Response) => {
    const uptime = process.uptime();
    const mem = process.memoryUsage();
    res.json({
      status: "ok",
      uptime: Math.round(uptime),
      connected: isClientConnected(),
      authState: getAuthState(),
      memory: {
        rss: Math.round(mem.rss / 1024 / 1024),
        heap: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
      },
      timestamp: new Date().toISOString(),
    });
  });

  // ==================== Status ====================
  router.get("/status", async (_req: Request, res: Response) => {
    const metadataPath = path.join(config.exportBasePath, "export_metadata.json");
    let lastBackup = null;
    let backedUpChats = 0;
    if (fs.existsSync(metadataPath)) {
      try {
        const m = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
        lastBackup = m.exportDate;
        backedUpChats = m.chats?.length || 0;
      } catch {}
    }
    res.json({
      authState: getAuthState(),
      connected: isClientConnected(),
      lastBackup,
      backedUpChats,
      uptime: Math.round(process.uptime()),
    });
  });

  // ==================== Me ====================
  router.get("/me", async (_req: Request, res: Response) => {
    try {
      const me = await apiCache.getOrFetch("me", async () => {
        const client = getClient();
        const user = await client.getMe() as Api.User;
        return {
          id: Number(user.id),
          firstName: user.firstName || "",
          lastName: user.lastName || "",
          username: user.username || "",
          phone: user.phone || "",
        };
      }, 60000);
      res.json(me);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Dialogs (cached) ====================
  router.get("/dialogs", async (_req: Request, res: Response) => {
    try {
      const result = await dialogsCache.getOrFetch("all", async () => {
        const client = getClient();
        const dialogs = await client.getDialogs({ limit: 500 });
        return dialogs.map((d) => {
          const entity = d.entity;
          let online = false;
          let lastSeen = "";

          if (entity instanceof Api.User) {
            if (entity.status instanceof Api.UserStatusOnline) {
              online = true;
            } else if (entity.status instanceof Api.UserStatusOffline) {
              lastSeen = new Date(entity.status.wasOnline * 1000).toISOString();
            }
          }

          return {
            id: Number(d.id),
            title: d.title || "Unknown",
            isUser: d.isUser,
            isGroup: d.isGroup,
            isChannel: d.isChannel,
            unreadCount: d.unreadCount,
            lastMessage: d.message ? {
              id: d.message.id,
              text: d.message.text || "",
              date: d.message.date,
              out: d.message.out,
            } : null,
            online,
            lastSeen,
          };
        });
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Messages ====================
  router.get("/messages/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const limit = validateLimit(req.query.limit, 50, 200);
      const offsetId = Number(req.query.offsetId) || 0;

      const messages = await getMessagesUnread(chatId, limit, offsetId);

      const result = await Promise.all(messages.map(async (m) => {
        const { senderId, senderName } = await resolveSenderName(m);

        let mediaType: string | null = null;
        if (m.media) {
          if (m.media instanceof Api.MessageMediaPhoto) mediaType = "photo";
          else if (m.media instanceof Api.MessageMediaDocument) {
            const doc = m.media.document;
            if (doc instanceof Api.Document) {
              for (const attr of doc.attributes) {
                if (attr instanceof Api.DocumentAttributeAudio && attr.voice) { mediaType = "voice"; break; }
                if (attr instanceof Api.DocumentAttributeVideo && attr.roundMessage) { mediaType = "video_note"; break; }
                if (attr instanceof Api.DocumentAttributeVideo) { mediaType = "video"; break; }
                if (attr instanceof Api.DocumentAttributeSticker) { mediaType = "sticker"; break; }
              }
              if (!mediaType) mediaType = "document";
            }
          }
          else mediaType = "other";
        }

        return {
          id: m.id,
          text: m.text || "",
          date: m.date,
          out: m.out,
          senderId,
          senderName,
          replyToMsgId: m.replyTo?.replyToMsgId || null,
          mediaType,
          forwardFrom: m.fwdFrom?.fromName || null,
        };
      }));

      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Send message
  router.post("/messages/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const { text, replyTo } = req.body;
      if (!text || typeof text !== "string") {
        return res.status(400).json({ error: "text is required" });
      }
      if (text.length > 4096) {
        return res.status(400).json({ error: "Message too long (max 4096 chars)" });
      }
      const msg = await sendMessageStealth(chatId, text, replyTo);
      dialogsCache.invalidate("all");
      res.json({ id: msg.id, date: msg.date });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Delete messages
  router.post("/messages/:chatId/delete", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const { messageIds, revoke } = req.body;
      if (!Array.isArray(messageIds) || messageIds.length === 0) {
        return res.status(400).json({ error: "messageIds array is required" });
      }
      if (messageIds.length > 100) {
        return res.status(400).json({ error: "Maximum 100 messages per delete" });
      }
      await deleteMessages(chatId, messageIds, revoke !== false);
      res.json({ ok: true, count: messageIds.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Export ====================
  router.post("/export/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const chatName = req.body.chatName || "Chat";
      const opts: ExportOptions = {};
      if (req.body.includeText !== undefined) opts.includeText = req.body.includeText;
      if (req.body.mediaTypes !== undefined) opts.mediaTypes = req.body.mediaTypes;
      if (req.body.messageLimit !== undefined) opts.messageLimit = Number(req.body.messageLimit);
      if (req.body.incremental !== undefined) opts.incremental = req.body.incremental;
      const jobId = startExportJob(chatId, chatName, opts);
      res.json({ jobId });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get("/exports", async (_req: Request, res: Response) => {
    res.json(getActiveExports());
  });

  router.get("/exports/:jobId", async (req: Request, res: Response) => {
    const job = getExportJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Job not found" });
    res.json(job);
  });

  router.post("/exports/:jobId/cancel", async (req: Request, res: Response) => {
    const ok = cancelExportJob(req.params.jobId);
    res.json({ ok });
  });

  router.post("/exports/clear", async (_req: Request, res: Response) => {
    clearFinishedJobs();
    res.json({ ok: true });
  });

  // ==================== Disk & Directory ====================
  router.get("/disk", async (_req: Request, res: Response) => {
    try {
      const disk = getDiskInfo();
      const exportSize = getExportDirSize();
      res.json({ ...disk, exportSize });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get("/export-path", async (_req: Request, res: Response) => {
    res.json({ path: getExportBasePath() });
  });

  router.post("/export-path", async (req: Request, res: Response) => {
    try {
      const { path: newPath } = req.body;
      if (!newPath || typeof newPath !== "string") {
        return res.status(400).json({ error: "path string is required" });
      }
      // Reject traversal sequences in the raw input (path.resolve would
      // normalize them away, making a post-resolve check useless).
      if (newPath.includes("..")) {
        return res.status(400).json({ error: "Invalid path" });
      }
      setExportBasePath(newPath);
      res.json({ path: getExportBasePath() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Sessions (cached) ====================
  router.get("/sessions", async (_req: Request, res: Response) => {
    try {
      const sessions = await sessionsCache.getOrFetch("all", () => fetchActiveSessions());
      res.json(sessions);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete("/sessions/:hash", async (req: Request, res: Response) => {
    try {
      const ok = await terminateSession(req.params.hash);
      sessionsCache.invalidate("all");
      res.json({ ok });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Privacy (cached) ====================
  router.get("/privacy", async (_req: Request, res: Response) => {
    try {
      const result = await privacyCache.getOrFetch("all", async () => {
        const settings = await getPrivacySettings();
        const twoFa = await check2FAStatus();
        return { ...settings, twoFa };
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/privacy/lockdown", async (_req: Request, res: Response) => {
    try {
      await lockdownPrivacy();
      privacyCache.invalidate("all");
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Gifts ====================
  router.get("/gifts", async (_req: Request, res: Response) => {
    try {
      const gifts = await apiCache.getOrFetch("gifts", () => fetchGifts(), 2 * 60 * 1000);
      res.json(gifts);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Groups (cached) ====================
  router.get("/groups", async (_req: Request, res: Response) => {
    try {
      const groups = await apiCache.getOrFetch("groups", () => fetchGroups(), 2 * 60 * 1000);
      res.json(groups);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.post("/groups/:id/leave", async (req: Request, res: Response) => {
    try {
      const ok = await leaveGroup(Number(req.params.id));
      apiCache.invalidate("groups");
      dialogsCache.invalidate("all");
      res.json({ ok });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.get("/groups/:id/members", async (req: Request, res: Response) => {
    try { res.json(await exportGroupMembers(Number(req.params.id))); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Channels (cached) ====================
  router.get("/channels", async (_req: Request, res: Response) => {
    try {
      const channels = await apiCache.getOrFetch("channels", () => fetchOwnedChannels(), 2 * 60 * 1000);
      res.json(channels);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.post("/channels/:id/transfer", async (req: Request, res: Response) => {
    try {
      const ok = await transferChannelOwnership(Number(req.params.id), config.operatorUserId);
      apiCache.invalidate("channels");
      res.json({ ok });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Blocked ====================
  router.get("/blocked", async (_req: Request, res: Response) => {
    try {
      const blocked = await apiCache.getOrFetch("blocked", () => fetchBlockedUsers(), 2 * 60 * 1000);
      res.json(blocked);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Drafts ====================
  router.get("/drafts", async (_req: Request, res: Response) => {
    try {
      const drafts = await apiCache.getOrFetch("drafts", () => fetchDrafts(), 60 * 1000);
      res.json(drafts);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Scheduled ====================
  router.get("/scheduled", async (_req: Request, res: Response) => {
    try {
      const scheduled = await apiCache.getOrFetch("scheduled", () => fetchScheduledMessages(), 2 * 60 * 1000);
      res.json(scheduled);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Activity ====================
  router.get("/activity", async (_req: Request, res: Response) => {
    const limit = validateLimit(_req.query.limit, 50, 200);
    res.json(getActivityLog(limit));
  });

  router.post("/activity/start", async (_req: Request, res: Response) => {
    await startActivityMonitor();
    res.json({ ok: true });
  });

  router.post("/activity/stop", async (_req: Request, res: Response) => {
    stopActivityMonitor();
    res.json({ ok: true });
  });

  // ==================== Wipe ====================
  router.post("/wipe", async (_req: Request, res: Response) => {
    try {
      const results = await executeWipe();
      dialogsCache.invalidateAll();
      apiCache.invalidateAll();
      res.json({ results });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Delete chat ====================
  router.delete("/chats/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const ok = await deleteChat(chatId);
      dialogsCache.invalidate("all");
      res.json({ ok });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.post("/chats/:chatId/delete-my-messages", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const count = await deleteMessagesInChat(chatId, { onlyMine: true });
      res.json({ count });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Contacts (cached) ====================
  router.get("/contacts", async (_req: Request, res: Response) => {
    try {
      const contacts = await contactsCache.getOrFetch("all", () => fetchContacts());
      res.json(contacts);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Detailed contacts (every extractable field). ?full=1 also pulls bio/birthday/common chats.
  router.get("/contacts/detailed", async (req: Request, res: Response) => {
    try {
      const full = req.query.full === "1" || req.query.full === "true";
      const cacheKey = full ? "detailed_full" : "detailed";
      const contacts = await contactsCache.getOrFetch(cacheKey, () => fetchContactsDetailed(full));
      res.json(contacts);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Export all contacts to JSON + CSV on disk
  router.post("/contacts/export", async (req: Request, res: Response) => {
    try {
      const full = req.body?.full !== false; // default: full profiles
      const result = await exportContacts(full);
      contactsCache.invalidate("detailed");
      contactsCache.invalidate("detailed_full");
      res.json(result);
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Folders (cached) ====================
  router.get("/folders", async (_req: Request, res: Response) => {
    try {
      const folders = await foldersCache.getOrFetch("list", async () => {
        const client = getClient();
        const result = await client.invoke(new Api.messages.GetDialogFilters());
        const filters = (result as any).filters || result;
        const list: { id: number; title: string; emoticon: string }[] = [];
        for (const f of filters) {
          if (f.className === "DialogFilter" || f.className === "DialogFilterChatlist") {
            list.push({ id: f.id, title: f.title, emoticon: f.emoticon || "" });
          }
        }
        return list;
      });
      res.json(folders);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get("/folders/:id/dialogs", async (req: Request, res: Response) => {
    try {
      const folderId = Number(req.params.id);
      const peerIds = await foldersCache.getOrFetch(`folder_${folderId}`, async () => {
        const client = getClient();
        const result = await client.invoke(new Api.messages.GetDialogFilters());
        const filters = (result as any).filters || result;
        const filter = filters.find((f: any) => f.id === folderId);
        if (!filter) throw new Error("Folder not found");

        const ids: number[] = [];
        const includePeers = filter.includePeers || [];
        for (const p of includePeers) {
          if (p instanceof Api.InputPeerUser) ids.push(Number(p.userId));
          else if (p instanceof Api.InputPeerChat) ids.push(Number(p.chatId));
          else if (p instanceof Api.InputPeerChannel) ids.push(Number(p.channelId));
        }
        return ids;
      });
      res.json(peerIds);
    } catch (err: any) {
      if (err.message === "Folder not found") {
        return res.status(404).json({ error: err.message });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Pinned Messages ====================
  router.get("/pinned/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = validateChatId(req.params.chatId);
      const client = getClient();
      const entity = await client.getEntity(chatId);

      const result = await client.invoke(new Api.messages.Search({
        peer: entity,
        q: "",
        filter: new Api.InputMessagesFilterPinned(),
        minDate: 0,
        maxDate: 0,
        offsetId: 0,
        addOffset: 0,
        limit: 50,
        maxId: 0,
        minId: 0,
        hash: BigInt(0) as any,
      }));

      const pinned: any[] = [];
      const messages = ("messages" in result) ? result.messages : [];
      for (const m of messages) {
        if (m instanceof Api.Message) {
          const { senderName } = await resolveSenderName(m);
          pinned.push({
            id: m.id,
            text: m.text || "",
            date: m.date,
            senderName,
          });
        }
      }
      res.json(pinned);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Cache management ====================
  router.post("/cache/clear", async (_req: Request, res: Response) => {
    dialogsCache.invalidateAll();
    contactsCache.invalidateAll();
    sessionsCache.invalidateAll();
    foldersCache.invalidateAll();
    privacyCache.invalidateAll();
    apiCache.invalidateAll();
    senderNameCache.clear();
    res.json({ ok: true });
  });

  // ==================== SETTINGS ====================
  router.get("/settings", (_req: Request, res: Response) => {
    try {
      const settings = getSettingsForUI();
      const categories = [
        { id: "bot", label: "Бот", icon: "🤖" },
        { id: "account", label: "Основной аккаунт", icon: "👤" },
        { id: "multi_account", label: "Мульти-аккаунт", icon: "👥" },
        { id: "stealth", label: "Маскировка", icon: "🥷" },
        { id: "storage", label: "Хранилище", icon: "💾" },
        { id: "ai", label: "AI Анализ", icon: "🧠" },
      ];
      res.json({ settings, categories });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put("/settings", (req: Request, res: Response) => {
    try {
      const { updates } = req.body;
      if (!updates || typeof updates !== "object") {
        return res.status(400).json({ error: "updates object is required" });
      }
      // Validate keys against schema
      const validKeys = new Set(SETTINGS_SCHEMA.map((s) => s.key));
      for (const key of Object.keys(updates)) {
        if (!validKeys.has(key)) {
          return res.status(400).json({ error: `Unknown setting: ${key}` });
        }
      }
      writeEnvFile(updates);
      logger.info("Settings", `Updated settings: ${Object.keys(updates).join(", ")}`);
      res.json({ ok: true, message: "Settings saved. Restart required for some changes to take effect." });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Raw .env read (non-sensitive values only)
  router.get("/settings/raw", (_req: Request, res: Response) => {
    try {
      const env = readEnvFile();
      const sensitiveKeys = new Set(SETTINGS_SCHEMA.filter((s) => s.sensitive).map((s) => s.key));
      const filtered: Record<string, string> = {};
      for (const [key, val] of Object.entries(env)) {
        filtered[key] = sensitiveKeys.has(key) ? (val ? "••••••••" : "") : val;
      }
      res.json(filtered);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== STEALTH PRESETS ====================
  router.get("/settings/stealth-presets", (_req: Request, res: Response) => {
    res.json(STEALTH_PRESETS);
  });

  router.post("/settings/stealth-presets/:preset", (req: Request, res: Response) => {
    const preset = STEALTH_PRESETS[req.params.preset];
    if (!preset) {
      return res.status(404).json({ error: "Preset not found" });
    }
    try {
      writeEnvFile({
        DEVICE_MODEL: preset.deviceModel,
        SYSTEM_VERSION: preset.systemVersion,
        APP_VERSION: preset.appVersion,
        SESSION_NAME: preset.sessionName,
      });
      res.json({ ok: true, preset });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== ACCOUNTS ====================
  router.get("/accounts", (_req: Request, res: Response) => {
    try {
      const accs = getAccounts().map((a) => ({
        id: a.config.id,
        phone: a.config.phone,
        userId: a.config.userId,
        label: a.config.label || a.config.phone,
        connected: a.connected,
        authState: a.authState,
        isActive: a.config.id === getActiveAccountId(),
      }));
      res.json(accs);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/accounts", (req: Request, res: Response) => {
    try {
      const { phone, userId, label, sessionName, deviceModel, systemVersion, appVersion } = req.body;
      if (!phone || !userId) {
        return res.status(400).json({ error: "phone and userId are required" });
      }
      const id = `acc_${Date.now()}`;
      const cfg: AccountConfig = {
        id,
        phone,
        userId: Number(userId),
        // Inherit global API_ID / API_HASH — all accounts share one app
        apiId: config.apiId,
        apiHash: config.apiHash,
        label: label || phone,
        sessionName: sessionName || `session_${id}`,
        deviceModel,
        systemVersion,
        appVersion,
      };
      addAccount(cfg);

      // Save to ACCOUNTS env (compact: only phone, userId, label, id — apiId/apiHash inherited)
      const accounts = getAccounts().map((a) => ({
        id: a.config.id,
        phone: a.config.phone,
        userId: a.config.userId,
        label: a.config.label,
        sessionName: a.config.sessionName,
        deviceModel: a.config.deviceModel,
        systemVersion: a.config.systemVersion,
        appVersion: a.config.appVersion,
        twoFaPassword: a.config.twoFaPassword,
      }));
      writeEnvFile({ ACCOUNTS: JSON.stringify(accounts) });

      res.json({ ok: true, id, label: cfg.label });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete("/accounts/:id", (req: Request, res: Response) => {
    try {
      const ok = removeAccount(req.params.id);
      if (ok) {
        const accounts = getAccounts().map((a) => a.config);
        if (accounts.length > 0) {
          writeEnvFile({ ACCOUNTS: JSON.stringify(accounts) });
        }
      }
      res.json({ ok });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/accounts/:id/activate", (req: Request, res: Response) => {
    const ok = setActiveAccount(req.params.id);
    res.json({ ok });
  });

  router.post("/accounts/:id/connect", async (req: Request, res: Response) => {
    try {
      await connectAccount(req.params.id);
      const hasSession = await checkAccountSession(req.params.id);
      res.json({ ok: true, hasSession });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/accounts/:id/disconnect", async (req: Request, res: Response) => {
    try {
      await disconnectAccount(req.params.id);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== HONEYPOT TEMPLATES ====================
  router.get("/honeypot/templates", (_req: Request, res: Response) => {
    const templates = getHoneypotTemplates().map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      category: t.category,
    }));
    res.json(templates);
  });

  router.get("/honeypot/templates/:id/preview", (req: Request, res: Response) => {
    const tpl = getHoneypotTemplate(req.params.id);
    if (!tpl) return res.status(404).json({ error: "Template not found" });
    const msg = tpl.getMessage("https://t.me/bot?start=claim_gift");
    res.json({
      id: tpl.id,
      name: tpl.name,
      category: tpl.category,
      text: msg.text,
      buttonText: msg.buttonText,
    });
  });

  // ==================== AI CHAT ANALYZER ====================
  router.post("/analyze/quick", async (req: Request, res: Response) => {
    try {
      const apiKey = config.openrouterApiKey;
      if (!apiKey) {
        return res.status(400).json({ error: "OPENROUTER_API_KEY not configured. Set it in Configuration > AI." });
      }
      const topN = Number(req.body.topN) || 20;
      const model = req.body.model || config.openrouterModel;
      const result = await quickAnalyze(apiKey, Math.min(topN, 50), model);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/analyze/chats", async (req: Request, res: Response) => {
    try {
      const apiKey = config.openrouterApiKey;
      if (!apiKey) {
        return res.status(400).json({ error: "OPENROUTER_API_KEY not configured. Set it in Configuration > AI." });
      }
      const { chatIds, model } = req.body;
      if (!Array.isArray(chatIds) || chatIds.length === 0) {
        return res.status(400).json({ error: "chatIds array is required" });
      }
      if (chatIds.length > 50) {
        return res.status(400).json({ error: "Maximum 50 chats per analysis" });
      }
      const result = await analyzeChats(apiKey, chatIds.map(Number), model || config.openrouterModel);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get("/analyze/last", (_req: Request, res: Response) => {
    const last = getLastAnalysis();
    if (!last) {
      return res.status(404).json({ error: "No analysis results yet. Run an analysis first." });
    }
    res.json(last);
  });

  return router;
}
