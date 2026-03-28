import { Context, Api } from "grammy";
import { InlineKeyboard } from "grammy";

const TG_MAX_LENGTH = 4096;

/**
 * Split a long text into chunks that fit within Telegram's 4096-char limit.
 * Splits on newlines to avoid breaking lines in the middle.
 */
export function splitMessage(text: string, maxLength = TG_MAX_LENGTH): string[] {
  if (text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      chunks.push(remaining);
      break;
    }

    // Find the last newline within the limit
    let splitAt = remaining.lastIndexOf("\n", maxLength);
    if (splitAt <= 0) {
      // No newline found — try splitting at a space
      splitAt = remaining.lastIndexOf(" ", maxLength);
    }
    if (splitAt <= 0) {
      // No space either — hard cut
      splitAt = maxLength;
    }

    chunks.push(remaining.substring(0, splitAt));
    remaining = remaining.substring(splitAt + 1);
  }

  return chunks;
}

/**
 * Edit the current message with the first chunk, send the rest as new messages.
 * reply_markup is attached only to the LAST message.
 */
export async function editMessageLong(
  ctx: Context,
  text: string,
  opts?: { parse_mode?: string; reply_markup?: InlineKeyboard }
): Promise<void> {
  const chunks = splitMessage(text);

  // First chunk: edit the existing message
  const firstOpts: any = {};
  if (opts?.parse_mode) firstOpts.parse_mode = opts.parse_mode;
  // Only attach reply_markup to the first chunk if there's only one chunk
  if (chunks.length === 1 && opts?.reply_markup) {
    firstOpts.reply_markup = opts.reply_markup;
  }

  await ctx.editMessageText(chunks[0], firstOpts);

  // Remaining chunks: send as new messages
  for (let i = 1; i < chunks.length; i++) {
    const msgOpts: any = {};
    if (opts?.parse_mode) msgOpts.parse_mode = opts.parse_mode;
    // Attach reply_markup to the last chunk only
    if (i === chunks.length - 1 && opts?.reply_markup) {
      msgOpts.reply_markup = opts.reply_markup;
    }
    await ctx.api.sendMessage(ctx.chat!.id, chunks[i], msgOpts);
  }
}

/**
 * Send a potentially long message (as new messages, not edit).
 * reply_markup is attached only to the LAST message.
 */
export async function sendMessageLong(
  ctx: Context,
  chatId: number,
  text: string,
  opts?: { parse_mode?: string; reply_markup?: InlineKeyboard }
): Promise<void> {
  const chunks = splitMessage(text);

  for (let i = 0; i < chunks.length; i++) {
    const msgOpts: any = {};
    if (opts?.parse_mode) msgOpts.parse_mode = opts.parse_mode;
    if (i === chunks.length - 1 && opts?.reply_markup) {
      msgOpts.reply_markup = opts.reply_markup;
    }
    await ctx.api.sendMessage(chatId, chunks[i], msgOpts);
  }
}

/**
 * Edit a message by chat ID and message ID, splitting if too long.
 * For the first chunk, edits the original. Extra chunks are sent as new messages.
 */
export async function editMessageByIdLong(
  ctx: Context,
  chatId: number,
  messageId: number,
  text: string,
  opts?: { parse_mode?: string }
): Promise<void> {
  const chunks = splitMessage(text);

  const firstOpts: any = {};
  if (opts?.parse_mode) firstOpts.parse_mode = opts.parse_mode;
  await ctx.api.editMessageText(chatId, messageId, chunks[0], firstOpts);

  for (let i = 1; i < chunks.length; i++) {
    const msgOpts: any = {};
    if (opts?.parse_mode) msgOpts.parse_mode = opts.parse_mode;
    await ctx.api.sendMessage(chatId, chunks[i], msgOpts);
  }
}
