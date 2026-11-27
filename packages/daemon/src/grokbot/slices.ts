import type { SessionState } from '@agentstat/shared';
import { scrubSecrets } from '@agentstat/shared';

/**
 * Grok Bot's cloud sessions are not stored locally as files, but the desktop client keeps
 * encrypted-agnostic "slice" snapshots in `<appData>/Grok Bot/sand-client-persistence/*.blob`:
 *
 * - `sand.client.slice.account.<account>.roster.last-roster` — every Bot with name, description,
 *   last activity, last entry, unread counts and `awaitingUserResponse`.
 * - `sand.client.slice.account.<account>.transcript.replicas.<botId>` — a replica of the chat
 *   transcript: user entries (`kind: "message"`, `role: "user"`) and bot replies
 *   (`kind: "send-message"`, `message.content`).
 *
 * Slice file names are base32-encoded, percent-encoded keys. Values are plain JSON.
 */

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/**
 * How long a bot may be believed to be "working on" an unanswered prompt after its last
 * observed activity. If no reply lands in the local replica within this window, the
 * conversation is treated as answered elsewhere (or dead) and the bot degrades to idle
 * instead of showing `Working` forever.
 */
export const UNANSWERED_WORK_WINDOW_MS = 10 * 60 * 1000;

export interface GrokBotRosterRow {
  id: string;
  name: string;
  description?: string;
  lastActivityAt?: number;
  updatedAt?: number;
  awaitingUserResponse?: unknown;
  lastEntry?: { kind?: string; text?: string };
  isHiddenFromSidebar?: boolean;
}

export interface GrokBotTranscriptEntry {
  kind: string;
  role?: string;
  content?: string;
  isStreaming?: boolean;
  timestampMs?: number;
  seq?: number;
  message?: { type?: string; content?: string };
}

export interface GrokBotSessionDerivation {
  state: SessionState;
  description?: string;
  promptSnippet?: string;
  outputSnippet?: string;
}

/** Decodes a `*.blob` file name back into its slice key. */
export function decodeSliceKey(fileName: string): string | null {
  const base = fileName.replace(/\.blob$/i, '');
  if (!base) return null;
  let bits = '';
  for (const char of base.toLowerCase()) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    bits += index.toString(2).padStart(5, '0');
  }
  let decoded = '';
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    decoded += String.fromCharCode(parseInt(bits.slice(i, i + 8), 2));
  }
  try {
    return decodeURIComponent(decoded);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/**
 * Parses the roster slice blob. Returns `null` when the blob does not have the expected
 * top-level shape (a failed parse is distinct from a valid empty roster) and skips
 * malformed rows so one bad row never blanks every bot.
 */
export function parseRoster(raw: unknown): GrokBotRosterRow[] | null {
  const rows = asRecord(asRecord(raw)?.value)?.rows;
  if (!Array.isArray(rows)) return null;

  const parsed: GrokBotRosterRow[] = [];
  for (const row of rows) {
    const record = asRecord(row);
    if (!record) continue;
    if (typeof record.id !== 'string' || typeof record.name !== 'string') continue;
    const lastEntry = asRecord(record.lastEntry);
    parsed.push({
      id: record.id,
      name: record.name,
      description: typeof record.description === 'string' ? record.description : undefined,
      lastActivityAt: typeof record.lastActivityAt === 'number' ? record.lastActivityAt : undefined,
      updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : undefined,
      awaitingUserResponse: record.awaitingUserResponse,
      lastEntry: lastEntry
        ? {
            kind: typeof lastEntry.kind === 'string' ? lastEntry.kind : undefined,
            text: typeof lastEntry.text === 'string' ? lastEntry.text : undefined,
          }
        : undefined,
      isHiddenFromSidebar: Boolean(record.isHiddenFromSidebar),
    });
  }
  return parsed;
}

/**
 * Parses a transcript replica blob. Returns `null` when the blob does not have the
 * expected top-level shape; malformed entries are skipped individually.
 */
export function parseTranscriptReplica(raw: unknown): GrokBotTranscriptEntry[] | null {
  const entries = asRecord(asRecord(raw)?.value)?.entries;
  if (!Array.isArray(entries)) return null;

  const parsed: GrokBotTranscriptEntry[] = [];
  for (const entry of entries) {
    const record = asRecord(entry);
    if (!record || typeof record.kind !== 'string') continue;
    const message = asRecord(record.message);
    parsed.push({
      kind: record.kind,
      role: typeof record.role === 'string' ? record.role : undefined,
      content: typeof record.content === 'string' ? record.content : undefined,
      isStreaming: typeof record.isStreaming === 'boolean' ? record.isStreaming : undefined,
      timestampMs: typeof record.timestampMs === 'number' ? record.timestampMs : undefined,
      seq: typeof record.seq === 'number' ? record.seq : undefined,
      message: message
        ? {
            type: typeof message.type === 'string' ? message.type : undefined,
            content: typeof message.content === 'string' ? message.content : undefined,
          }
        : undefined,
    });
  }
  return parsed;
}

function isProgressNoise(content: string): boolean {
  return content.startsWith('data:{') || content.includes('"event":"progress"');
}

function lastUserPrompt(entries: GrokBotTranscriptEntry[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === 'message' && entry.role === 'user' && typeof entry.content === 'string') {
      const content = entry.content.trim();
      if (!content || isProgressNoise(content)) continue;
      return content;
    }
  }
  return undefined;
}

