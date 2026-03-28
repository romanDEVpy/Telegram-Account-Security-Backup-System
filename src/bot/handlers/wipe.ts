import { Bot } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { executeWipe, loadWipeConfig } from "../../userbot/wipe";
import { createConfirmDialog } from "../keyboards";
import { sendMessageLong } from "../helpers/message";

export function registerWipeHandlers(bot: Bot): void {
  bot.callbackQuery("menu:wipe", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    const config = loadWipeConfig();
    let text = "🚨 **EMERGENCY WIPE** 🚨\n\n";
    text += "This will execute the following actions:\n";
    text += `- Delete ${config.chats_to_delete.length} chats\n`;
    text += `- Leave ${config.groups_to_leave.length} groups\n`;
    text += `- Clear Saved Messages: ${config.clear_saved_messages ? "Yes" : "No"}\n`;
    text += `- Remove profile photo: ${config.remove_profile_photo ? "Yes" : "No"}\n`;
    text += `- Clear bio: ${config.clear_bio ? "Yes" : "No"}\n`;
    text += "\n⚠️ This is IRREVERSIBLE!";

    await ctx.editMessageText(text, {
      parse_mode: "Markdown",
      reply_markup: createConfirmDialog("EXECUTE WIPE", "wipe:confirm"),
    });
  });

  bot.callbackQuery("wipe:confirm", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    await ctx.editMessageText(
      "🚨 **FINAL CONFIRMATION** 🚨\n\nAre you ABSOLUTELY SURE? This cannot be undone!",
      {
        parse_mode: "Markdown",
        reply_markup: createConfirmDialog("YES, WIPE EVERYTHING", "wipe:execute"),
      }
    );
  });

  bot.callbackQuery("wipe:execute", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Executing emergency wipe...");
    await ctx.editMessageText("🚨 Emergency wipe in progress...");

    try {
      const results = await executeWipe(async (step) => {
        try {
          await ctx.api.sendMessage(userId, `🔄 ${step}`);
        } catch {
          // ignore
        }
      });

      let report = "✅ **Emergency Wipe Complete**\n\n";
      for (const r of results) {
        report += `- ${r}\n`;
      }

      await sendMessageLong(ctx, userId, report, { parse_mode: "Markdown" });
    } catch (err: any) {
      await ctx.api.sendMessage(userId, `❌ Wipe failed: ${err.message}`);
    }
  });
}
