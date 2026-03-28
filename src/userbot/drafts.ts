import { Api } from "telegram";
import fs from "fs";
import path from "path";
import { getClient } from "./client";
import { config } from "../shared/config";
import { logger } from "../shared/logger";

interface DraftInfo {
  chatId: number;
  chatTitle: string;
  text: string;
  date: number;
  replyToMsgId: number | null;
}

export async function fetchDrafts(): Promise<DraftInfo[]> {
  const client = getClient();
  const drafts: DraftInfo[] = [];

  try {
    const result = await client.invoke(new Api.messages.GetAllDrafts());

    if (result && "updates" in result) {
      for (const update of (result as Api.Updates).updates) {
        if (update instanceof Api.UpdateDraftMessage) {
          const draft = update.draft;
          if (draft instanceof Api.DraftMessage) {
            let chatTitle = "Unknown";
            const peer = update.peer;
            let chatId = 0;

            if (peer instanceof Api.PeerUser) {
              chatId = Number(peer.userId);
            } else if (peer instanceof Api.PeerChat) {
              chatId = Number(peer.chatId);
            } else if (peer instanceof Api.PeerChannel) {
              chatId = Number(peer.channelId);
            }

            try {
              if (chatId) {
                const entity = await client.getEntity(chatId);
                if ("title" in entity) {
                  chatTitle = (entity as any).title;
                } else if ("firstName" in entity) {
                  chatTitle = [(entity as any).firstName, (entity as any).lastName].filter(Boolean).join(" ");
                }
              }
            } catch {
              // Could not resolve entity
            }

            drafts.push({
              chatId,
              chatTitle,
              text: draft.message || "",
              date: draft.date,
              replyToMsgId: draft.replyTo instanceof Api.InputReplyToMessage ? Number(draft.replyTo.replyToMsgId) : null,
            });
          }
        }
      }
    }

    logger.info("Drafts", `Fetched ${drafts.length} drafts`);
  } catch (err: any) {
    logger.warn("Drafts", "Failed to fetch drafts", err.message);
  }

  return drafts;
}

export async function exportDrafts(): Promise<string> {
  const drafts = await fetchDrafts();
  const exportPath = path.join(config.exportBasePath, "drafts.json");
  fs.mkdirSync(config.exportBasePath, { recursive: true });
  fs.writeFileSync(exportPath, JSON.stringify(drafts, null, 2));
  return exportPath;
}
