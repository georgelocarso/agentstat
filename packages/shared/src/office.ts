import type { SessionSnapshot, SessionState } from './types.js';

export type OfficeState =
  | 'Idle'
  | 'Working'
  | 'Approval'
  | 'Reviewing'
  | 'Collaborating'
  | 'Offline'
  | 'Unknown';

export type OfficeRoom = 'Workspace' | 'Lounge';

export type RoomPosition =
  | 'assigned-desk'
  | 'review-desk'
  | 'meeting-area'
  | 'offline-station'
  | 'neutral-presence'
  | `lounge-seat-${number}`;

export type OfficeScope = 'grokbot' | 'all';

export interface OfficeBridgeStatus {
  state: 'working' | 'idle' | 'offline';
  detail?: string;
  pid?: number;
  lastSeenAt?: string;
}

export interface OfficeStation {
  id: string;
  name: string;
  role: string;
  description?: string;
  agentType: string;
  sessionState: SessionState;
  room: OfficeRoom;
  roomPosition: RoomPosition;
  state: OfficeState;
  currentTask: string;
  recentActivity: string;
  activity: string;
  seat: number;
  provenance: string;
  freshness: string;
  lastSeenAt: string;
  pinned?: boolean;
}

export interface OfficeSummary {
  declared: number;
  active: number;
  working: number;
  approval: number;
  idle: number;
  offline: number;
  unknown: number;
  bridge: OfficeBridgeStatus;
}

export interface OfficeSnapshot {
  scope: OfficeScope;
  stations: OfficeStation[];
  summary: OfficeSummary;
  fetchedAt: string;
}

export interface AgentLook {
  hair: string;
  skin: string;
  shirt: string;
  pants: string;
}

const HAIR = ['#1d293c', '#b54b45', '#6a4d8d', '#3b2a20', '#c9a24a', '#2f4f3a', '#8b5a2b', '#11151c'];
const SKIN = ['#e9b57d', '#c98e5a', '#f1c9a0', '#a8714a', '#dca06e'];
const SHIRT = ['#e6b34e', '#70bdcb', '#93ca67', '#e76f51', '#8f7ae6', '#f4a3b4', '#4f9c7a', '#d9534f', '#5a8dee', '#c7a17a'];
const PANTS = ['#36475d', '#374052', '#344349', '#4a3b2f', '#2f3a44', '#3d2f4a'];

