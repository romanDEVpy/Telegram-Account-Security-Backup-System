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
  let sessionName = config.sessionName;
  if (sessionName === "session") {
    logger.warn("UserBot", "SESSION_NAME='session' is reserved by GramJS, using 'tg_userbot' instead");
    sessionName = "tg_userbot";
  }

  const session = new StoreSession(sessionName);

  client = new TelegramClient(session, config.apiId, config.apiHash, {
    deviceModel: config.deviceModel,
    systemVersion: config.systemVersion,
    appVersion: config.appVersion,
    langCode: config.langCode,
    systemLangCode: config.systemLangCode,
    connectionRetries: 5,
    retryDelay: 1000,
    autoReconnect: true as boolean,
  });

  client.setParseMode("html");

  logger.info("UserBot", "Client created with stealth parameters", {
    sessionName: config.sessionName,
    deviceModel: config.deviceModel,
    systemVersion: config.systemVersion,
    appVersion: config.appVersion,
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
