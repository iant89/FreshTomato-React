/**
 * routerService — the only module that talks to the router.
 *
 *   React component → hook → routerService → FreshTomatoClient → router
 *
 * It owns connection settings, cached router state, polling, pending (uncommitted)
 * NVRAM changes and toast notifications, and exposes a tiny subscribe/getState store
 * consumed by hooks via useSyncExternalStore.
 */
import {
  derivePortRoles,
  FreshTomatoClient,
  normalizeMac,
  parseNvramBackup,
  planNvramRestore,
  type RestorePlan,
  type AccessRule,
  type AccessRuleInput,
  type CommandResult,
  type LanConfigUpdate,
  type PortForwardRule,
  type FirewallSettings,
  type StaticLease,
  parsePortForwardRules,
  parseStaticLeases,
  type RadioInfo,
  type RouterDevice,
  type RouterInfo,
  type WanConfigUpdate,
  type WirelessAssociation,
  type WirelessMode,
  type WirelessSecurityMode,
} from '../lib/freshtomato-client';
import type { RouterApi } from '../lib/router-api';
import type { StaticRoute } from '../lib/static-routes';
import { DEFAULT_ROUTER_PATH, proxyRawRouterUrl, resolveRouterUrl } from '../lib/router-url';
import { inferDeviceType, isAlwaysRule, prettifyRuleName, ruleTargets, toFriendlyError } from './format';
import type {
  ClientDevice,
  ConnectionDefaults,
  ConnectionSettings,
  DeviceAlias,
  DiagnosticTool,
  PendingCategory,
  PendingChange,
  RouterState,
  ShellEntry,
  Toast,
  ToastTone,
  TrafficSample,
} from './types';

const SETTINGS_KEY = 'ft.connection';
const PASSWORD_KEY = 'ft.connection.password';
const ALIASES_KEY = 'ft.deviceAliases';
const MANUAL_KEY = 'ft.manualDevices';
const PENDING_PREFIX = 'ft.pending:';
/** Which defaults the dev launcher applied last, so a reload can tell "untouched" from "edited" */
const DEFAULTS_KEY = 'ft.connection.defaults';

const STATUS_INTERVAL = 8_000;
const DEVICES_INTERVAL = 30_000;
/** Rules, Wi-Fi radios and LAN settings: changed outside the app now and then, so a slow silent refresh */
const SLOW_INTERVAL = 60_000;
/** The internet reachability ping runs on the router, so it is checked less often than the rest */
const INTERNET_CHECK_INTERVAL = 30_000;
const TRAFFIC_POINTS = 60;
const MAX_RULE_SLOTS = 50;

const DEFAULT_SETTINGS: ConnectionSettings = {
  baseUrl: DEFAULT_ROUTER_PATH,
  username: 'root',
  password: '',
  httpId: '',
  timeoutMs: 10_000,
  blockMethod: 'iptables',
  autoPoll: true,
  rememberPassword: false,
};

