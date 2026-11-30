# FreshTomato-React

A modern, GL.iNet-inspired web interface for routers running [FreshTomato](https://freshtomato.org/) firmware, built with React, TypeScript and Vite.

It talks to the router through FreshTomato's own endpoints (`shell.cgi`, `tomato.cgi`, `status-data.jsx`) via the bundled `FreshTomatoClient` library. For development without hardware there is a [standalone simulator server](docs/SIMULATOR.md) — a separate process that speaks the router's wire protocol, plus a React configuration console whose data fluctuates live.

![Dashboard](docs/screenshots/dashboard.png)

## Features

- **Dashboard**: router health (CPU, memory, CPU and radio temperatures), internet status, connected devices, Wi-Fi and live WAN traffic.
- **Internet / Network**: WAN connection details, DHCP lease, DNS, LAN and DHCP server settings, and a switch-port map built from the router's VLAN layout.
- **Wi-Fi**: per-radio settings with the driver's own legal channel list, a nearby-network scanner, and a Wireless Client (repeater) wizard.
- **Spectrum analyzer**: live 2.4 GHz and 5 GHz occupancy charts, channel-quality bars with the ideal channel highlighted, and a sortable table of every visible network.
- **Clients**: device list with signal, band and address details, per-device internet blocking and Wake-on-LAN. Click any MAC address for a decoder: OUI/vendor, multicast and locally-administered flag bits, the per-octet bit pattern, and colon / hyphen / dotted / binary / integer forms.
- **Access control**: time-based internet access rules.
- **System**: backup and guarded restore, explicit commit of pending changes, reboot.
- **Diagnostics**: ping, DNS lookup, traceroute, interfaces, ARP table, a parsed **NVRAM inspector**, and a router shell.
- **NVRAM safety**: every write is validated against a key registry, protected hardware keys are never touched, and nothing is committed to flash until you choose to.
- Responsive layout with a dedicated mobile navigation.

## Screenshots

| | |
|---|---|
| ![Spectrum analyzer](docs/screenshots/spectrum-analyzer.png) **Spectrum analyzer** | ![Wi-Fi](docs/screenshots/wifi.png) **Wi-Fi** |
| ![Clients](docs/screenshots/clients.png) **Clients** | ![Client details](docs/screenshots/client-details.png) **Client details** |
| ![Internet](docs/screenshots/internet.png) **Internet** | ![Network](docs/screenshots/network.png) **Network** |
| ![Access control](docs/screenshots/access-control.png) **Access control** | ![System](docs/screenshots/system.png) **System** |
| ![NVRAM inspector](docs/screenshots/nvram-inspector.png) **NVRAM inspector** | ![Router shell](docs/screenshots/shell.png) **Router shell** |
| ![Diagnostics](docs/screenshots/diagnostics.png) **Diagnostics** | ![Spectrum analyzer, 5 GHz](docs/screenshots/spectrum-analyzer-5ghz.png) **Spectrum analyzer (5 GHz only)** |

<p>
  <img src="docs/screenshots/mobile-dashboard.png" alt="Mobile dashboard" width="240">
  <img src="docs/screenshots/mobile-wifi.png" alt="Mobile Wi-Fi" width="240">
  <img src="docs/screenshots/mobile-spectrum-analyzer.png" alt="Mobile spectrum analyzer" width="240">
</p>

All screenshots were taken against the standalone simulator server.

## Quick start

Requirements: **Node.js 18+** and npm.

```bash
git clone https://github.com/iant89/FreshTomato-React.git
cd FreshTomato-React
./scripts/start-ft-react.sh
```

The launcher checks requirements, installs dependencies, **starts the local simulator** and the UI, and points the UI at the simulator — so the interface comes up already connected, with nothing to type. Useful options:

```bash
./scripts/start-ft-react.sh                                # simulator + UI, auto-connected
./scripts/start-ft-react.sh --sim-port 9000                # simulator on a different port
./scripts/start-ft-react.sh --no-sim --router http://192.168.1.1   # a real router instead
./scripts/start-ft-react.sh --host                         # reachable from other devices on your LAN
./scripts/start-ft-react.sh --zip FreshTomato-React-v2.6.4.zip   # run a release zip in ~/FreshTomato-React/<version>
./scripts/start-ft-react.sh --help
```

Or run the steps yourself:

```bash
npm install
npm run dev:sim                             # simulator on 127.0.0.1:8123 + UI on :5173, already connected
ROUTER_URL=http://192.168.1.1 npm run dev   # no simulator; proxies /api/router to a real router
npm run build                               # type-check + production build (relative paths, deployable as static files)
```

`npm run dev:sim` runs `dev-sim.ts`: it starts the simulator (hosting on `127.0.0.1:8123`), waits until it answers, then starts the UI with `VITE_ROUTER_URL=127.0.0.1:8123`, `VITE_ROUTER_USER` and `VITE_ROUTER_PASSWORD`. The UI reads those at startup, pre-fills **Router Connection** and connects automatically. The values only apply until you enter your own router in the dialog — a reload then keeps *your* settings. Ctrl+C stops both processes.

Against a real router the UI opens the **Router Connection** dialog. Enter the router's **IP Address** (for example `192.168.1.1`, or `192.168.1.1:8080` when the web interface is not on port 80) together with your credentials, then press **Connect & Sync**. While running on the Vite dev server the address is reached through the dev server (`/ft-router/<address>`), because a router sends no CORS headers; a production build talks to the address directly. Leave the address empty to use the relative `/api/router` path instead — the Vite dev proxy (see `ROUTER_URL` below), or the router itself when the interface is hosted on it.

## Standalone FreshTomato Simulator

The repo ships a **standalone simulator server** that pretends to *be* a
FreshTomato router on the wire — point the UI's **Router IP Address** at it and
every page exercises the exact same code paths as real hardware (Basic auth, `_http_id`, `shell.cgi`, `tomato.cgi`,
`status-data.jsx`). Its **React configuration console** lets you shape the
network and make the data fluctuate: traffic, CPU, memory, temperatures, signal
strengths, client churn and WAN stability all wander according to per-metric
fluctuation specs.

```bash
npm run dev:sim                              # simulator + UI, connected automatically
npm run sim                                  # just the simulator (config console at :8123)
npm run dev                                  # just the UI: enter localhost:8123 in Router Connection
                                             # (or: ROUTER_URL=http://localhost:8123 npm run dev
                                             #  and leave the address empty to use the proxy)
npm run sim:smoke                            # ~80 end-to-end checks (real client vs simulator)
npm run sim:capture -- --url http://192.168.1.1 --password <pw>  # record a real router
```

The console's **Capture** section (and the `sim:capture` CLI) records an actual
FreshTomato router — hardware info, sensors, LED/lights, visible Wi-Fi networks
on all radios, radio count and bands, every NVRAM variable, SSH motd and the
verbatim admin pages, plus a constant stream of live readings — and the exported
recording imports back into the simulator as its fluctuation data, fully
modifiable afterwards.

See [docs/SIMULATOR.md](docs/SIMULATOR.md) for the full guide.

## Scripts

| Script | Purpose |
|---|---|
| `scripts/start-ft-react.sh` | Install and launch the dev server from a checkout or a release zip (simulator + UI by default) |
| `dev-sim.ts` | `npm run dev:sim`: start the simulator, then the UI pointed at it |
| `scripts/nvram-selftest.ts` | 140 checks against a fake router (NVRAM validation, write paths, parsers, spectrum scoring) |
| `scripts/sim-smoke.ts` | End-to-end test: drives the real client against the standalone simulator over HTTP |
| `scripts/capture-smoke.ts` | Round-trip test: captures the simulator as if it were a real router, imports the recording, verifies the replay |
| `scripts/check-nvram-dump.ts` | Analyse an `nvram show` dump from your router |
| `scripts/gen-nvram-doc.ts` | Regenerate `docs/NVRAM-KEYS.md` from the key registry |

## NVRAM safety (read this before using Live mode)

FreshTomato stores its entire configuration in NVRAM, so a wrong value in the wrong key can take down Wi-Fi, WAN or LAN. Hardware and boot keys can stop the router from booting at all. This UI only writes NVRAM through `FreshTomatoClient.setNvram()` and `restoreNvram()`, and both enforce the following:

- **Allowlist.** Only the 22 keys in `src/lib/nvram-schema.ts` can be written. An unknown key is refused before any request is sent.
- **Value validation.** Each key has a validator: enums, IPv4, contiguous netmask, SSID byte length, WPA key rules, rrule format. Rules mirror Tomato's `tomato.c` `nvset_list` where that table was found.
- **Protected keys.** Board flags, SDRAM timings, radio calibration (`0:…`, `pci/…`), MAC addresses and CFE/boot keys are never written, not even by Restore.
- **No silent commits.** `tomato.cgi` commits to flash by default. This UI sends `_commit=0`, tracks every write (including which keys) in **Unsaved changes**, and commits only when you press **Commit**. Until then, a reboot reverts everything.
- **Read-back verification.** After each write, every key is read back with `nvram get`. If the router dropped or changed a value, you get an error naming the key instead of a false success.
- **Restore guardrails.** A restore shows a diff first. Hardware keys are always skipped. Device-specific keys (VLAN ports, interface bindings, LAN IP, admin access) need explicit opt-in. Restore is blocked when the backup's `os_version` differs from the router's.

The full key-by-key reference (meaning, allowed values, risk, restart service, verification status) is in **`docs/NVRAM-KEYS.md`**, generated from the schema.

### Checked against a real R6400 (FreshTomato 2024.3 K26ARM)

A full `nvram show` from a Netgear R6400 confirmed every registry key and changed several things:

- PPPoE credentials are `wan_ppp_username` / `wan_ppp_passwd`. The older Tomato `ppp_*` names don't exist and would have been silently ignored.
- `wan_dns` is ignored while `wan_dns_auto=1`, so custom DNS now writes both. The Network page shows any stored-but-ignored servers.
- `wl_bsteering` doesn't exist on this build (band steering is SDK7-only). The UI hides the feature and never creates the key.
- Empty `rruleN=` values are unused slots, not rules. New rules use the router's own layout (`…|||0|desc`).
- `nvram show` can't represent multi-line values. Backups made here use a lossless format (`key@=` with `\n` escapes, values read with `nvram get`). Restoring from a plain `nvram show` listing never touches multi-line keys and ignores script lines that look like keys (e.g. `STATUS=$?`).
- Restore only writes keys that already exist on the router.
- Channel lists come from the driver (`wl -i <if> chanspecs`) for the radio's country, width and 40 MHz sideband, instead of a fixed list.

In the app, **Diagnostics → NVRAM** runs `nvram show` on the router and parses it. It has a parsed list (search, filters for UI-managed, protected, multi-line, secret and issue keys) and the raw console output. Secret values are masked until you press **Show secret values**. It's read-only.

The same parser is available from the command line:

```bash
ssh root@<router> 'nvram show' > nvram.txt
npx tsx scripts/check-nvram-dump.ts nvram.txt
```

### Confirm on your router before relying on Live mode

The key names and the `_commit` flag were checked against the Tomato ARM httpd source (an AdvancedTomato mirror), not FreshTomato 2024.3 itself. On a router you can afford to reconfigure, check:

1. **`_commit=0` is honoured.** Change an SSID, then reboot *without* committing. The old SSID should come back.
2. **`wan_sta`** exists on the R6400 (empty) and is written with `nvram set` because it wasn't in the CGI allowlist I could find. Read-back flags any mismatch, but confirm a Wireless Client setup actually binds WAN to the radio.
3. **`wl -i eth1 chanspecs`** prints lines like `9u (0x…)`. If the format differs, the channel picker falls back to a fixed list with a warning.
4. **`wl<N>_mode=psta`** (Media Bridge) exists only on ARM SDK6/7 builds.

To add a key, give it a schema entry (with a validator and impact note) first, then run:

```bash
npx tsx scripts/nvram-selftest.ts     # 140 checks against a fake router
npx tsx scripts/gen-nvram-doc.ts      # refresh docs/NVRAM-KEYS.md
```

## Spectrum analyzer

**Wi-Fi → Spectrum Analyzer** (also linked from Diagnostics) scans with `wl -i <if> scan; sleep 3; wl -i <if> scanresults` on each enabled access-point radio, on a timer (10–60 s).

- Broadcom radios don't report raw RF energy, so the chart shows the networks the router can hear. Each network is drawn across its channel width, with its height set by its signal strength.
- Under each chart, a row of bars sits directly beneath the chart's channel numbers. Every channel the driver allows at the radio's own width and sideband is scored; taller bars mean clearer channels. Bar height is raw occupancy only (overlap × signal strength), so channels inside the same 40/80 MHz block share a height. Channels the radio can't use at its current width or country setting are shown as disabled "n/a" bars.
- The best channels light up (bars and axis numbers), and the single ideal channel pulses. **Switch to N** always offers that channel. Ranking prefers 1/6/11 on 2.4 GHz and non-DFS on 5 GHz only to break near-ties.
- Scores are smoothed across scans, networks that disappear fade out over three scans, and bars animate between values.
- Modes: 2.4 GHz only, 5 GHz only, or both (each band gets its own chart with its bars directly under it).
- The network table below lists every network heard in the last 10 minutes for the active band(s): last seen, chart colour, SSID, BSSID, RSSI, SNR, quality, control/centre channel with band and width, security, and 802.11 protocols. Security and protocols come from the RSN/WPA, Supported Rates and HT/VHT/HE lines of `wl scanresults`. Click a column header to sort.
- Each scan pauses Wi-Fi on that band for about 2–3 s.
- **Switch to N** writes the channel through the normal validated path as an uncommitted change. Commit it on the System page.
- Parsing lives in `src/lib/wifi-spectrum.ts` and is covered by `scripts/nvram-selftest.ts`.

## Architecture

```
React component → hook (src/hooks) → routerService (src/services) → FreshTomatoClient → router
```

- `src/lib/freshtomato-client.ts`: the existing client, extended (see below).
- `src/lib/nvram-schema.ts`: NVRAM registry and validators.
- `src/lib/router-url.ts`: turns the address typed into **Router Connection** into the base URL the client uses (bare IPs, `host:port`, full URLs, or a path such as `/api/router`), and validates it.
- `src/services/routerService.ts`: the only module that calls the router. It handles connection, polling (status 5–8 s, clients 20 s, paused when the tab is hidden), pending changes, toasts and friendly errors.
- `src/components/*`: pages and shared components; styling is in `src/styles/global.css` (plain CSS tokens, no Tailwind).
- Routing is hash-based (`#/wifi`), so the build works as static files.

## Changes to the client library

Additive, except where marked:

- `setNvram`: registry validation, shell/CGI split, `_commit=0`, read-back verification, `onNvramWrite` callback. *(Behaviour change: unknown or invalid keys now throw.)*
- `restoreNvram`, `planNvramRestore`: guarded restore.
- Ported from the old embedded App.tsx client: `setRadioConfig`, `scanWifi`, `getBandSteering`, `setBandSteering`, `toggleAccessRule`, `deleteAccessRule`, `backupNvram`.
- New: `saveAccessRule`, `listWirelessClients`, `getSystemSnapshot`, `getRouterInfo`, `getLanConfig`, `setLanConfig`, `setWanConfig`, `restartService`, `reboot`, `ping`, `dnsLookup`, `traceroute`, `getArpTable`, `getInterfaces`, `getConnectionStatus`.
- `listDevices` now also reads static DHCP reservations and ARP online state; `listRadios` also returns channel, security and key.
- `configureWirelessRepeater` is called with `commit: false`. *(Its library default still commits.)*
- Fixed: `Buffer` reference that broke `tsc` without `@types/node`.

## Notes

- Internet blocking defaults to an instant firewall (iptables) rule, which a reboot clears. Switch to **access rules** in System → Interface preferences to persist blocks (they become pending changes).
- Device names and types you set are stored in this browser only.
- PPTP/L2TP/LTE WAN, LAN IP changes, firmware upgrade and advanced radio options stay in FreshTomato's classic interface.

## License

[MIT](LICENSE) © Ian Thomas
