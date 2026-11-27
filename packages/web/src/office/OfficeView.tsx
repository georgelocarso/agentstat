import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  agentLook,
  buildOfficeSnapshot,
  isActiveOfficeState,
  type OfficeRoom,
  type OfficeScope,
  type OfficeStation,
  type SessionSnapshot,
} from '@agentstat/shared';
import { PixelCharacter } from './PixelCharacter';
import { OfficeDetailDialog } from './OfficeDetailDialog';
import { officeStateBadge, officeStateLabel } from './office-state';
import { readStorage, writeStorage } from '../utils/storage';
import './office.css';

const Office3D = lazy(() => import('./Office3D'));
type OfficeViewMode = '2d' | '3d';
type PanelTab = 'Crew' | 'Stats' | 'Activity';

const ROOMS: OfficeRoom[] = ['Workspace', 'Lounge'];
const PANEL_TABS: PanelTab[] = ['Crew', 'Stats', 'Activity'];

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function storedOfficeView(): OfficeViewMode {
  return readStorage('agentstat_office_view') === '2d' ? '2d' : '3d';
}

function storedOfficeScope(): OfficeScope {
  return readStorage('agentstat_office_scope') === 'all' ? 'all' : 'grokbot';
}

const HIDDEN_STORAGE_KEY = 'agentstat_office_hidden_ids';

function storedPanel(): PanelTab | undefined {
  const value = readStorage('agentstat_office_panel');
  return PANEL_TABS.find((tab) => tab === value);
}