function readJson<T>(storage: Storage | undefined, key: string, fallback: T): T {
  try {
    const raw = storage?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(storage: Storage | undefined, key: string, value: unknown) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

const local = typeof window !== 'undefined' ? window.localStorage : undefined;
const session = typeof window !== 'undefined' ? window.sessionStorage : undefined;

function loadSettings(): ConnectionSettings {
  const saved = readJson<Partial<ConnectionSettings>>(local, SETTINGS_KEY, {});
  let password = '';
  try {
    password = session?.getItem(PASSWORD_KEY) ?? '';
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_SETTINGS, ...saved, password };
}

let idCounter = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

type Listener = () => void;

class RouterService {
  private state: RouterState;
  private listeners = new Set<Listener>();
  private api: RouterApi;

  private rawDevices: RouterDevice[] = [];
  private associations: WirelessAssociation[] = [];
  private aliases: Record<string, DeviceAlias> = readJson(local, ALIASES_KEY, {});
  private manualDevices: RouterDevice[] = readJson(local, MANUAL_KEY, []);
  private routerInfo: RouterInfo | null = null;
  private lastCpu: { total: number; idle: number } | null = null;
  private lastTraffic: { t: number; rx: number; tx: number } | null = null;

  /** Keys written during the currently running action (filled by the client's onNvramWrite). */
  private writeBuffer: string[] = [];
  private statusTimer: number | null = null;
  private devicesTimer: number | null = null;
  private slowTimer: number | null = null;
  private statusInFlight = false;
  private devicesInFlight = false;
  private lastInternetCheck = 0;
  private statusParseReported = false;
  private connectSeq = 0;

  constructor() {
    const settings = loadSettings();
    this.state = {
      settings,
      status: 'idle',
      error: null,
      lastSync: null,
      rebooting: false,
      system: null,
      wan: null,
      internetUp: null,
      traffic: [],
      live: null,
      portRoles: {},
      devices: [],
      devicesState: 'idle',
      radios: [],
      radiosState: 'idle',
      bandSteering: null,
      rules: [],
      rulesState: 'idle',
      lan: null,
      lanState: 'idle',
      pending: this.loadPending(settings),
      toasts: [],
      shellHistory: [],
    };
    this.api = this.createApi(settings);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.state.status === 'connected') {
          void this.refreshStatus(false, true);
          void this.refreshDevices(true);
          void this.refreshSlow();
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Store
  // ---------------------------------------------------------------------------

  getState = (): RouterState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<RouterState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  // ---------------------------------------------------------------------------
  // Connection
  // ---------------------------------------------------------------------------

  private createApi(s: ConnectionSettings): RouterApi {
    return new FreshTomatoClient({
      baseUrl: proxyRawRouterUrl(s.baseUrl),
      username: s.username,
      password: s.password,
      httpId: s.httpId || undefined,
      timeoutMs: s.timeoutMs,
      onNvramWrite: (keys) => this.recordWrite(keys),
    });
  }

  private recordWrite(keys: string[]) {
    this.writeBuffer.push(...keys);
  }

  /** Persist settings (never the password, except to sessionStorage when asked). */
  private saveSettings(s: ConnectionSettings) {
    const { password, ...rest } = s;
    writeJson(local, SETTINGS_KEY, rest);
    try {
      if (s.rememberPassword && password) session?.setItem(PASSWORD_KEY, password);
      else session?.removeItem(PASSWORD_KEY);
    } catch {
      /* ignore */
    }
  }

  /**
   * Pre-fills the connection from the environment (the dev launcher points the UI
   * at the local simulator this way) and reports whether the UI should connect on
   * its own. It only applies while the saved settings are the ones it applied
   * last time, so a router address the user typed in Router Connection is never
   * overwritten by a reload.
   */
  applyDefaults(defaults: ConnectionDefaults): boolean {
    const saved = readJson<Partial<ConnectionSettings> | null>(local, SETTINGS_KEY, null);
    const applied = readJson<Partial<ConnectionDefaults> | null>(local, DEFAULTS_KEY, null);
    const untouched = !saved || (applied?.baseUrl === saved.baseUrl && applied?.username === saved.username);
    if (!untouched) return false;

    const settings: ConnectionSettings = { ...this.state.settings, ...defaults };
    this.saveSettings(settings);
    writeJson(local, DEFAULTS_KEY, { baseUrl: defaults.baseUrl, username: defaults.username });
    this.api = this.createApi(settings);
    this.set({ settings, pending: this.loadPending(settings) });
    return true;
  }

  /** Changes non-connection preferences (block method, auto refresh) without reconnecting. */
  updatePreferences(patch: Pick<Partial<ConnectionSettings>, 'blockMethod' | 'autoPoll'>) {
    const settings = { ...this.state.settings, ...patch };
    this.saveSettings(settings);
    this.set({ settings });
    this.startPolling();
  }

  /** Detects the anti-CSRF HTTP ID using the given (unsaved) settings. */
  async detectHttpId(s: ConnectionSettings): Promise<string | null> {
    try {
      const api = this.createApi({ ...s, httpId: '' });
      return await api.discoverHttpId();
    } catch (err) {
      const fe = toFriendlyError(err, s.timeoutMs, 'Could not detect HTTP ID');
      this.toast('error', fe.title, fe.message, fe.technical);
      return null;
    }
  }

  async connect(next?: Partial<ConnectionSettings>): Promise<boolean> {
    const settings = { ...this.state.settings, ...next };
    const seq = ++this.connectSeq;
    const targetChanged = resolveRouterUrl(settings.baseUrl) !== resolveRouterUrl(this.state.settings.baseUrl);

    this.stopPolling();
    this.saveSettings(settings);
    this.api = this.createApi(settings);
    this.lastCpu = null;
    this.lastTraffic = null;
    this.statusParseReported = false;

    this.set({
      settings,
      status: 'connecting',
      error: null,
      ...(targetChanged
        ? {
            system: null,
            wan: null,
            internetUp: null,
            traffic: [],
            live: null,
            portRoles: {},
            devices: [],
            devicesState: 'idle',
            radios: [],
            radiosState: 'idle',
            rules: [],
            rulesState: 'idle',
            lan: null,
            lanState: 'idle',
            pending: this.loadPending(settings),
          }
        : {}),
    });

    try {
      if (!settings.httpId) {
        await this.api.discoverHttpId();
      }
      // Commands may run fine while their output is unreadable; never show a fake "Connected"
      const probe = await this.api.probeShell();
      if (probe !== null) {
        const err = new Error(`Shell output not recognised. Raw reply from /shell.cgi:\n${probe}`);
        err.name = 'ShellOutputError';
        throw err;
      }
      const [info] = await Promise.all([this.api.getRouterInfo(), this.refreshStatus(true)]);
      if (seq !== this.connectSeq) return false;
      this.routerInfo = info;
      this.set({ status: 'connected', error: null, lastSync: Date.now() });
      this.applySystem();
      // Load the rest without blocking the dashboard
      void this.refreshDevices();
      void this.refreshRules();
      void this.refreshRadios();
      void this.refreshLan();
      void this.refreshPortRoles();
      this.startPolling();
      // A second quick reading gives CPU % and traffic rates without waiting a full poll interval
      window.setTimeout(() => void this.refreshStatus(), 1500);
      return true;
    } catch (err) {
      if (seq !== this.connectSeq) return false;
      const fe = toFriendlyError(err, settings.timeoutMs, 'Unable to connect');
      this.set({ status: 'error', error: fe });
      this.toast('error', fe.title, fe.message, fe.technical, 'Retry', () => void this.connect());
      return false;
    }
  }

  private startPolling() {
    this.stopPolling();
    if (!this.state.settings.autoPoll || this.state.status !== 'connected') return;
    this.statusTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void this.refreshStatus();
    }, STATUS_INTERVAL);
    this.devicesTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void this.refreshDevices(true);
    }, DEVICES_INTERVAL);
    this.slowTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void this.refreshSlow();
    }, SLOW_INTERVAL);
  }

  private stopPolling() {
    if (this.statusTimer) window.clearInterval(this.statusTimer);
    if (this.devicesTimer) window.clearInterval(this.devicesTimer);
    if (this.slowTimer) window.clearInterval(this.slowTimer);
    this.statusTimer = this.devicesTimer = this.slowTimer = null;
  }

  /** Silent refresh of data that changes rarely; the Wi-Fi, Access and Network pages keep their current view. */
  private refreshSlow() {
    return Promise.all([this.refreshRadios(true), this.refreshRules(true), this.refreshLan(true)]);
  }

  // ---------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------

  private pendingSystem: { cpuPercent: number | null; snapshot: Awaited<ReturnType<RouterApi['getSystemSnapshot']>> } | null = null;

  /** Status poll: CPU, memory, temperature, WAN, traffic. Throws only when `throwOnError`. */
  async refreshStatus(throwOnError = false, forceInternet = false): Promise<void> {
    if (this.statusInFlight) return;
    this.statusInFlight = true;
    try {
      const now = Date.now();
      const checkInternet = forceInternet || now - this.lastInternetCheck >= INTERNET_CHECK_INTERVAL;
      const snap = await this.api.getSystemSnapshot({ internet: checkInternet });
      if (checkInternet) this.lastInternetCheck = now;

      let cpuPercent: number | null = null;
      if (snap.cpuTicks && this.lastCpu) {
        const dt = snap.cpuTicks.total - this.lastCpu.total;
        const di = snap.cpuTicks.idle - this.lastCpu.idle;
        if (dt > 0) cpuPercent = Math.min(100, Math.max(0, (1 - di / dt) * 100));
      }
      if (snap.cpuTicks) this.lastCpu = snap.cpuTicks;
      if (cpuPercent === null && this.state.system?.cpuPercent != null) cpuPercent = this.state.system.cpuPercent;

      let traffic = this.state.traffic;
      if (this.lastTraffic && snap.timestamp > this.lastTraffic.t) {
        const secs = (snap.timestamp - this.lastTraffic.t) / 1000;
        const rx = Math.max(0, (snap.wanRxBytes - this.lastTraffic.rx) / secs);
        const tx = Math.max(0, (snap.wanTxBytes - this.lastTraffic.tx) / secs);
        // Counters reset (reboot / 32-bit wrap) produce negative deltas → skip sample
        if (snap.wanRxBytes >= this.lastTraffic.rx && snap.wanTxBytes >= this.lastTraffic.tx) {
          const sample: TrafficSample = { t: snap.timestamp, rx, tx };
          traffic = [...traffic, sample].slice(-TRAFFIC_POINTS);
        }
      }
      this.lastTraffic = { t: snap.timestamp, rx: snap.wanRxBytes, tx: snap.wanTxBytes };

      this.pendingSystem = { cpuPercent, snapshot: snap };
      this.set({
        wan: snap.wan,
        // Our ping check first; FreshTomato's own WAN state if the ping couldn't run
        internetUp: checkInternet ? (snap.internetReachable ?? snap.status?.wan.up ?? null) : this.state.internetUp,
        live: snap.status ?? null,
        traffic,
        lastSync: Date.now(),
        ...(this.state.rebooting ? { rebooting: false } : {}),
        ...(this.state.status === 'error' ? { status: 'connected', error: null } : {}),
      });
      this.applySystem();
    } catch (err) {
      // Router answered but the status reply couldn't be parsed: report once, stay connected
      if (err instanceof Error && err.name === 'StatusParseError') {
        if (!this.statusParseReported) {
          this.statusParseReported = true;
          this.toast('error', 'Couldn\u2019t read router status', 'Uptime, CPU, memory and WAN details are unavailable. Open technical details to see the raw reply.', err.message);
        }
        return;
      }
      if (throwOnError) throw err;
      if (this.state.rebooting) return;
      const fe = toFriendlyError(err, this.state.settings.timeoutMs, 'Lost connection');
      if (this.state.status !== 'error') {
        this.set({ status: 'error', error: fe });
        this.toast('error', 'Router stopped responding', fe.message, fe.technical, 'Retry', () => void this.connect());
      }
    } finally {
      this.statusInFlight = false;
    }
  }

  private applySystem() {
    const p = this.pendingSystem;
    if (!p) return;
    const s = p.snapshot;
    const info = this.routerInfo;
    const usedKb = Math.max(0, s.memory.totalKb - s.memory.freeKb - s.memory.buffersKb - s.memory.cachedKb);
    this.set({
      system: {
        model: info?.model ?? 'FreshTomato Router',
        routerName: info?.routerName ?? 'FreshTomato',
        firmware: info?.firmware ?? '',
        firmwareDate: info?.firmwareDate ?? '',
        lanMac: info?.lanMac ?? '',
        nvramUsedBytes: info?.nvramUsedBytes ?? (s.status?.nvram ? s.status.nvram.sizeBytes - s.status.nvram.freeBytes : null),
        nvramFreeBytes: info?.nvramFreeBytes ?? s.status?.nvram?.freeBytes ?? null,
        uptimeSeconds: s.uptimeSeconds,
        cpuPercent: p.cpuPercent,
        memoryPercent: s.memory.totalKb ? (usedKb / s.memory.totalKb) * 100 : 0,
        memoryUsedKb: usedKb,
        memoryTotalKb: s.memory.totalKb,
        temperatureC: s.temperatureC,
        radioTemps: (s.radioTemps ?? []).map((r) => ({
          ...r,
          band: this.state.radios.find((x) => x.ifname === r.ifname && !x.isVirtual)?.band ?? r.ifname,
        })),
        loadAverage: s.loadAverage,
      },
    });
  }

  async refreshPortRoles(): Promise<void> {
    try {
      const kv = await this.api.getPortLayoutNvram();
      const count = this.state.live?.ports.length || 5;
      this.set({ portRoles: Object.fromEntries(derivePortRoles(kv, count)) });
    } catch {
      /* labels are optional */
    }
  }

  async refreshRouterInfo(): Promise<void> {
    try {
      this.routerInfo = await this.api.getRouterInfo();
      this.applySystem();
    } catch (err) {
      this.reportError(err, 'Could not read router information');
    }
  }

  async refreshDevices(silent = false): Promise<void> {
    // Skip a poll while the previous one is still running, so slow replies cannot pile up
    if (this.devicesInFlight) return;
    this.devicesInFlight = true;
    if (!silent || this.state.devicesState !== 'ready') this.set({ devicesState: 'loading' });
    try {
      const [devices, assoc] = await Promise.all([
        this.api.listDevices(),
        this.api.listWirelessClients().catch(() => [] as WirelessAssociation[]),
      ]);
      this.rawDevices = devices;
      this.associations = assoc;
      this.set({ devicesState: 'ready' });
      this.rebuildDevices();
    } catch (err) {
      this.set({ devicesState: this.state.devices.length ? 'ready' : 'error' });
      if (!silent) this.reportError(err, 'Couldn’t load clients');
    } finally {
      this.devicesInFlight = false;
    }
  }

  async refreshRadios(silent = false): Promise<void> {
    if (!silent || this.state.radiosState !== 'ready') this.set({ radiosState: 'loading' });
    try {
      const [radios, bandSteering] = await Promise.all([
        this.api.listRadios(),
        this.api.getBandSteering().catch(() => null),
      ]);
      this.set({ radios, bandSteering, radiosState: 'ready' });
      this.applySystem();
      this.rebuildDevices();
    } catch (err) {
      // A silent background refresh keeps the data on screen and says nothing
      if (silent) return this.set({ radiosState: this.state.radiosState === 'ready' ? 'ready' : 'error' });
      this.set({ radiosState: 'error' });
      this.reportError(err, 'Couldn’t load Wi-Fi settings');
    }
  }

  async refreshRules(silent = false): Promise<void> {
    if (!silent || this.state.rulesState !== 'ready') this.set({ rulesState: 'loading' });
    try {
      const rules = await this.api.listAccessRules();
      this.set({ rules, rulesState: 'ready' });
      this.rebuildDevices();
    } catch (err) {
      if (silent) return this.set({ rulesState: this.state.rulesState === 'ready' ? 'ready' : 'error' });
      this.set({ rulesState: 'error' });
      this.reportError(err, 'Couldn’t load access rules');
    }
  }

  async refreshLan(silent = false): Promise<void> {
    if (!silent || this.state.lanState !== 'ready') this.set({ lanState: 'loading' });
    try {
      const lan = await this.api.getLanConfig();
      this.set({ lan, lanState: 'ready' });
    } catch (err) {
      if (silent) return this.set({ lanState: this.state.lanState === 'ready' ? 'ready' : 'error' });
      this.set({ lanState: 'error' });
      this.reportError(err, 'Couldn’t load network settings');
    }
  }

  /** Merge raw router data with wireless associations, rules and local aliases. */
  private rebuildDevices() {
    const bandByIf = new Map(this.state.radios.map((r) => [r.ifname, r.band]));
    const assocByMac = new Map(this.associations.map((a) => [a.mac, a]));
    const rules = this.state.rules;

    const seen = new Set<string>();
    const all: RouterDevice[] = [];
    for (const d of this.rawDevices) {
      seen.add(d.mac);
      all.push(d);
    }
    for (const m of this.manualDevices) {
      if (!seen.has(m.mac)) all.push({ ...m, online: false });
    }

    const devices: ClientDevice[] = all.map((d) => {
      const alias = this.aliases[d.mac] ?? {};
      const assoc = assocByMac.get(d.mac);
      const targeting = rules.filter((r) => ruleTargets(r).some((t) => t.toUpperCase() === d.mac));
      const blockingRule = targeting.find((r) => r.enabled && isAlwaysRule(r));
      const name = alias.name || d.hostname;
      const online = d.online ?? true;
      return {
        ...d,
        name,
        type: alias.type ?? inferDeviceType(d.hostname),
        online: online || Boolean(assoc),
        connection: assoc ? 'wireless' : online ? 'wired' : 'unknown',
        band: assoc ? bandByIf.get(assoc.ifname) : undefined,
        wirelessIfname: assoc?.ifname,
        rssi: assoc?.rssi,
        blockedBy: d.isBlocked ? 'firewall' : blockingRule ? 'rule' : null,
        blockingRuleSlot: blockingRule?.slot,
        scheduledRuleSlots: targeting.filter((r) => !isAlwaysRule(r)).map((r) => r.slot),
        isManual: !seen.has(d.mac),
      };
    });

    devices.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    this.set({ devices });
  }

  // ---------------------------------------------------------------------------
  // Pending (uncommitted) changes
  // ---------------------------------------------------------------------------

  private pendingKey(s: ConnectionSettings) {
    return `${PENDING_PREFIX}${resolveRouterUrl(s.baseUrl)}`;
  }

  private loadPending(s: ConnectionSettings): PendingChange[] {
    return readJson<PendingChange[]>(local, this.pendingKey(s), []);
  }

  private addPending(category: PendingCategory, summary: string, keys: string[] = []) {
    const prev = this.state.pending.find((p) => p.category === category && p.summary === summary);
    const mergedKeys = Array.from(new Set([...(prev?.keys ?? []), ...keys])).sort();
    const pending = [
      ...this.state.pending.filter((p) => p !== prev),
      { id: uid('chg'), category, summary, at: Date.now(), keys: mergedKeys },
    ];
    writeJson(local, this.pendingKey(this.state.settings), pending);
    this.set({ pending });
  }

  discardPendingList() {
    writeJson(local, this.pendingKey(this.state.settings), []);
    this.set({ pending: [] });
  }

  async commit(): Promise<boolean> {
    const res = await this.run(() => this.api.commitNvram(), {
      success: 'Configuration committed',
      errorTitle: 'Commit failed',
    });
    if (res) this.discardPendingList();
    return Boolean(res);
  }

  // ---------------------------------------------------------------------------
  // Toasts
  // ---------------------------------------------------------------------------

  toast(tone: ToastTone, title: string, message?: string, technical?: string, actionLabel?: string, action?: () => void) {
    const t: Toast = { id: uid('toast'), tone, title, message, technical, actionLabel, action };
    this.set({ toasts: [...this.state.toasts.slice(-3), t] });
    if (tone !== 'error') {
      window.setTimeout(() => this.dismissToast(t.id), tone === 'warning' ? 6000 : 3200);
    }
  }

  dismissToast(id: string) {
    if (this.state.toasts.some((t) => t.id === id)) {
      this.set({ toasts: this.state.toasts.filter((t) => t.id !== id) });
    }
  }

  private reportError(err: unknown, title: string) {
    const fe = toFriendlyError(err, this.state.settings.timeoutMs, title);
    this.toast('error', fe.title === 'Something went wrong' ? title : fe.title, fe.message, fe.technical);
  }

  /** Standard action wrapper: runs, toasts, marks pending changes. Returns undefined on failure. */
  private async run<T>(
    fn: () => Promise<T>,
    opts: { success?: string; errorTitle: string; pending?: [PendingCategory, string] }
  ): Promise<T | undefined> {
    this.writeBuffer = [];
    try {
      const res = await fn();
      const keys = Array.from(new Set(this.writeBuffer));
      if (opts.pending) this.addPending(opts.pending[0], opts.pending[1], keys);
      if (opts.success) this.toast('success', opts.success);
      return res;
    } catch (err) {
      this.reportError(err, opts.errorTitle);
      return undefined;
    }
  }

  // ---------------------------------------------------------------------------
  // Clients
  // ---------------------------------------------------------------------------

  private nextFreeRuleSlot(): number | null {
    const used = new Set(this.state.rules.map((r) => r.slot));
    for (let i = 0; i < MAX_RULE_SLOTS; i++) if (!used.has(i)) return i;
    return null;
  }

  async setInternetAccess(device: ClientDevice, allow: boolean): Promise<boolean> {
    const method = this.state.settings.blockMethod;
    let ok = true;

    if (allow) {
      if (device.blockedBy === 'firewall' || device.isBlocked) {
        ok = Boolean(
          await this.run(() => this.api.unblockDevice(device.mac, { method: 'iptables' }), {
            errorTitle: 'Couldn’t restore internet access',
          })
        );
      }
      if (ok && device.blockingRuleSlot !== undefined) {
        const rule = this.state.rules.find((r) => r.slot === device.blockingRuleSlot);
        if (rule) {
          ok = Boolean(
            await this.run(() => this.api.toggleAccessRule(rule, false), {
              errorTitle: 'Couldn’t restore internet access',
              pending: ['access', `Disabled rule “${prettifyRuleName(rule.description, rule.slot)}”`],
            })
          );
        }
      }
      if (ok) this.toast('success', 'Internet access restored', device.name);
    } else {
      if (method === 'rrule') {
        const slot = this.nextFreeRuleSlot();
        if (slot === null) {
          this.toast('error', 'No free rule slots', 'Delete an unused access rule first.');
          return false;
        }
        ok = Boolean(
          await this.run(
            () => this.api.blockDevice(device.mac, { method: 'rrule', rruleSlot: slot, label: `Block_${device.name}` }),
            { errorTitle: 'Couldn’t block internet access', pending: ['access', `Blocked internet for ${device.name}`] }
          )
        );
      } else {
        ok = Boolean(
          await this.run(
            () => this.api.blockDevice(device.mac, { method: 'iptables', ip: device.ip || undefined }),
            { errorTitle: 'Couldn’t block internet access' }
          )
        );
      }
      if (ok) this.toast('success', 'Internet access blocked', device.name);
    }

    await Promise.all([this.refreshDevices(true), method === 'rrule' || allow ? this.refreshRules() : null]);
    return ok;
  }

  async wake(device: ClientDevice): Promise<boolean> {
    return Boolean(
      await this.run(() => this.api.wakeOnLan(device.mac), {
        success: 'Wake-on-LAN packet sent',
        errorTitle: 'Couldn’t send Wake-on-LAN',
      })
    );
  }

  setAlias(mac: string, alias: DeviceAlias) {
    const clean: DeviceAlias = {};
    if (alias.name?.trim()) clean.name = alias.name.trim();
    if (alias.type) clean.type = alias.type;
    this.aliases = { ...this.aliases, [mac]: clean };
    writeJson(local, ALIASES_KEY, this.aliases);
    this.rebuildDevices();
    this.toast('success', 'Device updated');
  }

  addManualDevice(entry: { name: string; mac: string; ip?: string; type: DeviceAlias['type'] }): boolean {
    let mac: string;
    try {
      mac = normalizeMac(entry.mac);
    } catch {
      this.toast('error', 'Check your input', 'Enter a valid MAC address, e.g. A8:23:FE:41:9B:02.');
      return false;
    }
    this.manualDevices = [
      { mac, ip: entry.ip?.trim() ?? '', hostname: entry.name.trim(), iface: 'br0', isBlocked: false, online: false },
      ...this.manualDevices.filter((d) => d.mac !== mac),
    ];
    writeJson(local, MANUAL_KEY, this.manualDevices);
    this.aliases = { ...this.aliases, [mac]: { name: entry.name.trim(), type: entry.type } };
    writeJson(local, ALIASES_KEY, this.aliases);
    this.rebuildDevices();
    this.toast('success', 'Device added', entry.name);
    return true;
  }

  removeManualDevice(mac: string) {
    this.manualDevices = this.manualDevices.filter((d) => d.mac !== mac);
    writeJson(local, MANUAL_KEY, this.manualDevices);
    this.rebuildDevices();
  }

  // ---------------------------------------------------------------------------
  // Wi-Fi
  // ---------------------------------------------------------------------------

  async setAllRadios(enabled: boolean): Promise<boolean> {
    const res = await this.run(() => this.api.setAllRadios(enabled), {
      success: enabled ? 'All radios turned on' : 'All radios turned off',
      errorTitle: 'Couldn’t change radios',
    });
    await this.refreshRadios();
    return Boolean(res);
  }

  async setRadioEnabled(radio: RadioInfo, enabled: boolean): Promise<boolean> {
    const res = await this.run(() => this.api.setRadio(radio.ifname, enabled, radio.nvramPrefix), {
      success: `${radio.isVirtual ? radio.ssid : radio.band} ${enabled ? 'turned on' : 'turned off'}`,
      errorTitle: 'Couldn’t change radio',
      pending: ['wireless', `${radio.isVirtual ? radio.ssid : radio.band} radio ${enabled ? 'on' : 'off'}`],
    });
    await this.refreshRadios();
    return Boolean(res);
  }

  async applyRadioSettings(
    radio: RadioInfo,
    form: { mode: WirelessMode; ssid: string; channel: string; securityMode: WirelessSecurityMode; wpaKey?: string; crypto?: 'aes' | 'tkip' | 'tkip+aes'; bandwidth?: 20 | 40 | 80; enabled: boolean }
  ): Promise<boolean> {
    const label = radio.isVirtual ? radio.ssid : radio.band;
    const modeChanged = form.mode !== radio.mode;
    const res = await this.run(
      async () => {
        if (modeChanged) {
          await this.api.setRadioMode(radio.nvramPrefix, {
            mode: form.mode,
            ssid: form.ssid,
            channel: form.channel,
            securityMode: form.securityMode,
            wpaKey: form.wpaKey,
            crypto: form.crypto,
            bandwidth: form.bandwidth,
            enabled: form.enabled,
            commit: false,
          });
        } else {
          await this.api.setRadioConfig(radio.nvramPrefix, {
            ssid: form.ssid,
            channel: form.channel,
            securityMode: form.securityMode,
            ...(form.wpaKey !== undefined ? { wpaKey: form.wpaKey } : {}),
            ...(form.crypto !== undefined ? { crypto: form.crypto } : {}),
            ...(form.bandwidth !== undefined ? { bandwidth: form.bandwidth } : {}),
          });
          if (form.enabled !== radio.enabled) {
            await this.api.setRadio(radio.ifname, form.enabled, radio.nvramPrefix);
          }
        }
        return true;
      },
      { success: 'Wi-Fi settings applied', errorTitle: 'Couldn’t apply Wi-Fi settings', pending: ['wireless', `${label} settings`] }
    );
    await this.refreshRadios();
    return Boolean(res);
  }

  /** Last lines of the system log (path from the router's log_file_path, /var/log/messages on R6400). */
  async getSystemLog(lines = 200): Promise<string | null> {
    try {
      const res = await this.api.runShell(`tail -n ${Math.max(1, Math.min(500, Math.round(lines)))} /var/log/messages 2>/dev/null`, { timeoutMs: 15000 });
      return res.output;
    } catch {
      return null;
    }
  }

  async getFirewallSettings(): Promise<FirewallSettings | null> {
    try {
      const v = await this.api.getNvramValues(['dmz_enable', 'dmz_ipaddr', 'block_wan', 'wl0_macmode', 'wl1_macmode']);
      return {
        dmzEnabled: v.dmz_enable === '1',
        dmzHost: v.dmz_ipaddr ?? '',
        blockWan: v.block_wan === '1',
        macModes: [v.wl0_macmode, v.wl1_macmode].filter((m): m is string => Boolean(m)),
      };
    } catch {
      return null;
    }
  }

  async getStaticLeases(): Promise<StaticLease[] | null> {
    try {
      const values = await this.api.getNvramValues(['dhcpd_static']);
      return parseStaticLeases(values.dhcpd_static ?? '');
    } catch {
      return null;
    }
  }

  async getStaticRoutes(): Promise<StaticRoute[] | null> {
    try {
      return await this.api.listStaticRoutes();
    } catch {
      return null;
    }
  }

  async saveStaticRoutes(routes: StaticRoute[]): Promise<boolean> {
    const res = await this.run(() => this.api.setStaticRoutes(routes), {
      success: 'Static routes applied',
      errorTitle: 'Couldn’t save static routes',
      pending: ['network', `${routes.length} static route${routes.length === 1 ? '' : 's'}`],
    });
    return Boolean(res);
  }

  /** Reads one Dynamic DNS client slot (0–3) as the raw packed value. */
  async getDdnsClient(slot: number): Promise<string | null> {
    try {
      return await this.api.getDdnsClient(slot);
    } catch {
      return null;
    }
  }

  async saveDdnsClient(slot: number, value: string): Promise<boolean> {
    const res = await this.run(() => this.api.setDdnsClient(slot, value), {
      success: value ? 'Dynamic DNS settings applied' : 'Dynamic DNS disabled',
      errorTitle: 'Couldn’t save Dynamic DNS settings',
      pending: ['internet', value ? 'Dynamic DNS' : 'Dynamic DNS off'],
    });
    return Boolean(res);
  }

  async getPortForwards(): Promise<PortForwardRule[] | null> {
    try {
      const values = await this.api.getNvramValues(['portforward']);
      return parsePortForwardRules(values.portforward ?? '');
    } catch {
      return null;
    }
  }

  async setBandSteering(enabled: boolean): Promise<boolean> {
    const res = await this.run(() => this.api.setBandSteering(enabled), {
      success: `Band steering ${enabled ? 'enabled' : 'disabled'}`,
      errorTitle: 'Couldn’t change band steering',
      pending: ['wireless', 'Band steering'],
    });
    await this.refreshRadios();
    return Boolean(res);
  }

  /** Legal channels from the radio driver; null when unavailable (UI then falls back with a warning). */
  async getChannelOptions(radio: RadioInfo, width?: 20 | 40 | 80) {
    try {
      const res = await this.api.getChannelOptions(radio.ifname, width ?? radio.bandwidth ?? 20, radio.sideband ?? 'lower');
      return res.fromDriver ? res.channels : null;
    } catch {
      return null;
    }
  }

  /** Spectrum scan for the analyzer. Returns null on failure — the analyzer shows its own status. */
  async scanSpectrum(radio: RadioInfo, waitSeconds = 3) {
    try {
      return await this.api.scanSpectrum(radio.ifname, waitSeconds);
    } catch {
      return null;
    }
  }

  async scanWifi(radio: RadioInfo) {
    try {
      return await this.api.scanWifi(radio.ifname);
    } catch (err) {
      this.reportError(err, 'Wi-Fi scan failed');
      return null;
    }
  }

  async configureWirelessClient(cfg: {
    clientRadio: RadioInfo;
    upstreamSsid: string;
    upstreamSecurity: WirelessSecurityMode;
    upstreamKey: string;
    apRadio: RadioInfo;
    localSsid: string;
    localSecurity: WirelessSecurityMode;
    localKey?: string;
  }): Promise<boolean> {
    const res = await this.run(
      () =>
        this.api.configureWirelessRepeater({
          clientRadio: {
            nvramPrefix: cfg.clientRadio.nvramPrefix,
            ifname: cfg.clientRadio.ifname,
            ssid: cfg.upstreamSsid,
            securityMode: cfg.upstreamSecurity,
            ...(cfg.upstreamSecurity !== 'disabled' ? { wpaKey: cfg.upstreamKey } : {}),
          },
          apRadio: {
            nvramPrefix: cfg.apRadio.nvramPrefix,
            ssid: cfg.localSsid,
            securityMode: cfg.localSecurity,
            ...(cfg.localKey ? { wpaKey: cfg.localKey } : {}),
          },
          commit: false,
        }),
      {
        success: 'Wireless Client configured',
        errorTitle: 'Couldn’t configure Wireless Client',
        pending: ['wireless', `Wireless Client → ${cfg.upstreamSsid}`],
      }
    );
    if (res) this.addPending('internet', 'Internet via Wireless Client', ['wan_proto', 'wan_sta']);
    await Promise.all([this.refreshRadios(), this.refreshStatus()]);
    return Boolean(res);
  }

  // ---------------------------------------------------------------------------
  // Access control
  // ---------------------------------------------------------------------------

  getFreeRuleSlot() {
    return this.nextFreeRuleSlot();
  }

  async toggleRule(rule: AccessRule): Promise<boolean> {
    const name = prettifyRuleName(rule.description, rule.slot);
    const res = await this.run(() => this.api.toggleAccessRule(rule), {
      success: rule.enabled ? 'Rule disabled' : 'Rule enabled',
      errorTitle: 'Couldn’t update rule',
      pending: ['access', `${rule.enabled ? 'Disabled' : 'Enabled'} “${name}”`],
    });
    await this.refreshRules();
    return Boolean(res);
  }

  async deleteRule(rule: AccessRule): Promise<boolean> {
    const res = await this.run(() => this.api.deleteAccessRule(rule.slot), {
      success: 'Rule deleted',
      errorTitle: 'Couldn’t delete rule',
      pending: ['access', `Deleted “${prettifyRuleName(rule.description, rule.slot)}”`],
    });
    await this.refreshRules();
    return Boolean(res);
  }

  async saveRule(input: AccessRuleInput, existing?: AccessRule): Promise<boolean> {
    const res = await this.run(() => this.api.saveAccessRule(input, existing?.raw), {
      success: existing ? 'Rule updated' : 'Rule created',
      errorTitle: 'Couldn’t save rule',
      pending: ['access', `${existing ? 'Updated' : 'Created'} “${prettifyRuleName(input.description, input.slot)}”`],
    });
    await this.refreshRules();
    return Boolean(res);
  }

  // ---------------------------------------------------------------------------
  // Internet & network
  // ---------------------------------------------------------------------------

  async reconnectWan(): Promise<boolean> {
    const res = await this.run(() => this.api.restartService('wan-restart'), {
      success: 'Reconnecting to the internet',
      errorTitle: 'Couldn’t reconnect',
    });
    window.setTimeout(() => void this.refreshStatus(), 4000);
    return Boolean(res);
  }

  async saveWan(update: WanConfigUpdate): Promise<boolean> {
    const res = await this.run(() => this.api.setWanConfig(update), {
      success: 'Internet settings applied',
      errorTitle: 'Couldn’t apply internet settings',
      pending: ['internet', `Connection type: ${update.proto.toUpperCase()}`],
    });
    window.setTimeout(() => void this.refreshStatus(), 3000);
    return Boolean(res);
  }

  /**
   * Moves the router's LAN address. The router drops this connection as it applies the
   * change, so the UI must tell the user where to reconnect.
   */
  async changeLanAddress(update: { ipaddr: string; netmask: string; gateway?: string; dhcpStart: string; dhcpEnd: string }): Promise<boolean> {
    const res = await this.run(() => this.api.setLanAddress(update), {
      errorTitle: 'Couldn’t change the router address',
    });
    return Boolean(res);
  }

  async saveLan(update: LanConfigUpdate, summary: string): Promise<boolean> {
    const res = await this.run(() => this.api.setLanConfig(update), {
      success: 'Network settings applied',
      errorTitle: 'Couldn’t apply network settings',
      pending: ['network', summary],
    });
    await this.refreshLan();
    return Boolean(res);
  }

  // ---------------------------------------------------------------------------
  // System
  // ---------------------------------------------------------------------------

  async backup(): Promise<boolean> {
    const res = await this.run(() => this.api.backupNvram(), { errorTitle: 'Backup failed' });
    if (!res) return false;
    const blob = new Blob([res.content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.toast('success', 'Backup downloaded', res.filename);
    return true;
  }

  /**
   * Parses a backup file, diffs it against the router's current NVRAM and classifies every
   * changed key (safe / high-risk / protected / unknown / invalid) using the NVRAM registry.
   * Only keys that already exist on this router are ever restored.
   */
  async previewRestore(text: string): Promise<
    | (RestorePlan & {
        total: number;
        changedCount: number;
        format: 'v2' | 'legacy';
        firmwareMismatch: { file: string; router: string } | null;
        fileHasVersion: boolean;
      })
    | null
  > {
    const parsed = parseNvramBackup(text);
    const total = Object.keys(parsed.entries).length;
    if (!total) {
      this.toast('error', 'Not a FreshTomato backup', 'The file has no key=value NVRAM entries.');
      return null;
    }
    const current = await this.run(() => this.api.exportNvram(), { errorTitle: 'Couldn\u2019t read current configuration' });
    if (!current) return null;
    const routerVersion = current.entries.os_version ?? this.routerInfo?.firmware ?? '';
    const changed: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.entries)) if (current.entries[k] !== v) changed[k] = v;
    const plan = planNvramRestore(changed, { existingKeys: current.keys, multilineKeys: current.multilineKeys, format: parsed.format });
    return {
      ...plan,
      total,
      changedCount: Object.keys(changed).length,
      format: parsed.format,
      fileHasVersion: Boolean(parsed.osVersion),
      firmwareMismatch:
        parsed.osVersion && routerVersion && parsed.osVersion !== routerVersion ? { file: parsed.osVersion, router: routerVersion } : null,
    };
  }

  async applyRestore(entries: Record<string, string>, includeHighRisk: boolean, format: 'v2' | 'legacy'): Promise<boolean> {
    const n = Object.keys(entries).length;
    const res = await this.run(() => this.api.restoreNvram(entries, { includeHighRisk, format }), {
      success: `Restored ${n} setting${n === 1 ? '' : 's'}`,
      errorTitle: 'Restore failed',
      pending: ['system', `Restored ${n} setting${n === 1 ? '' : 's'} from backup`],
    });
    return Boolean(res);
  }

  async getAdminPorts(): Promise<{ http: string; https: string } | null> {
    try {
      return await this.api.getAdminPorts();
    } catch {
      return null;
    }
  }

  /** Changes the local web ports. The connection to this page ends as the admin service restarts. */
  async changeAdminPorts(update: { http?: number; https?: number }): Promise<boolean> {
    const res = await this.run(() => this.api.setAdminPorts(update), { errorTitle: 'Couldn’t change the router web ports' });
    return Boolean(res);
  }

  async factoryReset(): Promise<boolean> {
    const res = await this.run(() => this.api.factoryReset(), { errorTitle: 'Couldn’t restore default settings' });
    if (!res) return false;
    this.awaitRouterBack();
    return true;
  }

  async uploadFirmware(file: File, eraseSettings: boolean): Promise<boolean> {
    const res = await this.run(() => this.api.uploadFirmware(file, eraseSettings), { errorTitle: 'Firmware upload failed' });
    if (!res) return false;
    this.awaitRouterBack();
    return true;
  }

  async reboot(): Promise<boolean> {
    const res = await this.run(() => this.api.reboot(), { errorTitle: 'Couldn’t reboot' });
    if (!res) return false;
    this.awaitRouterBack();
    return true;
  }

  /** Shows the restarting state and reconnects once the router answers again. */
  private awaitRouterBack() {
    this.set({ rebooting: true });
    this.toast('warning', 'Router is restarting', 'This usually takes about a minute.');
    const started = Date.now();
    const check = async () => {
      if (!this.state.rebooting) return;
      try {
        await this.api.getSystemSnapshot();
        if (Date.now() - started > 15_000) {
          this.set({ rebooting: false });
          this.lastCpu = null;
          this.lastTraffic = null;
          this.toast('success', 'Router is back online');
          void this.connect();
          return;
        }
      } catch {
        /* still down */
      }
      if (Date.now() - started < 5 * 60_000) window.setTimeout(check, 5000);
      else this.set({ rebooting: false });
    };
    window.setTimeout(check, 20_000);
  }

  // ---------------------------------------------------------------------------
  // Diagnostics & shell
  // ---------------------------------------------------------------------------

  async runDiagnostic(tool: DiagnosticTool, host = ''): Promise<CommandResult | null> {
    try {
      switch (tool) {
        case 'ping':
          return await this.api.ping(host, 4);
        case 'dns':
          return await this.api.dnsLookup(host);
        case 'traceroute':
          return await this.api.traceroute(host);
        case 'interfaces':
          return await this.api.getInterfaces();
        case 'arp':
          return await this.api.getArpTable();
        case 'connection':
          return await this.api.getConnectionStatus();
        case 'nvram':
          return await this.api.getNvramShow();
      }
    } catch (err) {
      this.reportError(err, 'Diagnostic failed');
      return null;
    }
  }

  async runShell(command: string): Promise<ShellEntry | null> {
    const cmd = command.trim();
    if (!cmd) return null;
    let entry: ShellEntry;
    try {
      const res = await this.api.runShell(cmd);
      entry = { ...res, id: uid('sh'), at: Date.now() };
    } catch (err) {
      const fe = toFriendlyError(err, this.state.settings.timeoutMs, 'Command failed');
      entry = { ok: false, status: 0, command: cmd, output: `${fe.title}: ${fe.message}\n${fe.technical ?? ''}`, id: uid('sh'), at: Date.now(), error: true };
    }
    this.set({ shellHistory: [entry, ...this.state.shellHistory].slice(0, 30) });
    return entry;
  }

  clearShellHistory() {
    this.set({ shellHistory: [] });
  }
}

export const routerService = new RouterService();
export type { RouterService };
