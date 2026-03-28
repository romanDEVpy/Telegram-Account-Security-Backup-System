import { Api } from "telegram";
import { getClient } from "./client";
import { logger } from "../shared/logger";
import { GiftInfo } from "../shared/types";

export async function fetchGifts(): Promise<GiftInfo[]> {
  const client = getClient();
  const gifts: GiftInfo[] = [];

  try {
    let offset = "";
    let hasMore = true;

    while (hasMore) {
      const result = await client.invoke(
        new Api.payments.GetSavedStarGifts({
          peer: new Api.InputPeerSelf(),
          offset,
          limit: 100,
        })
      );

      if (!result || !("gifts" in result)) break;

      const savedGifts = result as Api.payments.SavedStarGifts;

      // Build user map for resolving sender names
      const userMap = new Map<string, Api.User>();
      for (const u of savedGifts.users || []) {
        if (u instanceof Api.User) {
          userMap.set(u.id.toString(), u);
        }
      }

      for (const saved of savedGifts.gifts) {
        if (!(saved instanceof Api.SavedStarGift)) continue;

        // Resolve sender
        let fromUser = "Anonymous";
        let fromUserId = 0;
        if (saved.fromId && saved.fromId instanceof Api.PeerUser) {
          fromUserId = Number(saved.fromId.userId);
          const user = userMap.get(saved.fromId.userId.toString());
          if (user) {
            fromUser = [user.firstName, user.lastName].filter(Boolean).join(" ");
          }
        }

        const gift = saved.gift;
        let title = "Star Gift";
        let stars = "0";
        let convertStars = "0";
        let slug = "";
        let giftId = "0";
        let isUnique = false;

        if (gift instanceof Api.StarGift) {
          giftId = gift.id.toString();
          title = gift.limited ? "Limited Star Gift" : "Star Gift";
          stars = gift.stars.toString();
          convertStars = (saved.convertStars || gift.convertStars).toString();
        } else if (gift instanceof Api.StarGiftUnique) {
          giftId = gift.id.toString();
          title = gift.title || "Unique Gift";
          slug = gift.slug || "";
          isUnique = true;
          convertStars = (saved.convertStars || "0").toString();
        }

        gifts.push({
          id: giftId,
          title,
          fromUser,
          fromUserId,
          date: saved.date,
          stars,
          convertStars,
          slug,
          isUnique,
        });
      }

      // Pagination
      if (savedGifts.nextOffset) {
        offset = savedGifts.nextOffset;
      } else {
        hasMore = false;
      }
    }

    logger.info("Gifts", `Fetched ${gifts.length} gifts`);
  } catch (err: any) {
    logger.warn("Gifts", "Failed to fetch gifts", err.message);
  }

  return gifts;
}
