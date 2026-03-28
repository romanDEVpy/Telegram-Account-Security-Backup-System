import { Bot } from "grammy";
import { isAuthorizedUser, config } from "../../shared/config";
import { fetchOwnedChannels, transferChannelOwnership } from "../../userbot/channels";
import { createPaginatedList, createConfirmDialog } from "../keyboards";

export function registerChannelHandlers(bot: Bot): void {
  bot.callbackQuery("menu:channels", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("📡 Loading channels...");

    try {
      const channels = await fetchOwnedChannels();
      if (channels.length === 0) {
        await ctx.editMessageText("No owned/admin channels found.");
        return;
      }

      const items = channels.map((c) => ({
        id: c.id,
        label: `${c.isCreator ? "👑" : "🔧"} ${c.title} (${c.participantCount} members)`,
      }));

      await ctx.editMessageText("Select a channel to transfer:", {
        reply_markup: createPaginatedList({
          items,
          page: 0,
          pageSize: 10,
          callbackPrefix: "channel",
        }),
      });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery(/^channel:page:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const page = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery();

    const channels = await fetchOwnedChannels();
    const items = channels.map((c) => ({
      id: c.id,
      label: `${c.isCreator ? "👑" : "🔧"} ${c.title}`,
    }));

    await ctx.editMessageReplyMarkup({
      reply_markup: createPaginatedList({ items, page, pageSize: 10, callbackPrefix: "channel" }),
    });
  });

  bot.callbackQuery(/^channel:\d+$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const channelId = parseInt(ctx.callbackQuery.data.split(":")[1]);
    await ctx.answerCallbackQuery();

    await ctx.editMessageText(
      `Transfer admin rights for this channel to the operator account?`,
      { reply_markup: createConfirmDialog("transfer", `channel:transfer:${channelId}`) }
    );
  });

  bot.callbackQuery(/^channel:transfer:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const channelId = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery("Transferring...");

    const success = await transferChannelOwnership(channelId, config.operatorUserId);
    await ctx.editMessageText(
      success ? "✅ Admin rights transferred successfully!" : "❌ Transfer failed. Check logs."
    );
  });
}
