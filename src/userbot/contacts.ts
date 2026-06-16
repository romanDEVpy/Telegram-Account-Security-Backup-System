import { Api } from "telegram";
import bigInt from "big-integer";
import fs from "fs/promises";
import path from "path";
import { getClient } from "./client";
import { config } from "../shared/config";
import { logger } from "../shared/logger";
import { ContactInfo } from "../shared/types";

export async function fetchContacts(): Promise<ContactInfo[]> {
  const client = getClient();
  const result = await client.invoke(new Api.contacts.GetContacts({ hash: bigInt(0) }));

  if (!(result instanceof Api.contacts.Contacts)) {
    logger.warn("Contacts", "Unexpected result type from GetContacts");
    return [];
  }

  const contacts: ContactInfo[] = [];
  for (const user of result.users) {
    if (user instanceof Api.User) {
      contacts.push({
        id: Number(user.id),
        firstName: user.firstName || "",
        lastName: user.lastName || "",
        username: user.username || null,
        phone: user.phone || null,
      });
    }
  }

  logger.info("Contacts", `Fetched ${contacts.length} contacts`);
  return contacts;
}

// ==================== Detailed contact export ====================

/** Full contact record with every field we can pull from Telegram. */
export interface DetailedContact {
  id: number;
  accessHash: string | null;
  firstName: string;
  lastName: string;
  username: string | null;
  /** Extra usernames (Premium can have several) */
  usernames: string[];
  phone: string | null;
  isMutual: boolean;
  isPremium: boolean;
  isVerified: boolean;
  isBot: boolean;
  isScam: boolean;
  isFake: boolean;
  isDeleted: boolean;
  isContact: boolean;
  isRestricted: boolean;
  restrictionReason: string | null;
  langCode: string | null;
  /** Human-readable last-seen status */
  status: string;
  /** Unix timestamp of last seen, when known (UserStatusOffline) */
  lastSeen: number | null;
  // Fields below come from users.GetFullUser (only when includeFullProfile=true)
  bio: string | null;
  birthday: string | null;
  commonChatsCount: number | null;
  /** Whether *we* are blocked-by / have blocked this user (from full profile) */
  blocked: boolean | null;
  personalChannelId: number | null;
}

function formatStatus(status: Api.TypeUserStatus | undefined): { status: string; lastSeen: number | null } {
  if (status instanceof Api.UserStatusOnline) return { status: "online", lastSeen: null };
  if (status instanceof Api.UserStatusOffline) {
    return { status: "offline", lastSeen: status.wasOnline };
  }
  if (status instanceof Api.UserStatusRecently) return { status: "recently", lastSeen: null };
  if (status instanceof Api.UserStatusLastWeek) return { status: "last_week", lastSeen: null };
  if (status instanceof Api.UserStatusLastMonth) return { status: "last_month", lastSeen: null };
  return { status: "long_ago", lastSeen: null };
}

/** Run async tasks with a fixed concurrency limit. */
async function withConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await fn(current);
    }
  });
  await Promise.all(workers);
}

/**
 * Fetch every contact with all extractable information.
 * @param includeFullProfile When true, also calls users.GetFullUser per contact
 *   to pull bio, birthday, common-chats count, etc. (slower, extra API calls).
 */
