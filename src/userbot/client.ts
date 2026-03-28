import { TelegramClient } from "telegram";
import { StoreSession } from "telegram/sessions";
import { config } from "../shared/config";
import { logger } from "../shared/logger";

let client: TelegramClient | null = null;

export function getClient(): TelegramClient {
  if (!client) {
    throw new Error("Userbot client not initialized. Call createClient() first.");
  }
  return client;
}

export function isClientConnected(): boolean {
  return client !== null && (client.connected ?? false);
}

export function createClient(): TelegramClient {
  const session = new StoreSession("session");

  client = new TelegramClient(session, config.apiId, config.apiHash, {
    // Stealth: disguise as a real device
    deviceModel: "iPhone 15 Pro",
    systemVersion: "iOS 17.4",
    appVersion: "10.8.1",
    langCode: "en",
    systemLangCode: "en-US",
    connectionRetries: 5,
    retryDelay: 1000,
    autoReconnect: true as boolean,
  });

  client.setParseMode("html");

  logger.info("UserBot", "Client created with stealth parameters", {
    deviceModel: "iPhone 15 Pro",
    systemVersion: "iOS 17.4",
    appVersion: "10.8.1",
  });

  return client;
}

export async function connectClient(): Promise<void> {
  if (!client) {
    createClient();
  }
  await client!.connect();
  logger.info("UserBot", "Client connected to Telegram");
}

export async function disconnectClient(): Promise<void> {
  if (client && client.connected) {
    await client.disconnect();
    logger.info("UserBot", "Client disconnected");
  }
}
