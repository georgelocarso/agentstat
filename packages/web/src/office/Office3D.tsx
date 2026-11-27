import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { agentLook, isActiveOfficeState, type OfficeStation } from '@agentstat/shared';
import { officeStateBadge } from './office-state';
import {
  clampTarget,
  createLayout,
  FLOOR_HEIGHT,
  floorOf,
  GAME_ROOM,
  idlePlan,
  placementFor,
  walkPath3,
  type Floor,
  type OfficeLayout,
  type Placement,
  type Vec3,
} from './office3d-layout';
import { Environment } from './scene3d/environment';
import { RBox, WorkDesk } from './scene3d/props';
import { readStorage, writeStorage } from '../utils/storage';

type Registry<T> = MutableRefObject<Map<string, T>>;

function outdoors(x: number, z: number, layout: OfficeLayout): boolean {
  const { minX, maxX, maxZ } = layout.building;
  const inGameRoom = x > GAME_ROOM.minX && x < GAME_ROOM.maxX && z > GAME_ROOM.minZ && z < GAME_ROOM.maxZ;
  return x < minX || z > maxZ || (x > maxX && !inGameRoom);
}

const legGeometry = new THREE.BoxGeometry(0.17, 0.62, 0.2).translate(0, -0.31, 0);
const armGeometry = new THREE.BoxGeometry(0.12, 0.52, 0.14).translate(0, -0.26, 0);

