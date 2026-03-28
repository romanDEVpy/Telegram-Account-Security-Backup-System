import { Api } from "telegram";
import bigInt from "big-integer";
import { getClient } from "./client";
import { logger } from "../shared/logger";
import { SessionInfo } from "../shared/types";

export async function fetchActiveSessions(): Promise<SessionInfo[]> {
  const client = getClient();
  const result = await client.invoke(new Api.account.GetAuthorizations());

  const sessions: SessionInfo[] = result.authorizations.map((auth) => ({
    hash: auth.hash.toString(),
    deviceModel: auth.deviceModel,
    platform: auth.platform,
    systemVersion: auth.systemVersion,
    apiId: auth.apiId,
    appName: auth.appName,
    appVersion: auth.appVersion,
    dateCreated: auth.dateCreated,
    dateActive: auth.dateActive,
    ip: auth.ip,
    country: auth.country,
    region: auth.region,
    current: auth.current ?? false,
  }));

  logger.info("Sessions", `Fetched ${sessions.length} active sessions`);
  return sessions;
}

export async function terminateSession(sessionHash: string): Promise<boolean> {
  const client = getClient();
  try {
    await client.invoke(
      new Api.account.ResetAuthorization({ hash: bigInt(sessionHash) })
    );
    logger.info("Sessions", `Terminated session: ${sessionHash}`);
    return true;
  } catch (err: any) {
    logger.error("Sessions", `Failed to terminate session: ${sessionHash}`, err.message);
    return false;
  }
}

export async function terminateAllOtherSessions(): Promise<boolean> {
  const client = getClient();
  try {
    await client.invoke(new Api.auth.ResetAuthorizations());
    logger.info("Sessions", "Terminated all other sessions");
    return true;
  } catch (err: any) {
    logger.error("Sessions", "Failed to terminate all sessions", err.message);
    return false;
  }
}