function lastBotOutput(entries: GrokBotTranscriptEntry[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const content = typeof entry.message?.content === 'string' ? entry.message.content.trim() : '';
    if (entry.kind === 'send-message' && content) return content;
  }
  return undefined;
}

function awaitingSnippet(awaiting: unknown): string | undefined {
  if (!awaiting) return undefined;
  if (typeof awaiting === 'string') return awaiting;
  if (typeof awaiting === 'object') {
    const record = awaiting as Record<string, unknown>;
    for (const key of ['text', 'message', 'content', 'prompt', 'question']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    const nested = record.message;
    if (nested && typeof nested === 'object' && typeof (nested as Record<string, unknown>).content === 'string') {
      return (nested as Record<string, unknown>).content as string;
    }
  }
  return undefined;
}

/**
 * Derives the observable session state from the roster row plus its transcript replica.
 * Local evidence can only tell whether the last user message was answered; long cloud-side
 * runs after a reply still appear as idle.
 *
 * Guardrails against wrong `Working` states:
 * - An unanswered user prompt only maps to `working` while the bot's own activity
 *   (`lastActivityAt` / `updatedAt` / the prompt's timestamp) is recent. Older than
 *   `UNANSWERED_WORK_WINDOW_MS` it degrades to idle: the reply likely never reached the
 *   local replica. A prompt with no timestamp evidence at all keeps the legacy `working`
 *   behavior, since there is nothing to bound it against.
 * - If the roster's `lastEntry` says the bot replied while the replica still ends with the
 *   user message, the roster is trusted (protection against replication lag).
 * - A fresh replica `mtime` only maps to `working` when the caller reports entry growth
 *   (`entriesGrewSinceLastPoll`); sync/noise rewrites must not flip state.
 */
export function deriveGrokBotSession(params: {
  bot: GrokBotRosterRow;
  entries: GrokBotTranscriptEntry[];
  fileMtimeMs: number;
  nowMs: number;
  activityStreamMs?: number;
  entriesGrewSinceLastPoll?: boolean;
}): GrokBotSessionDerivation {
  const { bot, entries, fileMtimeMs, nowMs } = params;
  const activityStreamMs = params.activityStreamMs ?? 15_000;
  const entriesGrew = params.entriesGrewSinceLastPoll !== false;

  const prompt = lastUserPrompt(entries);
  const output = lastBotOutput(entries);
  const cleanDescription = bot.description ? scrubSecrets(bot.description.replace(/\s+/g, ' ').trim()).slice(0, 140) : undefined;
  const derivation: GrokBotSessionDerivation = {
    state: 'idle',
    description: cleanDescription || undefined,
    promptSnippet: prompt ? scrubSecrets(prompt.replace(/\s+/g, ' ').trim()).slice(0, 180) : undefined,
    outputSnippet: output ? scrubSecrets(output.replace(/\s+/g, ' ').trim()).slice(0, 240) : undefined,
  };

  if (bot.awaitingUserResponse) {
    derivation.state = 'waiting_approval';
    const snippet = awaitingSnippet(bot.awaitingUserResponse);
    if (snippet) {
      derivation.promptSnippet = scrubSecrets(snippet.replace(/\s+/g, ' ').trim()).slice(0, 180);
    }
    return derivation;
  }

  // Progress-noise entries (streamed `data:{...}` frames) trail real messages, so walk
  // backwards to the last meaningful entry before deciding whether the bot replied.
  let lastMeaningful: GrokBotTranscriptEntry | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === 'message') {
      if (isProgressNoise(entry.content || '')) continue;
      lastMeaningful = entry;
      break;
    }
    if (entry.kind === 'send-message') {
      lastMeaningful = entry;
      break;
    }
  }

  // Belt and braces: the roster's own last entry beats a lagging replica.
  const rosterSaysReplied = bot.lastEntry?.kind === 'send-message';

  if (
    lastMeaningful?.kind === 'message' &&
    lastMeaningful.role === 'user' &&
    !rosterSaysReplied
  ) {
    // The newest user message has no bot reply in the replica yet. Only believe the bot is
    // "working on it" while we can show its activity is recent; an old unanswered prompt
    // usually means the reply never got replicated.
    const lastActivityMs = Math.max(
      bot.lastActivityAt ?? 0,
      bot.updatedAt ?? 0,
      lastMeaningful.timestampMs ?? 0,
    );
    if (lastActivityMs === 0 || nowMs - lastActivityMs <= UNANSWERED_WORK_WINDOW_MS) {
      derivation.state = 'working';
    }
    return derivation;
  }

  if (entriesGrew && nowMs - fileMtimeMs <= activityStreamMs) {
    // The client is actively growing the transcript (streaming reply or new activity).
    // Mere touches (sync/unread bookkeeping) are filtered out by the growth requirement.
    derivation.state = 'working';
    return derivation;
  }

  return derivation;
}