function Character({
  station,
  placement,
  layout,
  floor,
  reducedMotion,
  onSelect,
  anchor,
}: {
  station: OfficeStation;
  placement: Placement;
  layout: OfficeLayout;
  floor: Floor;
  reducedMotion: boolean;
  onSelect: (station: OfficeStation, trigger: HTMLElement | null) => void;
  anchor: (object: THREE.Object3D | null) => void;
}) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const leftLeg = useRef<THREE.Mesh>(null);
  const rightLeg = useRef<THREE.Mesh>(null);
  const leftArm = useRef<THREE.Mesh>(null);
  const rightArm = useRef<THREE.Mesh>(null);
  const colors = agentLook(station.id);
  const offline = station.state === 'Offline';
  const unknown = station.state === 'Unknown';
  const approval = station.state === 'Approval';
  const tint = (color: string) => (offline ? '#7b7f7d' : color);
  const [start] = useState<Vec3>(() => placement.position);
  const path = useRef<THREE.Vector3[]>([]);
  const destination = placement.position.join(',');

  useEffect(() => {
    const group = root.current;
    if (!group) return;
    if (reducedMotion) {
      group.position.set(...placement.position);
      path.current = [];
      return;
    }
    path.current = walkPath3(
      [group.position.x, group.position.y, group.position.z],
      placement.position,
      layout,
    ).map(([px, py, pz]) => new THREE.Vector3(px, py, pz));
  }, [destination, reducedMotion, layout]);

  useFrame((state, delta) => {
    const group = root.current;
    if (!group) return;
    const time = state.clock.elapsedTime;
    const next = path.current[0];
    let walking = false;
    if (next) {
      const toNext = next.clone().sub(group.position);
      const distance = toNext.length();
      if (distance < 0.04) {
        path.current.shift();
      } else {
        walking = true;
        group.position.add(toNext.clone().normalize().multiplyScalar(Math.min(distance, delta * 2.6)));
        if (Math.hypot(toNext.x, toNext.z) > 0.01) {
          const heading = Math.atan2(toNext.x, toNext.z);
          group.rotation.y +=
            Math.atan2(Math.sin(heading - group.rotation.y), Math.cos(heading - group.rotation.y)) * 0.25;
        }
      }
    }

    const upstairs = group.position.y > FLOOR_HEIGHT / 2;
    group.visible = floor === 2 ? upstairs || outdoors(group.position.x, group.position.z, layout) : !upstairs;
    if (!walking) {
      group.rotation.y +=
        Math.atan2(Math.sin(placement.facing - group.rotation.y), Math.cos(placement.facing - group.rotation.y)) *
        (reducedMotion ? 1 : 0.12);
    }

    const swing = walking && !reducedMotion ? Math.sin(time * 10) * 0.6 : 0;
    const arrived = !walking && path.current.length === 0;
    const lying = arrived && placement.pose === 'lie';
    const onFloor = arrived && placement.pose === 'floor';
    if (lying) group.rotation.y = placement.facing;
    const seated = !walking && (placement.seated || onFloor);

    if (leftLeg.current && rightLeg.current) {
      leftLeg.current.rotation.x = lying ? 0 : seated ? -Math.PI / 2.2 : swing;
      rightLeg.current.rotation.x = lying ? 0 : seated ? -Math.PI / 2.2 : -swing;
    }
    if (leftArm.current && rightArm.current) {
      const typing = !walking && (station.state === 'Working' || station.state === 'Reviewing');
      const talking = !walking && station.state === 'Collaborating';
      const raising = !walking && approval;
      const motion = reducedMotion ? 0 : 1;
      leftArm.current.rotation.x = lying
        ? 0
        : walking
          ? -swing
          : typing
            ? -1.1 + Math.sin(time * 14) * 0.12 * motion
            : talking
              ? -0.4 + Math.sin(time * 3) * 0.3 * motion
              : 0;
      rightArm.current.rotation.x = lying
        ? 0
        : walking
          ? swing
          : raising
            ? -2.4 + Math.sin(time * 5) * 0.2 * motion
            : typing
              ? -1.1 + Math.cos(time * 14) * 0.12 * motion
              : 0;
    }
    if (body.current) {
      body.current.rotation.x += ((lying ? -Math.PI / 2 : 0) - body.current.rotation.x) * (reducedMotion ? 1 : 0.2);
      const talk =
        !reducedMotion && station.state === 'Collaborating' && !walking ? Math.abs(Math.sin(time * 5)) * 0.03 : 0;
      const breathe =
        !reducedMotion && station.state === 'Idle' ? Math.sin(time * (lying ? 1.2 : 2)) * 0.015 : 0;
      body.current.position.y = lying
        ? (placement.height ?? 0.5) + 0.16 + breathe
        : (onFloor ? -0.5 : seated ? -0.14 : 0) + talk + breathe;
    }
  });

  return (
    <group ref={root} position={start}>
      <group
        ref={body}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(station, null);
        }}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = '';
        }}
      >
        <mesh ref={leftLeg} position={[-0.11, 0.66, 0]} castShadow geometry={legGeometry}>
          <meshStandardMaterial color={tint(colors.pants)} roughness={0.8} />
        </mesh>
        <mesh ref={rightLeg} position={[0.11, 0.66, 0]} castShadow geometry={legGeometry}>
          <meshStandardMaterial color={tint(colors.pants)} roughness={0.8} />
        </mesh>
        <RBox position={[0, 0.98, 0]} size={[0.48, 0.58, 0.3]} radius={0.07} color={tint(colors.shirt)} roughness={0.85} />
        <mesh ref={leftArm} position={[-0.31, 1.2, 0]} castShadow geometry={armGeometry}>
          <meshStandardMaterial color={tint(colors.shirt)} roughness={0.85} />
        </mesh>
        <mesh ref={rightArm} position={[0.31, 1.2, 0]} castShadow geometry={armGeometry}>
          <meshStandardMaterial color={tint(colors.shirt)} roughness={0.85} />
        </mesh>
        <RBox position={[0, 1.5, 0]} size={[0.4, 0.4, 0.37]} radius={0.08} color={tint(colors.skin)} roughness={0.7} />
        <RBox position={[0, 1.72, -0.02]} size={[0.43, 0.13, 0.41]} radius={0.05} color={tint(colors.hair)} roughness={0.9} />
        <RBox position={[0, 1.58, -0.19]} size={[0.43, 0.3, 0.06]} radius={0.03} color={tint(colors.hair)} roughness={0.9} />
        <RBox position={[-0.09, 1.52, 0.186]} size={[0.06, 0.07, 0.01]} radius={0.004} color="#17201e" shadow={false} />
        <RBox position={[0.09, 1.52, 0.186]} size={[0.06, 0.07, 0.01]} radius={0.004} color="#17201e" shadow={false} />
        <RBox position={[0, 1.4, 0.186]} size={[0.12, 0.025, 0.01]} radius={0.004} color="#9a5a44" shadow={false} />
        {(unknown || approval) && (
          <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.45, 0.58, 24]} />
            <meshBasicMaterial color={approval ? '#f59e0b' : '#e9c47b'} transparent opacity={0.9} />
          </mesh>
        )}
        <object3D ref={anchor} position={[0, 2.05, 0]} />
      </group>
    </group>
  );
}