export async function fetchContactsDetailed(includeFullProfile = true): Promise<DetailedContact[]> {
  const client = getClient();
  const result = await client.invoke(new Api.contacts.GetContacts({ hash: bigInt(0) }));

  if (!(result instanceof Api.contacts.Contacts)) {
    logger.warn("Contacts", "Unexpected result type from GetContacts");
    return [];
  }

  // Map of userId -> mutual flag from the contacts list
  const mutualMap = new Map<string, boolean>();
  for (const c of result.contacts) {
    if (c instanceof Api.Contact) {
      mutualMap.set(c.userId.toString(), !!c.mutual);
    }
  }

  const contacts: DetailedContact[] = [];
  for (const user of result.users) {
    if (!(user instanceof Api.User)) continue;

    const { status, lastSeen } = formatStatus(user.status);
    const extraUsernames = (user.usernames || [])
      .map((u) => (u instanceof Api.Username ? u.username : ""))
      .filter(Boolean);
    const restriction = (user.restrictionReason || [])
      .map((r) => (r instanceof Api.RestrictionReason ? `${r.platform}:${r.reason}` : ""))
      .filter(Boolean)
      .join("; ");

    contacts.push({
      id: Number(user.id),
      accessHash: user.accessHash ? user.accessHash.toString() : null,
      firstName: user.firstName || "",
      lastName: user.lastName || "",
      username: user.username || null,
      usernames: extraUsernames,
      phone: user.phone || null,
      isMutual: mutualMap.get(user.id.toString()) ?? false,
      isPremium: !!user.premium,
      isVerified: !!user.verified,
      isBot: !!user.bot,
      isScam: !!user.scam,
      isFake: !!user.fake,
      isDeleted: !!user.deleted,
      isContact: !!user.contact,
      isRestricted: !!user.restricted,
      restrictionReason: restriction || null,
      langCode: user.langCode || null,
      status,
      lastSeen,
      bio: null,
      birthday: null,
      commonChatsCount: null,
      blocked: null,
      personalChannelId: null,
    });
  }

  if (includeFullProfile) {
    const byId = new Map(contacts.map((c) => [c.id, c]));
    await withConcurrency(contacts, 5, async (contact) => {
      try {
        const full = await client.invoke(
          new Api.users.GetFullUser({
            id: new Api.InputUser({
              userId: bigInt(contact.id),
              accessHash: contact.accessHash ? bigInt(contact.accessHash) : bigInt(0),
            }),
          })
        );
        const fu = full.fullUser;
        const target = byId.get(contact.id);
        if (!target) return;
        target.bio = fu.about || null;
        target.commonChatsCount = typeof fu.commonChatsCount === "number" ? fu.commonChatsCount : null;
        target.blocked = !!fu.blocked;
        target.personalChannelId = fu.personalChannelId ? Number(fu.personalChannelId) : null;
        if (fu.birthday instanceof Api.Birthday) {
          const b = fu.birthday;
          target.birthday = b.year ? `${b.year}-${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`
                                   : `${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`;
        }
      } catch (err: any) {
        logger.warn("Contacts", `Full profile failed for ${contact.id}`, err.message);
      }
    });
  }

  logger.info("Contacts", `Fetched ${contacts.length} detailed contacts (fullProfile=${includeFullProfile})`);
  return contacts;
}

function toCsv(contacts: DetailedContact[]): string {
  const headers = [
    "id", "firstName", "lastName", "username", "usernames", "phone",
    "isMutual", "isPremium", "isVerified", "isBot", "isScam", "isFake",
    "isDeleted", "isContact", "isRestricted", "restrictionReason", "langCode",
    "status", "lastSeen", "bio", "birthday", "commonChatsCount", "blocked", "personalChannelId",
  ];
  const esc = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    const s = Array.isArray(v) ? v.join(" ") : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(",")];
  for (const c of contacts) {
    const lastSeen = c.lastSeen ? new Date(c.lastSeen * 1000).toISOString() : "";
    lines.push([
      c.id, c.firstName, c.lastName, c.username, c.usernames, c.phone,
      c.isMutual, c.isPremium, c.isVerified, c.isBot, c.isScam, c.isFake,
      c.isDeleted, c.isContact, c.isRestricted, c.restrictionReason, c.langCode,
      c.status, lastSeen, c.bio, c.birthday, c.commonChatsCount, c.blocked, c.personalChannelId,
    ].map(esc).join(","));
  }
  return lines.join("\n");
}

/**
 * Export all contacts (with full detail) to JSON + CSV files.
 * @returns paths of the written files and the contact count.
 */
export async function exportContacts(includeFullProfile = true): Promise<{ json: string; csv: string; count: number }> {
  const contacts = await fetchContactsDetailed(includeFullProfile);
  await fs.mkdir(config.exportBasePath, { recursive: true });

  const payload = {
    exportedAt: new Date().toISOString(),
    accountId: config.primaryUserId,
    accountPhone: config.primaryPhone,
    count: contacts.length,
    contacts,
  };

  const jsonPath = path.join(config.exportBasePath, "contacts.json");
  const csvPath = path.join(config.exportBasePath, "contacts.csv");
  await fs.writeFile(jsonPath, JSON.stringify(payload, null, 2));
  await fs.writeFile(csvPath, toCsv(contacts));

  logger.info("Contacts", `Exported ${contacts.length} contacts to ${jsonPath} and ${csvPath}`);
  return { json: jsonPath, csv: csvPath, count: contacts.length };
}

export async function fetchDialogs(): Promise<{ id: number; title: string; isUser: boolean; isGroup: boolean; isChannel: boolean }[]> {
  const client = getClient();
  const dialogs = await client.getDialogs({ limit: 500 });

  return dialogs.map((d) => ({
    id: Number(d.id),
    title: d.title || "Unknown",
    isUser: d.isUser,
    isGroup: d.isGroup,
    isChannel: d.isChannel,
  }));
}
