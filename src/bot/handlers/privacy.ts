import { Bot } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { getPrivacySettings, lockdownPrivacy, check2FAStatus } from "../../userbot/privacy";
import { createPrivacyMenu, createConfirmDialog } from "../keyboards";

export function registerPrivacyHandlers(bot: Bot): void {
  bot.callbackQuery("menu:privacy", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔒 Privacy Settings", { reply_markup: createPrivacyMenu() });
  });

  bot.callbackQuery("privacy:view", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Loading privacy settings...");

    try {
      const settings = await getPrivacySettings();
      let text = "🔒 **Current Privacy Settings**\n\n";
      text += `📱 Phone Number: ${settings.phoneNumber}\n`;
      text += `👁 Last Seen: ${settings.lastSeen}\n`;
      text += `🖼 Profile Photo: ${settings.profilePhoto}\n`;
      text += `↪️ Forwards: ${settings.forwards}\n`;
      text += `👥 Groups: ${settings.groups}\n`;
      text += `📞 Calls: ${settings.calls}\n`;

      await ctx.editMessageText(text, {
        parse_mode: "Markdown",
        reply_markup: createPrivacyMenu(),
      });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("privacy:lockdown", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      "⚠️ This will set all privacy settings to maximum restriction. Proceed?",
      { reply_markup: createConfirmDialog("lockdown", "privacy:lockdown:confirm") }
    );
  });

  bot.callbackQuery("privacy:lockdown:confirm", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Applying lockdown...");
    await ctx.editMessageText("🔄 Applying privacy lockdown...");

    try {
      await lockdownPrivacy();
      await ctx.editMessageText("✅ Privacy lockdown applied!\n\n" +
        "Phone: Nobody\n" +
        "Last Seen: Nobody\n" +
        "Profile Photo: Contacts\n" +
        "Forwards: Nobody\n" +
        "Groups: Contacts\n" +
        "Calls: Contacts"
      );
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // 2FA Manager
  bot.callbackQuery("menu:2fa", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Checking 2FA status...");

    try {
      const status = await check2FAStatus();
      let text = "🔑 **2FA Status**\n\n";
      text += `2FA Enabled: ${status.enabled ? "✅ Yes" : "❌ No"}\n`;
      text += `Recovery Email: ${status.hasRecoveryEmail ? "✅ Set" : "❌ Not set"}\n`;

      await ctx.editMessageText(text, { parse_mode: "Markdown" });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });
}