function LabelProjector({
  anchors,
  labels,
}: {
  anchors: Registry<THREE.Object3D>;
  labels: Registry<HTMLElement>;
}) {
  const point = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    const projected: { element: HTMLElement; x: number; y: number; depth: number }[] = [];
    for (const [key, object] of anchors.current) {
      const element = labels.current.get(key);
      if (!element) continue;
      let shown = true;
      for (let node: THREE.Object3D | null = object; node; node = node.parent) {
        if (!node.visible) {
          shown = false;
          break;
        }
      }
      object.getWorldPosition(point).project(camera);
      const visible = shown && point.z < 1 && Math.abs(point.x) <= 1.1 && Math.abs(point.y) <= 1.1;
      element.style.visibility = visible ? 'visible' : 'hidden';
      if (visible) {
        projected.push({
          element,
          x: ((point.x + 1) / 2) * size.width,
          y: ((1 - point.y) / 2) * size.height,
          depth: point.z,
        });
      }
    }
    projected.sort((a, b) => a.depth - b.depth);
    const placed: { left: number; right: number; top: number; bottom: number }[] = [];
    for (const label of projected) {
      const width = label.element.offsetWidth;
      const height = label.element.offsetHeight;
      const x = Math.min(Math.max(label.x, width / 2 + 4), size.width - width / 2 - 4);
      let bottom = label.y;
      const left = x - width / 2;
      const right = x + width / 2;
      for (let guard = 0; guard < 6; guard += 1) {
        const hit = placed.find(
          (box) => left < box.right && right > box.left && bottom - height < box.bottom && bottom > box.top,
        );
        if (!hit) break;
        bottom = hit.top - 4;
      }
      placed.push({ left, right, top: bottom - height, bottom });
      label.element.style.transform = `translate(${x}px, ${Math.max(bottom, height + 4)}px) translate(-50%, -100%)`;
      label.element.style.zIndex = String(Math.round((1 - label.depth) * 10_000));
    }
  });
  return null;
}

export interface ViewHandle {
  reset: () => void;
}

const Controls = forwardRef<
  ViewHandle,
  { panMode: boolean; keyTarget: HTMLElement | null; layout: OfficeLayout; elevation: number }
>(function Controls({ panMode, keyTarget, layout, elevation }, handle) {
  const { camera, gl, size } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  const { target: cameraTarget, offset: cameraOffset } = layout.camera;
  const target = useMemo(() => new THREE.Vector3(...cameraTarget), [cameraTarget]);
  const frame = useMemo(
    () => () => {
      const aspect = size.width / Math.max(size.height, 1);
      const offset = new THREE.Vector3(...cameraOffset);
      offset.setLength(offset.length() * Math.max(1, 1.2 / aspect));
      const focus = target
        .clone()
        .set(aspect < 1 ? cameraTarget[0] - 1.4 : cameraTarget[0], cameraTarget[1] + elevation, aspect < 1 ? 0.8 : cameraTarget[2]);
      const orbit = controls.current;
      if (orbit) {
        orbit.enableDamping = false;
        orbit.update();
      }
      camera.position.copy(focus).add(offset);
      camera.lookAt(focus);
      if (!orbit) return;
      orbit.target.copy(focus);
      orbit.update();
      orbit.enableDamping = true;
    },
    [camera, size.width, size.height, target, cameraOffset, cameraTarget, elevation],
  );

  useEffect(() => {
    const orbit = new OrbitControls(camera, gl.domElement);
    orbit.enableDamping = true;
    orbit.screenSpacePanning = false;
    orbit.minDistance = 5;
    orbit.maxDistance = 48;
    orbit.minPolarAngle = 0.2;
    orbit.maxPolarAngle = 1.32;
    orbit.keyPanSpeed = 25;
    controls.current = orbit;
    frame();
    return () => {
      orbit.dispose();
      controls.current = null;
    };
  }, [camera, gl]);

  useEffect(() => {
    frame();
  }, [frame]);

  useEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    orbit.mouseButtons.LEFT = panMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    orbit.mouseButtons.RIGHT = panMode ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    orbit.touches.ONE = panMode ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }, [panMode]);

  useEffect(() => {
    const orbit = controls.current;
    if (!orbit || !keyTarget) return;
    orbit.listenToKeyEvents(keyTarget);
    return () => orbit.stopListenToKeyEvents();
  }, [keyTarget]);

  useImperativeHandle(handle, () => ({ reset: frame }), [frame]);

  useFrame(() => {
    const orbit = controls.current;
    if (!orbit) return;
    orbit.update();
    const [x, z] = clampTarget(orbit.target.x, orbit.target.z, layout.pan);
    if (x !== orbit.target.x || z !== orbit.target.z) {
      const shift = new THREE.Vector3(x - orbit.target.x, 0, z - orbit.target.z);
      orbit.target.add(shift);
      camera.position.add(shift);
    }
  });
  return null;
});

