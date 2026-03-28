import { Bot } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { fetchDialogs } from "../../userbot/contacts";
import { deleteMessagesInChat, deleteChat } from "../../userbot/wipe";
import { createPaginatedList, createDeleteOptions, createConfirmDialog } from "../keyboards";

export function registerDeleteHandlers(bot: Bot): void {
  // Delete messages menu
  bot.callbackQuery("menu:delete_msgs", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Loading chats...");

    try {
      const dialogs = await fetchDialogs();
      const items = dialogs.map((d) => ({
        id: d.id,
        label: `${d.isUser ? "👤" : d.isGroup ? "👥" : "📡"} ${d.title}`,
      }));

      await ctx.editMessageText("Select a chat to delete messages from:", {
        reply_markup: createPaginatedList({ items, page: 0, pageSize: 10, callbackPrefix: "delmsgchat" }),
      });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery(/^delmsgchat:page:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const page = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery();

    const dialogs = await fetchDialogs();
    const items = dialogs.map((d) => ({
      id: d.id,
      label: `${d.isUser ? "👤" : d.isGroup ? "👥" : "📡"} ${d.title}`,
    }));

    await ctx.editMessageReplyMarkup({
      reply_markup: createPaginatedList({ items, page, pageSize: 10, callbackPrefix: "delmsgchat" }),
    });
  });

  bot.callbackQuery(/^delmsgchat:\d+$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[1]);
    await ctx.answerCallbackQuery();

    await ctx.editMessageText("Choose deletion option:", {
      reply_markup: createDeleteOptions(chatId),
    });
  });

  // Delete only my messages
  bot.callbackQuery(/^delmsg:mine:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery();

    await ctx.editMessageText(
      "⚠️ Delete ALL your messages in this chat (for both sides where possible)?",
      { reply_markup: createConfirmDialog("delete", `delmsg:mine:confirm:${chatId}`) }
    );
  });

  bot.callbackQuery(/^delmsg:mine:confirm:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[3]);
    await ctx.answerCallbackQuery("Deleting...");
    await ctx.editMessageText("🗑 Deleting your messages...");

    try {
      const count = await deleteMessagesInChat(chatId, { onlyMine: true });
      await ctx.editMessageText(`✅ Deleted ${count} of your messages.`);
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // Delete all messages
  bot.callbackQuery(/^delmsg:all:(\d+)$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery();

    await ctx.editMessageText(
      "⚠️ Delete ALL messages from both sides? This is irreversible!",
      { reply_markup: createConfirmDialog("delete all", `delmsg:all:confirm:${chatId}`) }
    );
  });

  bot.callbackQuery(/^delmsg:all:confirm:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[3]);
    await ctx.answerCallbackQuery("Deleting...");
    await ctx.editMessageText("🗑 Deleting all messages...");

    try {
      const count = await deleteMessagesInChat(chatId, { deleteAll: true });
      await ctx.editMessageText(`✅ Deleted ${count} messages.`);
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // Delete entire chat
  bot.callbackQuery("menu:delete_chat", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Loading chats...");

    try {
      const dialogs = await fetchDialogs();
      const items = dialogs.map((d) => ({
        id: d.id,
        label: `${d.isUser ? "👤" : d.isGroup ? "👥" : "📡"} ${d.title}`,
      }));

      await ctx.editMessageText("Select a chat to DELETE entirely:", {
        reply_markup: createPaginatedList({ items, page: 0, pageSize: 10, callbackPrefix: "delchat" }),
      });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery(/^delchat:page:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const page = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery();

    const dialogs = await fetchDialogs();
    const items = dialogs.map((d) => ({
      id: d.id,
      label: `${d.isUser ? "👤" : d.isGroup ? "👥" : "📡"} ${d.title}`,
    }));

    await ctx.editMessageReplyMarkup({
      reply_markup: createPaginatedList({ items, page, pageSize: 10, callbackPrefix: "delchat" }),
    });
  });

  bot.callbackQuery(/^delchat:\d+$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[1]);
    await ctx.answerCallbackQuery();

    await ctx.editMessageText(
      "🚨 **WARNING** 🚨\n\nThis will PERMANENTLY delete this chat (leave + delete history). This cannot be undone!",
      {
        parse_mode: "Markdown",
        reply_markup: createConfirmDialog("DELETE CHAT", `delchat:confirm:${chatId}`),
      }
    );
  });

  bot.callbackQuery(/^delchat:confirm:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const chatId = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery("Deleting chat...");

    const success = await deleteChat(chatId);
    await ctx.editMessageText(
      success ? "✅ Chat deleted." : "❌ Failed to delete chat."
    );
  });
}
