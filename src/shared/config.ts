import dotenv from "dotenv";
import path from "path";
import crypto from "crypto";
import fs from "fs";

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function requireNumber(name: string): number {
  const raw = requireEnv(name);
  const num = Number(raw);
  if (isNaN(num)) {
    throw new Error(`Environment variable ${name} must be a number, got: "${raw}"`);
  }
  return num;
}

// ==================== Account parsing ====================
export interface AccountEntry {
  id: string;
  phone: string;
  userId: number;
  apiId: number;
  apiHash: string;
  sessionName?: string;
  deviceModel?: string;
  systemVersion?: string;
  appVersion?: string;
  langCode?: string;
  systemLangCode?: string;
  twoFaPassword?: string;
  label?: string;
}

/**
 * All accounts share the global API_ID / API_HASH from .env.
 * Per-account ACCOUNTS JSON only needs: phone, userId, label.
 * apiId/apiHash/device settings are optional overrides — if omitted, global values are used.
 */
function parseAccounts(): AccountEntry[] {
  const globalApiId = requireNumber("API_ID");
  const globalApiHash = requireEnv("API_HASH");
  const globalSession = process.env.SESSION_NAME || "tg_userbot";
  const globalDevice = process.env.DEVICE_MODEL || "iPhone 15 Pro";
  const globalSystem = process.env.SYSTEM_VERSION || "iOS 17.4";
  const globalApp = process.env.APP_VERSION || "10.8.1";
  const globalLang = process.env.LANG_CODE || "en";
  const globalSysLang = process.env.SYSTEM_LANG_CODE || "en-US";

  // Try ACCOUNTS env var (JSON array) first
  const accountsJson = process.env.ACCOUNTS;
  if (accountsJson) {
    try {
      const parsed = JSON.parse(accountsJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((a: any, i: number) => ({
          id: a.id || `account_${i}`,
          phone: a.phone,
          userId: Number(a.userId),
          // Inherit global API credentials — per-account override is optional
          apiId: Number(a.apiId) || globalApiId,
          apiHash: a.apiHash || globalApiHash,
          sessionName: a.sessionName || `session_${a.id || `account_${i}`}`,
          deviceModel: a.deviceModel || globalDevice,
          systemVersion: a.systemVersion || globalSystem,
          appVersion: a.appVersion || globalApp,
          langCode: a.langCode || globalLang,
          systemLangCode: a.systemLangCode || globalSysLang,
          twoFaPassword: a.twoFaPassword || "",
          label: a.label || `Account ${i + 1}`,
        }));
      }
    } catch {
      // Fall through to legacy single-account
    }
  }

  // Legacy single-account mode
  return [{
    id: "primary",
    phone: requireEnv("PRIMARY_PHONE"),
    userId: requireNumber("PRIMARY_USER_ID"),
    apiId: globalApiId,
    apiHash: globalApiHash,
    sessionName: globalSession,
    deviceModel: globalDevice,
    systemVersion: globalSystem,
    appVersion: globalApp,
    langCode: globalLang,
    systemLangCode: globalSysLang,
    twoFaPassword: process.env.TWO_FA_PASSWORD || "",
    label: "Primary",
  }];
}

const accounts = parseAccounts();

export const config = {
  // Legacy single-account fields (backward-compatible)
  primaryPhone: accounts[0].phone,
  primaryUserId: accounts[0].userId,
  operatorUserId: requireNumber("OPERATOR_USER_ID"),
  botToken: requireEnv("BOT_TOKEN"),
  apiId: accounts[0].apiId,
  apiHash: accounts[0].apiHash,
  sessionName: accounts[0].sessionName || "tg_userbot",
  twoFaPassword: accounts[0].twoFaPassword || "",
  deviceModel: accounts[0].deviceModel || "iPhone 15 Pro",
  systemVersion: accounts[0].systemVersion || "iOS 17.4",
  appVersion: accounts[0].appVersion || "10.8.1",
  langCode: accounts[0].langCode || "en",
  systemLangCode: accounts[0].systemLangCode || "en-US",
  exportBasePath: path.resolve(process.env.EXPORT_BASE_PATH || "./exports"),
  webPort: Number(process.env.WEB_PORT || 3000),
  /** API auth token derived from BOT_TOKEN hash (used for web API authentication) */
  apiToken: crypto.createHash("sha256").update(requireEnv("BOT_TOKEN") + ":api-secret").digest("hex").substring(0, 32),

  // AI
  openrouterApiKey: process.env.OPENROUTER_API_KEY || "",
  openrouterModel: process.env.OPENROUTER_MODEL || "google/gemini-2.0-flash-001",

  // Multi-account
  accounts,
};