function useRegistryCallbacks<T>(registry: Registry<T>) {
  const callbacks = useRef(new Map<string, (value: T | null) => void>());
  return useCallback(
    (key: string) => {
      let cb = callbacks.current.get(key);
      if (!cb) {
        cb = (value: T | null) => {
          if (value) registry.current.set(key, value);
          else registry.current.delete(key);
        };
        callbacks.current.set(key, cb);
      }
      return cb;
    },
    [registry],
  );
}

function useClock(interval: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

function Lighting({ lighting }: { lighting: 'day' | 'evening' }) {
  const day = lighting === 'day';
  return (
    <>
      <color attach="background" args={[day ? '#bfe0ef' : '#141b29']} />
      <fog attach="fog" args={[day ? '#bfe0ef' : '#141b29', 38, 75]} />
      <hemisphereLight args={[day ? '#fff4e0' : '#7f95bd', day ? '#5d7a4c' : '#1e2620', day ? 1.1 : 0.34]} />
      <directionalLight
        position={[10, 16, 9]}
        intensity={day ? 2.4 : 0.8}
        color={day ? '#fff1d6' : '#ff9a5a'}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-camera-left={-16}
        shadow-camera-right={16}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
        shadow-camera-far={60}
      />
      <ambientLight intensity={day ? 0.35 : 0.16} color={day ? '#ffffff' : '#8fa4d8'} />
    </>
  );
}

const FLOORS: { floor: Floor; label: string; title: string }[] = [
  { floor: 2, label: 'Kamar & Balkon', title: 'Lantai 2: bedroom, lesehan and balcony' },
  { floor: 1, label: 'Kantor', title: 'Lantai 1: office, lounge, pantry and game room' },
];

const FLOOR_KEY = 'agentstat_office_floor';
const SLEEP_KEY = 'agentstat_office_sleep';
const LIGHTING_KEY = 'agentstat_office_lighting';

function useStoredFlag(key: string): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => readStorage(key) === '1');
  return [
    value,
    (next: boolean) => {
      setValue(next);
      writeStorage(key, next ? '1' : '0');
    },
  ];
}

function useFloor(): [Floor, (floor: Floor) => void] {
  const [floor, setFloor] = useState<Floor>(() => (readStorage(FLOOR_KEY) === '2' ? 2 : 1));
  return [
    floor,
    (next: Floor) => {
      setFloor(next);
      writeStorage(FLOOR_KEY, String(next));
    },
  ];
}

function useSceneLighting(): ['day' | 'evening', () => void] {
  const [lighting, setLighting] = useState<'day' | 'evening'>(() =>
    readStorage(LIGHTING_KEY) === 'day' ? 'day' : 'evening',
  );
  const toggle = () => {
    const next = lighting === 'day' ? 'evening' : 'day';
    setLighting(next);
    writeStorage(LIGHTING_KEY, next);
  };
  return [lighting, toggle];
}

