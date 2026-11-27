import { describe, it, expect } from 'vitest';
import { agentLook, buildOfficeSnapshot } from './office.js';
import type { SessionSnapshot } from './types.js';

const baseSession = (overrides: Partial<SessionSnapshot>): SessionSnapshot => ({
  sessionId: 'grokbot_bot-1',
  agentType: 'grokbot',
  state: 'idle',
  project: 'Implementor',
  displayPath: '~',
  startedAt: '2026-11-27T10:00:00.000Z',
  lastSeenAt: '2026-11-27T10:05:00.000Z',
  ...overrides,
});

describe('agentLook', () => {
  it('derives deterministic character colours from an agent id', () => {
    const a = agentLook('grokbot_123');
    const b = agentLook('grokbot_123');
    const c = agentLook('grokbot_456');

    expect(a).toEqual(b);
    expect(a.hair).toMatch(/^#[0-9a-f]{6}$/i);
    expect(a.shirt).toMatch(/^#[0-9a-f]{6}$/i);
    expect(c).not.toEqual(a);
  });
});

describe('buildOfficeSnapshot', () => {
  it('focuses on GrokBot roster bots by default and extracts grokbot_local as bridge status', () => {
    const sessions: SessionSnapshot[] = [
      baseSession({
        sessionId: 'grokbot_local',
        project: 'grokbot',
        state: 'working',
        outputSnippet: 'Bot executing locally (1 in flight)',
        pid: 4242,
      }),
      baseSession({
        sessionId: 'grokbot_b',
        project: 'Researcher',
        state: 'working',
        promptSnippet: 'Investigate latest logs',
        description: 'Deep web & repo researcher',
      }),
      baseSession({
        sessionId: 'grokbot_a',
        project: 'Approver',
        state: 'waiting_approval',
        promptSnippet: 'Approve pushing branch?',
      }),
      baseSession({
        sessionId: 'codex_1',
        agentType: 'codex',
        project: 'codex-repo',
        state: 'working',
      }),
    ];

    const snapshot = buildOfficeSnapshot(sessions, { now: '2026-11-27T10:10:00.000Z' });

    expect(snapshot.scope).toBe('grokbot');
    expect(snapshot.stations).toHaveLength(2);
    // Deterministic alphabetical seat order: Approver (1), Researcher (2)
    expect(snapshot.stations.map((s) => [s.seat, s.name, s.state, s.room])).toEqual([
      [1, 'Approver', 'Approval', 'Workspace'],
      [2, 'Researcher', 'Working', 'Workspace'],
    ]);
    expect(snapshot.stations[1].description).toBe('Deep web & repo researcher');
    expect(snapshot.stations[0].activity).toContain('Approval:');
    expect(snapshot.summary).toEqual({
      declared: 2,
      active: 2,
      working: 1,
      approval: 1,
      idle: 0,
      offline: 0,
      unknown: 0,
      bridge: {
        state: 'working',
        detail: 'Bot executing locally (1 in flight)',
        pid: 4242,
        lastSeenAt: '2026-11-27T10:05:00.000Z',
      },
    });
  });

  it('keeps stale GrokBot roster entries resting in the Lounge unless manually archived', () => {
    const sessions: SessionSnapshot[] = [
      baseSession({ sessionId: 'grokbot_stale', project: 'Quiet Bot', state: 'stale' }),
      baseSession({ sessionId: 'grokbot_arch', project: 'Archived Bot', state: 'idle', archived: true }),
    ];

    const snapshot = buildOfficeSnapshot(sessions);
    expect(snapshot.stations).toHaveLength(1);
    expect(snapshot.stations[0]).toMatchObject({
      name: 'Quiet Bot',
      state: 'Idle',
      room: 'Lounge',
      activity: 'Away · quiet > 1h',
    });
  });

  it('includes non-GrokBot sessions when scope is all, keeping stale non-GrokBots offline', () => {
    const sessions: SessionSnapshot[] = [
      baseSession({ sessionId: 'grokbot_1', project: 'Grok Alpha', state: 'idle' }),
      baseSession({ sessionId: 'hermes:coder', agentType: 'hermes', project: 'coder', state: 'working' }),
      baseSession({ sessionId: 'codex_old', agentType: 'codex', project: 'old-repo', state: 'stale' }),
    ];

    const snapshot = buildOfficeSnapshot(sessions, { scope: 'all' });
    expect(snapshot.stations.map((s) => [s.name, s.state])).toEqual([
      ['coder', 'Working'],
      ['Grok Alpha', 'Idle'],
      ['old-repo', 'Offline'],
    ]);
  });

  it('omits hiddenSessionIds and re-packs seats for visible bots', () => {
    const sessions: SessionSnapshot[] = [
      baseSession({ sessionId: 'grokbot_1', project: 'Alpha', state: 'idle' }),
      baseSession({ sessionId: 'grokbot_2', project: 'Beta', state: 'working' }),
      baseSession({ sessionId: 'grokbot_3', project: 'Gamma', state: 'idle' }),
    ];

    const snapshot = buildOfficeSnapshot(sessions, {
      hiddenSessionIds: new Set(['grokbot_1']),
    });
    expect(snapshot.stations.map((s) => [s.seat, s.name, s.state])).toEqual([
      [1, 'Beta', 'Working'],
      [2, 'Gamma', 'Idle'],
    ]);
    expect(snapshot.summary.declared).toBe(2);
    expect(snapshot.summary.working).toBe(1);
    expect(snapshot.summary.idle).toBe(1);
  });
});
