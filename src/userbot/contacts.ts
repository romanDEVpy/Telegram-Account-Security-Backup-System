import { Api } from "telegram";
import bigInt from "big-integer";
import { getClient } from "./client";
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
