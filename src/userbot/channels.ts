import { Api } from "telegram";
import bigInt from "big-integer";
import { getClient } from "./client";
import { logger } from "../shared/logger";
import { ChannelInfo, GroupInfo } from "../shared/types";

export async function fetchOwnedChannels(): Promise<ChannelInfo[]> {
  const client = getClient();
  const dialogs = await client.getDialogs({ limit: 500 });
  const channels: ChannelInfo[] = [];

  for (const dialog of dialogs) {
    if (!dialog.isChannel) continue;
    const entity = dialog.entity;
    if (!(entity instanceof Api.Channel)) continue;

    const isCreator = entity.creator ?? false;
    const hasAdminRights = !!entity.adminRights;

    if (!isCreator && !hasAdminRights) continue;

    channels.push({
      id: Number(entity.id),
      title: entity.title,
      username: entity.username || null,
      participantCount: entity.participantsCount ?? 0,
      isCreator,
      adminRights: hasAdminRights,
    });
  }

  logger.info("Channels", `Found ${channels.length} owned/admin channels`);
  return channels;
}

export async function transferChannelOwnership(
  channelId: number,
  newOwnerId: number
): Promise<boolean> {
  const client = getClient();
  try {
    const channel = await client.getEntity(channelId);
    if (!(channel instanceof Api.Channel)) {
      throw new Error("Entity is not a channel");
    }

    // Promote user to admin with full rights first
    await client.invoke(
      new Api.channels.EditAdmin({
        channel,
        userId: newOwnerId,
        adminRights: new Api.ChatAdminRights({
          changeInfo: true,
          postMessages: true,
          editMessages: true,
          deleteMessages: true,
          banUsers: true,
          inviteUsers: true,
          pinMessages: true,
          addAdmins: true,
          anonymous: false,
          manageCall: true,
          other: true,
          manageTopics: true,
        }),
        rank: "Owner",
      })
    );

    logger.info("Channels", `Promoted user ${newOwnerId} to admin in channel ${channelId}`);
    return true;
  } catch (err: any) {
    logger.error("Channels", `Failed to transfer channel ${channelId}`, err.message);
    return false;
  }
}

export async function fetchGroups(): Promise<GroupInfo[]> {
  const client = getClient();
  const dialogs = await client.getDialogs({ limit: 500 });
  const groups: GroupInfo[] = [];

  for (const dialog of dialogs) {
    if (!dialog.isGroup) continue;
    const entity = dialog.entity;

    if (entity instanceof Api.Channel) {
      groups.push({
        id: Number(entity.id),
        title: entity.title,
        participantCount: entity.participantsCount ?? 0,
        isCreator: entity.creator ?? false,
        isAdmin: !!entity.adminRights,
        isSupergroup: entity.megagroup ?? false,
      });
    } else if (entity instanceof Api.Chat) {
      groups.push({
        id: Number(entity.id),
        title: entity.title,
        participantCount: entity.participantsCount ?? 0,
        isCreator: entity.creator ?? false,
        isAdmin: !!entity.adminRights,
        isSupergroup: false,
      });
    }
  }

  logger.info("Channels", `Found ${groups.length} groups`);
  return groups;
}

export async function leaveGroup(groupId: number): Promise<boolean> {
  const client = getClient();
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
    logger.info("Channels", `Left group ${groupId}`);
    return true;
  } catch (err: any) {
    logger.error("Channels", `Failed to leave group ${groupId}`, err.message);
    return false;
  }
}

export async function exportGroupMembers(groupId: number): Promise<{ id: number; name: string; username: string | null }[]> {
  const client = getClient();
  const members: { id: number; name: string; username: string | null }[] = [];

  try {
    const entity = await client.getEntity(groupId);
    if (entity instanceof Api.Channel) {
      const result = await client.invoke(
        new Api.channels.GetParticipants({
          channel: entity,
          filter: new Api.ChannelParticipantsRecent(),
          offset: 0,
          limit: 200,
          hash: bigInt(0),
        })
      );
      if (result instanceof Api.channels.ChannelParticipants) {
        for (const user of result.users) {
          if (user instanceof Api.User) {
            members.push({
              id: Number(user.id),
              name: [user.firstName, user.lastName].filter(Boolean).join(" "),
              username: user.username || null,
            });
          }
        }
      }
    }
  } catch (err: any) {
    logger.error("Channels", `Failed to export members for group ${groupId}`, err.message);
  }

  return members;
}
