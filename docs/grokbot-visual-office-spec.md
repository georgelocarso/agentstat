# Spec: Visual Office Mode in AgentStat (GrokBot First)

Status: draft → ready to implement  
Source of visual architecture: `C:\Data\Project_2\ruang` (`src/pages/Office.tsx`, `src/pages/Office3D.tsx`, `src/office3d-layout.ts`, `src/agents.ts`, `src/scene3d/*`, `server/mission-control.ts`)  
Target: `agentstat` monorepo (`packages/shared`, `packages/daemon`, `packages/web`)

---

## 1. Scope and Goals

Bring Ruang's **Visual Office** experience into AgentStat so users can watch their AI agent crew in an interactive **3D** (and **2D** fallback/toggle) virtual office in real time, **focusing on GrokBot first**.

Why GrokBot first:
- Unlike transcript-per-directory CLI tools (`agy`, `codex`, `cursor`, `claude`) that accumulate dozens of ephemeral sessions, GrokBot exposes a **persistent roster of named Bots** (`grokbot_<botId>`), plus a machine-level local-exec bridge (`grokbot_local`). Each Bot maps naturally 1-to-1 to a persistent character in the office, matching Ruang's profile-based crew model.
- AgentStat already derives GrokBot's prompt, reply, `working`, `waiting_approval` (`awaitingUserResponse`), and `idle` states from `sand-client-persistence` slices, and streams updates instantaneously over SSE.

### In Scope
1. **Shared Office Domain & Builder (`@agentstat/shared`)**:
   - `OfficeState`, `OfficeRoom`, `OfficeStation`, `OfficeSummary`, `OfficeSnapshot`, and `buildOfficeSnapshot(sessions, options)`.
   - Deterministic `agentLook(id)` (FNV-1a hash → hair/skin/shirt/pants palette) so every GrokBot keeps the same appearance across 2D, 3D, and detail views.
2. **GrokBot Metadata & Endpoint (`@agentstat/daemon`)**:
   - Preserve scrubbed `bot.description` from `roster.last-roster` onto `AgentEvent.description` / `SessionSnapshot.description` in `GrokBotSessionWatcher`.
   - Expose read-only `GET /api/office` (protected by `auth.middleware()`) returning `buildOfficeSnapshot(registry.getAllSessions(), { scope })` for API/CLI parity.
