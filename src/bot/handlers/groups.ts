import { Bot } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { fetchGroups, leaveGroup, exportGroupMembers } from "../../userbot/channels";
import { createGroupsMenu, createPaginatedList, createConfirmDialog } from "../keyboards";
import { editMessageLong } from "../helpers/message";

export function registerGroupHandlers(bot: Bot): void {
  bot.callbackQuery("menu:groups", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("👥 Group Management", { reply_markup: createGroupsMenu() });
  });

  bot.callbackQuery("groups:list", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Loading groups...");

    try {
      const groups = await fetchGroups();
      if (groups.length === 0) {
        await ctx.editMessageText("No groups found.");
        return;
      }

      let text = "👥 **Your Groups**\n\n";
      for (const g of groups) {
        const role = g.isCreator ? "👑" : g.isAdmin ? "🔧" : "👤";
        const type = g.isSupergroup ? "Supergroup" : "Group";
        text += `${role} **${g.title}** (${type}, ${g.participantCount} members)\n`;
      }

      await editMessageLong(ctx, text, { parse_mode: "Markdown", reply_markup: createGroupsMenu() });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("groups:members", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    const groups = await fetchGroups();
    const items = groups.map((g) => ({ id: g.id, label: `👥 ${g.title}` }));

    await ctx.editMessageText("Select a group to export members:", {
      reply_markup: createPaginatedList({ items, page: 0, pageSize: 10, callbackPrefix: "grpmembers" }),
    });
  });

  bot.callbackQuery(/^grpmembers:\d+$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const groupId = parseInt(ctx.callbackQuery.data.split(":")[1]);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🔄 Exporting members...");

    try {
      const members = await exportGroupMembers(groupId);
      let text = `👥 **Members** (${members.length})\n\n`;
      for (const m of members) {
        text += `- ${m.name}${m.username ? " @" + m.username : ""}\n`;
      }

      await editMessageLong(ctx, text, { parse_mode: "Markdown" });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("groups:leave", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    const groups = await fetchGroups();
    const items = groups.map((g) => ({ id: g.id, label: `🚪 ${g.title}` }));

    await ctx.editMessageText("Select a group to leave:", {
      reply_markup: createPaginatedList({ items, page: 0, pageSize: 10, callbackPrefix: "grpleave" }),
    });
  });

  bot.callbackQuery(/^grpleave:\d+$/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const groupId = parseInt(ctx.callbackQuery.data.split(":")[1]);
    await ctx.answerCallbackQuery();

    await ctx.editMessageText("⚠️ Leave this group?", {
      reply_markup: createConfirmDialog("leave", `grpleave:confirm:${groupId}`),
    });
  });

  bot.callbackQuery(/^grpleave:confirm:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    const groupId = parseInt(ctx.callbackQuery.data.split(":")[2]);
    await ctx.answerCallbackQuery("Leaving...");

    const success = await leaveGroup(groupId);
    await ctx.editMessageText(success ? "✅ Left the group." : "❌ Failed to leave.");
  });

  // Handle pagination for group submenus
  bot.callbackQuery(/^grpmembers:page:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    const page = parseInt(ctx.callbackQuery.data.split(":")[2]);
    const groups = await fetchGroups();
    const items = groups.map((g) => ({ id: g.id, label: `👥 ${g.title}` }));
    await ctx.editMessageReplyMarkup({
      reply_markup: createPaginatedList({ items, page, pageSize: 10, callbackPrefix: "grpmembers" }),
    });
  });

  bot.callbackQuery(/^grpleave:page:/, async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    const page = parseInt(ctx.callbackQuery.data.split(":")[2]);
    const groups = await fetchGroups();
    const items = groups.map((g) => ({ id: g.id, label: `🚪 ${g.title}` }));
    await ctx.editMessageReplyMarkup({
      reply_markup: createPaginatedList({ items, page, pageSize: 10, callbackPrefix: "grpleave" }),
    });
  });
}
