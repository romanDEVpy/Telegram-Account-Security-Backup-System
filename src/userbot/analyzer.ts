import { Api } from "telegram";
import { getClient } from "./client";
import { logger } from "../shared/logger";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export interface ChatAnalysis {
  chatId: number;
  chatTitle: string;
  importance: "critical" | "high" | "medium" | "low";
  score: number;        // 0-100
  summary: string;
  topics: string[];
  flags: string[];      // "financial", "personal", "work", "urgent", etc.
  messageCount: number;
}

export interface AnalysisResult {
  timestamp: string;
  model: string;
  chats: ChatAnalysis[];
  totalAnalyzed: number;
  durationMs: number;
}

// In-memory cache of last analysis
let lastAnalysis: AnalysisResult | null = null;

export function getLastAnalysis(): AnalysisResult | null {
  return lastAnalysis;
}

/**
 * Fetch last N messages from a chat and return as compact text for AI analysis.
 */
async function fetchChatPreview(chatId: number, limit: number = 100): Promise<{ title: string; text: string; msgCount: number }> {
  const client = getClient();
  const entity = await client.getEntity(chatId);

  let title = "Unknown";
  if ("title" in entity) title = (entity as any).title || "Group";
  else if ("firstName" in entity) {
    title = [(entity as any).firstName, (entity as any).lastName].filter(Boolean).join(" ");
  }

  const messages = await client.getMessages(entity, { limit });
  const lines: string[] = [];

  for (const m of messages.reverse()) {
    if (!(m instanceof Api.Message)) continue;
    if (!m.text && !m.media) continue;

    const date = new Date(m.date * 1000);
    const timeStr = date.toLocaleDateString("ru", { day: "2-digit", month: "2-digit" }) + " " +
                    date.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
    const dir = m.out ? ">" : "<";

    let content = m.text || "";
    if (m.media) {
      if (m.media instanceof Api.MessageMediaPhoto) content += " [photo]";
      else if (m.media instanceof Api.MessageMediaDocument) content += " [file]";
      else content += " [media]";
    }

    if (content.trim()) {
      // Truncate very long messages
      if (content.length > 300) content = content.substring(0, 300) + "...";
      lines.push(`${timeStr} ${dir} ${content}`);
    }
  }

  return {
    title,
    text: lines.join("\n"),
    msgCount: messages.length,
  };
}

/**
 * Analyze multiple chats using OpenRouter AI.
 * Fetches last 100 messages per chat, sends to LLM for importance scoring.
 */
export async function analyzeChats(
  apiKey: string,
  chatIds: number[],
  model: string = "google/gemini-2.0-flash-001",
): Promise<AnalysisResult> {
  const startTime = Date.now();

  // Fetch previews in parallel (batches of 5 to avoid flooding)
  const previews: { chatId: number; title: string; text: string; msgCount: number }[] = [];

  for (let i = 0; i < chatIds.length; i += 5) {
    const batch = chatIds.slice(i, i + 5);
    const results = await Promise.allSettled(
      batch.map(async (id) => {
        const preview = await fetchChatPreview(id, 100);
        return { chatId: id, ...preview };
      })
    );
    for (const r of results) {
      if (r.status === "fulfilled" && r.value.text.length > 0) {
        previews.push(r.value);
      }
    }
  }

  if (previews.length === 0) {
    return {
      timestamp: new Date().toISOString(),
      model,
      chats: [],
      totalAnalyzed: 0,
      durationMs: Date.now() - startTime,
    };
  }

  // Build prompt
  const chatBlocks = previews.map((p, i) =>
    `--- CHAT #${i + 1}: "${p.title}" (id: ${p.chatId}, ${p.msgCount} msgs) ---\n${p.text}\n`
  ).join("\n");

  const systemPrompt = `You are a Telegram chat importance analyzer. You receive message logs from multiple chats and must evaluate each chat's importance to the account owner.

For EACH chat, respond in this exact JSON format (array):
[
  {
    "chatId": <number>,
    "chatTitle": "<string>",
    "importance": "critical" | "high" | "medium" | "low",
    "score": <0-100>,
    "summary": "<1-2 sentence summary in Russian>",
    "topics": ["topic1", "topic2"],
    "flags": ["flag1", "flag2"]
  }
]

Scoring guide:
- critical (90-100): Financial transactions, passwords, 2FA codes, legal matters, security alerts
- high (70-89): Work discussions, business deals, important personal relationships, time-sensitive tasks
- medium (40-69): Regular contacts, casual conversations with substance, group discussions
- low (0-39): Spam, bots, dead chats, memes-only groups, newsletters

Flags: "financial", "personal", "work", "urgent", "security", "sensitive_data", "media_heavy", "bot", "spam", "news"

Respond with ONLY the JSON array, no markdown, no explanation.`;

  const userPrompt = `Analyze these ${previews.length} Telegram chats and rate their importance:\n\n${chatBlocks}`;

  // Call OpenRouter
  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://telegram-security-panel.local",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 4096,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`OpenRouter API error ${response.status}: ${errText}`);
  }

  const data: any = await response.json();
  const content = data.choices?.[0]?.message?.content || "[]";

  // Parse AI response
  let analyses: ChatAnalysis[];
  try {
    // Strip markdown code fences if present
    const cleaned = content.replace(/```json?\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(cleaned);
    analyses = parsed.map((item: any) => ({
      chatId: item.chatId,
      chatTitle: item.chatTitle || "Unknown",
      importance: item.importance || "low",
      score: Math.max(0, Math.min(100, Number(item.score) || 0)),
      summary: item.summary || "",
      topics: Array.isArray(item.topics) ? item.topics : [],
      flags: Array.isArray(item.flags) ? item.flags : [],
      messageCount: previews.find(p => p.chatId === item.chatId)?.msgCount || 0,
    }));
  } catch (parseErr: any) {
    logger.error("Analyzer", "Failed to parse AI response", parseErr.message);
    logger.debug("Analyzer", "Raw response: " + content.substring(0, 500));
    throw new Error("Failed to parse AI analysis response");
  }

  // Sort by score descending
  analyses.sort((a, b) => b.score - a.score);

  const result: AnalysisResult = {
    timestamp: new Date().toISOString(),
    model: data.model || model,
    chats: analyses,
    totalAnalyzed: previews.length,
    durationMs: Date.now() - startTime,
  };

  lastAnalysis = result;
  logger.info("Analyzer", `Analyzed ${previews.length} chats in ${result.durationMs}ms`);

  return result;
}

/**
 * Quick analyze: auto-select top N most recent/active chats.
 */
export async function quickAnalyze(
  apiKey: string,
  topN: number = 20,
  model?: string,
): Promise<AnalysisResult> {
  const client = getClient();
  const dialogs = await client.getDialogs({ limit: topN });

  const chatIds = dialogs
    .filter(d => d.id && (d.unreadCount > 0 || d.message))
    .map(d => Number(d.id));

  return analyzeChats(apiKey, chatIds, model);
}
