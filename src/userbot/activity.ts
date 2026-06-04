import { Api } from "telegram";
import { NewMessage } from "telegram/events";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { getClient } from "./client";
import { logger } from "../shared/logger";

interface ActivityEvent {
  type: string;
  timestamp: string;
  details: string;
}

const LOG_FILE = path.resolve("./logs/activity.json");
let activityLog: ActivityEvent[] = [];
let monitorActive = false;
let newSessionCallback: ((info: string) => void) | null = null;

function loadLog(): void {
  try {
    if (fs.existsSync(LOG_FILE)) {
      activityLog = JSON.parse(fs.readFileSync(LOG_FILE, "utf-8"));
    }
  } catch {
    activityLog = [];
  }
}

let saveQueued = false;
function saveLog(): void {
  if (saveQueued) return; // Debounce writes
  saveQueued = true;
  setTimeout(async () => {
    saveQueued = false;
    try {
      await fsp.mkdir(path.dirname(LOG_FILE), { recursive: true });
      await fsp.writeFile(LOG_FILE, JSON.stringify(activityLog, null, 2));
    } catch (err: any) {
      logger.warn("Activity", "Failed to save log", err.message);
    }
  }, 1000);
}

function addEvent(type: string, details: string): void {
  const event: ActivityEvent = {
    type,
    timestamp: new Date().toISOString(),
    details,
  };
  activityLog.push(event);
  if (activityLog.length > 10000) {
    activityLog = activityLog.slice(-5000);
  }
  saveLog();
}

export function getActivityLog(limit = 50): ActivityEvent[] {
  loadLog();
  return activityLog.slice(-limit);
}

export function setNewSessionCallback(cb: ((info: string) => void) | null): void {
  newSessionCallback = cb;
}

let sessionCheckInterval: ReturnType<typeof setInterval> | null = null;
let lastKnownSessionCount = 0;

export async function startSessionMonitor(): Promise<void> {
  if (sessionCheckInterval) return;

  const client = getClient();

  // Get initial session count
  try {
    const result = await client.invoke(new Api.account.GetAuthorizations());
    lastKnownSessionCount = result.authorizations.length;
  } catch {
    // ignore
  }

  sessionCheckInterval = setInterval(async () => {
    try {
      const result = await client.invoke(new Api.account.GetAuthorizations());
      const currentCount = result.authorizations.length;

      if (currentCount > lastKnownSessionCount) {
        const newSessions = result.authorizations.slice(0, currentCount - lastKnownSessionCount);
        for (const s of newSessions) {
          const info = `New session: ${s.deviceModel} (${s.appName} ${s.appVersion}) from ${s.ip} ${s.country}`;
          addEvent("new_session", info);
          newSessionCallback?.(info);
          logger.warn("Activity", info);
        }
      }

      lastKnownSessionCount = currentCount;
    } catch (err: any) {
      logger.warn("Activity", "Session monitor check failed", err.message);
    }
  }, 60000); // Check every minute

  logger.info("Activity", "Session monitor started");
}

export function stopSessionMonitor(): void {
  if (sessionCheckInterval) {
    clearInterval(sessionCheckInterval);
    sessionCheckInterval = null;
    logger.info("Activity", "Session monitor stopped");
  }
}

export async function startActivityMonitor(): Promise<void> {
  if (monitorActive) return;
  monitorActive = true;

  const client = getClient();
  loadLog();

  // Monitor new messages in Saved Messages
  client.addEventHandler(async (event) => {
    const message = event.message;
    if (message && message.peerId instanceof Api.PeerUser) {
      if (Number(message.peerId.userId) === Number((await client.getMe()).id)) {
        addEvent("saved_message", `New saved message: ${(message.text || "").substring(0, 100)}`);
      }
    }
  }, new NewMessage({}));

  await startSessionMonitor();

  logger.info("Activity", "Activity monitor started");
}

export function stopActivityMonitor(): void {
  monitorActive = false;
  stopSessionMonitor();
  logger.info("Activity", "Activity monitor stopped");
}
