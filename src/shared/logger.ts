import fs from "fs";
import path from "path";

const LOG_DIR = path.resolve("./logs");

if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

const logStream = fs.createWriteStream(path.join(LOG_DIR, "app.log"), {
  flags: "a",
});

function timestamp(): string {
  return new Date().toISOString();
}

function write(level: string, module: string, message: string, data?: unknown): void {
  const line = `[${timestamp()}] [${level}] [${module}] ${message}${data ? " " + JSON.stringify(data) : ""}`;
  logStream.write(line + "\n");
  if (level === "ERROR") {
    console.error(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (module: string, message: string, data?: unknown) => write("INFO", module, message, data),
  warn: (module: string, message: string, data?: unknown) => write("WARN", module, message, data),
  error: (module: string, message: string, data?: unknown) => write("ERROR", module, message, data),
  debug: (module: string, message: string, data?: unknown) => write("DEBUG", module, message, data),
};
