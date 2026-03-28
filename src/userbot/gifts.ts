import { Api } from "telegram";
import { getClient } from "./client";
import { logger } from "../shared/logger";
import { GiftInfo } from "../shared/types";

export async function fetchGifts(): Promise<GiftInfo[]> {
  const client = getClient();
  const gifts: GiftInfo[] = [];

  try {
    const me = await client.getMe();
    const result = await client.invoke(
      new Api.payments.GetStarGifts({
        hash: 0,
      })
    );

    if (result && "gifts" in result) {
      for (const gift of (result as any).gifts) {
        let fromUser = "Unknown";
        let fromUserId = 0;

        if (gift.fromId) {
          try {
            const sender = await client.getEntity(gift.fromId);
            if (sender instanceof Api.User) {
              fromUser = [sender.firstName, sender.lastName].filter(Boolean).join(" ");
              fromUserId = Number(sender.id);
            }
          } catch {
            // Could not resolve sender
          }
        }

        gifts.push({
          id: gift.msgId || 0,
          fromUser,
          fromUserId,
          date: gift.date || 0,
          slug: gift.slug || "",
        });
      }
    }

    logger.info("Gifts", `Fetched ${gifts.length} gifts`);
  } catch (err: any) {
    logger.warn("Gifts", "Failed to fetch gifts (API may not support this)", err.message);
  }

  return gifts;
}
