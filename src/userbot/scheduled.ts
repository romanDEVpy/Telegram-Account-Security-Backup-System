import { Api } from "telegram";
import bigInt from "big-integer";
import fs from "fs/promises";
import path from "path";
import { getClient } from "./client";
import { config } from "../shared/config";
import { logger } from "../shared/logger";

interface ScheduledMessage {
  chatId: number;
  chatTitle: string;
  messageId: number;
  text: string;
  scheduledDate: number;
  mediaType: string | null;
}

/** Process dialogs in batches to avoid flooding Telegram API */
const SCAN_CONCURRENCY = 3;

export async function fetchScheduledMessages(): Promise<ScheduledMessage[]> {
  const client = getClient();
  const scheduled: ScheduledMessage[] = [];

  try {
    const dialogs = await client.getDialogs({ limit: 200 });

    // Process in batches of SCAN_CONCURRENCY
    for (let i = 0; i < dialogs.length; i += SCAN_CONCURRENCY) {
      const batch = dialogs.slice(i, i + SCAN_CONCURRENCY);

      const results = await Promise.allSettled(
        batch.map(async (dialog) => {
          try {
            const result = await client.invoke(
              new Api.messages.GetScheduledHistory({
                peer: dialog.inputEntity,
                hash: bigInt(0),
              })
            );

            const msgs: ScheduledMessage[] = [];
            if (result instanceof Api.messages.Messages || result instanceof Api.messages.MessagesSlice) {
              for (const msg of result.messages) {
                if (msg instanceof Api.Message) {
                  let mediaType: string | null = null;
                  if (msg.media) {
                    if (msg.media instanceof Api.MessageMediaPhoto) mediaType = "photo";
                    else if (msg.media instanceof Api.MessageMediaDocument) mediaType = "document";
                    else mediaType = "other";
                  }

                  msgs.push({
                    chatId: Number(dialog.id),
                    chatTitle: dialog.title || "Unknown",
                    messageId: msg.id,
                    text: msg.message || "",
                    scheduledDate: msg.date,
                    mediaType,
                  });
                }
              }
            }
            return msgs;
          } catch {
            return []; // Some chats may not support scheduled messages
          }
        })
      );

      for (const r of results) {
        if (r.status === "fulfilled") {
          scheduled.push(...r.value);
        }
      }

      // Small delay between batches to avoid rate limits
      if (i + SCAN_CONCURRENCY < dialogs.length) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    logger.info("Scheduled", `Fetched ${scheduled.length} scheduled messages from ${dialogs.length} dialogs`);
  } catch (err: any) {
    logger.error("Scheduled", "Failed to fetch scheduled messages", err.message);
  }

  return scheduled;
}

export async function exportScheduledMessages(): Promise<string> {
  const messages = await fetchScheduledMessages();
  const exportPath = path.join(config.exportBasePath, "scheduled_messages.json");
  await fs.mkdir(config.exportBasePath, { recursive: true });
  await fs.writeFile(exportPath, JSON.stringify(messages, null, 2));
  return exportPath;
}
