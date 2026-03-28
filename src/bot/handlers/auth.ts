import { Bot, Context } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { startAuth, submitCode, submitPassword, getAuthState } from "../../userbot/auth";
import { createNumericKeypad, createMainMenu } from "../keyboards";
import { logger } from "../../shared/logger";

const userInputBuffers = new Map<number, string>();

export function registerAuthHandlers(bot: Bot): void {
  // Start authentication
  bot.callbackQuery("auth:start", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) {
      await ctx.answerCallbackQuery("Unauthorized");
      return;
    }

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Sending login code to the primary account...");

    // Start auth in background
    startAuth().then(async () => {
      try {
        await ctx.api.sendMessage(
          userId,
          "✅ Authentication successful! You can now use the system.",
          { reply_markup: createMainMenu() }
        );
      } catch (err: any) {
        logger.error("AuthHandler", "Failed to send success message", err.message);
      }
    }).catch(async (err) => {
      try {
        await ctx.api.sendMessage(userId, `❌ Authentication failed: ${err.message}`);
      } catch {
        // ignore
      }
    });

    // Wait a moment for the code request to be sent
    await new Promise((r) => setTimeout(r, 2000));

    const state = getAuthState();
    if (state === "awaiting_code") {
      userInputBuffers.set(userId, "");
      await ctx.api.sendMessage(userId, "📱 Enter the login code using the keypad below:", {
        reply_markup: createNumericKeypad("code", ""),
      });
    }
  });

  // Handle numeric keypad input for code
  bot.callbackQuery(/^code:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) {
      await ctx.answerCallbackQuery("Unauthorized");
      return;
    }

    const action = ctx.callbackQuery.data.replace("code:", "");
    let current = userInputBuffers.get(userId) || "";

    if (action === "noop") {
      await ctx.answerCallbackQuery();
      return;
    }

    if (action === "backspace") {
      current = current.slice(0, -1);
      userInputBuffers.set(userId, current);
      await ctx.answerCallbackQuery();
      await ctx.editMessageReplyMarkup({ reply_markup: createNumericKeypad("code", current) });
      return;
    }

    if (action === "confirm") {
      if (current.length < 4) {
        await ctx.answerCallbackQuery("Code too short!");
        return;
      }

      await ctx.answerCallbackQuery("Submitting code...");
      const submitted = submitCode(current);
      userInputBuffers.delete(userId);

      if (submitted) {
        await ctx.editMessageText("🔄 Verifying code...");

        // Wait for state change
        await new Promise((r) => setTimeout(r, 3000));

        const state = getAuthState();
        if (state === "awaiting_2fa") {
          userInputBuffers.set(userId, "");
          await ctx.api.sendMessage(userId, "🔑 2FA password required. Enter it using the keypad:", {
            reply_markup: createNumericKeypad("2fa", ""),
          });
        }
        // If authenticated, the startAuth promise handler will send success message
      } else {
        await ctx.editMessageText("❌ Failed to submit code. Try /start again.");
      }
      return;
    }

    // Digit input
    if (/^\d$/.test(action) && current.length < 10) {
      current += action;
      userInputBuffers.set(userId, current);
      await ctx.answerCallbackQuery();
      await ctx.editMessageReplyMarkup({ reply_markup: createNumericKeypad("code", current) });
    }
  });

  // Handle 2FA password input
  bot.callbackQuery(/^2fa:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) {
      await ctx.answerCallbackQuery("Unauthorized");
      return;
    }

    const action = ctx.callbackQuery.data.replace("2fa:", "");
    let current = userInputBuffers.get(userId) || "";

    if (action === "noop") {
      await ctx.answerCallbackQuery();
      return;
    }

    if (action === "backspace") {
      current = current.slice(0, -1);
      userInputBuffers.set(userId, current);
      await ctx.answerCallbackQuery();
      const display = "*".repeat(current.length);
      await ctx.editMessageReplyMarkup({ reply_markup: createNumericKeypad("2fa", display) });
      return;
    }

    if (action === "confirm") {
      await ctx.answerCallbackQuery("Submitting password...");
      const submitted = submitPassword(current);
      userInputBuffers.delete(userId);

      if (submitted) {
        await ctx.editMessageText("🔄 Verifying 2FA password...");
      } else {
        await ctx.editMessageText("❌ Failed to submit 2FA password. Try /start again.");
      }
      return;
    }

    // Digit/char input
    if (current.length < 50) {
      current += action;
      userInputBuffers.set(userId, current);
      await ctx.answerCallbackQuery();
      const display = "*".repeat(current.length);
      await ctx.editMessageReplyMarkup({ reply_markup: createNumericKeypad("2fa", display) });
    }
  });
}
