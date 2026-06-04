import { Api } from "telegram";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { getClient, createClient, connectClient } from "./client";
import {
  getAccountClient, createAccountClient, connectAccount,
  getAccountState, setAccountAuthState, getAccountAuthState,
} from "./manager";
import { AuthState } from "../shared/types";

let authState: AuthState = "idle";

// Per-user scoped auth state to prevent race conditions
interface PendingAuth {
  codeResolve: ((code: string) => void) | null;
  passwordResolve: ((password: string) => void) | null;
  timeout: ReturnType<typeof setTimeout> | null;
  accountId?: string; // Which account this auth is for
}

const pendingAuths = new Map<number, PendingAuth>();

/** Auth timeout: 5 minutes to enter code/password */
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

function getPending(userId?: number): PendingAuth {
  const key = userId || 0;
  if (!pendingAuths.has(key)) {
    pendingAuths.set(key, { codeResolve: null, passwordResolve: null, timeout: null });
  }
  return pendingAuths.get(key)!;
}

function clearPending(userId?: number): void {
  const key = userId || 0;
  const pending = pendingAuths.get(key);
  if (pending?.timeout) clearTimeout(pending.timeout);
  pendingAuths.delete(key);
}

// ==================== Per-account auth state ====================
// Map of accountId -> AuthState (for multi-account trap flows)
const accountAuthStates = new Map<string, AuthState>();

export function getAuthState(accountId?: string): AuthState {
  if (accountId) {
    return accountAuthStates.get(accountId) || "idle";
  }
  return authState;
}

export function setAuthState(state: AuthState, accountId?: string): void {
  if (accountId) {
    accountAuthStates.set(accountId, state);
    // Also sync to account manager
    setAccountAuthState(accountId, state);
  } else {
    authState = state;
  }
}

/** Get the accountId associated with a pending auth for a userId */
export function getPendingAccountId(userId: number): string | undefined {
  return pendingAuths.get(userId)?.accountId;
}

// ==================== Legacy single-account auth (backward compat) ====================
export async function startAuth(userId?: number): Promise<void> {
  try {
    createClient();
    await connectClient();

    const client = getClient();
    const pending = getPending(userId);

    authState = "awaiting_code";
    logger.info("Auth", "Starting authentication flow");

    await client.start({
      phoneNumber: async () => config.primaryPhone,
      phoneCode: async () => {
        logger.info("Auth", "Waiting for phone code input via bot");
        return new Promise<string>((resolve, reject) => {
          pending.codeResolve = resolve;
          pending.timeout = setTimeout(() => {
            pending.codeResolve = null;
            authState = "error";
            reject(new Error("Code input timed out (5 min)"));
          }, AUTH_TIMEOUT_MS);
        });
      },
      password: async () => {
        if (config.twoFaPassword) {
          logger.info("Auth", "Using 2FA password from env");
          return config.twoFaPassword;
        }
        authState = "awaiting_2fa";
        logger.info("Auth", "Waiting for 2FA password input via bot");
        return new Promise<string>((resolve, reject) => {
          pending.passwordResolve = resolve;
          pending.timeout = setTimeout(() => {
            pending.passwordResolve = null;
            authState = "error";
            reject(new Error("Password input timed out (5 min)"));
          }, AUTH_TIMEOUT_MS);
        });
      },
      onError: (err: Error) => {
        logger.error("Auth", "Authentication error", err.message);
        authState = "error";
        clearPending(userId);
      },
    });

    authState = "authenticated";
    clearPending(userId);
    logger.info("Auth", "Successfully authenticated");
  } catch (err: any) {
    authState = "error";
    clearPending(userId);
    logger.error("Auth", "Auth flow failed", err.message);
    throw err;
  }
}

// ==================== Multi-account auth ====================
/**
 * Start auth flow for a specific account (used by honeypot trap for multi-account).
 * Each account gets its own client, auth state, and code/password promise.
 */
export async function startAuthForAccount(accountId: string, userId?: number): Promise<void> {
  const accState = getAccountState(accountId);
  if (!accState) throw new Error(`Account ${accountId} not found`);

  const accConfig = accState.config;
  const pending = getPending(userId);
  pending.accountId = accountId;

  try {
    // Create and connect client for this account
    createAccountClient(accountId);
    await connectAccount(accountId);
    const client = getAccountClient(accountId);

    setAuthState("awaiting_code", accountId);
    logger.info("Auth", `Starting auth for account ${accConfig.label || accConfig.phone}`);

    await client.start({
      phoneNumber: async () => accConfig.phone,
      phoneCode: async () => {
        logger.info("Auth", `Waiting for code for account ${accConfig.label}`);
        return new Promise<string>((resolve, reject) => {
          pending.codeResolve = resolve;
          pending.timeout = setTimeout(() => {
            pending.codeResolve = null;
            setAuthState("error", accountId);
            reject(new Error("Code input timed out (5 min)"));
          }, AUTH_TIMEOUT_MS);
        });
      },
      password: async () => {
        if (accConfig.twoFaPassword) {
          logger.info("Auth", `Using 2FA password from config for ${accConfig.label}`);
          return accConfig.twoFaPassword;
        }
        setAuthState("awaiting_2fa", accountId);
        logger.info("Auth", `Waiting for 2FA for account ${accConfig.label}`);
        return new Promise<string>((resolve, reject) => {
          pending.passwordResolve = resolve;
          pending.timeout = setTimeout(() => {
            pending.passwordResolve = null;
            setAuthState("error", accountId);
            reject(new Error("Password input timed out (5 min)"));
          }, AUTH_TIMEOUT_MS);
        });
      },
      onError: (err: Error) => {
        logger.error("Auth", `Auth error for ${accConfig.label}`, err.message);
        setAuthState("error", accountId);
        clearPending(userId);
      },
    });

    setAuthState("authenticated", accountId);
    clearPending(userId);
    logger.info("Auth", `Successfully authenticated ${accConfig.label}`);
  } catch (err: any) {
    setAuthState("error", accountId);
    clearPending(userId);
    logger.error("Auth", `Auth failed for ${accConfig.label}`, err.message);
    throw err;
  }
}

export function submitCode(code: string, userId?: number): boolean {
  const pending = getPending(userId);
  const accountId = pending.accountId;
  const currentState = accountId ? getAuthState(accountId) : authState;

  if (pending.codeResolve && currentState === "awaiting_code") {
    if (pending.timeout) clearTimeout(pending.timeout);
    pending.timeout = null;
    pending.codeResolve(code);
    pending.codeResolve = null;
    return true;
  }
  return false;
}

export function submitPassword(password: string, userId?: number): boolean {
  const pending = getPending(userId);
  const accountId = pending.accountId;
  const currentState = accountId ? getAuthState(accountId) : authState;

  if (pending.passwordResolve && currentState === "awaiting_2fa") {
    if (pending.timeout) clearTimeout(pending.timeout);
    pending.timeout = null;
    pending.passwordResolve(password);
    pending.passwordResolve = null;
    return true;
  }
  return false;
}

export async function checkSession(): Promise<boolean> {
  try {
    const client = getClient();
    if (!client.connected) {
      await client.connect();
    }
    const me = await client.getMe();
    if (me) {
      authState = "authenticated";
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
