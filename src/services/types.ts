import type {
  AccessRule,
  StatusData,
  PortRole,
  BlockMethod,
  CommandResult,
  LanConfig,
  RadioInfo,
  RouterDevice,
  WanStatus,
} from '../lib/freshtomato-client';

export interface ConnectionDefaults {
  /** Address pre-filled in Router Connection (empty = the `/api/router` proxy) */
  baseUrl: string;
  username: string;
  password: string;
}

export interface ConnectionDefaults {
  /** Address pre-filled in Router Connection (empty = the `/api/router` proxy) */
  baseUrl: string;
  username: string;
  password: string;
}

export interface ConnectionSettings {
  /**
   * Router address exactly as entered in the Router Connection dialog: an IP
   * address, `host:port`, full URL, or a path such as `/api/router`.
   * Empty means "same origin / the dev-server proxy".
   */
  baseUrl: string;
  username: string;
  /** Kept in memory; only persisted to sessionStorage when rememberPassword is on */
  password: string;
  httpId: string;
  timeoutMs: number;
  blockMethod: BlockMethod;
  autoPoll: boolean;
  rememberPassword: boolean;
}

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error';
export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

export interface FriendlyError {
  title: string;
  message: string;
  technical?: string;
}

export type DeviceType = 'tv' | 'computer' | 'phone' | 'tablet' | 'iot' | 'unknown';
export type ConnectionKind = 'wired' | 'wireless' | 'unknown';

export interface ClientDevice extends RouterDevice {
  name: string;
  type: DeviceType;
  connection: ConnectionKind;
  online: boolean;
  /** e.g. "2.4 GHz" when wireless */
  band?: string;
  wirelessIfname?: string;
  rssi?: number;
  /** How internet access is being blocked, if at all */
  blockedBy: 'firewall' | 'rule' | null;
  /** Slot of the always-on rule blocking this device */
  blockingRuleSlot?: number;
  /** Rules with a schedule that target this device */
  scheduledRuleSlots: number[];
  /** Added by hand in this browser (not seen on the network) */
  isManual: boolean;
}

export interface SystemStatus {
  model: string;
  routerName: string;
  firmware: string;
  firmwareDate: string;
  lanMac: string;
  uptimeSeconds: number;
  cpuPercent: number | null;
  memoryPercent: number;
  memoryUsedKb: number;
  memoryTotalKb: number;
  temperatureC: number | null;
  /** Radio sensor readings with band labels, used when no CPU sensor exists */
  radioTemps: { ifname: string; band: string; celsius: number }[];
  loadAverage: [number, number, number];
  nvramUsedBytes: number | null;
  nvramFreeBytes: number | null;
}

export interface TrafficSample {
  t: number;
  /** bytes per second */
  rx: number;
  tx: number;
}

export type PendingCategory = 'wireless' | 'access' | 'network' | 'internet' | 'system';

export interface PendingChange {
  id: string;
  category: PendingCategory;
  summary: string;
  at: number;
  /** NVRAM keys written by this change (values are never stored) */
  keys?: string[];
}

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  tone: ToastTone;
  title: string;
  message?: string;
  technical?: string;
  actionLabel?: string;
  action?: () => void;
}

export interface ShellEntry extends CommandResult {
  id: string;
  at: number;
  error?: boolean;
}

export interface RouterState {
  settings: ConnectionSettings;
  status: ConnectionStatus;
  error: FriendlyError | null;
  lastSync: number | null;
  rebooting: boolean;

  system: SystemStatus | null;
  wan: WanStatus | null;
  internetUp: boolean | null;
  traffic: TrafficSample[];
  /** Live data from FreshTomato's status page (ports, WAN uptime/lease, live radio stats) */
  live: StatusData | null;
  /** Switch port → role (WAN/LAN/WAN 2), from VLAN settings */
  portRoles: Record<number, PortRole>;

  devices: ClientDevice[];
  devicesState: LoadState;

  radios: RadioInfo[];
  radiosState: LoadState;
  /** null = not available on this firmware build */
  bandSteering: boolean | null;

  rules: AccessRule[];
  rulesState: LoadState;

  lan: LanConfig | null;
  lanState: LoadState;

  pending: PendingChange[];
  toasts: Toast[];
  shellHistory: ShellEntry[];
}

export interface DeviceAlias {
  name?: string;
  type?: DeviceType;
}

export type DiagnosticTool = 'ping' | 'dns' | 'traceroute' | 'interfaces' | 'arp' | 'connection' | 'nvram';
