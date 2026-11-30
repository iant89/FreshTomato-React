# FreshTomato Simulator

A realistic virtual router the FreshTomato-React UI can connect to for testing and
demos — no hardware required. It speaks the router's actual HTTP protocol
(Basic auth, `_http_id` anti-CSRF token, `/shell.cgi`, `/tomato.cgi`,
`/status-data.jsx`) and answers the exact shell commands the live client runs
(`nvram`, `wl`, `iptables`, `/proc` reads, busybox coreutils).

A React + TypeScript **configuration console** lets you shape the simulated
network and make its data fluctuate: traffic, CPU, memory, temperatures, signal
strengths, client churn and WAN stability all wander over time according to
per-metric fluctuation specs you set in the browser.

```
┌──────────────────────┐     /api/router proxy      ┌──────────────────────┐
│ FreshTomato-React UI │ ─────────────────────────► │  Simulator server     │
│  (npm run dev)       │   or direct base URL       │  (npm run sim)        │
└──────────────────────┘                            │                      │
┌──────────────────────┐   /__sim__/api/config      │  • FreshTomato wire   │
│ Config console (UI)  │ ◄────────────────────────► │    protocol emulation │
│  (served by the sim) │                            │  • shell interpreter  │
└──────────────────────┘                            │  • fluctuation engine │
                                                    └──────────────────────┘
```

## Quick start

```bash
npm install

# Simulator + UI in one command, already connected (Ctrl+C stops both)
npm run dev:sim

# Simulator on a different port, or let something else use :5173
npm run dev:sim -- --sim-port 9000 --port 8080
```

That is all that is needed: `dev-sim.ts` starts the simulator, waits for it to
answer on `127.0.0.1:8123`, then starts the UI with `VITE_ROUTER_URL`,
`VITE_ROUTER_USER` and `VITE_ROUTER_PASSWORD` set to the simulator's address and
credentials. On first load the UI pre-fills **Router Connection** and connects by
itself; the values stop applying as soon as you enter a different router there.

In the browser the address goes through the dev server (`/ft-router/<address>`),
because the simulator — like a real router — sends no CORS headers. A `npm run
build` output talks to the address directly.

### Running the two parts separately

```bash
npm run sim         # simulator + config console at http://localhost:8123/
npm run dev         # then enter 127.0.0.1:8123 (user root, password admin) in Router Connection

# or keep the address empty and point the dev proxy at the simulator:
ROUTER_URL=http://localhost:8123 npm run dev
```

Then open the config console at <http://localhost:8123/> and watch the numbers
move. The UI is talking the wire protocol for real — every page exercises the
same code paths a physical R6400 would.

## Shell emulation

`/shell.cgi` is answered by a small busybox-compatible evaluator
(`simulator/src/shell.ts`), so the commands the UI sends behave as they do on the
router: `;`, `&&`, `||`, pipelines, `for` / `while read` loops, `$(…)`, `$var`,
and redirections (`>`, `>>`, `2>&1`, `/dev/null`, `/tmp/…`).

Builtins and applets covered include `echo` (with `-n`, `-e`, `-E`, backslash
escapes and an empty `echo` printing a blank line), `printf` (format reuse,
`%s %d %x %o %c %b %%`, width and precision), `:`, `true`, `false`, `nvram`,
`cat`, `head`, `grep`, `cut`, `awk`, `sed`, `wl`, `iptables`, `route`,
`ifconfig`, `ping`, `nslookup`, `traceroute`, `uptime`, `free`, `df`, `ls`,
`ps`, `sleep`, `service`, `ether-wake`, `reboot` and the `/proc` and `/sys`
reads the client uses. Anything else answers `sh: <cmd>: not found` (exit 127),
exactly like the router.

## CLI

```
npx tsx simulator/src/server.ts [options]      (or: npm run sim -- [options])

  -p, --port <n>        Listen port (default 8123)
      --host <addr>     Listen address (default 0.0.0.0)
  -u, --user <name>     Router admin username (default root)
  -w, --password <pw>   Router admin password (default admin)
  -c, --config <file>   Load a SimConfig JSON at startup (UI edits auto-save here)
      --save-config <f> Write the current config to a file at startup
  -q, --quiet           Suppress request logging
      --help            Show help
```

Set `FTSIM_VERBOSE=1` to log every executed shell command.

## Capture utility

Record a **real** FreshTomato router and turn it into the simulator's data. The
capture engine connects with the same `FreshTomatoClient` the app uses and copies
everything the admin pages embed — hardware info, sensors/temperatures, LED and
GPIO ("lights") keys, visible Wi-Fi networks on every radio, radio count and
bands, **every NVRAM variable**, SSH motd, raw `/status-data.jsx`, and the
verbatim HTML of all ~27 admin pages — while a constant sample stream records
CPU, memory, load, temperatures, WAN link/uptime/lease and byte counters, live
radio stats, LAN clients with RSSI, switch port states and periodic Wi-Fi scans.

