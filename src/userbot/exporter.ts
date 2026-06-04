import { Api } from "telegram";
import fs from "fs";
import fsp from "fs/promises";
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

/** Concurrent download batch size */
const DOWNLOAD_CONCURRENCY = 5;

// ==================== Export Options ====================
export interface ExportOptions {
  includeText?: boolean;
  mediaTypes?: string[];
  messageLimit?: number;
  incremental?: boolean;
}

const DEFAULT_OPTIONS: Required<ExportOptions> = {
  includeText: true,
  mediaTypes: ["photo", "video", "voice", "videoNote", "document", "sticker"],
  messageLimit: 0,
  incremental: false,
};

// ==================== Active Export Jobs ====================
export interface ExportJob {
  id: string;
  chatId: number;
  chatName: string;
  status: "running" | "completed" | "error";
  current: number;
  total: number;
  mediaDownloaded: number;
  mediaQueued: number;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  options: ExportOptions;
  speed: number; // messages per second
}

const activeJobs = new Map<string, ExportJob>();
let jobCounter = 0;

export function getActiveExports(): ExportJob[] {
  return Array.from(activeJobs.values());
}

export function getExportJob(jobId: string): ExportJob | undefined {
  return activeJobs.get(jobId);
}

export function clearFinishedJobs(): void {
  for (const [id, job] of activeJobs) {
    if (job.status !== "running") activeJobs.delete(id);
  }
}

// ==================== Disk & Directory ====================
export function getExportBasePath(): string {
  return config.exportBasePath;
}

export function setExportBasePath(newPath: string): void {
  const resolved = path.resolve(newPath);
  fs.mkdirSync(resolved, { recursive: true });
  (config as any).exportBasePath = resolved;
}

export function getDiskInfo(): { free: number; total: number; used: number; path: string } {
  const exportPath = config.exportBasePath;
  try {
    const stats = fs.statfsSync(exportPath);
    const total = stats.bsize * stats.blocks;
    const free = stats.bsize * stats.bavail;
    return { free, total, used: total - free, path: exportPath };
  } catch {
    return { free: 0, total: 0, used: 0, path: exportPath };
  }
}

export function getExportDirSize(): number {
  const exportPath = config.exportBasePath;
  if (!fs.existsSync(exportPath)) return 0;
  return dirSize(exportPath);
}

function dirSize(dir: string): number {
  let size = 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        size += dirSize(full);
      } else {
        size += fs.statSync(full).size;
      }
    }
  } catch {}
  return size;
}

// ==================== Helpers ====================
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
    voice: ".ogg", videoNote: ".mp4", photo: ".jpg",
    video: ".mp4", document: "", sticker: ".webp",
  };
  const ext = originalName ? "" : (extensions[mediaType] || "");
  return `${ts}${originalName}${ext}`;
}

async function downloadWithRetry(client: any, message: Api.Message, retries = 3): Promise<Buffer | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await client.downloadMedia(message) as Buffer;
    } catch (err: any) {
      if (attempt === retries) {
        logger.warn("Exporter", `Download failed after ${retries} attempts`, err.message);
        return null;
      }
      await new Promise((r) => setTimeout(r, 1000 * attempt)); // Linear backoff
    }
  }
  return null;
}

/** Run tasks in batches with concurrency limit */
async function batchConcurrent<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  let i = 0;
  async function next(): Promise<void> {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
}

// ==================== Metadata cache ====================
let metadataCache: ExportMetadata | null = null;
let metadataCacheTime = 0;

function loadMetadata(): ExportMetadata | null {
  const metadataPath = path.join(config.exportBasePath, "export_metadata.json");
  if (!fs.existsSync(metadataPath)) return null;
  // Cache for 5 seconds
  if (metadataCache && Date.now() - metadataCacheTime < 5000) return metadataCache;
  try {
    metadataCache = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
    metadataCacheTime = Date.now();
    return metadataCache;
  } catch {
    return null;
  }
}

function invalidateMetadataCache(): void {
  metadataCache = null;
  metadataCacheTime = 0;
}

// ==================== Disk space check ====================
function checkDiskSpace(minFreeBytes = 100 * 1024 * 1024): boolean {
  const disk = getDiskInfo();
  if (disk.free === 0) return true; // Can't determine, proceed
  return disk.free > minFreeBytes;
}

// ==================== Main Export (with job tracking) ====================
export function startExportJob(
  chatId: number,
  chatName: string,
  opts?: ExportOptions
): string {
  const jobId = `export_${++jobCounter}_${Date.now()}`;
  const options = { ...DEFAULT_OPTIONS, ...opts };

  const job: ExportJob = {
    id: jobId,
    chatId,
    chatName,
    status: "running",
    current: 0,
    total: 0,
    mediaDownloaded: 0,
    mediaQueued: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
    options,
    speed: 0,
  };

  activeJobs.set(jobId, job);

  runExport(job).catch((err) => {
    job.status = "error";
    job.error = err.message;
    job.finishedAt = new Date().toISOString();
    logger.error("Exporter", `Job ${jobId} failed`, err.message);
  });

  return jobId;
}

