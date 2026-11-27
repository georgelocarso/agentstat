import { describe, expect, it } from 'vitest';
import type { OfficeStation } from '@agentstat/shared';
import {
  AISLE_Z,
  BALCONY,
  BUILDING,
  DESKS,
  ENTRANCE_X,
  FLOOR_HEIGHT,
  GAME_DOOR,
  GAME_LANE_Z,
  GAME_ROOM,
  IDLE_ROUTE,
  IDLE_STOPS,
  IDLE_STOP_MS,
  LOUNGE_LANE_X,
  LOUNGE_SEATS,
  MEETING_DOOR_X,
  MEETING_ROOM_MIN_Z,
  PAN_BOUNDS,
  SIDEWALK_Z,
  SIDE_LANE_X,
  STAIRS,
  clampTarget,
  createLayout,
  floorOf,
  idlePlan,
  idleStop,
  meetingSeat,
  placementFor,
  walkPath,
  walkPath3,
  type Vec3,
} from './office3d-layout';

const station = (overrides: Partial<OfficeStation>): OfficeStation => ({
  id: 'grokbot_bot-1',
  name: 'Implementor',
  role: 'Grok Bot',
  agentType: 'grokbot',
  sessionState: 'working',
  room: 'Workspace',
  roomPosition: 'assigned-desk',
  state: 'Working',
  currentTask: '',
  recentActivity: '',
  activity: '',
  seat: 1,
  provenance: '',
  freshness: '',
  lastSeenAt: '2026-11-27T10:00:00.000Z',
  ...overrides,
});

describe('3D office placement', () => {
  it('puts working and approval agents at their own desk, seated', () => {
    const working = placementFor(station({ seat: 2, state: 'Working' }));
    expect(working.position[0]).toBe(DESKS[1][0]);
    expect(working.position[2]).toBeLessThan(DESKS[1][2]);
    expect(working.seated).toBe(true);

    const approval = placementFor(station({ seat: 1, state: 'Approval', roomPosition: 'review-desk' }));
    expect(approval.position[0]).toBe(DESKS[0][0]);
    expect(approval.seated).toBe(true);
  });

  it('places collaborating agents at the meeting table and idle agents in the lounge', () => {
    expect(
      placementFor(station({ state: 'Collaborating', roomPosition: 'meeting-area', seat: 3 }), undefined, 2).position,
    ).toEqual(meetingSeat(2).position);
    expect(
      placementFor(station({ state: 'Idle', room: 'Lounge', roomPosition: 'lounge-seat-2', seat: 2 })),
    ).toMatchObject({ position: LOUNGE_SEATS[1], seated: true });
  });

  it('keeps offline and unknown agents standing at their desk and wraps extra seats', () => {
    expect(placementFor(station({ state: 'Offline', roomPosition: 'offline-station', seat: 1 })).seated).toBe(false);
    expect(placementFor(station({ state: 'Unknown', roomPosition: 'neutral-presence', seat: 9 })).position[0]).toBe(
      DESKS[2][0],
    );
  });
});

describe('3D office movement', () => {
  it('walks via the aisle instead of through desks', () => {
    expect(walkPath([-7.2, -4.25], [-2, -4.25])).toEqual([
      [-7.2, AISLE_Z],
      [-2, AISLE_Z],
      [-2, -4.25],
    ]);
    expect(walkPath([-7.2, -4.25], [4, -3.55])).toEqual([
      [-7.2, AISLE_Z],
      [LOUNGE_LANE_X, AISLE_Z],
      [LOUNGE_LANE_X, -3.55],
      [4, -3.55],
    ]);
    expect(walkPath([1, 1], [1.1, 1.1])).toEqual([[1.1, 1.1]]);
  });

  it('keeps the panned view inside the grounds', () => {
    expect(clampTarget(100, -100)).toEqual([PAN_BOUNDS.maxX, PAN_BOUNDS.minZ]);
    expect(clampTarget(1, 2)).toEqual([1, 2]);
  });
});

