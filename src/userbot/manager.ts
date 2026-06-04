import { TelegramClient } from "telegram";
import { StoreSession } from "telegram/sessions";
import { logger } from "../shared/logger";
import { AuthState } from "../shared/types";

export interface AccountConfig {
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
  label?: string;       // Human-friendly label like "Main", "Work"
}

export interface AccountState {
  config: AccountConfig;
  client: TelegramClient | null;
  connected: boolean;
  authState: AuthState;
}

const accounts = new Map<string, AccountState>();
let activeAccountId: string | null = null;

export function getAccounts(): AccountState[] {
  return Array.from(accounts.values());
}

export function getAccountState(accountId: string): AccountState | undefined {
  return accounts.get(accountId);
}

export function getActiveAccountId(): string | null {
  return activeAccountId;
}

export function setActiveAccount(accountId: string): boolean {
  if (!accounts.has(accountId)) return false;
  activeAccountId = accountId;
  return true;
}

export function addAccount(cfg: AccountConfig): AccountState {
  if (accounts.has(cfg.id)) {
    throw new Error(`Account ${cfg.id} already exists`);
  }
  const state: AccountState = {
    config: cfg,
    client: null,
    connected: false,
    authState: "idle",
  };
  accounts.set(cfg.id, state);
  if (!activeAccountId) {
    activeAccountId = cfg.id;
  }
  logger.info("AccountManager", `Account added: ${cfg.label || cfg.phone} (${cfg.id})`);
  return state;
}

export function removeAccount(accountId: string): boolean {
  const state = accounts.get(accountId);
  if (!state) return false;
  if (state.client && state.connected) {
    state.client.disconnect().catch(() => {});
  }
  accounts.delete(accountId);
  if (activeAccountId === accountId) {
    activeAccountId = accounts.size > 0 ? accounts.keys().next().value! : null;
  }
  return true;
}

export function createAccountClient(accountId: string): TelegramClient {
  const state = accounts.get(accountId);
  if (!state) throw new Error(`Account ${accountId} not found`);

  const cfg = state.config;
  let sessionName = cfg.sessionName || `session_${accountId}`;
  if (sessionName === "session") {
    sessionName = `session_${accountId}`;
  }

  const session = new StoreSession(sessionName);

  const client = new TelegramClient(session, cfg.apiId, cfg.apiHash, {
    deviceModel: cfg.deviceModel || "iPhone 15 Pro",
    systemVersion: cfg.systemVersion || "iOS 17.4",
    appVersion: cfg.appVersion || "10.8.1",
    langCode: cfg.langCode || "en",
    systemLangCode: cfg.systemLangCode || "en-US",
    connectionRetries: 5,
    retryDelay: 1000,
    autoReconnect: true,
  });

  client.setParseMode("html");
  state.client = client;

  logger.info("AccountManager", `Client created for ${cfg.label || cfg.phone}`);
  return client;
}

export async function connectAccount(accountId: string): Promise<void> {
  const state = accounts.get(accountId);
  if (!state) throw new Error(`Account ${accountId} not found`);

  if (!state.client) {
    createAccountClient(accountId);
  }

  await state.client!.connect();
  state.connected = true;
  logger.info("AccountManager", `Connected: ${state.config.label || state.config.phone}`);
}

export async function disconnectAccount(accountId: string): Promise<void> {
  const state = accounts.get(accountId);
  if (!state || !state.client) return;

  if (state.connected) {
    await state.client.disconnect();
    state.connected = false;
    logger.info("AccountManager", `Disconnected: ${state.config.label || state.config.phone}`);
  }
}

export async function checkAccountSession(accountId: string): Promise<boolean> {
  const state = accounts.get(accountId);
  if (!state || !state.client) return false;

  try {
    if (!state.client.connected) {
      await state.client.connect();
      state.connected = true;
    }
    const me = await state.client.getMe();
    if (me) {
      state.authState = "authenticated";
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Get client for a specific account or the active account */
export function getAccountClient(accountId?: string): TelegramClient {
  const id = accountId || activeAccountId;
  if (!id) throw new Error("No active account set");
  const state = accounts.get(id);
  if (!state || !state.client) {
    throw new Error(`Client not initialized for account ${id}`);
  }
  return state.client;
}

export function isAccountConnected(accountId?: string): boolean {
  const id = accountId || activeAccountId;
  if (!id) return false;
  const state = accounts.get(id);
  return state?.connected ?? false;
}

export function getAccountAuthState(accountId?: string): AuthState {
  const id = accountId || activeAccountId;
  if (!id) return "idle";
  const state = accounts.get(id);
  return state?.authState ?? "idle";
}

export function setAccountAuthState(accountId: string, authState: AuthState): void {
  const state = accounts.get(accountId);
  if (state) state.authState = authState;
}

/** Disconnect all accounts */
export async function disconnectAll(): Promise<void> {
  for (const [id] of accounts) {
    await disconnectAccount(id).catch(() => {});
  }
}

/** Reconnect all authenticated accounts */
export async function reconnectAll(): Promise<void> {
  for (const [id, state] of accounts) {
    if (state.authState === "authenticated" && !state.connected) {
      try {
        await connectAccount(id);
      } catch (err: any) {
        logger.error("AccountManager", `Reconnect failed for ${id}: ${err.message}`);
      }
    }
  }
}