interface MediaTask {
  message: Api.Message;
  mediaType: string;
  chatDir: string;
}

async function runExport(job: ExportJob): Promise<void> {
  // Check disk space before starting
  if (!checkDiskSpace()) {
    throw new Error("Insufficient disk space (< 100MB free)");
  }

  const client = getClient();
  const opts = job.options as Required<ExportOptions>;
  const safeName = sanitizeName(job.chatName);
  const chatDir = path.join(config.exportBasePath, `${safeName}_${job.chatId}`);
  const startTime = Date.now();

  await fsp.mkdir(chatDir, { recursive: true });

  // Only create folders for requested media types
  if (opts.mediaTypes.length > 0) {
    const neededFolders = new Set<string>();
    for (const mt of opts.mediaTypes) {
      const folder = MEDIA_FOLDERS[mt as keyof typeof MEDIA_FOLDERS];
      if (folder) neededFolders.add(folder);
    }
    await Promise.all(
      [...neededFolders].map((f) => fsp.mkdir(path.join(chatDir, f), { recursive: true }))
    );
  }

  // Stream messages to disk instead of accumulating all in memory
  const jsonPath = path.join(chatDir, "chat.json");
  const readablePath = path.join(chatDir, "chat_readable.txt");
  let jsonStream: fs.WriteStream | null = null;
  let readableStream: fs.WriteStream | null = null;
  let messageCount = 0;

  if (opts.includeText) {
    jsonStream = fs.createWriteStream(jsonPath);
    readableStream = fs.createWriteStream(readablePath);
    jsonStream.write("[\n");
  }

  let mediaCount = 0;
  let lastMsgId = 0;
  const mediaTasks: MediaTask[] = [];

  const iterParams: any = { entity: job.chatId, reverse: true, waitTime: 2 };
  if (opts.incremental) {
    const lastExported = getLastExportedMessageId(job.chatId);
    if (lastExported) iterParams.minId = lastExported;
  }

  logger.info("Exporter", `Job ${job.id}: starting export for ${job.chatName}`);

  // Batch sender resolution: cache senders
  const senderCache = new Map<string, string>();

  for await (const message of client.iterMessages(job.chatId, iterParams)) {
    if (!(message instanceof Api.Message)) continue;
    if (job.status !== "running") break;

    job.current++;
    if (message.id > lastMsgId) lastMsgId = message.id;
    if (opts.messageLimit > 0 && job.current > opts.messageLimit) break;

    // Update speed
    const elapsed = (Date.now() - startTime) / 1000;
    if (elapsed > 0) job.speed = Math.round(job.current / elapsed);

    // Resolve sender with cache
    let senderName = "Unknown";
    try {
      if (message.senderId) {
        const senderKey = message.senderId.toString();
        if (senderCache.has(senderKey)) {
          senderName = senderCache.get(senderKey)!;
        } else {
          const sender = await message.getSender();
          if (sender && "firstName" in sender) {
            senderName = [sender.firstName, (sender as any).lastName].filter(Boolean).join(" ");
          } else if (sender && "title" in sender) {
            senderName = (sender as any).title || "Unknown";
          }
          senderCache.set(senderKey, senderName);
        }
      }
    } catch {}

    let forwardFrom: string | null = null;
    if (message.fwdFrom) forwardFrom = message.fwdFrom.fromName || "Unknown";

    const mediaType = getMediaType(message);
    let mediaFile: string | null = null;

    // Queue media download instead of blocking
    if (mediaType && opts.mediaTypes.includes(mediaType)) {
      const folderKey = mediaType as keyof typeof MEDIA_FOLDERS;
      const folder = MEDIA_FOLDERS[folderKey] || "documents";
      const filename = getMediaFilename(message, mediaType);
      mediaFile = path.join(folder, filename);
      mediaTasks.push({ message, mediaType, chatDir });
      job.mediaQueued++;
    }

    // Stream message to disk immediately
    if (opts.includeText && jsonStream && readableStream) {
      const msg: ChatMessage = {
        id: message.id,
        senderId: message.senderId ? Number(message.senderId) : null,
        senderName,
        date: message.date,
        text: message.text || "",
        replyToMsgId: message.replyTo?.replyToMsgId || null,
        forwardFrom,
        mediaType,
        mediaFile,
      };

      const prefix = messageCount > 0 ? ",\n" : "";
      jsonStream.write(prefix + JSON.stringify(msg));
      messageCount++;

      const date = new Date(msg.date * 1000).toISOString();
      const media = msg.mediaType ? ` [${msg.mediaType}: ${msg.mediaFile}]` : "";
      const reply = msg.replyToMsgId ? ` (reply to #${msg.replyToMsgId})` : "";
      const fwd = msg.forwardFrom ? ` (fwd from ${msg.forwardFrom})` : "";
      readableStream.write(`[${date}] ${msg.senderName}${reply}${fwd}: ${msg.text}${media}\n`);
    }

    // Periodic disk check every 500 messages
    if (job.current % 500 === 0 && !checkDiskSpace(50 * 1024 * 1024)) {
      job.status = "error";
      job.error = "Disk space low, export paused";
      break;
    }
  }

  // Close JSON array
  if (jsonStream) {
    jsonStream.write("\n]");
    await new Promise<void>((resolve) => jsonStream!.end(resolve));
  }
  if (readableStream) {
    await new Promise<void>((resolve) => readableStream!.end(resolve));
  }

  // Download media in parallel batches
  if (mediaTasks.length > 0 && job.status === "running") {
    logger.info("Exporter", `Job ${job.id}: downloading ${mediaTasks.length} media files (${DOWNLOAD_CONCURRENCY} concurrent)`);

    await batchConcurrent(mediaTasks, DOWNLOAD_CONCURRENCY, async (task) => {
      if (job.status !== "running") return;
      try {
        const folderKey = task.mediaType as keyof typeof MEDIA_FOLDERS;
        const folder = MEDIA_FOLDERS[folderKey] || "documents";
        const filename = getMediaFilename(task.message, task.mediaType);
        const filePath = path.join(task.chatDir, folder, filename);

        // Skip if already downloaded
        try {
          await fsp.access(filePath);
          mediaCount++;
          job.mediaDownloaded = mediaCount;
          return; // File exists, skip
        } catch {} // File doesn't exist, continue

        const buffer = await downloadWithRetry(client, task.message);
        if (buffer) {
          await fsp.writeFile(filePath, buffer);
          mediaCount++;
          job.mediaDownloaded = mediaCount;
        }
      } catch (err: any) {
        logger.warn("Exporter", `Job ${job.id}: media download failed msg ${task.message.id}`, err.message);
      }
    });
  }

  // Update metadata
  const exportInfo: ChatExportInfo = {
    chatId: job.chatId,
    chatName: job.chatName,
    messageCount: job.current,
    mediaCount,
    exportedAt: new Date().toISOString(),
    lastMessageId: lastMsgId,
  };

  const metadataPath = path.join(config.exportBasePath, "export_metadata.json");
  let metadata = loadMetadata();
  if (metadata) {
    const idx = metadata.chats.findIndex((c) => c.chatId === job.chatId);
    if (idx >= 0) metadata.chats[idx] = exportInfo;
    else metadata.chats.push(exportInfo);
  } else {
    metadata = {
      exportDate: new Date().toISOString(),
      accountId: config.primaryUserId,
      accountPhone: config.primaryPhone,
      chats: [exportInfo],
    };
  }
  metadata.exportDate = new Date().toISOString();
  await fsp.writeFile(metadataPath, JSON.stringify(metadata, null, 2));
  invalidateMetadataCache();

  if (job.status === "running") {
    job.status = "completed";
    job.finishedAt = new Date().toISOString();
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    logger.info("Exporter", `Job ${job.id} complete: ${job.current} msgs, ${mediaCount} media in ${elapsed}s`);
  }
}

