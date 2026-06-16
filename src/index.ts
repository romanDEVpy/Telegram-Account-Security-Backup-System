import { createBot } from "./bot";
import { createClient, connectClient, isClientConnected, disconnectClient } from "./userbot/client";
import { checkSession, setAuthState } from "./userbot/auth";
import { setNewSessionCallback } from "./userbot/activity";
import { startOfflineLoop, stopOfflineLoop } from "./userbot/stealth";
import { startWebServer, stopWebServer } from "./web/server";
import { config, validateConfig } from "./shared/config";
import { logger } from "./shared/logger";
import {
  addAccount, connectAccount, checkAccountSession, setAccountAuthState,
  disconnectAll, reconnectAll, getAccounts,
} from "./userbot/manager";
import { initDeletedMessageSaver } from "./userbot/deleted-saver";

let bot: ReturnType<typeof createBot> | null = null;
let shuttingDown = false;

// ==================== Connection heartbeat ====================
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

function startHeartbeat(): void {
  heartbeatInterval = setInterval(async () => {
    // Check legacy client
    if (!isClientConnected()) {
      logger.warn("Heartbeat", "Client disconnected, attempting reconnect...");
      try {
        await connectClient();
        logger.info("Heartbeat", "Reconnected successfully");
      } catch (err: any) {
        logger.error("Heartbeat", "Reconnect failed", err.message);
      }
    }
    // Reconnect managed accounts
    await reconnectAll();
  }, 30000); // Check every 30 seconds
  heartbeatInterval.unref();
}

// ==================== Graceful shutdown ====================
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info("Main", `Received ${signal}, shutting down gracefully...`);

  // Stop heartbeat
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }

  // Stop offline loop
  stopOfflineLoop();

  // Stop bot
  if (bot) {
    try { await bot.stop(); } catch {}
  }

  // Stop web server
  try { await stopWebServer(); } catch {}

  // Disconnect all managed accounts
  try { await disconnectAll(); } catch {}

  // Disconnect legacy Telegram client
  try { await disconnectClient(); } catch {}

  // Flush logs
  logger.flush();

  logger.info("Main", "Shutdown complete");
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("uncaughtException", (err) => {
  logger.error("Main", "Uncaught exception", err.message);
  shutdown("uncaughtException");
});
process.on("unhandledRejection", (reason: any) => {
  logger.error("Main", "Unhandled rejection", reason?.message || reason);
});

// ==================== Main ====================
async function main(): Promise<void> {
  // Validate configuration at startup
  validateConfig();

  logger.info("Main", "Starting Telegram Security & Backup System");
  logger.info("Main", `Node ${process.version}, PID ${process.pid}`);
  logger.info("Main", `Configured accounts: ${config.accounts.length}`);

  // Create the control bot
  bot = createBot();

  // Set up session alert callback to notify operator via bot
  setNewSessionCallback(async (info: string) => {
    try {
      await bot!.api.sendMessage(
        config.operatorUserId,
        `🚨 **Session Alert**\n\n${info}`,
        { parse_mode: "Markdown" }
      );
    } catch (err: any) {
      logger.error("Main", "Failed to send session alert", err.message);
    }
  });

  // Register all accounts in the account manager
  for (const acc of config.accounts) {
    try {
      addAccount(acc);
      logger.info("Main", `Registered account: ${acc.label || acc.phone} (${acc.id})`);
    } catch (err: any) {
      logger.warn("Main", `Failed to register account ${acc.id}: ${err.message}`);
    }
  }

  // Try to restore existing session (legacy single-account for backward compat)
  try {
    createClient();
    await connectClient();
    const hasSession = await checkSession();
    if (hasSession) {
      setAuthState("authenticated");
      logger.info("Main", "Existing session restored successfully");

      // Start stealth: always appear offline, never read messages
      startOfflineLoop();

      // Start connection heartbeat
      startHeartbeat();

      // Restore deleted message saver if it was enabled
      await initDeletedMessageSaver();
    } else {
      logger.info("Main", "No existing session found. Waiting for authentication via bot.");
    }
  } catch (err: any) {
    logger.info("Main", "No existing session to restore. Use /start in the bot to authenticate.");
  }

  // Try to restore sessions for additional managed accounts
  for (const acc of getAccounts()) {
    if (acc.config.id === "primary") continue; // Already handled by legacy flow
    try {
      await connectAccount(acc.config.id);
      const hasSession = await checkAccountSession(acc.config.id);
      if (hasSession) {
        setAccountAuthState(acc.config.id, "authenticated");
        logger.info("Main", `Session restored for ${acc.config.label || acc.config.phone}`);
      }
    } catch (err: any) {
      logger.warn("Main", `Could not restore session for ${acc.config.id}: ${err.message}`);
    }
  }

  // Start web interface
  startWebServer();

  // Start the bot
  await bot.start({
    onStart: () => {
      logger.info("Main", "Control bot started and polling for updates");
      logger.info("Main", `Authorized users: ${config.accounts.map(a => a.userId).join(", ")}, OPERATOR=${config.operatorUserId}`);
    },
  });
}

main().catch((err) => {
  logger.error("Main", "Fatal error", err);
  process.exit(1);
});
