import { Bot, Context } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { createMainMenu } from "../keyboards";
import { getAuthState } from "../../userbot/auth";
import { isClientConnected } from "../../userbot/client";

export function registerCommands(bot: Bot): void {
  bot.command("start", async (ctx: Context) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) {
      await ctx.reply("⛔ Unauthorized. Access denied.");
      return;
    }

    const authState = getAuthState();
    if (authState === "authenticated" && isClientConnected()) {
      await ctx.reply(
        "✅ **Telegram Security & Backup System**\n\nUserbot is connected. Choose an action:",
        { reply_markup: createMainMenu(), parse_mode: "Markdown" }
      );
    } else {
      await ctx.reply(
        "🔐 **Telegram Security & Backup System**\n\n" +
        "Welcome! The userbot needs to be authenticated first.\n" +
        "Press the button below to start the login process.",
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "🔑 Start Authentication", callback_data: "auth:start" }],
              [{ text: "🪤 Honeypot Trap", callback_data: "menu:trap" }],
            ],
          },
          parse_mode: "Markdown",
        }
      );
    }
  });

  bot.command("status", async (ctx: Context) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const authState = getAuthState();
    const connected = isClientConnected();

    let statusText = "📋 **System Status**\n\n";
    statusText += `Session: ${authState === "authenticated" ? "✅ Active" : "❌ " + authState}\n`;
    statusText += `Connected: ${connected ? "✅ Yes" : "❌ No"}\n`;

    await ctx.reply(statusText, { parse_mode: "Markdown" });
  });

  bot.command("menu", async (ctx: Context) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    if (getAuthState() !== "authenticated") {
      await ctx.reply("⚠️ Userbot not authenticated. Use /start to begin.");
      return;
    }

    await ctx.reply("Choose an action:", { reply_markup: createMainMenu() });
  });
}