Two ways to run it:

```bash
# 1) command line
npm run sim:capture -- --url http://192.168.1.1 --user root --password <pw> \
  --interval 5 --duration 300 --scan-every 60 --out capture.json
# --duration 0 streams until Ctrl+C

# 2) the config console — "Capture" section: point it at the router, watch the
#    stream, then Export recording (JSON)
```

Import the recording either in the console (**Capture → Import**) or feed the
converted config straight into a sim:

| Import mode | What it does |
|---|---|
| **sequence** | Every fluctuating metric replays the captured values (`values` arrays with the sample interval as seconds-per-element, then repeats) |
| **fit** | Fits random-walk ranges around the recorded behaviour (min/max/amplitude from the observed spread) |

After importing, **everything stays editable** in the console: the recording's
NVRAM fillers land in `extraNvram` (merged on top of the generated baseline),
captured files (motd, cpuinfo, LED listings, …) in `files` and are served by
`cat`, radios/clients/neighbours become ordinary sections, and the fluctuation
specs are plain `FluctSpec`s you can switch to any mode — including the
capture-oriented `uniform` (random between two numbers) and `sequence` (an array
that slowly moves through its elements then repeats).

The recording is plain JSON (`CaptureRecording`, version 1): `static` (hardware,
full NVRAM dump, radios, rules, LAN, pages, files, LED keys, raw status-data)
plus `samples[]` of the stream. Import is validated and keeps working across
simulator versions.

CLI (same style as the simulator itself):

```
npx tsx simulator/src/capture-cli.ts [options]      (or: npm run sim:capture -- [options])

  --url <u>          Router base URL (default http://192.168.1.1)
  --user <name>      Admin username (default root)
  --password <pw>    Admin password (required)
  --interval <sec>   Seconds between samples (default 5)
  --duration <sec>   Recording length; 0 = until Ctrl+C (default 60)
  --scan-every <sec> Seconds between Wi-Fi scans of all radios; 0 = once (default 60)
  --out <file>       Output JSON (default capture.json)
```

## Configuration console

Served by the simulator itself at `/`. Sections:

| Section | Controls |
|---|---|
| **Live values** | Read-only view of exactly what the router reports right now (CPU, mem, temps, WAN, per-radio stats, per-client state). |
| **System** | Identity (model, firmware, MAC, CPU), RAM/NVRAM sizes, initial uptime, and fluctuation specs for CPU %, memory % and temperature. |
| **Internet (WAN)** | Protocol, addressing, DNS, PPPoE credentials; WAN link availability (flapping) and download/upload throughput specs. |
| **LAN & DHCP** | Router IP, DHCP pool and lease time. |
| **Wi-Fi radios** | Physical and virtual radios (SSID, mode, channel, security, width) plus per-radio rate / noise / utilisation / temperature specs. Band steering on/off/absent. |
| **Neighbourhood** | Nearby networks for `wl scanresults` — feeds the UI's Wi-Fi scanner and Spectrum Analyzer, with wandering RSSI. |
| **LAN clients** | Devices for ARP/leases/assoclist/iptables: identity, wireless radio, DHCP reservation, starts-blocked, plus online-availability, RSSI and traffic specs. |
| **Access rules** | `rruleN` access restrictions (schedule, targets). |
| **Quirks & ports** | R6400 emulation toggles and switch-port states. |

Edits are staged locally — **Save to simulator** applies them live (no restart).
Presets: *Home router (R6400)*, *Busy office (R7000)*, *Calm / static values*.

## The fluctuation model

Every time-varying metric is a `FluctSpec`:

| Field | Meaning |
|---|---|
| `base` | Centre value the signal wanders around |
| `min` / `max` | Hard clamp |
| `mode` | `constant`, `sine`, `random` (new draw every *period*), `uniform` (random between min–max, redrawn every *period*), `sequence` (slowly moves through `values`, then repeats), `walk` (mean-reverting random walk) |
| `amplitude` | Wave amplitude / step half-range / walk spread |
| `periodSec` | Wave period / hold time / seconds per sequence element / walk correlation time |
| `jitter` | Extra fast noise (refreshed 3× per second) |
| `seed` | Per-metric noise seed |
| `values` | For `sequence` mode: the value array (interpolated smoothly, wraps around) |

Two-state values (WAN link, device online) use a `ChanceSpec`: `availability`
(0–1) evaluated in `slotSec` windows.

Values are **pure functions of (config, wall time)** with seeded integer hash
noise — no live randomness — so the server's readings and the sparkline previews
in the console are always in exact agreement, and restarting reproduces the same
signal. The global **seed** and **speed multiplier** in System apply to every
metric.

## Quirks (real firmware behaviour)

