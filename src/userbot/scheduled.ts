import { Api } from "telegram";
import bigInt from "big-integer";
import fs from "fs";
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

export async function fetchScheduledMessages(): Promise<ScheduledMessage[]> {
  const client = getClient();
  const scheduled: ScheduledMessage[] = [];

  try {
    const dialogs = await client.getDialogs({ limit: 200 });

    for (const dialog of dialogs) {
      try {
        const result = await client.invoke(
          new Api.messages.GetScheduledHistory({
            peer: dialog.inputEntity,
            hash: bigInt(0),
          })
        );

        if (result instanceof Api.messages.Messages || result instanceof Api.messages.MessagesSlice) {
          for (const msg of result.messages) {
            if (msg instanceof Api.Message) {
              let mediaType: string | null = null;
              if (msg.media) {
                if (msg.media instanceof Api.MessageMediaPhoto) mediaType = "photo";
                else if (msg.media instanceof Api.MessageMediaDocument) mediaType = "document";
                else mediaType = "other";
              }

              scheduled.push({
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
      } catch {
        // Some chats may not support scheduled messages
      }
    }

    logger.info("Scheduled", `Fetched ${scheduled.length} scheduled messages`);
  } catch (err: any) {
    logger.error("Scheduled", "Failed to fetch scheduled messages", err.message);
  }

  return scheduled;
}

export async function exportScheduledMessages(): Promise<string> {
  const messages = await fetchScheduledMessages();
  const exportPath = path.join(config.exportBasePath, "scheduled_messages.json");
  fs.mkdirSync(config.exportBasePath, { recursive: true });
  fs.writeFileSync(exportPath, JSON.stringify(messages, null, 2));
  return exportPath;
}