describe('idle wandering and lantai 2', () => {
  it('enters and leaves the building through the entrance and side lane', () => {
    const out = walkPath([4, -3.55], [-4, 6.3]);
    expect(out).toContainEqual([ENTRANCE_X, AISLE_Z]);
    expect(out).toContainEqual([ENTRANCE_X, SIDEWALK_Z]);

    const bakso = IDLE_STOPS.find((stop) => stop.key === 'bakso')!.spots[0].position;
    const toBakso = walkPath([8.35, -0.4], [bakso[0], bakso[2]]);
    expect(toBakso).toContainEqual([SIDE_LANE_X, SIDEWALK_Z]);
    expect(toBakso).toContainEqual([SIDE_LANE_X, bakso[2]]);
  });

  it('enters the game room through its door', () => {
    for (const key of ['game', 'arcade']) {
      for (const { position } of IDLE_STOPS.find((stop) => stop.key === key)!.spots) {
        const path = walkPath([4, -1.8], [position[0], position[2]]);
        let previous: [number, number] = [4, -1.8];
        for (const point of path) {
          if ((previous[0] - GAME_ROOM.minX) * (point[0] - GAME_ROOM.minX) < 0) {
            expect(point[1]).toBe(GAME_LANE_Z);
            expect(point[1]).toBeGreaterThan(GAME_DOOR.fromZ);
            expect(point[1]).toBeLessThan(GAME_DOOR.toZ);
          }
          previous = point;
        }
      }
    }
  });

  it('rotates stops over time without two agents sharing a spot', () => {
    const seen = new Set<string>();
    for (let step = 0; step < IDLE_ROUTE.length; step += 1) {
      seen.add(idleStop(1, step * IDLE_STOP_MS).stop.key);
    }
    expect(seen).toEqual(new Set(IDLE_STOPS.map((stop) => stop.key)));

    const layout = createLayout(12);
    const seats = Array.from({ length: 12 }, (_, index) => index + 1);
    for (let step = 0; step < IDLE_ROUTE.length; step += 1) {
      const plan = idlePlan(seats, step * IDLE_STOP_MS, layout);
      const spots = seats.map((seat) => plan.get(seat)!.placement.position.join(','));
      expect(new Set(spots).size).toBe(12);
    }
  });

  it('widens building for larger crews and climbs stairs to lantai 2 beds and balcony', () => {
    const twelve = createLayout(12);
    expect(twelve.desks).toHaveLength(12);
    expect(twelve.beds).toHaveLength(12);
    expect(twelve.building.minX).toBeLessThan(BUILDING.minX);

    const desk: Vec3 = [-4.6, 0, -2.75];
    const bed: Vec3 = [-4.6, FLOOR_HEIGHT, -3.15];
    const up = walkPath3(desk, bed);
    const foot = up.findIndex(([x, y]) => x === STAIRS.lowX && y === 0);
    const head = up.findIndex(([x, y]) => x === STAIRS.highX && y === FLOOR_HEIGHT);
    expect(foot).toBeGreaterThan(-1);
    expect(head).toBe(foot + 1);
    expect(floorOf(up[up.length - 1])).toBe(2);

    const balconyPath = walkPath3([-3, FLOOR_HEIGHT, 0.4], [0.6 - 0.85, FLOOR_HEIGHT, 5.5], createLayout(6));
    const outIdx = balconyPath.findIndex(([, , z]) => z > BALCONY.minZ);
    expect(balconyPath[outIdx - 1][0]).toBeGreaterThan(6.2);
    expect(balconyPath[outIdx - 1][0]).toBeLessThan(7.4);

    // Meeting door check
    const seat = meetingSeat(1, createLayout(6));
    const meetingPath = [
      [DESKS[0][0], DESKS[0][2] - 0.75] as [number, number],
      ...walkPath([DESKS[0][0], DESKS[0][2] - 0.75], [seat.position[0], seat.position[2]], createLayout(6)),
    ];
    for (let i = 1; i < meetingPath.length; i += 1) {
      const [ax, az] = meetingPath[i - 1];
      const [bx, bz] = meetingPath[i];
      if ((az - MEETING_ROOM_MIN_Z) * (bz - MEETING_ROOM_MIN_Z) < 0) {
        const crossX = ax + ((MEETING_ROOM_MIN_Z - az) / (bz - az)) * (bx - ax);
        expect(Math.abs(crossX - MEETING_DOOR_X)).toBeLessThan(0.45);
      }
    }
  });
});