function storedHiddenIds(): Set<string> {
  const raw = readStorage(HIDDEN_STORAGE_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

interface OfficeViewProps {
  sessions: SessionSnapshot[];
  token?: string;
  pinnedSessionIds: Set<string>;
  archivedSessionIds?: ReadonlySet<string>;
  onTogglePinned: (sessionId: string) => void;
  onArchiveSessions: (sessionIds: string[]) => void;
  initialView?: OfficeViewMode;
}

export function OfficeView({
  sessions,
  token,
  pinnedSessionIds,
  archivedSessionIds,
  onTogglePinned,
  onArchiveSessions,
  initialView,
}: OfficeViewProps) {
  const [scope, setScope] = useState<OfficeScope>(() =>
    typeof window === 'undefined' ? 'grokbot' : storedOfficeScope(),
  );
  const [view, setView] = useState<OfficeViewMode>(() =>
    initialView ?? (typeof window === 'undefined' ? '2d' : storedOfficeView()),
  );
  const [webgl] = useState(() => (typeof document === 'undefined' ? false : webglAvailable()));
  const [chosenRoom, setChosenRoom] = useState<OfficeRoom | undefined>();
  const [panel, setPanel] = useState<PanelTab | undefined>(() =>
    typeof window === 'undefined' ? undefined : storedPanel(),
  );
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [hiddenSessionIds, setHiddenSessionIds] = useState<Set<string>>(() =>
    typeof window === 'undefined' ? new Set() : storedHiddenIds(),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pickerWrapRef = useRef<HTMLDivElement | null>(null);
  const pickerBtnRef = useRef<HTMLButtonElement | null>(null);
  const pickerId = useId();
  const searchInputId = useId();

  const chooseScope = (next: OfficeScope) => {
    setScope(next);
    writeStorage('agentstat_office_scope', next);
  };

  const chooseView = (next: OfficeViewMode) => {
    setView(next);
    writeStorage('agentstat_office_view', next);
  };

  const choosePanel = (next: PanelTab | undefined) => {
    setPanel(next);
    writeStorage('agentstat_office_panel', next ?? 'closed');
  };

  const updateHiddenSessionIds = (updater: (prev: Set<string>) => Set<string>) => {
    setHiddenSessionIds((prev) => {
      const next = updater(prev);
      writeStorage(HIDDEN_STORAGE_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const toggleHiddenSession = (sessionId: string) => {
    updateHiddenSessionIds((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  };

  const hideSessionFromOffice = (sessionId: string) => {
    updateHiddenSessionIds((prev) => {
      const next = new Set(prev);
      next.add(sessionId);
      return next;
    });
    setSelectedId((curr) => (curr === sessionId ? undefined : curr));
  };

  const scopeRoster = useMemo(() => {
    const matching = sessions.filter(
      (s) =>
        !s.archived &&
        !archivedSessionIds?.has(s.sessionId) &&
        s.sessionId !== 'grokbot_local' &&
        (scope === 'all' || s.agentType === 'grokbot'),
    );
    const rank = (s: SessionSnapshot) =>
      s.state === 'waiting_approval' ? 0 : s.state === 'working' ? 1 : 2;
    return matching.sort(
      (a, b) => rank(a) - rank(b) || (a.project || a.sessionId).localeCompare(b.project || b.sessionId),
    );
  }, [sessions, archivedSessionIds, scope]);

  const showAllScopeBots = () => {
    updateHiddenSessionIds((prev) => {
      const next = new Set(prev);
      for (const s of scopeRoster) next.delete(s.sessionId);
      return next;
    });
  };

  const showActiveOnlyScopeBots = () => {
    updateHiddenSessionIds((prev) => {
      const next = new Set(prev);
      for (const s of scopeRoster) {
        if (s.state === 'working' || s.state === 'waiting_approval') {
          next.delete(s.sessionId);
        } else {
          next.add(s.sessionId);
        }
      }
      return next;
    });
  };

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!pickerWrapRef.current?.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPickerOpen(false);
        pickerBtnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pickerOpen]);

  const visibleScopeCount = scopeRoster.filter((s) => !hiddenSessionIds.has(s.sessionId)).length;
  const hiddenScopeCount = scopeRoster.length - visibleScopeCount;
  const normalizedQuery = pickerQuery.trim().toLowerCase();
  const filteredRoster = normalizedQuery
    ? scopeRoster.filter((s) => {
        const name = (s.project || s.sessionId).toLowerCase();
        return name.includes(normalizedQuery) || s.sessionId.toLowerCase().includes(normalizedQuery);
      })
    : scopeRoster;

  const office = useMemo(
    () => buildOfficeSnapshot(sessions, { scope, archivedSessionIds, hiddenSessionIds }),
    [sessions, scope, archivedSessionIds, hiddenSessionIds],
  );
  const otherAgentCount = useMemo(
    () => sessions.filter((s) => s.agentType !== 'grokbot' && !s.archived && !archivedSessionIds?.has(s.sessionId)).length,
    [sessions, archivedSessionIds],
  );

  const show3d = view === '3d' && webgl;
  const effectiveView: OfficeViewMode = show3d ? '3d' : '2d';
  const counts = Object.fromEntries(
    ROOMS.map((item) => [item, office.stations.filter((station) => station.room === item).length]),
  ) as Record<OfficeRoom, number>;
  const room: OfficeRoom =
    chosenRoom ?? (counts.Workspace === 0 && counts.Lounge > 0 ? 'Lounge' : 'Workspace');
  const roomStations = office.stations.filter((station) => station.room === room);
  const selectedStation = office.stations.find((station) => station.id === selectedId) ?? null;
  const selectedSession = sessions.find((session) => session.sessionId === selectedId);
  const deskCount = Math.max(office.stations.length, 3);

  const selectStation = (station: OfficeStation) => {
    setSelectedId(station.id);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!panel) return;
    const currentIndex = PANEL_TABS.indexOf(panel);
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % PANEL_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + PANEL_TABS.length) % PANEL_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = PANEL_TABS.length - 1;
    if (nextIndex >= 0) {
      event.preventDefault();
      choosePanel(PANEL_TABS[nextIndex]);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  const stationButton2d = (station: OfficeStation) => {
    const badge = officeStateBadge(station.state);
    const busy = isActiveOfficeState(station.state);
    return (
      <button
        type="button"
        className={`pixel-station ${station.roomPosition} state-${station.state.toLowerCase()}`}
        key={station.id}
        onClick={() => selectStation(station)}
        aria-label={`${station.name}. ${officeStateLabel(station)}${station.activity ? `: ${station.activity}` : ''}. Open station details.`}
      >
        {busy && station.activity && (
          <span className={`speech${station.state === 'Approval' ? ' speech-approval' : ''}`} aria-hidden="true">
            {station.activity}
          </span>
        )}
        {!busy && station.state === 'Idle' && station.activity && (
          <span className="speech speech-idle" aria-hidden="true">
            {station.activity}
          </span>
        )}
        <span className="pixel-station-name">{station.name}</span>
        <span className={`office-badge ${badge.tone}`}>{station.state}</span>
        <PixelCharacter agentId={station.id} />
      </button>
    );
  };

  const crewRow = (station: OfficeStation) => {
    const badge = officeStateBadge(station.state);
    return (
      <button
        type="button"
        className="crew-row"
        key={station.id}
        onClick={() => selectStation(station)}
        aria-label={`Details for ${station.name}: ${officeStateLabel(station)}`}
      >
        <PixelCharacter agentId={station.id} />
        <span>
          <strong>{station.name}</strong>
          <small>{station.activity || station.description || station.role}</small>
        </span>
        <span className={`office-badge ${badge.tone}`}>{station.state}</span>
      </button>
    );
  };

  const bridgeLabel =
    office.summary.bridge.state === 'working'
      ? 'Executing'
      : office.summary.bridge.state === 'idle'
        ? 'Connected'
        : 'Offline';
  const bridgeTone =
    office.summary.bridge.state === 'working'
      ? 'warn'
      : office.summary.bridge.state === 'idle'
        ? 'good'
        : undefined;

  return (
    <section className={`office-stage view-${show3d ? '3d' : '2d'}`} aria-label="Visual Office">
      <div className="office-hud" role="list" aria-label="Office statistics">
        <div role="listitem">
          <span className="hud-chip">
            <span>Crew active</span>
            <b>
              {office.summary.active}/{office.summary.declared}
            </b>
          </span>
        </div>
        <div role="listitem">
          <span className="hud-chip good">
            <span>Working</span>
            <b>{office.summary.working}</b>
          </span>
        </div>
        {office.summary.approval > 0 && (
          <div role="listitem">
            <button
              type="button"
              className="hud-chip warn"
              onClick={() => {
                const pending = office.stations.find((s) => s.state === 'Approval');
                if (pending) selectStation(pending);
              }}
            >
              <span>Approval</span>
              <b>{office.summary.approval} pending</b>
            </button>
          </div>
        )}
        <div role="listitem">
          <span className="hud-chip">
            <span>Idle</span>
            <b>{office.summary.idle}</b>
          </span>
        </div>
        <div role="listitem">
          <span
            className={`hud-chip${bridgeTone ? ` ${bridgeTone}` : ''}`}
            title={office.summary.bridge.detail || 'Grok Bot local-exec bridge'}
          >
            <span>Bridge</span>
            <b>{bridgeLabel}</b>
          </span>
        </div>
      </div>

      <div className="office-stage-tools">
        <div className="view-toggle" role="group" aria-label="Agent scope">
          {(
            [
              ['grokbot', 'GrokBot'],
              ['all', 'All'],
            ] as const
          ).map(([value, label]) => (
            <button
              type="button"
              key={value}
              className={scope === value ? 'active' : ''}
              aria-pressed={scope === value}
              onClick={() => chooseScope(value)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="view-toggle" role="group" aria-label="Office view">
          {(['2d', '3d'] as const).map((item) => (
            <button
              type="button"
              key={item}
              className={effectiveView === item ? 'active' : ''}
              aria-pressed={effectiveView === item}
              onClick={() => chooseView(item)}
              disabled={item === '3d' && !webgl}
              title={item === '3d' && !webgl ? 'WebGL is not available in this browser' : undefined}
            >
              {item.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="office-picker-wrap" ref={pickerWrapRef}>
          <button
            ref={pickerBtnRef}
            type="button"
            className={`picker-trigger${pickerOpen ? ' active' : ''}`}
            aria-expanded={pickerOpen}
            aria-controls={pickerId}
            aria-label={`Select agents shown in office (${visibleScopeCount} of ${scopeRoster.length} shown)`}
            onClick={() => setPickerOpen((open) => !open)}
          >
            Bots {visibleScopeCount}/{scopeRoster.length}
          </button>

          {pickerOpen && (
            <div
              id={pickerId}
              className="office-agent-picker"
              role="region"
              aria-label="Visible office agents"
            >
              <div className="picker-head">
                <strong>Visible in Office</strong>
                <span>
                  {visibleScopeCount} of {scopeRoster.length}
                </span>
              </div>
              <div role="search" className="picker-search">
                <label className="picker-sr-only" htmlFor={searchInputId}>
                  Filter agents by name
                </label>
                <input
                  id={searchInputId}
                  type="search"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Filter bots..."
                />
              </div>
              <div className="picker-bulk">
                <button type="button" onClick={showAllScopeBots} disabled={hiddenScopeCount === 0}>
                  Show all
                </button>
                <button
                  type="button"
                  onClick={showActiveOnlyScopeBots}
                  disabled={scopeRoster.length === 0}
                >
                  Active only
                </button>
              </div>
              {filteredRoster.length === 0 ? (
                <p className="picker-empty">No matching agents in current scope.</p>
              ) : (
                <ul className="picker-list">
                  {filteredRoster.map((session) => {
                    const shown = !hiddenSessionIds.has(session.sessionId);
                    const look = agentLook(session.sessionId);
                    const name = session.project || session.sessionId;
                    const stateLabel =
                      session.state === 'working'
                        ? 'Working'
                        : session.state === 'waiting_approval'
                          ? 'Approval'
                          : session.state === 'completed'
                            ? 'Done'
                            : session.state === 'crashed'
                              ? 'Offline'
                              : 'Idle';
                    return (
                      <li key={session.sessionId}>
                        <label className={`picker-item${shown ? ' is-shown' : ''}`}>
                          <input
                            type="checkbox"
                            checked={shown}
                            onChange={() => toggleHiddenSession(session.sessionId)}
                          />
                          <span
                            className="picker-swatch"
                            style={{ '--swatch': look.shirt } as CSSProperties}
                            aria-hidden="true"
                          />
                          <span className="picker-name">{name}</span>
                          <span className={`picker-state state-${stateLabel.toLowerCase()}`}>
                            {stateLabel}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`panel-toggle${panel ? ' active' : ''}`}
          aria-expanded={Boolean(panel)}
          onClick={() => choosePanel(panel ? undefined : 'Crew')}
        >
          ◧ Panel
        </button>
      </div>

      <div className="office-canvas">
        {show3d ? (
          <SceneBoundary
            fallback={
              <section className="office-empty-card">
                <h2>3D view unavailable</h2>
                <p>The 3D office could not start on this device. Switch to 2D view.</p>
                <button type="button" className="office-btn-approve" onClick={() => chooseView('2d')}>
                  Switch to 2D
                </button>
              </section>
            }
          >
            <Suspense fallback={<div className="office-loading">Loading the 3D office…</div>}>
              <Office3D stations={office.stations} onSelect={(station) => selectStation(station)} />
            </Suspense>
          </SceneBoundary>
        ) : (
          <>
            <div className="room-tabs" role="tablist" aria-label="Office rooms">
              {ROOMS.map((item) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={room === item}
                  className={room === item ? 'active' : ''}
                  onClick={() => setChosenRoom(item)}
                  key={item}
                >
                  {item} <span className="room-count">{counts[item]}</span>
                </button>
              ))}
            </div>

            <div className="room-scroll">
              <section className={`pixel-room flow ${room.toLowerCase()}`} aria-label={`${room} room`}>
                <div className="room-label">
                  <span>{room}</span>
                  <small>
                    {room === 'Workspace'
                      ? `${deskCount} HOT DESK${deskCount === 1 ? '' : 'S'} + MEETING ROOM`
                      : 'QUIET BREAK AREA'}
                  </small>
                </div>

                {room === 'Workspace' ? (
                  <>
                    <div className="flow-desks">
                      {Array.from({ length: deskCount }, (_, index) => {
                        const atDesk = roomStations.find(
                          (station) => station.seat === index + 1 && station.roomPosition !== 'meeting-area',
                        );
                        return (
                          <div className="flow-desk-cell" key={index}>
                            {atDesk && stationButton2d(atDesk)}
                            <div
                              className={`ws-desk${atDesk && atDesk.state !== 'Offline' ? ' occupied' : ''}`}
                              aria-hidden="true"
                            >
                              <i />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flow-meeting">
                      <div className="meeting-table" aria-hidden="true">
                        <span>MEETING</span>
                      </div>
                      <div className="flow-crew">
                        {roomStations
                          .filter((station) => station.roomPosition === 'meeting-area')
                          .map(stationButton2d)}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flow-lounge-props" aria-hidden="true">
                      <div className="pixel-tv" />
                      <div className="lounge-chair" />
                      <div className="lounge-sofa" />
                      <div className="coffee-table" />
                      <div className="lounge-chair" />
                      <div className="pixel-plant" />
                    </div>
                    <div className="flow-crew">{roomStations.map(stationButton2d)}</div>
                  </>
                )}

                {room === 'Lounge' && roomStations.length === 0 && (
                  <p className="room-empty">No idle agents in the Lounge right now</p>
                )}
                {room === 'Workspace' && roomStations.length === 0 && office.stations.length > 0 && (
                  <p className="room-empty">Desks are empty · crew is relaxing in the Lounge</p>
                )}
              </section>
            </div>
          </>
        )}

        {office.stations.length === 0 && (
          <div className="office-empty-overlay">
            <div className="office-empty-card">
              <h2>
                {hiddenScopeCount > 0
                  ? `All ${hiddenScopeCount} ${scope === 'grokbot' ? 'GrokBot ' : ''}agents are hidden`
                  : `No ${scope === 'grokbot' ? 'GrokBot' : 'active'} agents in the office yet`}
              </h2>
              <p>
                {hiddenScopeCount > 0
                  ? 'You hid them from the Office floor (they stay visible on Cards). Re-enable any bot from the Bots selector.'
                  : scope === 'grokbot'
                    ? 'AgentStat discovers GrokBot roster bots from sand-client-persistence automatically.'
                    : 'Start an agent session to watch it appear at a desk.'}
              </p>
              {hiddenScopeCount > 0 ? (
                <button type="button" className="office-btn-send" onClick={showAllScopeBots}>
                  Show all {scopeRoster.length} agent{scopeRoster.length === 1 ? '' : 's'}
                </button>
              ) : (
                scope === 'grokbot' &&
                otherAgentCount > 0 && (
                  <button type="button" className="office-btn-send" onClick={() => chooseScope('all')}>
                    Show all {otherAgentCount} active agent{otherAgentCount === 1 ? '' : 's'}
                  </button>
                )
              )}
            </div>
          </div>
        )}
      </div>

      {show3d && (
        <small className="office-3d-hint">
          Drag to rotate · right-drag, two fingers or Geser to pan · scroll to zoom · click an agent for details
        </small>
      )}

      {panel && (
        <aside
          id="office-panel"
          className="office-panel"
          aria-label="Office panel"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !selectedStation) {
              event.stopPropagation();
              choosePanel(undefined);
            }
          }}
        >
          <div className="office-panel-head">
            <div className="panel-tabs" role="tablist" aria-label="Office panel tabs" onKeyDown={handleTabKeyDown}>
              {PANEL_TABS.map((tab, index) => (
                <button
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`office-tab-${tab.toLowerCase()}`}
                  key={tab}
                  tabIndex={panel === tab ? 0 : -1}
                  aria-selected={panel === tab}
                  className={panel === tab ? 'active' : ''}
                  onClick={() => choosePanel(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="office-icon-btn"
              onClick={() => choosePanel(undefined)}
              aria-label="Close panel"
            >
              ✕
            </button>
          </div>

          <div
            className="office-panel-body"
            role="tabpanel"
            aria-labelledby={`office-tab-${panel.toLowerCase()}`}
          >
            {panel === 'Crew' && (
              <>
                <section className="office-summary">
                  <p className="office-eyebrow">CREW SNAPSHOT</p>
                  <strong>{office.summary.active} active work</strong>
                  <span>
                    {office.summary.working} Working · {office.summary.approval} Approval
                  </span>
                  <span>
                    {office.summary.idle} Idle · {office.summary.offline} Offline
                  </span>
                  <hr />
                  <span>
                    Local-exec bridge: {bridgeLabel}
                    {office.summary.bridge.pid ? ` (PID ${office.summary.bridge.pid})` : ''}
                  </span>
                </section>
                <div className="crew-list">{office.stations.map(crewRow)}</div>
              </>
            )}

            {panel === 'Stats' && (
              <div className="office-stats-grid">
                <article className="office-stat-card">
                  <span>Declared Crew</span>
                  <strong>{office.summary.declared}</strong>
                </article>
                <article className="office-stat-card">
                  <span>Working</span>
                  <strong>{office.summary.working}</strong>
                </article>
                <article className="office-stat-card">
                  <span>Needs Approval</span>
                  <strong>{office.summary.approval}</strong>
                </article>
                <article className="office-stat-card">
                  <span>Idle / Lounge</span>
                  <strong>{office.summary.idle}</strong>
                </article>
                <article className="office-stat-card full">
                  <span>GrokBot Local Bridge</span>
                  <strong>{bridgeLabel}</strong>
                  {office.summary.bridge.detail && <small>{office.summary.bridge.detail}</small>}
                </article>
              </div>
            )}

            {panel === 'Activity' && (
              <>
                <section className="office-feed">
                  <p className="office-eyebrow">LOCAL-EXEC BRIDGE</p>
                  <p>{office.summary.bridge.detail || 'No bridge telemetry recorded.'}</p>
                </section>
                <section className="office-feed">
                  <p className="office-eyebrow">RECENT BOT ACTIVITY</p>
                  {office.stations.length === 0 ? (
                    <p>No active bots in current scope.</p>
                  ) : (
                    office.stations.slice(0, 8).map((station) => (
                      <article key={station.id}>
                        <strong>{station.name}</strong>
                        <span>{station.activity || station.state}</span>
                        <p>{station.recentActivity}</p>
                      </article>
                    ))
                  )}
                </section>
              </>
            )}
          </div>
        </aside>
      )}

      <OfficeDetailDialog
        station={selectedStation}
        onClose={() => setSelectedId(undefined)}
        token={token}
        pinned={selectedStation ? pinnedSessionIds.has(selectedStation.id) : false}
        onTogglePinned={onTogglePinned}
        onArchive={(id) => onArchiveSessions([id])}
        onHideFromOffice={hideSessionFromOffice}
        historySummary={selectedSession?.historySummary}
      />
    </section>
  );
}