export function isAuthorizedUser(userId: number): boolean {
  // Check operator
  if (userId === config.operatorUserId) return true;
  // Check all account userIds
  for (const acc of config.accounts) {
    if (userId === acc.userId) return true;
  }
  return false;
}

export function isOperator(userId: number): boolean {
  return userId === config.operatorUserId;
}

export function isProtectedAccount(userId: number): boolean {
  for (const acc of config.accounts) {
    if (userId === acc.userId) return true;
  }
  return false;
}

/** Validate config at startup */
export function validateConfig(): void {
  if (config.accounts.length === 0) {
    throw new Error("At least one account must be configured");
  }
  for (const acc of config.accounts) {
    if (acc.userId === config.operatorUserId) {
      throw new Error(`Account ${acc.id} userId cannot be the same as OPERATOR_USER_ID`);
    }
    if (acc.apiId <= 0) {
      throw new Error(`Account ${acc.id}: API_ID must be a positive number`);
    }
    if (!acc.apiHash || acc.apiHash.length < 10) {
      throw new Error(`Account ${acc.id}: API_HASH appears invalid (too short)`);
    }
  }
  if (config.webPort < 1 || config.webPort > 65535) {
    throw new Error(`WEB_PORT must be between 1 and 65535, got: ${config.webPort}`);
  }
}

// ==================== .env read/write ====================
const ENV_PATH = path.resolve(process.cwd(), ".env");

/** Settings schema for the web UI */
export interface SettingField {
  key: string;
  label: string;
  category: string;
  type: "text" | "number" | "password" | "json" | "toggle";
  description: string;
  required?: boolean;
  sensitive?: boolean;
}

export const SETTINGS_SCHEMA: SettingField[] = [
  // Bot
  { key: "BOT_TOKEN", label: "Bot Token", category: "bot", type: "password", description: "Telegram Bot API token from @BotFather", required: true, sensitive: true },
  { key: "OPERATOR_USER_ID", label: "Operator User ID", category: "bot", type: "number", description: "Telegram user ID of the operator/backup account", required: true },

  // Primary Account (legacy)
  { key: "PRIMARY_PHONE", label: "Primary Phone", category: "account", type: "text", description: "Phone number of the primary account (e.g. +79001234567)", required: true },
  { key: "PRIMARY_USER_ID", label: "Primary User ID", category: "account", type: "number", description: "Telegram user ID of the primary account", required: true },
  { key: "API_ID", label: "API ID", category: "account", type: "number", description: "API ID from my.telegram.org", required: true },
  { key: "API_HASH", label: "API Hash", category: "account", type: "password", description: "API Hash from my.telegram.org", required: true, sensitive: true },
  { key: "TWO_FA_PASSWORD", label: "2FA Password", category: "account", type: "password", description: "Cloud password for 2FA (optional, can enter via bot)", sensitive: true },

  // Multi-account
  { key: "ACCOUNTS", label: "Accounts (JSON)", category: "multi_account", type: "json", description: "JSON array of accounts. Only phone, userId, label required — apiId/apiHash inherited from global. Example: [{\"id\":\"work\",\"phone\":\"+7...\",\"userId\":123,\"label\":\"Work\"}]" },

  // Stealth
  { key: "SESSION_NAME", label: "Session Name", category: "stealth", type: "text", description: "How the session appears in Telegram's Active Sessions" },
  { key: "DEVICE_MODEL", label: "Device Model", category: "stealth", type: "text", description: "Fake device model (e.g. iPhone 15 Pro, Samsung Galaxy S24)" },
  { key: "SYSTEM_VERSION", label: "System Version", category: "stealth", type: "text", description: "Fake OS version (e.g. iOS 17.4, Android 14)" },
  { key: "APP_VERSION", label: "App Version", category: "stealth", type: "text", description: "Fake app version (e.g. 10.8.1)" },
  { key: "LANG_CODE", label: "Language Code", category: "stealth", type: "text", description: "Language code (e.g. en, ru)" },
  { key: "SYSTEM_LANG_CODE", label: "System Language", category: "stealth", type: "text", description: "System language code (e.g. en-US, ru-RU)" },

  // Storage
  { key: "EXPORT_BASE_PATH", label: "Export Path", category: "storage", type: "text", description: "Base directory for chat exports" },
  { key: "WEB_PORT", label: "Web Port", category: "storage", type: "number", description: "Port for the web interface (default: 3000)" },

  // AI
  { key: "OPENROUTER_API_KEY", label: "OpenRouter API Key", category: "ai", type: "password", description: "API key from openrouter.ai for AI chat analysis", sensitive: true },
  { key: "OPENROUTER_MODEL", label: "AI Model", category: "ai", type: "text", description: "Model for analysis (default: google/gemini-2.0-flash-001)" },
];

