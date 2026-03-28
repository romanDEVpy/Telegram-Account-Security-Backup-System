import dotenv from "dotenv";
import path from "path";

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  primaryPhone: requireEnv("PRIMARY_PHONE"),
  primaryUserId: Number(requireEnv("PRIMARY_USER_ID")),
  operatorUserId: Number(requireEnv("OPERATOR_USER_ID")),
  botToken: requireEnv("BOT_TOKEN"),
  apiId: Number(requireEnv("API_ID")),
  apiHash: requireEnv("API_HASH"),
  twoFaPassword: process.env.TWO_FA_PASSWORD || "",
  exportBasePath: path.resolve(process.env.EXPORT_BASE_PATH || "./exports"),
};

export function isAuthorizedUser(userId: number): boolean {
  return userId === config.primaryUserId || userId === config.operatorUserId;
}