// Legacy wrapper for bot handlers
export async function exportChat(
  chatId: number,
  chatName: string,
  onProgress?: (p: { total: number; current: number; chatName: string }) => void,
  sinceMessageId?: number
): Promise<ChatExportInfo> {
  const jobId = startExportJob(chatId, chatName, {
    incremental: !!sinceMessageId,
  });

  return new Promise((resolve, reject) => {
    const check = setInterval(() => {
      const job = getExportJob(jobId);
      if (!job) { clearInterval(check); reject(new Error("Job not found")); return; }
      if (onProgress) onProgress({ total: job.current, current: job.current, chatName });
      if (job.status === "completed") {
        clearInterval(check);
        resolve({
          chatId, chatName,
          messageCount: job.current,
          mediaCount: job.mediaDownloaded,
          exportedAt: job.finishedAt || new Date().toISOString(),
          lastMessageId: 0,
        });
      } else if (job.status === "error") {
        clearInterval(check);
        reject(new Error(job.error || "Export failed"));
      }
    }, 1000); // Check every 1s instead of 500ms
  });
}

export function getLastExportedMessageId(chatId: number): number | undefined {
  const metadata = loadMetadata();
  if (!metadata) return undefined;
  const chat = metadata.chats.find((c) => c.chatId === chatId);
  return chat?.lastMessageId;
}

export function cancelExportJob(jobId: string): boolean {
  const job = activeJobs.get(jobId);
  if (!job || job.status !== "running") return false;
  job.status = "error";
  job.error = "Cancelled";
  job.finishedAt = new Date().toISOString();
  return true;
}
