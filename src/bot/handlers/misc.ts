import { Bot } from "grammy";
import { isAuthorizedUser } from "../../shared/config";
import { fetchGifts } from "../../userbot/gifts";
import { fetchContactsDetailed, exportContacts } from "../../userbot/contacts";
import { fetchDrafts, exportDrafts } from "../../userbot/drafts";
import { fetchBlockedUsers, exportBlockedUsers } from "../../userbot/blocked";
import { fetchScheduledMessages, exportScheduledMessages } from "../../userbot/scheduled";
import { getActivityLog, startActivityMonitor, stopActivityMonitor } from "../../userbot/activity";
import { createMainMenu } from "../keyboards";
import { editMessageLong, sendMessageLong } from "../helpers/message";
import { InlineKeyboard } from "grammy";

export function registerMiscHandlers(bot: Bot): void {
  // ==================== Gifts ====================
  bot.callbackQuery("menu:gifts", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🎁 Loading gifts...");

    try {
      const gifts = await fetchGifts();
      if (gifts.length === 0) {
        await ctx.editMessageText("No gifts found on this account.");
        return;
      }

      let text = `🎁 **Gift Inventory** (${gifts.length})\n\n`;
      for (const g of gifts) {
        const date = new Date(g.date * 1000).toLocaleDateString();
        const icon = g.isUnique ? "💎" : "⭐";
        text += `${icon} **${g.title}**\n`;
        text += `   From: ${g.fromUser}\n`;
        if (g.stars !== "0") text += `   Cost: ${g.stars} ⭐\n`;
        if (g.convertStars !== "0") text += `   Convert value: ${g.convertStars} ⭐\n`;
        if (g.slug) text += `   Slug: ${g.slug}\n`;
        text += `   Date: ${date}\n\n`;
      }

      await editMessageLong(ctx, text, { parse_mode: "Markdown" });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // ==================== Contacts ====================
  bot.callbackQuery("menu:contacts", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("📇 Loading contacts...");

    try {
      // Quick view without per-contact full profiles (fast)
      const contacts = await fetchContactsDetailed(false);
      if (contacts.length === 0) {
        await ctx.editMessageText("No contacts found on this account.");
        return;
      }

      const mutual = contacts.filter((c) => c.isMutual).length;
      const premium = contacts.filter((c) => c.isPremium).length;
      const withPhone = contacts.filter((c) => c.phone).length;

      let text = `📇 **Contacts** (${contacts.length})\n\n`;
      text += `🤝 Mutual: ${mutual}\n`;
      text += `⭐ Premium: ${premium}\n`;
      text += `📞 With phone: ${withPhone}\n\n`;
      for (const c of contacts.slice(0, 30)) {
        const name = [c.firstName, c.lastName].filter(Boolean).join(" ") || "(no name)";
        const handle = c.username ? ` @${c.username}` : "";
        const phone = c.phone ? ` 📞${c.phone}` : "";
        text += `• ${name}${handle}${phone}\n`;
      }
      if (contacts.length > 30) text += `\n…and ${contacts.length - 30} more. Export for the full list.`;

      const kb = new InlineKeyboard()
        .text("💾 Export All (JSON + CSV)", "contacts:export").row()
        .text("🔙 Back to Menu", "menu:main").row();

      await editMessageLong(ctx, text, { parse_mode: "Markdown", reply_markup: kb });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("contacts:export", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Exporting full profiles...");
    await ctx.editMessageText("📇 Exporting contacts with full profiles (bio, birthday, common chats)... This may take a moment.");

    try {
      // Full profile export (bio, birthday, common chats, etc.)
      const { json, csv, count } = await exportContacts(true);
      await ctx.editMessageText(
        `✅ Exported ${count} contacts.\n\nJSON: ${json}\nCSV: ${csv}`
      );
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // ==================== Activity Log ====================
  bot.callbackQuery("menu:activity", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    const kb = new InlineKeyboard()
      .text("📊 View Recent Log", "activity:view").row()
      .text("▶️ Start Monitor", "activity:start")
      .text("⏹ Stop Monitor", "activity:stop").row()
      .text("🔙 Back to Menu", "menu:main").row();

    await ctx.editMessageText("📊 Activity Monitor", { reply_markup: kb });
  });

  bot.callbackQuery("activity:view", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    const events = getActivityLog(20);
    if (events.length === 0) {
      await ctx.editMessageText("No activity events logged yet.");
      return;
    }

    let text = "📊 **Recent Activity**\n\n";
    for (const e of events) {
      text += `[${e.timestamp}] ${e.type}: ${e.details}\n`;
    }

    await editMessageLong(ctx, text, { parse_mode: "Markdown" });
  });

  bot.callbackQuery("activity:start", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Starting monitor...");
    await startActivityMonitor();
    await ctx.editMessageText("✅ Activity monitor started. You'll receive alerts for new sessions.");
  });

  bot.callbackQuery("activity:stop", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    stopActivityMonitor();
    await ctx.editMessageText("⏹ Activity monitor stopped.");
  });

  // ==================== Drafts ====================
  bot.callbackQuery("menu:drafts", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("📝 Loading drafts...");

    try {
      const drafts = await fetchDrafts();
      if (drafts.length === 0) {
        await ctx.editMessageText("No cloud drafts found.");
        return;
      }

      let text = "📝 **Cloud Drafts**\n\n";
      for (const d of drafts) {
        text += `**${d.chatTitle}**: ${d.text.substring(0, 100)}${d.text.length > 100 ? "..." : ""}\n\n`;
      }

      const kb = new InlineKeyboard()
        .text("💾 Export All Drafts", "drafts:export").row()
        .text("🔙 Back to Menu", "menu:main").row();

      await editMessageLong(ctx, text, { parse_mode: "Markdown", reply_markup: kb });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("drafts:export", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Exporting...");
    try {
      const filePath = await exportDrafts();
      await ctx.editMessageText(`✅ Drafts exported to: ${filePath}`);
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // ==================== Blocked Users ====================
  bot.callbackQuery("menu:blocked", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("🚫 Loading blocked users...");

    try {
      const blocked = await fetchBlockedUsers();
      if (blocked.length === 0) {
        await ctx.editMessageText("No blocked users found.");
        return;
      }

      let text = "🚫 **Blocked Users**\n\n";
      for (const b of blocked) {
        text += `- ${b.firstName} ${b.lastName}${b.username ? " @" + b.username : ""}\n`;
      }

      const kb = new InlineKeyboard()
        .text("💾 Export Blocklist", "blocked:export").row()
        .text("🔙 Back to Menu", "menu:main").row();

      await editMessageLong(ctx, text, { parse_mode: "Markdown", reply_markup: kb });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("blocked:export", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Exporting...");
    try {
      const filePath = await exportBlockedUsers();
      await ctx.editMessageText(`✅ Blocked users exported to: ${filePath}`);
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // ==================== Scheduled Messages ====================
  bot.callbackQuery("menu:scheduled", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();
    await ctx.editMessageText("⏰ Loading scheduled messages...");

    try {
      const scheduled = await fetchScheduledMessages();
      if (scheduled.length === 0) {
        await ctx.editMessageText("No scheduled messages found.");
        return;
      }

      let text = "⏰ **Scheduled Messages**\n\n";
      for (const s of scheduled) {
        const date = new Date(s.scheduledDate * 1000).toLocaleString();
        text += `**${s.chatTitle}** (${date}):\n${s.text.substring(0, 100)}${s.text.length > 100 ? "..." : ""}\n\n`;
      }

      const kb = new InlineKeyboard()
        .text("💾 Export All", "scheduled:export").row()
        .text("🔙 Back to Menu", "menu:main").row();

      await editMessageLong(ctx, text, { parse_mode: "Markdown", reply_markup: kb });
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  bot.callbackQuery("scheduled:export", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery("Exporting...");
    try {
      const filePath = await exportScheduledMessages();
      await ctx.editMessageText(`✅ Scheduled messages exported to: ${filePath}`);
    } catch (err: any) {
      await ctx.editMessageText(`❌ Failed: ${err.message}`);
    }
  });

  // ==================== Status Dashboard ====================
  bot.callbackQuery("menu:status", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId || !isAuthorizedUser(userId)) return;

    await ctx.answerCallbackQuery();

    const { getAuthState } = require("../../userbot/auth");
    const { isClientConnected } = require("../../userbot/client");
    const fs = require("fs");
    const path = require("path");

    const authState = getAuthState();
    const connected = isClientConnected();

    let text = "📋 **System Status Dashboard**\n\n";
    text += `🔐 Session: ${authState === "authenticated" ? "✅ Active" : "❌ " + authState}\n`;
    text += `📡 Connected: ${connected ? "✅" : "❌"}\n`;

    const metadataPath = path.join(process.env.EXPORT_BASE_PATH || "./exports", "export_metadata.json");
    if (fs.existsSync(metadataPath)) {
      const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf-8"));
      text += `💾 Last backup: ${metadata.exportDate}\n`;
      text += `📦 Backed up chats: ${metadata.chats.length}\n`;
    } else {
      text += `💾 No backups yet\n`;
    }

    await ctx.editMessageText(text, { parse_mode: "Markdown" });
  });

  // ==================== Back to Menu ====================
  bot.callbackQuery("menu:main", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText("Choose an action:", { reply_markup: createMainMenu() });
  });

  // Catch-all for noop buttons
  bot.callbackQuery(/noop$/, async (ctx) => {
    await ctx.answerCallbackQuery();
  });
}
