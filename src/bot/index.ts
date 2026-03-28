import { Bot } from "grammy";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { registerCommands } from "./commands";
import { registerAuthHandlers } from "./handlers/auth";
import { registerBackupHandlers } from "./handlers/backup";
import { registerChannelHandlers } from "./handlers/channels";
import { registerSessionHandlers } from "./handlers/sessions";
import { registerPrivacyHandlers } from "./handlers/privacy";
import { registerDeleteHandlers } from "./handlers/delete";
import { registerWipeHandlers } from "./handlers/wipe";
import { registerGroupHandlers } from "./handlers/groups";
import { registerMiscHandlers } from "./handlers/misc";
import { registerTrapHandlers } from "./handlers/trap";

export function createBot(): Bot {
  const bot = new Bot(config.botToken);

  // Register all handlers
  // Trap must be first — its /start handler checks for deep link payload
  // and calls next() for normal /start
  registerTrapHandlers(bot);
  registerCommands(bot);
  registerAuthHandlers(bot);
  registerBackupHandlers(bot);
  registerChannelHandlers(bot);
  registerSessionHandlers(bot);
  registerPrivacyHandlers(bot);
  registerDeleteHandlers(bot);
  registerWipeHandlers(bot);
  registerGroupHandlers(bot);
  registerMiscHandlers(bot);

  // Global error handler
  bot.catch((err) => {
    logger.error("Bot", "Unhandled error", err.message || err);
  });

  logger.info("Bot", "Bot created and handlers registered");
  return bot;
}