export default function Office3D({
  stations,
  onSelect,
}: {
  stations: OfficeStation[];
  onSelect: (station: OfficeStation, trigger: HTMLElement | null) => void;
}) {
  const anchors = useRef(new Map<string, THREE.Object3D>());
  const labels = useRef(new Map<string, HTMLElement>());
  const anchorRef = useRegistryCallbacks(anchors);
  const labelRef = useRegistryCallbacks(labels);
  const view = useRef<ViewHandle>(null);
  const [panMode, setPanMode] = useState(false);
  const [keyTarget, setKeyTarget] = useState<HTMLElement | null>(null);
  const [lighting, toggleLighting] = useSceneLighting();
  const [floor, setFloor] = useFloor();
  const [sleepMode, setSleepMode] = useStoredFlag(SLEEP_KEY);
  const [reducedMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  const now = useClock(2000);

  const layout = useMemo(() => createLayout(stations.length), [stations.length]);
  const idleSeats = stations
    .filter((station) => station.state === 'Idle' && station.room === 'Lounge')
    .map((station) => station.seat);
  const plan = idlePlan(idleSeats, now, layout, sleepMode ? idleSeats : []);
  const wandering = (station: OfficeStation) =>
    station.state === 'Idle' && station.room === 'Lounge' ? plan.get(station.seat) : undefined;
  const meetingOrder = stations
    .filter((station) => station.roomPosition === 'meeting-area')
    .map((station) => station.id);
  const placement = (station: OfficeStation) =>
    wandering(station)?.placement ?? placementFor(station, layout, Math.max(0, meetingOrder.indexOf(station.id)));
  const floorCount = (value: Floor) =>
    stations.filter((station) => floorOf(placement(station).position) === value).length;
  const occupiedSeats = new Set(
    stations
      .filter((station) => station.room === 'Workspace' && station.roomPosition !== 'meeting-area' && station.state !== 'Offline')
      .map((station) => station.seat),
  );

  return (
    <div
      className="office-3d"
      ref={setKeyTarget}
      tabIndex={0}
      role="region"
      aria-label="3D office. Drag to rotate, right-drag or two fingers to pan, scroll to zoom, arrow keys pan when focused. Page Up and Page Down change floors."
      onKeyDown={(event) => {
        if (event.key === 'PageUp' || event.key === 'PageDown') {
          event.preventDefault();
          setFloor(event.key === 'PageUp' ? 2 : 1);
        }
      }}
    >
      <Canvas shadows dpr={[1, 2]} camera={{ position: [-3, 13, 16], fov: 40, near: 0.5, far: 150 }} gl={{ antialias: true }}>
        <Lighting lighting={lighting} />
        <Environment night={lighting === 'evening'} layout={layout} floor={floor} />
        {floor === 1 &&
          layout.desks.map((position, index) => (
            <WorkDesk key={index} position={position} active={occupiedSeats.has(index + 1)} withChair />
          ))}
        {stations.map((station) => (
          <Character
            key={station.id}
            station={station}
            placement={placement(station)}
            layout={layout}
            floor={floor}
            reducedMotion={reducedMotion}
            onSelect={onSelect}
            anchor={anchorRef(`agent-${station.id}`)}
          />
        ))}
        <LabelProjector anchors={anchors} labels={labels} />
        <Controls key={layout.deskCount} ref={view} panMode={panMode} keyTarget={keyTarget} layout={layout} elevation={floor === 2 ? FLOOR_HEIGHT : 0} />
      </Canvas>

      <div className="office-3d-labels">
        {stations.map((station) => {
          const badge = officeStateBadge(station.state);
          const busy = isActiveOfficeState(station.state);
          const idle = wandering(station);
          return (
            <button
              key={station.id}
              ref={labelRef(`agent-${station.id}`)}
              type="button"
              className={`agent-tag-3d state-${station.state.toLowerCase()}`}
              onClick={(event) => onSelect(station, event.currentTarget)}
              aria-label={`${station.name}. ${station.state}.${station.activity ? ` ${station.activity}.` : ''}${idle ? ` ${idle.placement.label ?? idle.stop.label}.` : ''} Open station details.`}
            >
              {busy && station.activity && (
                <span className={`speech speech-3d${station.state === 'Approval' ? ' speech-approval' : ''}`}>
                  {station.activity}
                </span>
              )}
              {idle && (
                <span className={`speech speech-3d speech-idle${idle.placement.pose === 'lie' ? ' speech-sleep' : ''}`}>
                  {idle.placement.pose === 'lie' ? '💤 ' : ''}
                  {idle.placement.label ?? idle.stop.label}
                </span>
              )}
              <span className="agent-tag-row">
                <span className="pixel-station-name">{station.name}</span>
                <span className={`office-badge ${badge.tone}`}>{station.state}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="office-3d-floors" role="group" aria-label="Floors">
        {FLOORS.map((item) => (
          <button
            key={item.floor}
            type="button"
            className={floor === item.floor ? 'active' : ''}
            aria-pressed={floor === item.floor}
            onClick={() => setFloor(item.floor)}
            title={`${item.title} (Page ${item.floor === 2 ? 'Up' : 'Down'})`}
          >
            <b>{item.floor}</b>
            <span>{item.label}</span>
            <small>{floorCount(item.floor)}</small>
          </button>
        ))}
      </div>

      <div className="office-3d-tools">
        <button
          type="button"
          onClick={toggleLighting}
          aria-pressed={lighting === 'day'}
          title={lighting === 'day' ? 'Switch 3D scene to evening lighting' : 'Switch 3D scene to day lighting'}
        >
          {lighting === 'day' ? '☀ Day' : '🌙 Evening'}
        </button>
        <button
          type="button"
          className={sleepMode ? 'active sleep' : ''}
          aria-pressed={sleepMode}
          onClick={() => {
            setSleepMode(!sleepMode);
            if (!sleepMode && idleSeats.length > 0) setFloor(2);
          }}
          title="Send every idle agent to bed on lantai 2"
        >
          💤 Tidur
        </button>
        <button
          type="button"
          className={panMode ? 'active' : ''}
          aria-pressed={panMode}
          onClick={() => setPanMode((value) => !value)}
          title="Drag moves the view instead of rotating it"
        >
          ✥ Geser
        </button>
        <button type="button" onClick={() => view.current?.reset()} title="Back to the starting view">
          ↺ Reset view
        </button>
      </div>
    </div>
  );
}
