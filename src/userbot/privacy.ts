import { Api } from "telegram";
import { getClient } from "./client";
import { logger } from "../shared/logger";

interface PrivacySettings {
  phoneNumber: string;
  lastSeen: string;
  profilePhoto: string;
  forwards: string;
  groups: string;
  calls: string;
}

function ruleToString(rules: Api.TypePrivacyRule[]): string {
  for (const rule of rules) {
    if (rule instanceof Api.PrivacyValueAllowAll) return "Everyone";
    if (rule instanceof Api.PrivacyValueAllowContacts) return "Contacts";
    if (rule instanceof Api.PrivacyValueDisallowAll) return "Nobody";
  }
  return "Custom";
}

export async function getPrivacySettings(): Promise<PrivacySettings> {
  const client = getClient();

  const keys = [
    { key: new Api.InputPrivacyKeyPhoneNumber(), name: "phoneNumber" },
    { key: new Api.InputPrivacyKeyStatusTimestamp(), name: "lastSeen" },
    { key: new Api.InputPrivacyKeyProfilePhoto(), name: "profilePhoto" },
    { key: new Api.InputPrivacyKeyForwards(), name: "forwards" },
    { key: new Api.InputPrivacyKeyChatInvite(), name: "groups" },
    { key: new Api.InputPrivacyKeyPhoneCall(), name: "calls" },
  ];

  const settings: any = {};
  for (const { key, name } of keys) {
    try {
      const result = await client.invoke(new Api.account.GetPrivacy({ key }));
      settings[name] = ruleToString(result.rules);
    } catch {
      settings[name] = "Unknown";
    }
  }

  return settings as PrivacySettings;
}

export async function lockdownPrivacy(): Promise<void> {
  const client = getClient();

  const lockdownRules: { key: Api.TypeInputPrivacyKey; rules: Api.TypeInputPrivacyRule[] }[] = [
    {
      key: new Api.InputPrivacyKeyPhoneNumber(),
      rules: [new Api.InputPrivacyValueDisallowAll()],
    },
    {
      key: new Api.InputPrivacyKeyStatusTimestamp(),
      rules: [new Api.InputPrivacyValueDisallowAll()],
    },
    {
      key: new Api.InputPrivacyKeyProfilePhoto(),
      rules: [new Api.InputPrivacyValueAllowContacts()],
    },
    {
      key: new Api.InputPrivacyKeyForwards(),
      rules: [new Api.InputPrivacyValueDisallowAll()],
    },
    {
      key: new Api.InputPrivacyKeyChatInvite(),
      rules: [new Api.InputPrivacyValueAllowContacts()],
    },
    {
      key: new Api.InputPrivacyKeyPhoneCall(),
      rules: [new Api.InputPrivacyValueAllowContacts()],
    },
  ];

  for (const { key, rules } of lockdownRules) {
    try {
      await client.invoke(new Api.account.SetPrivacy({ key, rules }));
    } catch (err: any) {
      logger.error("Privacy", `Failed to set privacy for ${key.className}`, err.message);
    }
  }

  logger.info("Privacy", "Privacy lockdown applied");
}

export async function check2FAStatus(): Promise<{ enabled: boolean; hasRecoveryEmail: boolean }> {
  const client = getClient();
  try {
    const result = await client.invoke(new Api.account.GetPassword());
    return {
      enabled: result.hasPassword ?? false,
      hasRecoveryEmail: !!result.emailUnconfirmedPattern,
    };
  } catch (err: any) {
    logger.error("Privacy", "Failed to check 2FA status", err.message);
    return { enabled: false, hasRecoveryEmail: false };
  }
}

export async function update2FA(currentPassword: string, newPassword: string, hint?: string): Promise<boolean> {
  const client = getClient();
  try {
    await client.updateTwoFaSettings({
      currentPassword,
      newPassword,
      hint: hint || "",
    });
    logger.info("Privacy", "2FA password updated");
    return true;
  } catch (err: any) {
    logger.error("Privacy", "Failed to update 2FA", err.message);
    return false;
  }
}