/** Stable FNV-1a hash so each agent keeps the same character colours everywhere. */
export function hashAgentId(id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic pixel/3D character appearance derived from an agent's stable ID. */
export function agentLook(id: string): AgentLook {
  const hash = hashAgentId(id);
  return {
    hair: HAIR[hash % HAIR.length],
    skin: SKIN[(hash >>> 4) % SKIN.length],
    shirt: SHIRT[(hash >>> 8) % SHIRT.length],
    pants: PANTS[(hash >>> 12) % PANTS.length],
  };
}

function truncateText(text: string, max = 64): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

function roleLabelFor(agentType: string): string {
  switch (agentType) {
    case 'grokbot':
      return 'Grok Bot';
    case 'hermes':
      return 'Hermes Agent';
    case 'agy':
      return 'Antigravity CLI';
    case 'codex':
      return 'Codex CLI';
    case 'cursor':
      return 'Cursor CLI';
    case 'claude':
      return 'Claude Code';
    default:
      return agentType;
  }
}

function mapSessionToOffice(
  session: SessionSnapshot,
  seat: number,
): {
  state: OfficeState;
  room: OfficeRoom;
  roomPosition: RoomPosition;
  activity: string;
} {
  switch (session.state) {
    case 'waiting_approval':
      return {
        state: 'Approval',
        room: 'Workspace',
        roomPosition: 'review-desk',
        activity: session.promptSnippet
          ? `Approval: ${truncateText(session.promptSnippet, 54)}`
          : 'Needs approval',
      };
    case 'working':
      return {
        state: 'Working',
        room: 'Workspace',
        roomPosition: 'assigned-desk',
        activity: session.promptSnippet
          ? truncateText(session.promptSnippet, 60)
          : 'Working on a request',
      };
    case 'idle':
      return {
        state: 'Idle',
        room: 'Lounge',
        roomPosition: `lounge-seat-${seat}`,
        activity: 'On a break',
      };
    case 'completed':
      return {
        state: 'Idle',
        room: 'Lounge',
        roomPosition: `lounge-seat-${seat}`,
        activity: 'Completed · on a break',
      };
    case 'stale':
      // Grok Bot roster entries remain part of the user's persistent crew even after
      // the 1-hour registry sweep; show them resting in the Lounge instead of vanishing.
      if (session.agentType === 'grokbot') {
        return {
          state: 'Idle',
          room: 'Lounge',
          roomPosition: `lounge-seat-${seat}`,
          activity: 'Away · quiet > 1h',
        };
      }
      return {
        state: 'Offline',
        room: 'Workspace',
        roomPosition: 'offline-station',
        activity: 'Inactive > 1h',
      };
    case 'crashed':
    default:
      return {
        state: 'Offline',
        room: 'Workspace',
        roomPosition: 'offline-station',
        activity: 'Crashed',
      };
  }
}

function deriveBridgeStatus(sessions: SessionSnapshot[]): OfficeBridgeStatus {
  const bridge = sessions.find((s) => s.sessionId === 'grokbot_local');
  if (!bridge) {
    return { state: 'offline', detail: 'Local-exec bridge not detected' };
  }
  if (bridge.state === 'working') {
    return {
      state: 'working',
      detail: bridge.outputSnippet,
      pid: bridge.pid,
      lastSeenAt: bridge.lastSeenAt,
    };
  }
  if (bridge.state === 'idle') {
    return {
      state: 'idle',
      detail: bridge.outputSnippet,
      pid: bridge.pid,
      lastSeenAt: bridge.lastSeenAt,
    };
  }
  return {
    state: 'offline',
    detail: bridge.outputSnippet || 'Local-exec bridge offline',
    pid: bridge.pid,
    lastSeenAt: bridge.lastSeenAt,
  };
}

export function isActiveOfficeState(state: OfficeState): boolean {
  return state === 'Working' || state === 'Approval' || state === 'Reviewing' || state === 'Collaborating';
}

export interface BuildOfficeOptions {
  scope?: OfficeScope;
  now?: string;
  archivedSessionIds?: ReadonlySet<string>;
  hiddenSessionIds?: ReadonlySet<string>;
}

/**
 * Maps AgentStat's live SessionSnapshots into a Ruang-compatible OfficeSnapshot.
 * GrokBot roster bots (`grokbot_<id>`) each occupy a deterministic station; the
 * machine-level `grokbot_local` bridge is surfaced separately in `summary.bridge`.
 */
export function buildOfficeSnapshot(
  sessions: SessionSnapshot[],
  options: BuildOfficeOptions = {},
): OfficeSnapshot {
  const scope: OfficeScope = options.scope ?? 'grokbot';
  const fetchedAt = options.now ?? new Date().toISOString();
  const bridge = deriveBridgeStatus(sessions);

  const visibleSessions = sessions
    .filter((s) => {
      if (s.sessionId === 'grokbot_local') return false;
      if (s.archived || options.archivedSessionIds?.has(s.sessionId)) return false;
      if (options.hiddenSessionIds?.has(s.sessionId)) return false;
      if (scope === 'grokbot') return s.agentType === 'grokbot';
      return true;
    })
    .sort((a, b) => a.project.localeCompare(b.project) || a.sessionId.localeCompare(b.sessionId));

  const stations: OfficeStation[] = visibleSessions.map((session, index) => {
    const seat = index + 1;
    const mapped = mapSessionToOffice(session, seat);
    const provenance =
      session.agentType === 'grokbot'
        ? `Grok Bot sand-client-persistence (${session.state})`
        : `${roleLabelFor(session.agentType)} session (${session.state})`;

    return {
      id: session.sessionId,
      name: session.project,
      role: roleLabelFor(session.agentType),
      ...(session.description ? { description: session.description } : {}),
      agentType: session.agentType,
      sessionState: session.state,
      room: mapped.room,
      roomPosition: mapped.roomPosition,
      state: mapped.state,
      currentTask: session.promptSnippet || 'No recent prompt',
      recentActivity: session.outputSnippet || 'No recent output',
      activity: mapped.activity,
      seat,
      provenance,
      freshness: `Last seen ${session.lastSeenAt}`,
      lastSeenAt: session.lastSeenAt,
      pinned: session.pinned,
    };
  });

  const working = stations.filter((s) => s.state === 'Working').length;
  const approval = stations.filter((s) => s.state === 'Approval' || s.state === 'Reviewing').length;
  const collaborating = stations.filter((s) => s.state === 'Collaborating').length;
  const idle = stations.filter((s) => s.state === 'Idle').length;
  const offline = stations.filter((s) => s.state === 'Offline').length;
  const unknown = stations.filter((s) => s.state === 'Unknown').length;

  return {
    scope,
    stations,
    summary: {
      declared: stations.length,
      active: working + approval + collaborating,
      working,
      approval,
      idle,
      offline,
      unknown,
      bridge,
    },
    fetchedAt,
  };
}
