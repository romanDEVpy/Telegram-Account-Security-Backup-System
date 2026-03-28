import { Api } from "telegram";
import bigInt from "big-integer";
import fs from "fs";
import path from "path";
import { getClient } from "./client";
import { logger } from "../shared/logger";
import { WipeConfig } from "../shared/types";

const WIPE_CONFIG_PATH = path.resolve("./wipe_config.json");

export function loadWipeConfig(): WipeConfig {
  if (!fs.existsSync(WIPE_CONFIG_PATH)) {
    return {
      chats_to_delete: [],
      groups_to_leave: [],
      clear_saved_messages: true,
      remove_profile_photo: true,
      clear_bio: true,
    };
  }
  return JSON.parse(fs.readFileSync(WIPE_CONFIG_PATH, "utf-8"));
}

export async function executeWipe(
  onStep?: (step: string) => void
): Promise<string[]> {
  const client = getClient();
  const config = loadWipeConfig();
  const results: string[] = [];

  // Delete specified chats
  for (const chatId of config.chats_to_delete) {
    try {
      await client.invoke(
        new Api.messages.DeleteHistory({
          peer: chatId,
          maxId: 0,
          revoke: true,
        })
      );
      results.push(`Deleted chat ${chatId}`);
      onStep?.(`Deleted chat ${chatId}`);
    } catch (err: any) {
      results.push(`Failed to delete chat ${chatId}: ${err.message}`);
    }
  }

  // Leave specified groups
  for (const groupId of config.groups_to_leave) {
    try {
      const entity = await client.getEntity(groupId);
      if (entity instanceof Api.Channel) {
        await client.invoke(new Api.channels.LeaveChannel({ channel: entity }));
      } else {
        await client.invoke(
          new Api.messages.DeleteChatUser({
            chatId: bigInt(groupId),
            userId: new Api.InputUserSelf(),
          })
        );
      }
      results.push(`Left group ${groupId}`);
      onStep?.(`Left group ${groupId}`);
    } catch (err: any) {
      results.push(`Failed to leave group ${groupId}: ${err.message}`);
    }
  }

  // Clear saved messages
  if (config.clear_saved_messages) {
    try {
      await client.invoke(
        new Api.messages.DeleteHistory({
          peer: new Api.InputPeerSelf(),
          maxId: 0,
          revoke: false,
        })
      );
      results.push("Cleared Saved Messages");
      onStep?.("Cleared Saved Messages");
    } catch (err: any) {
      results.push(`Failed to clear Saved Messages: ${err.message}`);
    }
  }

  // Remove profile photo
  if (config.remove_profile_photo) {
    try {
      const photos = await client.invoke(
        new Api.photos.GetUserPhotos({
          userId: new Api.InputUserSelf(),
          offset: 0,
          maxId: bigInt(0),
          limit: 100,
        })
      );
      if (photos instanceof Api.photos.Photos || photos instanceof Api.photos.PhotosSlice) {
        for (const photo of photos.photos) {
          if (photo instanceof Api.Photo) {
            await client.invoke(
              new Api.photos.DeletePhotos({
                id: [
                  new Api.InputPhoto({
                    id: photo.id,
                    accessHash: photo.accessHash,
                    fileReference: photo.fileReference,
                  }),
                ],
              })
            );
          }
        }
      }
      results.push("Removed profile photos");
      onStep?.("Removed profile photos");
    } catch (err: any) {
      results.push(`Failed to remove profile photo: ${err.message}`);
    }
  }

  // Clear bio
  if (config.clear_bio) {
    try {
      await client.invoke(
        new Api.account.UpdateProfile({ about: "" })
      );
      results.push("Cleared bio");
      onStep?.("Cleared bio");
    } catch (err: any) {
      results.push(`Failed to clear bio: ${err.message}`);
    }
  }

  logger.info("Wipe", "Emergency wipe completed", results);
  return results;
}

export async function deleteMessagesInChat(
  chatId: number,
  options: { deleteAll?: boolean; onlyMine?: boolean; dateFrom?: number; dateTo?: number; keyword?: string }
): Promise<number> {
  const client = getClient();
  let deletedCount = 0;
  const messageIds: number[] = [];

  for await (const message of client.iterMessages(chatId, {})) {
    if (!(message instanceof Api.Message)) continue;

    if (options.onlyMine && message.out !== true) continue;

    if (options.dateFrom && message.date < options.dateFrom) continue;
    if (options.dateTo && message.date > options.dateTo) continue;

    if (options.keyword && !message.text?.includes(options.keyword)) continue;

    messageIds.push(message.id);

    // Batch delete every 100 messages
    if (messageIds.length >= 100) {
      try {
        await client.deleteMessages(chatId, messageIds, { revoke: true });
        deletedCount += messageIds.length;
      } catch (err: any) {
        logger.warn("Wipe", `Failed to delete batch in chat ${chatId}`, err.message);
      }
      messageIds.length = 0;
    }
  }

  // Delete remaining
  if (messageIds.length > 0) {
    try {
      await client.deleteMessages(chatId, messageIds, { revoke: true });
      deletedCount += messageIds.length;
    } catch (err: any) {
      logger.warn("Wipe", `Failed to delete final batch in chat ${chatId}`, err.message);
    }
  }

  logger.info("Wipe", `Deleted ${deletedCount} messages in chat ${chatId}`);
  return deletedCount;
}

export async function deleteChat(chatId: number): Promise<boolean> {
  const client = getClient();
  try {
    // Delete history first
    await client.invoke(
      new Api.messages.DeleteHistory({
        peer: chatId,
        maxId: 0,
        revoke: true,
      })
    );

    // Try to leave if it's a group/channel
    try {
      const entity = await client.getEntity(chatId);
      if (entity instanceof Api.Channel) {
        await client.invoke(new Api.channels.LeaveChannel({ channel: entity }));
      }
    } catch {
      // Not a channel, that's fine
    }

    logger.info("Wipe", `Deleted chat ${chatId}`);
    return true;
  } catch (err: any) {
    logger.error("Wipe", `Failed to delete chat ${chatId}`, err.message);
    return false;
  }
}