3. **Visual Office UI (`@agentstat/web`)**:
   - Top-level view mode toggle in the HUD header: **Cards** (existing grid) and **Office** (Visual Office, defaulting to **GrokBot** scope with a toggle for **All Agents**).
   - Inside **Office**:
     - **3D Office** (default when WebGL is available, lazy-loaded via `React.lazy` with `three` + `@react-three/fiber`): procedural textures, hot desks growing with crew size, glass-walled meeting room, lounge, game room, pantry, alley street-food carts (bakso + kopi keliling), Merah Putih flagpole, Lantai 1 (Kantor) / Lantai 2 (Kamar & Balkon) floor switcher, Day / Evening lighting toggle (Evening by default to match AgentStat's dark theme), `💤 Tidur` sleep mode for idle agents, `✥ Geser` pan mode, `↺ Reset view`, aisle/stair-aware `walkPath3` movement, and screen-space projected DOM labels with overlap avoidance and speech bubbles.
     - **2D Office** (CSS-only view & automatic fallback when WebGL is unavailable): Workspace (hot desks + meeting table) and Lounge with CSS pixel-anatomy `PixelCharacter`, state animations, speech bubbles, and full keyboard accessibility.
     - **Office HUD & Side Panel (`◧ Panel`)**: top HUD chips (`Crew active`, `Working`, `Approval`, `Idle`, `Bridge` status from `grokbot_local`, plus `GrokBot` / `All` scope toggle) and collapsible side panel (`Crew`, `Stats`, `Activity` tabs).
     - **Station Detail Dialog**: native `<dialog>` modal (`showModal()`, `closedby="any"` + pointer-outside fallback) showing avatar, Bot name, description, state badge, room/seat, current prompt/request, latest reply/output, provenance/freshness, recent history, Pin/Archive controls, and interactive **Approve / Reject / Custom Reply** when `state === 'Approval'`.

### Explicit Non-Goals (Backlog)
- Porting Ruang's Hermes-only pages (Kanban Task Board, Cron Calendar, Memory/SOUL viewer, Folder browser, Token Usage, Access Code, Profile Lock).
- Agent-specific bespoke visual behaviors for `agy`, `codex`, `cursor`, `claude`, or `hermes` beyond a clean generic fallback when the user switches the Office scope from `GrokBot` to `All`.

---

## 2. GrokBot-First Data & State Mapping

### 2.1 Separating Roster Bots from the Local-Exec Bridge
GrokBot emits two distinct session shapes:
- **Roster Bots (`grokbot_<botId>`)**: Individual named Bots from `sand.client.slice.account.*.roster.last-roster`. Each non-archived Bot becomes one `OfficeStation` (`seat = 1..N`).
- **Local-Exec Bridge (`grokbot_local`)**: Machine-level bridge from `~/.grokbot/local-exec-daemon.json`. It is **not** a Bot persona, so when roster Bots exist it is surfaced as the **`bridge`** status in `OfficeSummary` (`offline` | `idle` | `working`, plus `outputSnippet` in the Activity feed) rather than occupying a Bot's desk. If no roster Bots exist and only `grokbot_local` is present, `bridge` still reports accurately in the HUD/Panel (and optionally as a fallback station only if desired, or clearly explained in the empty-crew state).

### 2.2 `SessionState` → `OfficeState` Mapping (for GrokBot)

| `SessionSnapshot.state` | `OfficeState` | `room` | `roomPosition` | Speech Bubble / Activity |
| :--- | :--- | :--- | :--- | :--- |
| `waiting_approval` | `Approval` | `Workspace` | `review-desk` | `Approval: <promptSnippet>` (urgent amber badge + wave/alert pose) |
| `working` | `Working` | `Workspace` | `assigned-desk` | `<promptSnippet>` or `Working on request` (typing at desk, monitor lit) |
| `idle` | `Idle` | `Lounge` | `lounge-seat-<n>` | `On a break` (2D Lounge / 3D wandering & Lantai 2 sleep) |
| `completed` | `Idle` | `Lounge` | `lounge-seat-<n>` | `Completed · on a break` |
| `stale` (GrokBot roster) | `Idle` | `Lounge` | `lounge-seat-<n>` | `Away · quiet > 1h` (kept visible in Office unless manually `archived`) |
| `crashed` | `Offline` | `Workspace` | `offline-station` | `Crashed` (greyed at desk) |

Note on manual archiving: Sessions with `archived === true` (manually archived by the user in Cards or Detail modal) are omitted from the Office floor by default so users can tidy retired Bots.

### 2.3 Non-GrokBot Fallback (when Scope = `All`)
When the user switches scope to `All`, non-GrokBot sessions (excluding `grokbot_local`) use the same `SessionState` → `OfficeState` mapping, except `stale` non-GrokBot sessions map to `Offline` (or are filtered out if older/archived) so historical transcripts do not flood the floor.

---

## 3. UI & Interaction Architecture

### 3.1 Navigation & Layout
- `Header.tsx` gains a compact segmented view toggle: **Cards** | **Office** (remembered in `localStorage` as `agentstat_view`, defaulting to `'cards'`? Wait: or `'office'`? Wait—let's check! Defaulting to `'cards'` preserves 100% existing landing behavior while making `Office` one click away, OR should there be a clear button right in the header `Visual Office` / `Cards`? Yes, a crisp segmented `Cards` | `Office` toggle in `Header`!).
- When `Office` is active:
  - Full-height office stage below the header (`calc(100dvh - headerHeight)`).
  - Top-left HUD chips:
    - `Crew Active`: `<active>/<declared>`
    - `Approval`: `<approvalCount>` (amber pulse when > 0; clicking filters/focuses or opens panel)
    - `Idle`: `<idleCount>`
    - `Bridge`: `Executing` | `Connected` | `Offline` (from `grokbot_local`, when detected)
  - Top-right Office toolbar:
    - Scope selector: `GrokBot` | `All`
    - View toggle: `2D` | `3D` (disabled `3D` if WebGL unavailable, remembered in `localStorage`)
    - Agent visibility selector: `Bots <visible>/<total>` disclosure popover with search filter, `Show all` / `Active only` quick presets, and per-bot checkboxes persisted in `localStorage` (`agentstat_office_hidden_ids`) so idle/seldom-used bots can be hidden from 2D & 3D floors without archiving them from Cards (`hiddenSessionIds` passed into `buildOfficeSnapshot`, plus a `Hide from Office` button in the station detail `<dialog>`).
    - `◧ Panel` toggle (opens Crew / Stats / Activity side drawer)
  - In 3D mode:
    - Top-left below HUD: Floor selector (`2 Kamar & Balkon`, `1 Kantor`, with agent counts per floor; PageUp / PageDown).
    - Bottom-right tools: `☀ Day` / `🌙 Evening` scene lighting toggle, `💤 Tidur` sleep toggle, `✥ Geser` pan toggle, `↺ Reset view`.
    - Bottom-left hint bar.

### 3.2 Accessibility & Modern Web Standards
- **Native `<dialog>`** for the Office station detail modal (`showModal()`, `closedby="any"` with pointerdown/pointerup outside fallback, `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`, `aria-labelledby`, `autofocus` on close button).
- **Accessible Tabs** in the side panel (`role="tablist"`, `role="tab"`, `aria-selected`, keyboard `ArrowLeft`/`ArrowRight` navigation, border-bottom underline via `[aria-selected="true"]::after` so active tab never relies on color alone).
- **Reduced Motion**: `@media (prefers-reduced-motion: reduce)` disables 2D CSS keyframes and 3D continuous idle/typing bobbing where appropriate.
- **Keyboard & Focus**: All 2D and 3D floating agent tags are native `<button>` elements with descriptive `aria-label`s and clear `:focus-visible` outlines.

---

## 4. Verification Plan

1. **Shared Unit Tests (`packages/shared`)**:
   - `agentLook` determinism & palette bounds.
   - `buildOfficeSnapshot` GrokBot-first mapping (`waiting_approval` → `Approval`, `working` → `Working`, `idle`/`stale` → `Idle`, `crashed` → `Offline`, `grokbot_local` extracted into `bridge` instead of a desk, `archived` excluded, `scope: 'grokbot'` vs `'all'`).
2. **Daemon Tests (`packages/daemon`)**:
   - `GrokBotSessionWatcher` scrubs and forwards `bot.description` to `SessionSnapshot.description`.
   - `GET /api/office` returns `OfficeSnapshot` and honors LAN token auth and `?scope=all|grokbot`.
3. **Web Tests (`packages/web`, Vitest + jsdom)**:
   - `office3d-layout.test.ts`: desk scaling, meeting room seating, pathfinding through doors/stairs without crossing walls, `idlePlan` non-overlap, `clampTarget`, Lantai 2 beds & sleepers.
   - `office-ui.test.tsx`: 2D Office rendering for GrokBot crew (`Working`, `Approval`, `Idle`), Crew/Stats/Activity panel tabs + arrow-key navigation, native `<dialog>` detail modal open/close & approval action rendering, Cards ↔ Office view switching.
4. **Full Workspace Checks**:
   - `pnpm lint`, `pnpm build`, `pnpm test` all pass with zero errors.
