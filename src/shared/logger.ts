import fs from "fs";
import path from "path";

const LOG_DIR = path.resolve("./logs");
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_FILES = 3;
const FLUSH_INTERVAL = 2000; // 2 seconds

if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

let logBuffer: string[] = [];
let currentLogFile = path.join(LOG_DIR, "app.log");
let logStream = fs.createWriteStream(currentLogFile, { flags: "a" });

// Log level filtering
type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";
const LEVEL_PRIORITY: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };
let minLevel: LogLevel = (process.env.LOG_LEVEL as LogLevel) || "INFO";

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[minLevel];
}

function timestamp(): string {
  return new Date().toISOString();
}

function rotateIfNeeded(): void {
  try {
    if (!fs.existsSync(currentLogFile)) return;
    const stats = fs.statSync(currentLogFile);
    if (stats.size < MAX_FILE_SIZE) return;

    logStream.end();

    // Rotate: app.log -> app.1.log -> app.2.log -> delete
    for (let i = MAX_FILES - 1; i >= 1; i--) {
      const from = path.join(LOG_DIR, `app.${i}.log`);
      const to = path.join(LOG_DIR, `app.${i + 1}.log`);
      if (fs.existsSync(from)) {
        if (i + 1 >= MAX_FILES) fs.unlinkSync(from);
        else fs.renameSync(from, to);
      }
    }
    fs.renameSync(currentLogFile, path.join(LOG_DIR, "app.1.log"));

    logStream = fs.createWriteStream(currentLogFile, { flags: "a" });
  } catch {
    // Rotation failed, continue writing to current file
  }
}

function flush(): void {
  if (logBuffer.length === 0) return;
  const batch = logBuffer.join("\n") + "\n";
  logBuffer = [];
  logStream.write(batch);
  rotateIfNeeded();
}

// Periodic flush
const flushTimer = setInterval(flush, FLUSH_INTERVAL);
flushTimer.unref(); // Don't prevent process exit

// Flush on exit
process.on("exit", () => {
  flush();
  logStream.end();
});

function write(level: LogLevel, module: string, message: string, data?: unknown): void {
  if (!shouldLog(level)) return;

  const dataStr = data !== undefined ? " " + (typeof data === "string" ? data : JSON.stringify(data)) : "";
  const line = `[${timestamp()}] [${level}] [${module}] ${message}${dataStr}`;

  logBuffer.push(line);

  // Immediate flush for errors
  if (level === "ERROR") {
    flush();
    console.error(line);
  } else if (level === "WARN") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (module: string, message: string, data?: unknown) => write("INFO", module, message, data),
  warn: (module: string, message: string, data?: unknown) => write("WARN", module, message, data),
  error: (module: string, message: string, data?: unknown) => write("ERROR", module, message, data),
  debug: (module: string, message: string, data?: unknown) => write("DEBUG", module, message, data),
  setLevel: (level: LogLevel) => { minLevel = level; },
  flush,
};