/** Read current .env file as key-value map */
export function readEnvFile(): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(ENV_PATH)) return result;

  const content = fs.readFileSync(ENV_PATH, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.substring(0, eqIdx).trim();
    let value = trimmed.substring(eqIdx + 1).trim();
    // Remove surrounding quotes if present
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/** Write settings to .env file, preserving comments and order */
export function writeEnvFile(updates: Record<string, string>): void {
  let content = "";
  if (fs.existsSync(ENV_PATH)) {
    content = fs.readFileSync(ENV_PATH, "utf-8");
  }

  const lines = content.split("\n");
  const updatedKeys = new Set<string>();

  const newLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) return line;
    const key = trimmed.substring(0, eqIdx).trim();
    if (key in updates) {
      updatedKeys.add(key);
      const val = updates[key];
      // Quote values with spaces
      const needsQuotes = val.includes(" ") || val.includes("#") || val.startsWith('"');
      return `${key}=${needsQuotes ? `"${val}"` : val}`;
    }
    return line;
  });

  // Append any keys that weren't in the file yet
  for (const [key, val] of Object.entries(updates)) {
    if (!updatedKeys.has(key)) {
      const needsQuotes = val.includes(" ") || val.includes("#") || val.startsWith('"');
      newLines.push(`${key}=${needsQuotes ? `"${val}"` : val}`);
    }
  }

  fs.writeFileSync(ENV_PATH, newLines.join("\n"), "utf-8");
}

/** Get settings with schema + current values for web UI */
export function getSettingsForUI(): Array<SettingField & { value: string }> {
  const env = readEnvFile();
  return SETTINGS_SCHEMA.map((field) => ({
    ...field,
    value: field.sensitive ? (env[field.key] ? "••••••••" : "") : (env[field.key] || ""),
  }));
}

/** Stealth presets */
export const STEALTH_PRESETS: Record<string, { deviceModel: string; systemVersion: string; appVersion: string; sessionName: string }> = {
  iphone: { deviceModel: "iPhone 15 Pro", systemVersion: "iOS 17.4", appVersion: "10.8.1", sessionName: "iPhone" },
  android: { deviceModel: "Samsung Galaxy S24", systemVersion: "Android 14", appVersion: "10.8.1", sessionName: "Android" },
  desktop_win: { deviceModel: "Desktop", systemVersion: "Windows 11", appVersion: "4.14.12", sessionName: "Telegram Desktop" },
  desktop_mac: { deviceModel: "macOS", systemVersion: "macOS 14.3", appVersion: "10.3.1", sessionName: "Telegram macOS" },
  web: { deviceModel: "Web", systemVersion: "Z (Chrome)", appVersion: "2.0.0", sessionName: "Telegram Web" },
  bot: { deviceModel: "Telegram Bot", systemVersion: "py 3.12", appVersion: "10.8.1", sessionName: "Telegram Bot" },
  linux: { deviceModel: "Desktop", systemVersion: "Ubuntu 22.04", appVersion: "4.14.12", sessionName: "Telegram Desktop" },
};
