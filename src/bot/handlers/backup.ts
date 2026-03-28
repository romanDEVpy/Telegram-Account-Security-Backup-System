import { Bot, Context } from "grammy";
import { isAuthorizedUser, config } from "../../shared/config";
import { fetchContacts, fetchDialogs } from "../../userbot/contacts";
import { exportChat, getLastExportedMessageId } from "../../userbot/exporter";
import { createPaginatedList, createConfirmDialog } from "../keyboards";
import { logger } from "../../shared/logger";

const PAGE_SIZE = 10;
const userPages = new Map<number, number>();

export function registerBackupHandlers(bot: Bot): void {
  // Show contact/dialog list for backup
  bot.callbackQuery("menu:backup", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("📦 Loading chats...");

    try {
      const dialogs = await fetchDialogs();
      const items = dialogs.map((d) => ({
        id: d.id,
        label: `${d.isUser ? "👤" : d.isGroup ? "👥" : "📡"} ${d.title}`,
      }));

      userPages.set(userId, 0);

      await ctx.editMessageText("Select a chat to backup:", {
        reply_markup: createPaginatedList({
          items,
          page: 0,
          pageSize: PAGE_SIZE,
          callbackPrefix: "backup",
        }),
      });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed to load chats: ${err.message}`);
    }
  });

  // Handle pagination for backup list
  bot.callbackQuery(/^backup:page:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const page = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery();

    try {
      const dialogs = await fetchDialogs();
      const items = dialogs.map((d) => ({
        id: d.id,
        label: `${d.isUser ? "👤" : d.isGroup ? "👥" : "📡"} ${d.title}`,
      }));

      await ctx.editMessageReplyMarkup({
        reply_markup: createPaginatedList({
          items,
          page,
          pageSize: PAGE_SIZE,
          callbackPrefix: "backup",
        }),
      });
    } catch (err: any) {
      logger.error("BackupHandler", "Pagination error", err.message);
    }
  });

  // Handle chat selection for backup
  bot.callbackQuery(/^backup:\d+$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[1]);
    await ctx.answerCallbackQuery();

    // Check for incremental backup
    const lastMsgId = getLastExportedMessageId(chatId);
    const mode = lastMsgId ? "incremental" : "full";

    await ctx.editMessageText(
      `📦 Start ${mode} backup for this chat?\n` +
      (lastMsgId ? `Last export ended at message #${lastMsgId}` : "This will be a full export."),
      { reply_markup: createConfirmDialog("backup", `backup:confirm:${chatId}`) }
    );
  });

  // Confirm and execute backup
  bot.callbackQuery(/^backup:confirm:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery("Starting backup...");

    const lastMsgId = getLastExportedMessageId(chatId);

    // Get chat name
    let chatName = "Chat";
    try {
      const dialogs = await fetchDialogs();
      const dialog = dialogs.find((d) => d.id === chatId);
      if (dialog) chatName = dialog.title;
    } catch {
      // use default
    }

    await ctx.editMessageText(`📦 Exporting "${chatName}"... Please wait.`);

    let lastUpdate = 0;
    try {
      const result = await exportChat(chatId, chatName, async (progress) => {
        // Throttle updates to avoid flood
        const now = Date.now();
        if (now - lastUpdate > 3000) {
          lastUpdate = now;
          try {
            await ctx.api.editMessageText(
              ctx.chat!.id,
              ctx.msgId!,
              `📦 Exporting "${chatName}"... ${progress.current} messages processed`
            );
          } catch {
            // ignore edit errors (message not modified, etc.)
          }
        }
      }, lastMsgId);

      await ctx.api.editMessageText(
        ctx.chat!.id,
        ctx.msgId!,
        `✅ Backup complete!\n\n` +
        `Chat: ${chatName}\n` +
        `Messages: ${result.messageCount}\n` +
        `Media files: ${result.mediaCount}\n` +
        `Exported at: ${result.exportedAt}`
      );
    } catch (err: any) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        ctx.msgId!,
        `❌ Backup failed: ${err.message}`
      );
    }
  });

  // Saved Messages backup
  bot.callbackQuery("menu:saved", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText(
      "💾 Backup Saved Messages?",
      { reply_markup: createConfirmDialog("backup", "saved:confirm") }
    );
  });

  bot.callbackQuery("saved:confirm", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Starting...");
    await ctx.editMessageText("💾 Exporting Saved Messages...");

    try {
      const result = await exportChat(config.primaryUserId, "Saved_Messages");
      await ctx.api.editMessageText(
        ctx.chat!.id,
        ctx.msgId!,
        `✅ Saved Messages backup complete!\n\nMessages: ${result.messageCount}\nMedia: ${result.mediaCount}`
      );
    } catch (err: any) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        ctx.msgId!,
        `❌ Failed: ${err.message}`
      );
    }
  });
}
