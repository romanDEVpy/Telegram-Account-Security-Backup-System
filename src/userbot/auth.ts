import { Api } from "telegram";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { getClient, createClient, connectClient } from "./client";
import { AuthState } from "../shared/types";

let authState: AuthState = "idle";
let phoneCodeHash: string = "";
let codeResolve: ((code: string) => void) | null = null;
let passwordResolve: ((password: string) => void) | null = null;

export function getAuthState(): AuthState {
  return authState;
}

export function setAuthState(state: AuthState): void {
  authState = state;
}

export async function startAuth(): Promise<void> {
  try {
    createClient();
    await connectClient();

    const client = getClient();

    authState = "awaiting_code";
    logger.info("Auth", "Starting authentication flow");

    await client.start({
      phoneNumber: async () => config.primaryPhone,
      phoneCode: async () => {
        logger.info("Auth", "Waiting for phone code input via bot");
        return new Promise<string>((resolve) => {
          codeResolve = resolve;
        });
      },
      password: async () => {
        if (config.twoFaPassword) {
          logger.info("Auth", "Using 2FA password from env");
          return config.twoFaPassword;
        }
        authState = "awaiting_2fa";
        logger.info("Auth", "Waiting for 2FA password input via bot");
        return new Promise<string>((resolve) => {
          passwordResolve = resolve;
        });
      },
      onError: (err: Error) => {
        logger.error("Auth", "Authentication error", err.message);
        authState = "error";
      },
    });

    authState = "authenticated";
    logger.info("Auth", "Successfully authenticated");
  } catch (err: any) {
    authState = "error";
    logger.error("Auth", "Auth flow failed", err.message);
    throw err;
  }
}

export function submitCode(code: string): boolean {
  if (codeResolve && authState === "awaiting_code") {
    codeResolve(code);
    codeResolve = null;
    return true;
  }
  return false;
}

export function submitPassword(password: string): boolean {
  if (passwordResolve && authState === "awaiting_2fa") {
    passwordResolve(password);
    passwordResolve = null;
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
