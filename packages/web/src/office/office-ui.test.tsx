// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSnapshot } from '@agentstat/shared';
import { OfficeView } from './OfficeView';
import { App } from '../App';

const testEnv = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean };
testEnv.IS_REACT_ACT_ENVIRONMENT = true;

const grokSessions: SessionSnapshot[] = [
  {
    sessionId: 'grokbot_alpha',
    agentType: 'grokbot',
    state: 'working',
    project: 'Implementor',
    displayPath: '~',
    description: 'Fast local debugger',
    promptSnippet: 'Fix visual office tests',
    outputSnippet: 'Running test suite now.',
    startedAt: '2026-11-27T10:00:00.000Z',
    lastSeenAt: '2026-11-27T10:05:00.000Z',
  },
  {
    sessionId: 'grokbot_beta',
    agentType: 'grokbot',
    state: 'waiting_approval',
    project: 'Reviewer',
    displayPath: '~',
    promptSnippet: 'Approve merging PR #42?',
    outputSnippet: 'Ready to merge.',
    startedAt: '2026-11-27T10:01:00.000Z',
    lastSeenAt: '2026-11-27T10:06:00.000Z',
  },
  {
    sessionId: 'grokbot_gamma',
    agentType: 'grokbot',
    state: 'idle',
    project: 'Researcher',
    displayPath: '~',
    startedAt: '2026-11-27T09:00:00.000Z',
    lastSeenAt: '2026-11-27T09:30:00.000Z',
  },
  {
    sessionId: 'grokbot_local',
    agentType: 'grokbot',
    state: 'idle',
    project: 'grokbot',
    displayPath: '~',
    outputSnippet: 'Local-exec bridge connected; no bot command running',
    pid: 9001,
    startedAt: '2026-11-27T09:00:00.000Z',
    lastSeenAt: '2026-11-27T10:06:00.000Z',
  },
  {
    sessionId: 'codex_other',
    agentType: 'codex',
    state: 'working',
    project: 'codex-cli-task',
    displayPath: '~/code',
    startedAt: '2026-11-27T10:00:00.000Z',
    lastSeenAt: '2026-11-27T10:06:00.000Z',
  },
];

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('OfficeView (GrokBot-first Visual Office)', () => {
  it('renders GrokBot crew in 2D Workspace/Lounge, surfaces bridge in HUD, and switches scope to All', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <OfficeView
          sessions={grokSessions}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    expect(host.textContent).toContain('2/3');
    expect(host.textContent).toContain('Working1');
    expect(host.textContent).toContain('1 pending');
    expect(host.textContent).toContain('Connected');

    // WebGL is unavailable in jsdom: 2D button is active, 3D button is disabled and not active
    const btn2d = [...host.querySelectorAll<HTMLButtonElement>('.view-toggle button')].find(
      (b) => b.textContent === '2D',
    )!;
    const btn3d = [...host.querySelectorAll<HTMLButtonElement>('.view-toggle button')].find(
      (b) => b.textContent === '3D',
    )!;
    expect(btn2d.getAttribute('aria-pressed')).toBe('true');
    expect(btn3d.disabled).toBe(true);
    expect(btn3d.getAttribute('aria-pressed')).toBe('false');

    expect(host.textContent).toContain('Implementor');
    expect(host.textContent).toContain('Reviewer');
    expect(host.textContent).not.toContain('codex-cli-task');

    const loungeTab = [...host.querySelectorAll<HTMLButtonElement>('.room-tabs button')].find((b) =>
      b.textContent?.includes('Lounge'),
    )!;
    await act(async () => {
      loungeTab.click();
    });
    expect(host.textContent).toContain('Researcher');

    const allButton = [...host.querySelectorAll<HTMLButtonElement>('.view-toggle button')].find(
      (b) => b.textContent === 'All',
    )!;
    await act(async () => {
      allButton.click();
    });
    expect(host.textContent).toContain('3/4');

    await act(async () => {
      root.unmount();
    });
  });

  it('opens native detail dialog with GrokBot description and approval controls', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ status: 'ok' }), { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);

    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <OfficeView
          sessions={grokSessions}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    const reviewerBtn = host.querySelector<HTMLButtonElement>('[aria-label^="Reviewer."]')!;
    await act(async () => {
      reviewerBtn.click();
    });

    const dialog = host.querySelector<HTMLDialogElement>('dialog.office-dialog')!;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('Reviewer');
    expect(dialog.textContent).toContain('Approve merging PR #42?');

    const approveBtn = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Approve (yes)'),
    )!;
    await act(async () => {
      approveBtn.click();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sessions/grokbot_beta/respond',
      expect.objectContaining({ method: 'POST' }),
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('supports keyboard arrow navigation across Crew, Stats, and Activity panel tabs', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <OfficeView
          sessions={grokSessions}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    const panelBtn = host.querySelector<HTMLButtonElement>('.panel-toggle')!;
    await act(async () => {
      panelBtn.click();
    });

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('.panel-tabs [role="tab"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(['Crew', 'Stats', 'Activity']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    tabs[0].focus();
    await act(async () => {
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('GrokBot Local Bridge');

    await act(async () => {
      tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('RECENT BOT ACTIVITY');

    await act(async () => {
      root.unmount();
    });
  });

  it('switches between Cards and Office views in App', async () => {
    class MockEventSource {
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: 'initial_snapshot', data: grokSessions }) });
        });
      }
      close() {}
    }
    vi.stubGlobal('EventSource', MockEventSource);

    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);

    await act(async () => {
      root.render(<App />);
      await Promise.resolve();
    });

    const officeBtn = [...host.querySelectorAll<HTMLButtonElement>('header button')].find((b) =>
      b.textContent?.includes('Office'),
    )!;
    await act(async () => {
      officeBtn.click();
    });

    expect(host.querySelector('.office-stage')).not.toBeNull();
    expect(host.textContent).toContain('Implementor');

    await act(async () => {
      root.unmount();
    });
  });

  it('omits manually archived sessions passed via archivedSessionIds', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);

    await act(async () => {
      root.render(
        <OfficeView
          sessions={grokSessions}
          pinnedSessionIds={new Set()}
          archivedSessionIds={new Set(['grokbot_alpha'])}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    expect(host.textContent).toContain('1/2');
    expect(host.textContent).not.toContain('Implementor');
    expect(host.textContent).toContain('Reviewer');

    await act(async () => {
      root.unmount();
    });
  });

  it('lets users select which agents appear in Office view and persists the selection', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    let root = createRoot(host);

    await act(async () => {
      root.render(
        <OfficeView
          sessions={grokSessions}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    const pickerTrigger = host.querySelector<HTMLButtonElement>('.picker-trigger')!;
    expect(pickerTrigger.textContent).toContain('Bots 3/3');

    await act(async () => {
      pickerTrigger.click();
    });

    const checkboxes = [...host.querySelectorAll<HTMLInputElement>('.picker-list input[type="checkbox"]')];
    expect(checkboxes).toHaveLength(3);

    // Filter down to active-only hides Researcher (idle) from Office floor
    const activeOnlyBtn = [...host.querySelectorAll<HTMLButtonElement>('.picker-bulk button')].find(
      (b) => b.textContent === 'Active only',
    )!;
    await act(async () => {
      activeOnlyBtn.click();
    });

    expect(pickerTrigger.textContent).toContain('Bots 2/3');
    expect(window.localStorage.getItem('agentstat_office_hidden_ids')).toBe(
      JSON.stringify(['grokbot_gamma']),
    );

    // Close picker via Escape and confirm focus returns to trigger button
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('.office-agent-picker')).toBeNull();
    expect(document.activeElement).toBe(pickerTrigger);

    // Remount persists hidden state
    await act(async () => {
      root.unmount();
    });
    root = createRoot(host);
    await act(async () => {
      root.render(
        <OfficeView
          sessions={grokSessions}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });
    expect(host.querySelector('.picker-trigger')?.textContent).toContain('Bots 2/3');

    // Also test hiding a visible bot directly from its Detail Dialog
    const implementorBtn = host.querySelector<HTMLButtonElement>('[aria-label^="Implementor."]')!;
    await act(async () => {
      implementorBtn.click();
    });
    const hideBtn = host.querySelector<HTMLButtonElement>(
      'dialog.office-dialog button[aria-label="Hide Implementor from Office"]',
    )!;
    await act(async () => {
      hideBtn.click();
    });
    expect(host.querySelector('.picker-trigger')?.textContent).toContain('Bots 1/3');
    expect(host.querySelector('dialog.office-dialog')?.hasAttribute('open')).toBe(false);

    await act(async () => {
      root.unmount();
    });
  });

  it('updates OfficeView in real time when a GrokBot transitions from idle to working', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);

    const idleLucee: SessionSnapshot[] = [
      {
        sessionId: 'grokbot_lucee',
        agentType: 'grokbot',
        state: 'idle',
        project: 'WOEX-BOT-Lucee-6',
        displayPath: '~',
        startedAt: '2026-11-27T09:00:00.000Z',
        lastSeenAt: '2026-11-27T09:30:00.000Z',
      },
    ];

    await act(async () => {
      root.render(
        <OfficeView
          sessions={idleLucee}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    expect(host.querySelector('[aria-label^="WOEX-BOT-Lucee-6. Idle"]')).not.toBeNull();
    expect(host.querySelector('.hud-chip.good b')?.textContent).toBe('0');

    const workingLucee: SessionSnapshot[] = [
      {
        ...idleLucee[0],
        state: 'working',
        promptSnippet: 'Checking TLS certs',
        lastSeenAt: '2026-11-27T10:07:00.000Z',
      },
    ];

    await act(async () => {
      root.render(
        <OfficeView
          sessions={workingLucee}
          pinnedSessionIds={new Set()}
          onTogglePinned={vi.fn()}
          onArchiveSessions={vi.fn()}
          initialView="2d"
        />,
      );
    });

    expect(host.querySelector('.hud-chip.good b')?.textContent).toBe('1');
    expect(host.querySelector('[aria-label^="WOEX-BOT-Lucee-6. Working"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});
