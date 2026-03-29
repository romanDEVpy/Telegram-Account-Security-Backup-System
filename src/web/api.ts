import { Router, Request, Response } from "express";
import { Api } from "telegram";
import { getClient, isClientConnected } from "../userbot/client";
import { getAuthState } from "../userbot/auth";
import { fetchContacts, fetchDialogs } from "../userbot/contacts";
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
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import fs from "fs";
import path from "path";

export function createApiRouter(): Router {
  const router = Router();

  // ==================== Status ====================
  router.get("/status", async (_req: Request, res: Response) => {
    const metadataPath = path.join(config.exportBasePath, "export_metadata.json");
    let lastBackup = null;
    let backedUpChats = 0;
    if (fs.existsSync(metadataPath)) {
      const m = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
      lastBackup = m.exportDate;
      backedUpChats = m.chats?.length || 0;
    }
    res.json({
      authState: getAuthState(),
      connected: isClientConnected(),
      lastBackup,
      backedUpChats,
    });
  });

  // ==================== Me ====================
  router.get("/me", async (_req: Request, res: Response) => {
    try {
      const client = getClient();
      const me = await client.getMe() as Api.User;
      res.json({
        id: Number(me.id),
        firstName: me.firstName || "",
        lastName: me.lastName || "",
        username: me.username || "",
        phone: me.phone || "",
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Dialogs ====================
  router.get("/dialogs", async (_req: Request, res: Response) => {
    try {
      const client = getClient();
      const dialogs = await client.getDialogs({ limit: 500 });
      const result = dialogs.map((d) => {
        const entity = d.entity;
        let photo: string | null = null;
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
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Messages ====================
  router.get("/messages/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = Number(req.params.chatId);
      const limit = Number(req.query.limit) || 50;
      const offsetId = Number(req.query.offsetId) || 0;

      const messages = await getMessagesUnread(chatId, limit, offsetId);
      const client = getClient();

      const result = await Promise.all(messages.map(async (m) => {
        let senderName = "";
        let senderId = 0;
        if (m.senderId) {
          senderId = Number(m.senderId);
          try {
            const sender = await m.getSender();
            if (sender && "firstName" in sender) {
              senderName = [sender.firstName, (sender as any).lastName].filter(Boolean).join(" ");
            } else if (sender && "title" in sender) {
              senderName = (sender as any).title || "";
            }
          } catch {}
        }

        let mediaType: string | null = null;
        let mediaThumb: string | null = null;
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
      const chatId = Number(req.params.chatId);
      const { text, replyTo } = req.body;
      const msg = await sendMessageStealth(chatId, text, replyTo);
      res.json({ id: msg.id, date: msg.date });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Delete messages
  router.post("/messages/:chatId/delete", async (req: Request, res: Response) => {
    try {
      const chatId = Number(req.params.chatId);
      const { messageIds, revoke } = req.body;
      await deleteMessages(chatId, messageIds, revoke !== false);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Export ====================
  // Start export job (non-blocking, runs in background)
  router.post("/export/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = Number(req.params.chatId);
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

  // List active/recent export jobs
  router.get("/exports", async (_req: Request, res: Response) => {
    res.json(getActiveExports());
  });

  // Get single export job status
  router.get("/exports/:jobId", async (req: Request, res: Response) => {
    const job = getExportJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Job not found" });
    res.json(job);
  });

  // Cancel an export job
  router.post("/exports/:jobId/cancel", async (req: Request, res: Response) => {
    const ok = cancelExportJob(req.params.jobId);
    res.json({ ok });
  });

  // Clear finished jobs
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
      if (!newPath) return res.status(400).json({ error: "path required" });
      setExportBasePath(newPath);
      res.json({ path: getExportBasePath() });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Sessions ====================
  router.get("/sessions", async (_req: Request, res: Response) => {
    try {
      const sessions = await fetchActiveSessions();
      res.json(sessions);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete("/sessions/:hash", async (req: Request, res: Response) => {
    try {
      const ok = await terminateSession(req.params.hash);
      res.json({ ok });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Privacy ====================
  router.get("/privacy", async (_req: Request, res: Response) => {
    try {
      const settings = await getPrivacySettings();
      const twoFa = await check2FAStatus();
      res.json({ ...settings, twoFa });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/privacy/lockdown", async (_req: Request, res: Response) => {
    try {
      await lockdownPrivacy();
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Gifts ====================
  router.get("/gifts", async (_req: Request, res: Response) => {
    try { res.json(await fetchGifts()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Groups ====================
  router.get("/groups", async (_req: Request, res: Response) => {
    try { res.json(await fetchGroups()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.post("/groups/:id/leave", async (req: Request, res: Response) => {
    try {
      const ok = await leaveGroup(Number(req.params.id));
      res.json({ ok });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.get("/groups/:id/members", async (req: Request, res: Response) => {
    try { res.json(await exportGroupMembers(Number(req.params.id))); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Channels ====================
  router.get("/channels", async (_req: Request, res: Response) => {
    try { res.json(await fetchOwnedChannels()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  router.post("/channels/:id/transfer", async (req: Request, res: Response) => {
    try {
      const ok = await transferChannelOwnership(Number(req.params.id), config.operatorUserId);
      res.json({ ok });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Blocked ====================
  router.get("/blocked", async (_req: Request, res: Response) => {
    try { res.json(await fetchBlockedUsers()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Drafts ====================
  router.get("/drafts", async (_req: Request, res: Response) => {
    try { res.json(await fetchDrafts()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Scheduled ====================
  router.get("/scheduled", async (_req: Request, res: Response) => {
    try { res.json(await fetchScheduledMessages()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Activity ====================
  router.get("/activity", async (_req: Request, res: Response) => {
    res.json(getActivityLog(50));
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
      res.json({ results });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Delete chat ====================
  router.delete("/chats/:chatId", async (req: Request, res: Response) => {
    try {
      const ok = await deleteChat(Number(req.params.chatId));
      res.json({ ok });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // Delete my messages in chat
  router.post("/chats/:chatId/delete-my-messages", async (req: Request, res: Response) => {
    try {
      const count = await deleteMessagesInChat(Number(req.params.chatId), { onlyMine: true });
      res.json({ count });
    } catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Contacts ====================
  router.get("/contacts", async (_req: Request, res: Response) => {
    try { res.json(await fetchContacts()); }
    catch (err: any) { res.status(500).json({ error: err.message }); }
  });

  // ==================== Folders ====================
  router.get("/folders", async (_req: Request, res: Response) => {
    try {
      const client = getClient();
      const result = await client.invoke(new Api.messages.GetDialogFilters());
      const filters = (result as any).filters || result;
      const folders: { id: number; title: string; emoticon: string }[] = [];
      for (const f of filters) {
        if (f.className === "DialogFilter" || f.className === "DialogFilterChatlist") {
          folders.push({
            id: f.id,
            title: f.title,
            emoticon: f.emoticon || "",
          });
        }
      }
      res.json(folders);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Get dialog IDs for a specific folder
  router.get("/folders/:id/dialogs", async (req: Request, res: Response) => {
    try {
      const folderId = Number(req.params.id);
      const client = getClient();
      const result = await client.invoke(new Api.messages.GetDialogFilters());
      const filters = (result as any).filters || result;
      const filter = filters.find((f: any) => f.id === folderId);
      if (!filter) return res.status(404).json({ error: "Folder not found" });

      const peerIds: number[] = [];
      const includePeers = filter.includePeers || [];
      for (const p of includePeers) {
        if (p instanceof Api.InputPeerUser) peerIds.push(Number(p.userId));
        else if (p instanceof Api.InputPeerChat) peerIds.push(Number(p.chatId));
        else if (p instanceof Api.InputPeerChannel) peerIds.push(Number(p.channelId));
      }
      res.json(peerIds);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==================== Pinned Messages ====================
  router.get("/pinned/:chatId", async (req: Request, res: Response) => {
    try {
      const chatId = Number(req.params.chatId);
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
          let senderName = "";
          try {
            if (m.senderId) {
              const sender = await m.getSender();
              if (sender && "firstName" in sender) {
                senderName = [(sender as any).firstName, (sender as any).lastName].filter(Boolean).join(" ");
              }
            }
          } catch {}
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

  return router;
}
