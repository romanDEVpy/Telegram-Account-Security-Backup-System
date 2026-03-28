import { Bot } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { fetchActiveSessions, terminateSession } from "../../userbot/sessions";
import { createSessionList, createConfirmDialog } from "../keyboards";
import { editMessageLong } from "../helpers/message";

export function registerSessionHandlers(bot: Bot): void {
  bot.callbackQuery("menu:sessions", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("📱 Loading sessions...");

    try {
      const sessions = await fetchActiveSessions();
      let text = "📱 **Active Sessions**\n\n";

      for (const s of sessions) {
        const lastActive = new Date(s.dateActive * 1000).toLocaleString();
        const current = s.current ? " (current)" : "";
        text += `**${s.deviceModel}**${current}\n`;
        text += `${s.appName} ${s.appVersion} | ${s.platform} ${s.systemVersion}\n`;
        text += `IP: ${s.ip} | ${s.country} ${s.region}\n`;
        text += `Last active: ${lastActive}\n\n`;
      }

      const terminatable = sessions
        .filter((s) => !s.current)
        .map((s) => ({
          hash: s.hash,
          label: `❌ ${s.deviceModel} (${s.appName})`,
        }));

      if (terminatable.length > 0) {
        await editMessageLong(ctx, text, {
          parse_mode: "Markdown",
          reply_markup: createSessionList(terminatable),
        });
      } else {
        await editMessageLong(ctx, text + "\nNo terminatable sessions (only current session).", {
          parse_mode: "Markdown",
        });
      }
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery(/^session:terminate:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const hash = ctx.callbackQuery.data.split(":")[2];
    await ctx.answerCallbackQuery();

    await ctx.editMessageText(
      "⚠️ Terminate this session?",
      { reply_markup: createConfirmDialog("terminate", `session:confirm:${hash}`) }
    );
  });

  bot.callbackQuery(/^session:confirm:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const hash = ctx.callbackQuery.data.split(":")[2];
    await ctx.answerCallbackQuery("Terminating...");

    const success = await terminateSession(hash);
    await ctx.editMessageText(
      success ? "✅ Session terminated." : "❌ Failed to terminate session."
    );
  });
}
