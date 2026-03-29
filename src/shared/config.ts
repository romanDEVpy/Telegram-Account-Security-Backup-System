import dotenv from "dotenv";
import path from "path";

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  primaryPhone: requireEnv("PRIMARY_PHONE"),
  primaryUserId: Number(requireEnv("PRIMARY_USER_ID")),
  operatorUserId: Number(requireEnv("OPERATOR_USER_ID")),
  botToken: requireEnv("BOT_TOKEN"),
  apiId: Number(requireEnv("API_ID")),
  apiHash: requireEnv("API_HASH"),
  sessionName: process.env.SESSION_NAME || "tg_userbot",
  twoFaPassword: process.env.TWO_FA_PASSWORD || "",
  deviceModel: process.env.DEVICE_MODEL || "iPhone 15 Pro",
  systemVersion: process.env.SYSTEM_VERSION || "iOS 17.4",
  appVersion: process.env.APP_VERSION || "10.8.1",
  langCode: process.env.LANG_CODE || "en",
  systemLangCode: process.env.SYSTEM_LANG_CODE || "en-US",
  exportBasePath: path.resolve(process.env.EXPORT_BASE_PATH || "./exports"),
  webPort: Number(process.env.WEB_PORT || 3000),
};

export function isAuthorizedUser(userId: number): boolean {
  return userId === config.primaryUserId || userId === config.operatorUserId;
}
