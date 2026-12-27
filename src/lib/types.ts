export type PocketMode = 'dial' | 'scrub' | 'tilt';

export type ConnectionState = 'idle' | 'waiting' | 'connecting' | 'connected';

export type TransportKind = 'webrtc' | 'broadcast' | 'signal' | 'none';

export type HapticStyle = 'detent' | 'major' | 'lock' | 'switch' | 'boundary';

export interface TurnEvent {
  value: number;
  angle: number;
  delta: number;
  velocity: number;
  detent: number;
  detents: number;
  crossed: boolean;
  timestamp: number;
}

export interface ScrubEvent {
  x: number;
  y: number;
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  active: boolean;
  timestamp: number;
}

export interface TiltEvent {
  pitch: number;
  roll: number;
  yaw: number;
  active: boolean;
  timestamp: number;
}

export interface ModeEvent {
  mode: PocketMode;
}

export interface ConnectEvent {
  state: ConnectionState;
  transport: TransportKind;
  room: string;
}

export interface PocketEventMap {
  turn: TurnEvent;
  scrub: ScrubEvent;
  tilt: TiltEvent;
  mode: ModeEvent;
  sync: number;
  connect: ConnectEvent;
  disconnect: ConnectEvent;
}

export interface PocketOptions {
  mode?: PocketMode;
  detents?: number;
  haptics?: boolean;
  audio?: boolean;
  room?: string;
  baseUrl?: string;
  signalUrl?: string;
  trackers?: string[];
  iceServers?: RTCIceServer[];
}

export interface PocketControllerOptions {
  room: string;
  mode?: PocketMode;
  detents?: number;
  haptics?: boolean;
  audio?: boolean;
  localOnly?: boolean;
  signalUrl?: string;
  trackers?: string[];
  iceServers?: RTCIceServer[];
}
