import { createBot } from "./bot";
import { createClient, connectClient, isClientConnected } from "./userbot/client";
import { checkSession, setAuthState } from "./userbot/auth";
import { setNewSessionCallback } from "./userbot/activity";
import { startOfflineLoop } from "./userbot/stealth";
import { startWebServer } from "./web/server";
import { config } from "./shared/config";
import { logger } from "./shared/logger";

async function main(): Promise<void> {
  logger.info("Main", "Starting Telegram Security & Backup System");

  // Create the control bot
  const bot = createBot();

  // Set up session alert callback to notify operator via bot
  setNewSessionCallback(async (info: string) => {
    try {
      await bot.api.sendMessage(
        config.operatorUserId,
        `🚨 **Session Alert**\n\n${info}`,
        { parse_mode: "Markdown" }
      );
    } catch (err: any) {
      logger.error("Main", "Failed to send session alert", err.message);
    }
  });

  // Try to restore existing session
  try {
    createClient();
    await connectClient();
    const hasSession = await checkSession();
    if (hasSession) {
      setAuthState("authenticated");
      logger.info("Main", "Existing session restored successfully");

      // Start stealth: always appear offline, never read messages
      startOfflineLoop();
    } else {
      logger.info("Main", "No existing session found. Waiting for authentication via bot.");
    }
  } catch (err: any) {
    logger.info("Main", "No existing session to restore. Use /start in the bot to authenticate.");
  }

  // Start web interface
  startWebServer();

  // Start the bot
  await bot.start({
    onStart: () => {
      logger.info("Main", "Control bot started and polling for updates");
      logger.info("Main", `Authorized users: PRIMARY=${config.primaryUserId}, OPERATOR=${config.operatorUserId}`);
    },
  });
}

main().catch((err) => {
  logger.error("Main", "Fatal error", err);
  process.exit(1);
});
