import { Api } from "telegram";
import fs from "fs";
import path from "path";
import { getClient } from "./client";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { ChatMessage, ChatExportInfo, ExportMetadata } from "../shared/types";

const MEDIA_FOLDERS = {
  voice: "voice_messages",
  videoNote: "video_circles",
  photo: "photos",
  video: "videos",
  document: "documents",
  sticker: "stickers",
} as const;

interface ExportProgress {
  total: number;
  current: number;
  chatName: string;
}

type ProgressCallback = (progress: ExportProgress) => void;

function sanitizeName(name: string): string {
  return name.replace(/[^\w\s-]/g, "").replace(/\s+/g, "_").substring(0, 50);
}

function getMediaType(message: Api.Message): string | null {
  if (!message.media) return null;
  if (message.media instanceof Api.MessageMediaPhoto) return "photo";
  if (message.media instanceof Api.MessageMediaDocument) {
    const doc = message.media.document;
    if (doc instanceof Api.Document) {
      for (const attr of doc.attributes) {
        if (attr instanceof Api.DocumentAttributeAudio && attr.voice) return "voice";
        if (attr instanceof Api.DocumentAttributeVideo && attr.roundMessage) return "videoNote";
        if (attr instanceof Api.DocumentAttributeVideo) return "video";
        if (attr instanceof Api.DocumentAttributeSticker) return "sticker";
      }
      return "document";
    }
  }
  return null;
}

function getMediaFilename(message: Api.Message, mediaType: string): string {
  const ts = new Date(message.date * 1000).toISOString().replace(/[:.]/g, "-");
  let originalName = "";

  if (message.media instanceof Api.MessageMediaDocument) {
    const doc = message.media.document;
    if (doc instanceof Api.Document) {
      for (const attr of doc.attributes) {
        if (attr instanceof Api.DocumentAttributeFilename) {
          originalName = "_" + attr.fileName;
        }
      }
    }
  }

  const extensions: Record<string, string> = {
    voice: ".ogg",
    videoNote: ".mp4",
    photo: ".jpg",
    video: ".mp4",
    document: "",
    sticker: ".webp",
  };

  const ext = originalName ? "" : (extensions[mediaType] || "");
  return `${ts}${originalName}${ext}`;
}

