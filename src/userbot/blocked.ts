import { Api } from "telegram";
import fs from "fs/promises";
import path from "path";
import { getClient } from "./client";
import { config } from "../shared/config";
import { logger } from "../shared/logger";

interface BlockedUser {
  id: number;
  firstName: string;
  lastName: string;
  username: string | null;
  date: number;
}

export async function fetchBlockedUsers(): Promise<BlockedUser[]> {
  const client = getClient();
  const blocked: BlockedUser[] = [];
  let offset = 0;
  const PAGE_SIZE = 100;

  try {
    while (true) {
      const result = await client.invoke(
        new Api.contacts.GetBlocked({ offset, limit: PAGE_SIZE })
      );

      const users = result instanceof Api.contacts.Blocked ? result.users :
                    result instanceof Api.contacts.BlockedSlice ? result.users : [];
      const blockedPeers = result instanceof Api.contacts.Blocked ? result.blocked :
                           result instanceof Api.contacts.BlockedSlice ? result.blocked : [];

      if (blockedPeers.length === 0) break;

      const userMap = new Map<string, Api.User>();
      for (const u of users) {
        if (u instanceof Api.User) {
          userMap.set(u.id.toString(), u);
        }
      }

      for (const bp of blockedPeers) {
        const peerId = bp.peerId;
        if (peerId instanceof Api.PeerUser) {
          const user = userMap.get(peerId.userId.toString());
          if (user) {
            blocked.push({
              id: Number(user.id),
              firstName: user.firstName || "",
              lastName: user.lastName || "",
              username: user.username || null,
              date: bp.date,
            });
          }
        }
      }

      offset += blockedPeers.length;

      // If result is not a slice, we got all of them
      if (result instanceof Api.contacts.Blocked) break;
      // Safety limit
      if (blocked.length >= 10000) break;
    }

    logger.info("Blocked", `Fetched ${blocked.length} blocked users`);
  } catch (err: any) {
    logger.error("Blocked", "Failed to fetch blocked users", err.message);
  }

  return blocked;
}

export async function exportBlockedUsers(): Promise<string> {
  const blocked = await fetchBlockedUsers();
  const exportPath = path.join(config.exportBasePath, "blocked_users.json");
  await fs.mkdir(config.exportBasePath, { recursive: true });
  await fs.writeFile(exportPath, JSON.stringify(blocked, null, 2));
  return exportPath;
}