| Quirk | Default | What it emulates |
|---|---|---|
| `maxShellLength` | 400 | R6400 `shell.cgi` returns an empty reply for long commands (real hardware chokes ~800; the client keeps its own commands under ~300). |
| `requireHttpId` | on | `shell.cgi` / `tomato.cgi` / `status-data.jsx` refuse requests without the session token. |
| `noCpuTemp` | on | R6400 has no CPU sensor — `/proc/dmu/temperature` is missing and `status-data.jsx` has no `cputemp`. |
| `noBandSteering` | off | Builds without the `wl_bsteering` key. |
| `latencyMs` | 12 | Per-request latency. |
| `wlRssiStyle` | plain | `plain` = `-45 dBm` (what the UI parses), `wordy` = Broadcom's real `rssi is -45 dBm` (which the UI's parser drops — a known client gap). |
| `scanDelayScale` | 0.15 | `wl scan` really pauses Wi-Fi 2–3 s; scaled down for demo pace. |

## Control API

Used by the config console; open on the LAN like the simulator itself.

| Endpoint | Method | Purpose |
|---|---|---|
| `/__sim__/api/config` | GET / PUT | Read / replace the whole `SimConfig` (also auto-saved when started with `--config`) |
| `/__sim__/api/state` | GET | Current derived values (`LiveValues`) |
| `/__sim__/api/presets` | GET | Preset list |
| `/__sim__/api/preset` | POST | `{"id": "office"}` — load a preset |
| `/__sim__/api/reboot` | POST | Reboot the virtual router (drops requests ~4 s, uptime resets) |
| `/__sim__/api/reset` | POST | Reset to default config |
| `/__sim__/api/info` | GET | Auth credentials + current `_http_id` |
| `/__sim__/api/capture/start` | POST | `{"baseUrl","username","password","intervalSec","scanEverySec"}` — capture a real router |
| `/__sim__/api/capture/stop` | POST | Stop the running capture |
| `/__sim__/api/capture/status` | GET | Capture progress (samples, pages, NVRAM/LED keys, last sample) |
| `/__sim__/api/capture/export` | GET | Download the recording JSON |
| `/__sim__/api/capture/import` | POST | `{"recording": …, "mode": "sequence"\|"fit"}` — import a recording as the current config |

## What is simulated

- **Wire protocol**: Basic auth, `_http_id` discovery via `admin-access.asp`,
  `cmdresult = '…'` shell wrapping, `tomato.cgi` NVRAM writes with `_commit`
  semantics, `status-data.jsx` (sysinfo / etherstates / wlstats / wan lease / DNS).
- **Shell**: `nvram show/get/set/unset/commit` (incl. multi-line values and the
  client's temp-file write path), `wl -i … radio|chanspecs|scan|scanresults|assoclist|rssi|phy_tempsense`,
  `iptables -S/-C/-I/-D`, `/sbin/radio`, `ether-wake`, `conntrack`, `ping`,
  `nslookup`, `traceroute`, `cat /proc/…`, `ifconfig`, `route`, `uptime`, `free`,
  `df`, `ps`, `ls`, `reboot`, `service …`, `for`/`while` loops, pipelines,
  `$(…)` substitution — the full command surface the client uses.
- **State**: NVRAM store with runtime overrides (UI writes persist and survive
  config edits), iptables block rules, DHCP leases vs static reservations,
  wireless associations with RSSI, access rules, port states, reboot timeline.
- **Not simulated**: anything outside the wire protocol (no real packet
  forwarding), and PPTP/L2TP/LTE are stubs at the NVRAM level only.

## Development

```bash
npm run sim:ui       # config console with HMR on :5174 (proxies /__sim__ to :8123)
npm run sim:build    # build the console into simulator/public/
npm run sim:smoke    # end-to-end test: real FreshTomatoClient vs the simulator
npm run typecheck:sim
```

`npm run sim:smoke` boots the server in-process and drives the real
`FreshTomatoClient` through the actual wire protocol — auth, every page's data
gathering, block/unblock, radio control, NVRAM backup/restore, diagnostics and
reboot recovery (~80 checks).

## File layout

```
simulator/
  shared/          SimConfig model + deterministic fluctuation engine (used by both sides)
    types.ts       Config / spec / live-values types
    fluctuation.ts valueAt / chanceAt / seriesAt — pure functions of (config, time)
    defaults.ts    Home R6400 / busy office / calm presets
  src/
    server.ts      CLI + HTTP: FreshTomato endpoints, control API, static console
    shell.ts       /shell.cgi command interpreter
    format.ts      Wire-format builders (status-data.jsx, nvram show, /proc, wl, …)
    state.ts       NVRAM store, counters, boot timeline, block rules
  public/          Built config console (npm run sim:build — gitignored)
simulator-ui/      React + TS config console (Vite)
scripts/sim-smoke.ts
```