export async function exportChat(
  chatId: number,
  chatName: string,
  onProgress?: ProgressCallback,
  sinceMessageId?: number
): Promise<ChatExportInfo> {
  const client = getClient();
  const safeName = sanitizeName(chatName);
  const chatDir = path.join(config.exportBasePath, `${safeName}_${chatId}`);

  // Create directory structure
  fs.mkdirSync(chatDir, { recursive: true });
  for (const folder of Object.values(MEDIA_FOLDERS)) {
    fs.mkdirSync(path.join(chatDir, folder), { recursive: true });
  }

  const messages: ChatMessage[] = [];
  let mediaCount = 0;
  let totalMessages = 0;
  let lastMsgId = 0;

  const iterParams: any = { entity: chatId, reverse: true, waitTime: 2 };
  if (sinceMessageId) {
    iterParams.minId = sinceMessageId;
  }

  logger.info("Exporter", `Starting export for chat: ${chatName} (${chatId})`);

  for await (const message of client.iterMessages(chatId, iterParams)) {
    if (!(message instanceof Api.Message)) continue;

    totalMessages++;
    if (message.id > lastMsgId) lastMsgId = message.id;

    let senderName = "Unknown";
    try {
      if (message.senderId) {
        const sender = await message.getSender();
        if (sender && "firstName" in sender) {
          senderName = [sender.firstName, sender.lastName].filter(Boolean).join(" ");
        } else if (sender && "title" in sender) {
          senderName = (sender as any).title || "Unknown";
        }
      }
    } catch {
      // Sender lookup can fail for deleted accounts
    }

    let forwardFrom: string | null = null;
    if (message.fwdFrom) {
      forwardFrom = message.fwdFrom.fromName || "Unknown";
    }

    const mediaType = getMediaType(message);
    let mediaFile: string | null = null;

    if (mediaType) {
      try {
        const folderKey = mediaType as keyof typeof MEDIA_FOLDERS;
        const folder = MEDIA_FOLDERS[folderKey] || "documents";
        const filename = getMediaFilename(message, mediaType);
        const filePath = path.join(chatDir, folder, filename);

        const buffer = await downloadWithRetry(client, message);
        if (buffer) {
          fs.writeFileSync(filePath, buffer);
          mediaFile = path.join(folder, filename);
          mediaCount++;
        }
      } catch (err: any) {
        logger.warn("Exporter", `Failed to download media for msg ${message.id}`, err.message);
      }
    }

    messages.push({
      id: message.id,
      senderId: message.senderId ? Number(message.senderId) : null,
      senderName,
      date: message.date,
      text: message.text || "",
      replyToMsgId: message.replyTo?.replyToMsgId || null,
      forwardFrom,
      mediaType,
      mediaFile,
    });

    if (onProgress) {
      onProgress({ total: totalMessages, current: totalMessages, chatName });
    }
  }

  // Write chat.json
  fs.writeFileSync(path.join(chatDir, "chat.json"), JSON.stringify(messages, null, 2));

  // Write human-readable transcript
  const readableLines = messages.map((m) => {
    const date = new Date(m.date * 1000).toISOString();
    const media = m.mediaType ? ` [${m.mediaType}: ${m.mediaFile}]` : "";
    const reply = m.replyToMsgId ? ` (reply to #${m.replyToMsgId})` : "";
    const fwd = m.forwardFrom ? ` (fwd from ${m.forwardFrom})` : "";
    return `[${date}] ${m.senderName}${reply}${fwd}: ${m.text}${media}`;
  });
  fs.writeFileSync(path.join(chatDir, "chat_readable.txt"), readableLines.join("\n"));

  const exportInfo: ChatExportInfo = {
    chatId,
    chatName,
    messageCount: totalMessages,
    mediaCount,
    exportedAt: new Date().toISOString(),
    lastMessageId: lastMsgId,
  };

  // Update or create metadata
  const metadataPath = path.join(config.exportBasePath, "export_metadata.json");
  let metadata: ExportMetadata;
  if (fs.existsSync(metadataPath)) {
    metadata = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
    const idx = metadata.chats.findIndex((c) => c.chatId === chatId);
    if (idx >= 0) {
      metadata.chats[idx] = exportInfo;
    } else {
      metadata.chats.push(exportInfo);
    }
  } else {
    metadata = {
      exportDate: new Date().toISOString(),
      accountId: config.primaryUserId,
      accountPhone: config.primaryPhone,
      chats: [exportInfo],
    };
  }
  metadata.exportDate = new Date().toISOString();
  fs.writeFileSync(metadataPath, JSON.stringify(metadata, null, 2));

  logger.info("Exporter", `Export complete: ${totalMessages} messages, ${mediaCount} media files`);
  return exportInfo;
}

async function downloadWithRetry(client: any, message: Api.Message, retries = 3): Promise<Buffer | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const buffer = await client.downloadMedia(message);
      return buffer as Buffer;
    } catch (err: any) {
      if (attempt === retries) {
        logger.warn("Exporter", `Download failed after ${retries} attempts`, err.message);
        return null;
      }
      const delay = Math.pow(2, attempt) * 1000;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  return null;
}

export function getLastExportedMessageId(chatId: number): number | undefined {
  const metadataPath = path.join(config.exportBasePath, "export_metadata.json");
  if (!fs.existsSync(metadataPath)) return undefined;
  const metadata: ExportMetadata = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
  const chat = metadata.chats.find((c) => c.chatId === chatId);
  return chat?.lastMessageId;
}
