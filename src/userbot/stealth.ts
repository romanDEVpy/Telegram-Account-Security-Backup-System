import { Api } from "telegram";
import { getClient } from "./client";
import { logger } from "../shared/logger";

/**
 * Set account to appear offline. Call periodically.
 */
export async function setOffline(): Promise<void> {
  try {
    const client = getClient();
    await client.invoke(new Api.account.UpdateStatus({ offline: true }));
  } catch (err: any) {
    logger.warn("Stealth", "Failed to set offline", err.message);
  }
}

let offlineInterval: ReturnType<typeof setInterval> | null = null;

export function startOfflineLoop(): void {
  if (offlineInterval) return;
  setOffline();
  // Re-set offline every 5 minutes (reduced from 30s to avoid excessive API calls)
  offlineInterval = setInterval(setOffline, 5 * 60 * 1000);
  logger.info("Stealth", "Offline loop started");
}

export function stopOfflineLoop(): void {
  if (offlineInterval) {
    clearInterval(offlineInterval);
    offlineInterval = null;
  }
}

/**
 * Fetch messages without marking them as read.
 * GramJS iterMessages does NOT auto-mark as read, so it's safe.
 * We just never call client.markAsRead().
 */
export async function getMessagesUnread(
  chatId: number,
  limit: number = 50,
  offsetId: number = 0
): Promise<Api.Message[]> {
  const client = getClient();
  const messages: Api.Message[] = [];

  for await (const msg of client.iterMessages(chatId, {
    limit,
    offsetId: offsetId || undefined,
  })) {
    if (msg instanceof Api.Message) {
      messages.push(msg);
    }
  }

  return messages;
}

/**
 * Send a message without triggering typing indicator or read receipts.
 */
export async function sendMessageStealth(
  chatId: number,
  text: string,
  replyTo?: number
): Promise<Api.Message> {
  const client = getClient();
  const result = await client.sendMessage(chatId, {
    message: text,
    replyTo: replyTo,
    silent: true,
  });
  return result as Api.Message;
}

/**
 * Delete messages.
 */
export async function deleteMessages(
  chatId: number,
  messageIds: number[],
  revoke: boolean = true
): Promise<void> {
  const client = getClient();
  await client.deleteMessages(chatId, messageIds, { revoke });
}
