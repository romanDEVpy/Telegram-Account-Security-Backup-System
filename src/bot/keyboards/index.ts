import { InlineKeyboard } from "grammy";
import { PaginatedSelection } from "../../shared/types";

// ==================== Numeric Keypad ====================

export function createNumericKeypad(prefix: string, currentInput: string): InlineKeyboard {
  const display = currentInput || "_ _ _ _ _";
  const kb = new InlineKeyboard();

  // Display row
  kb.text(`Code: ${display}`, `${prefix}:noop`).row();

  // Number rows
  kb.text("1", `${prefix}:1`).text("2", `${prefix}:2`).text("3", `${prefix}:3`).row();
  kb.text("4", `${prefix}:4`).text("5", `${prefix}:5`).text("6", `${prefix}:6`).row();
  kb.text("7", `${prefix}:7`).text("8", `${prefix}:8`).text("9", `${prefix}:9`).row();
  kb.text("⌫", `${prefix}:backspace`).text("0", `${prefix}:0`).text("✓", `${prefix}:confirm`).row();

  return kb;
}

// ==================== Main Menu (Operator only) ====================

export function createMainMenu(): InlineKeyboard {
  return new InlineKeyboard()
    .text("📦 Backup Chats", "menu:backup").text("📡 Channels", "menu:channels").row()
    .text("🗑 Delete Messages", "menu:delete_msgs").text("💬 Delete Chat", "menu:delete_chat").row()
    .text("🎁 Gifts", "menu:gifts").text("📱 Sessions", "menu:sessions").row()
    .text("🔒 Privacy", "menu:privacy").text("🔑 2FA Manager", "menu:2fa").row()
    .text("📊 Activity Log", "menu:activity").text("🚨 Emergency Wipe", "menu:wipe").row()
    .text("💾 Saved Messages", "menu:saved").text("👥 Groups", "menu:groups").row()
    .text("📝 Drafts", "menu:drafts").text("🚫 Blocked Users", "menu:blocked").row()
    .text("⏰ Scheduled Msgs", "menu:scheduled").text("📋 Status", "menu:status").row()
    .text("🪤 Honeypot Trap", "menu:trap").row();
}

// ==================== Protected Account Menu ====================

export function createProtectedAccountMenu(): InlineKeyboard {
  return new InlineKeyboard()
    .text("🔑 Connect Account", "auth:start").row()
    .text("💾 Save Remote Session", "protected:save_session").row();
}

// ==================== Paginated List ====================

export function createPaginatedList(selection: PaginatedSelection): InlineKeyboard {
  const { items, page, pageSize, callbackPrefix } = selection;
  const totalPages = Math.ceil(items.length / pageSize);
  const start = page * pageSize;
  const end = Math.min(start + pageSize, items.length);

  const kb = new InlineKeyboard();

  for (let i = start; i < end; i++) {
    kb.text(items[i].label, `${callbackPrefix}:${items[i].id}`).row();
  }

  // Navigation
  const navRow: { text: string; data: string }[] = [];
  if (page > 0) {
    navRow.push({ text: "◀️ Prev", data: `${callbackPrefix}:page:${page - 1}` });
  }
  navRow.push({ text: `${page + 1}/${totalPages}`, data: `${callbackPrefix}:noop` });
  if (page < totalPages - 1) {
    navRow.push({ text: "Next ▶️", data: `${callbackPrefix}:page:${page + 1}` });
  }

  for (const btn of navRow) {
    kb.text(btn.text, btn.data);
  }
  kb.row();

  kb.text("🔙 Back to Menu", "menu:main").row();

  return kb;
}

// ==================== Confirmation Dialog ====================

export function createConfirmDialog(action: string, confirmData: string, cancelData: string = "menu:main"): InlineKeyboard {
  return new InlineKeyboard()
    .text(`✅ Yes, ${action}`, confirmData)
    .text("❌ Cancel", cancelData)
    .row();
}

// ==================== Session List ====================

export function createSessionList(sessions: { hash: string; label: string }[]): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const s of sessions) {
    kb.text(s.label, `session:terminate:${s.hash}`).row();
  }
  kb.text("🔙 Back to Menu", "menu:main").row();
  return kb;
}

// ==================== Privacy Menu ====================

export function createPrivacyMenu(): InlineKeyboard {
  return new InlineKeyboard()
    .text("📊 View Current Settings", "privacy:view").row()
    .text("🔒 Apply Lockdown", "privacy:lockdown").row()
    .text("🔙 Back to Menu", "menu:main").row();
}

// ==================== Delete Messages Options ====================

export function createDeleteOptions(chatId: number): InlineKeyboard {
  return new InlineKeyboard()
    .text("🗑 Delete All My Messages", `delmsg:mine:${chatId}`).row()
    .text("🗑 Delete ALL Messages", `delmsg:all:${chatId}`).row()
    .text("🔙 Back to Menu", "menu:main").row();
}

// ==================== Groups Menu ====================

export function createGroupsMenu(): InlineKeyboard {
  return new InlineKeyboard()
    .text("📋 List Groups", "groups:list").row()
    .text("👥 Export Members", "groups:members").row()
    .text("🚪 Batch Leave", "groups:leave").row()
    .text("🔙 Back to Menu", "menu:main").row();
}
