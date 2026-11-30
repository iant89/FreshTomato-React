# FreshTomato-React — UI Component Audit

**Date:** 2026-11-30 · **Version:** 2.6.4 (`319aa65`) · **Branch:** `arena/be526f10-freshtomato-react`
**Method:** Full source read of all 52 component files + services/hooks/lib, `tsc --noEmit` (clean), `vite build` (clean, 410 kB JS / 123 kB gzip), dev-server smoke test in simulator mode. No live router was available, so live-only paths were traced statically.

**Verdict scale:** ✅ Complete · ⚠️ Incomplete (works, but missing pieces) · 🩹 Temporary hack (works only because of a workaround) · ❌ Missing / broken

---

## 0. Global / cross-cutting

| # | Severity | Finding |
|---|----------|---------|
| G1 | 🩹 | **No live-router verification.** Every page is exercised only against `FreshTomatoSimulator`. The simulator's `runShell` returns `(simulator) executed: …` with `ok:true` for *any* unknown command, and `probeShell()` always returns `null` (success). Shell errors, parse failures and timeouts that would occur on a real R6400 are invisible in the demo. |
| G2 | 🩹 | **280-char shell cap + split status commands** (`freshtomato-client.ts`, `MAX_SHELL_COMMAND`). Workaround for "R6400 `shell.cgi` returns empty for long scripts" (BUILD.txt 2.3.2). Any future command >280 chars will silently fail. |
| G3 | ⚠️ | **No UI tests.** Only `scripts/nvram-selftest.ts` (140 lib checks). Zero component tests, no Storybook, no Playwright. Regressions in any of the 52 components ship undetected. |
| G4 | ⚠️ | **Preview host blocked (fixed this audit).** `vite.config.ts` had no `allowedHosts`, so the Arena preview returned HTTP 403. Added `host:true, allowedHosts:true`. |
| G5 | ⚠️ | **No `public/` folder.** Favicon is an inline SVG data-URI; no `manifest.webmanifest`, no Apple touch icon, no `robots.txt`. Fine for `/www/ext/ui/` deployment, incomplete as a standalone app. |
| G6 | ⚠️ | **Dead exports (30+).** `RoutePath`, `useIsDesktop`, `WirelessCrypto`, `WanProto`, `FreshTomatoError`, `decodeShellResponse`, `parseStatusData`, `shellQuote`, `rssiToBars`, `describeDays`, `ConnectionMode`, `LoadState`, `SystemStatus`, etc. are exported but never imported — leftover from the old embedded `App.tsx` client. |
| G7 | ⚠️ | **Hash router only.** `src/app/router.ts` — no deep-link validation, no scroll restoration beyond `scrollTo(0)`, unknown routes show a generic "Page not found" with no logging. |
| G8 | 🩹 | **`App.tsx` module-level `booted` flag.** Prevents double-connect under StrictMode, but breaks HMR and any future multi-root mount. Temporary. |
| G9 | ⚠️ | **Polling is global, not per-page.** Status every 5–8 s + devices every 20 s run even on pages that don't need them (e.g. Shell). Paused only when tab hidden. |
| G10 | ⚠️ | **Pending-changes model is localStorage-only.** `ft.pending:<mode>:<baseUrl>` — if the user clears storage or switches browser, uncommitted NVRAM writes become invisible while still uncommitted on the router. `discardPendingList()` ("Clear this list") makes this worse: it hides the warning without committing or reverting. |

---

## 1. Layout & navigation

| Component | Verdict | Missing / incomplete / temporary |
|-----------|---------|----------------------------------|
| `AppShell.tsx` | ✅ | Complete. Skip-link, TopBar/Sidebar/MobileNav, all 4 global overlays mounted once. |
| `TopBar.tsx` | ✅ | Complete. Pending pill, ConnectionBadge, settings gear all wired. |
| `Sidebar.tsx` | ⚠️ | Shows `lan?.ipaddr ?? '192.168.1.1'` in simulator — hardcoded fallback IP, not the simulator's actual LAN IP if changed. No router model fallback beyond `'FreshTomato'`. |
| `NavList.tsx` | ⚠️ | **Wireless Client (`/wifi/wireless-client`), Spectrum Analyzer (`/wifi/analyzer`) and Shell (`/diagnostics/shell`) are not in any nav list.** Reachable only via in-page links. No active-state for them in the sidebar. Client count badge only shows when `state==='ready'`. |
| `MobileNav.tsx` | 🩹 | Drawer uses `toggleAttribute('inert', …)` via DOM ref "so it behaves the same on React 18 and 19" — explicit version-compat hack. Bottom bar hardcodes 3 tabs (Home/Wi-Fi/Clients); everything else hidden behind "More". `moreActive` logic duplicates route checks. |
| `nav.ts` | ⚠️ | Only 7 primary + 1 advanced entries. No grouping for Wi-Fi sub-pages. |

---

## 2. Dashboard

| Component | Verdict | Findings |
|-----------|---------|----------|
| `Dashboard.tsx` | ✅ | Greeting + status line logic complete. Shows "(simulated data)" only when connected in simulator. |
| `SystemHealthCard.tsx` | ⚠️ | **Only 4 checks:** no-internet, pending changes, blocked devices, all radios off. Missing: CPU >85%, memory >90%, NVRAM >92%, temperature >85 °C, WAN DHCP lease expiring, radio in STA mode, simulator-vs-live confusion. Returns `null` when healthy — no "All good" state. |
| `RouterOverview.tsx` | ⚠️ | Temp meter caps at 95 °C (`Math.min(100, temp/95*100)`) — a 110 °C reading still shows 100%. `system!.radioTemps` non-null assertion after null check is fragile. Firmware badge shows only first token (`split(' ')[0]`). |
| `InternetSummary.tsx` | ✅ | Complete. Skeleton → Connected/No internet → WAN IP. STA note shown. |
| `ClientSummary.tsx` | ✅ | Complete. |
| `WifiSummary.tsx` | ✅ | Complete. |
| `TrafficCard.tsx` | 🩹 | **Dead ternary:** `Internet (WAN{wan ? '' : ''})` — both branches empty, leftover from a removed WAN-name feature. Chart has no axis labels except max value, no tooltip, no time range selector, no per-interface toggle. `preserveAspectRatio="none"` stretches strokes on wide screens. |

---

## 3. Internet (`InternetPage.tsx`) — ⚠️ Incomplete

- **PPTP / L2TP / 3G-LTE explicitly missing** — callout says "still available in FreshTomato's classic web interface." `TYPE_LABEL` knows them, but `ConnType` and the Segmented control only offer DHCP/Static/PPPoE/STA. Switching *from* PPTP to DHCP works; switching *to* PPTP is impossible.
- **`dirty` logic is wrong:** `type !== current || type === 'static' || type === 'pppoe' || Boolean(form.dns.trim())` — for Static/PPPoE, `dirty` is *always* true, so Apply is always enabled even with zero edits. For DHCP with no DNS change, Apply is correctly disabled.
- **Form never prefills PPPoE username or DNS.** `form` starts `{ipaddr:'', netmask:'255.255.255.0', gateway:'', dns:'', pppUser:'', pppPass:''}` and only `ipaddr/netmask/gateway` are synced from `wan`. A user on PPPoE sees an empty username field and must retype it; clearing custom DNS back to ISP is impossible (empty DNS = "don't send", not "clear").
- **No subnet validation:** gateway isn't checked against IP/netmask; netmask only checked with `isValidIpv4`, not contiguity.
- **No error state:** if `wan` fails to load, page shows infinite `LoadingState` (`!wan && status !== 'error'`), never an `ErrorState` with Retry (unlike Network/Wi-Fi pages).
- Reconnect button disabled unless `status==='connected'` — correct, but no confirmation dialog (unlike Reboot).

---

## 4. Network (`NetworkPage.tsx`, `PortsCard.tsx`) — ⚠️ Incomplete

- **LAN IP / netmask are read-only** with hint "Change it in FreshTomato's classic interface (Basic › Network) to avoid locking yourself out." Deliberate safety choice, but a missing feature — no way to change LAN IP from this UI.
- **DHCP pool validation is shallow:** checks IPv4 + same-subnet + `end >= start` by last octet only. Doesn't check pool overlaps LAN IP, gateway, or static reservations; doesn't check `/24` vs larger masks correctly for non-/24.
- **DNS presets are hardcoded** (Cloudflare/Google/Quad9). No "Custom (multiple)" beyond free-text; `detectDnsMode` only matches exact preset strings, so `1.1.1.1` alone shows as "Custom".
- **`PortsCard` returns `null` when `live.ports` is empty** — silently missing card, no empty state explaining why. Port role derived from VLAN NVRAM; if `getPortLayoutNvram` fails, roles are `{}` and badges disappear without warning.
- No static DHCP reservation editor (classic FreshTomato has it; this UI only *reads* reservations via `listDevices`).

---

## 5. Wi-Fi

### `WifiPage.tsx` — ✅ mostly complete
- All-radios toggle, per-radio overview, virtual SSIDs, band steering, links to Wizard/Analyzer, scanner — all wired.
- Band steering row hidden when `bandSteering===null` (R6400) — correct, but no explanation why it's missing.

### `WifiRadioCard.tsx` — ✅
- Live stats matched by index (`physical.findIndex`) — comment admits this relies on FreshTomato's `wl0,wl1…` ordering. Fragile if radios are reordered.

### `WifiConfigPanel.tsx` — ⚠️ Incomplete + security issue
- **Cipher hardcoded to `AES`** in Advanced details (`<dd>AES</dd>`). The NVRAM schema supports `aes|tkip|tkip+aes`, but the UI never reads or writes it. Misleading on TKIP networks.
- **Password prefilled in plaintext:** `setKey(radio.wpaKey ?? '')` loads the real WPA key into state. Toggling "Show" reveals it; it's also held in memory unnecessarily. Should start empty with "Keep current password" placeholder (like the Wizard does).
- **Channel width / TX power / country / WDS / MAC filtering all missing** — hint says "remain in FreshTomato's classic interface." Only SSID/channel/security/mode/enabled are editable.
- `driverChannels === null` blocks Apply entirely ("Reading allowed channels…") — if the driver query hangs, the panel is stuck.
- Mode `sta`/`wet`/`psta`/`wds` selectable, but only `sta` has a callout; `wet`/`psta`/`wds` have no guidance and `configureWirelessRepeater` only handles STA.

### `WifiScanner.tsx` — ⚠️
- **React key collision:** `key={n.bssid || n.ssid}` — hidden SSIDs (empty BSSID) with duplicate SSIDs collide; React will drop rows.
- No security column, no "join" action outside the Wizard (rows are non-interactive when `onSelect` absent).
- Scan results cleared on radio change (`useEffect setResults(null)`) — intentional, but no cache.

### `WirelessClientWizard.tsx` — ✅ mostly complete
- 4-step wizard, validation, review, commit prompt — all wired.
- Upstream security defaults to `wpa2_personal` even if the scanned network is WPA3/open — user must correct manually. Scanner hand-off (`scanSelection`) only passes SSID + radio prefix, not security/BSSID.
- Single-radio routers get a warning callout and are told to use Mode setting — correct fallback, but the Wizard route still exists and shows a dead-end page.

### `SpectrumAnalyzer.tsx` (892 lines, largest component) — ⚠️ Temporary-heavy
- **Mode fallback is arbitrary:** `modes[modes.length-1]` picks the *last* mode when `modeChoice` is invalid (e.g. `both` on a single-band router picks `5` if only 5 GHz exists, `2.4` otherwise — actually correct by accident, but opaque).
- **"Switch to N" ignores failure:** `confirmSwitch` awaits `applyRadioSettings` but doesn't check its boolean return; dialog closes regardless.
- **Scoring is heuristic, not measured:** bars show "raw spectrum occupancy only" (BUILD.txt 2.6.4) — channels in the same 40/80 MHz block share a height. The "IDEAL" pulse is a ranking tie-break (1/6/11, DFS penalty), not a measurement. UI copy ("taller bars are clearer") overstates precision.
- **Each scan pauses Wi-Fi 2–3 s** — warning is shown, but there's no "pause on low battery / pause when clients active" guard.
- Table "Last Seen" shows `Sun 14:32:05 (3m ago)` — mixes absolute + relative, no timezone note.
- `FALLBACK_CHANNELS` used when driver list unavailable — same fallback as `WifiConfigPanel`, with only a dimmed "n/a" reason.

### `labels.ts` — 🩹
- `channelsFor()` hardcodes US channel lists (`1–11`, `36–165`). Used only as fallback when driver list fails — temporary until driver query is reliable. `scanSelection` is a mutable module singleton for scanner→wizard hand-off (no router/context).

---

## 6. Clients

| Component | Verdict | Findings |
|-----------|---------|----------|
| `ClientsPage.tsx` | ⚠️ | Search + 5 filters + Add/Refresh all wired. **Add Device IP field has zero validation** (`valid` only checks name + 12 hex chars). MAC check allows any separators. No duplicate-MAC check in UI (service dedupes silently). |
| `ClientTable.tsx` | ⚠️ | Row is a `<tr tabIndex={0} onKeyDown>` — Space/Enter opens details, but `<tr>` is not a button/link; screen readers announce it poorly. Toggle cell stops propagation correctly. |
| `ClientCard.tsx` | ✅ | Mobile card complete. |
| `ClientDetails.tsx` | ⚠️ | **Wake Device always enabled**, even for offline/manual devices where WOL can't work. No "last seen" timestamp. Alias save is browser-only (hint says so — correct, but users may expect router hostname change). `useEffect` deps `[device?.mac]` with eslint-disable — stale `name/type` if device object changes without MAC change. |
| `ClientStatus.tsx` | ✅ | `InternetToggle` correctly maps ON=allowed. `connectionText` returns `—` for unknown. |

---

## 7. Access Control

| Component | Verdict | Findings |
|-----------|---------|----------|
| `AccessControlPage.tsx` | ✅ | Loading/error/empty all handled. |
| `AccessRuleCard.tsx` | ✅ | Edit/Enable/Disable/Delete + technical details + confirm delete. |
| `AccessRuleEditor.tsx` | ⚠️ | **No way to add a target not in the device list** (IP or new MAC). `extra` targets (offline/IP) are shown checked, but the only way to create them is via an existing rule. No "add by MAC/IP" input. Rule name max 28 chars, spaces→underscores silently. Slot exhaustion shows a callout but the form stays open with disabled Save — correct, but no guidance on which slots are free. |

---

## 8. System

| Component | Verdict | Findings |
|-----------|---------|----------|
| `SystemPage.tsx` | ⚠️ | **Missing: firmware upgrade** (hint to classic UI), **factory reset**, **reboot scheduling**, **uptime history**, **CPU/memory history**. NVRAM meter shows "Usage not reported" when null — no retry. Interface preferences (block method, auto-refresh) duplicated in Connection modal — two sources of truth. |
| `BackupPanel.tsx` | ✅ | Backup download + guarded restore with diff, high-risk opt-in, firmware-mismatch block, legacy-format warnings — the most complete panel in the app. Minor: no file-size limit, no drag-and-drop, `typed==='RESTORE'` check is case-insensitive but not trimmed of internal spaces. |
| `CommitChanges.tsx` | ⚠️ | **"Clear this list (changes on router are kept)"** discards the pending list without committing or reverting — the router still has uncommitted NVRAM, but the UI forgets. Dangerous UX. No per-change revert. |

---

## 9. Diagnostics

| Component | Verdict | Findings |
|-----------|---------|----------|
| `DiagnosticsPage.tsx` | ⚠️ | **No error state at all** — failed diagnostics show a toast (via service) but the terminal stays on "Results will appear here." Host regex `/^[a-zA-Z0-9.:-]{1,253}$/` accepts `...`, `999.999.999.999`, `-foo`, `a..b`. Copy button silently swallows clipboard errors. |
| `NvramInspector.tsx` | ✅ | Read-only by design. Parsed + console views, filters, secret masking, pagination — complete. Note: "Values are read-only here" is intentional. |
| `ShellConsole.tsx` | ⚠️ | **Dangerous-command regex is incomplete** (`isDangerousCommand` in `format.ts`): misses `nvram set` with tabs, `iptables -F` with extra flags, `reboot` in subshells `$(reboot)`, `kill -9 1`, `mtd write`, etc. No command timeout UI, no output truncation (large `nvram show` can freeze the terminal), history capped at 30 with no persistence. Quick commands include `/sbin/iptables -S FORWARD` — good. |

---

## 10. Router connection

| Component | Verdict | Findings |
|-----------|---------|----------|
| `RouterConnectionModal.tsx` | 🩹 | **Form structure is fragile:** `<form>` wraps only the body; footer Connect/Cancel buttons live *outside* the form in `Modal` footer. Enter-to-submit works via hidden `<button type="submit" hidden/>`, but footer Connect uses `onClick={submit}` — two paths to the same action. Detect button relies on `Button` defaulting to `type="button"` to avoid submitting. Timeout field clamps to ≥2000 ms on every keystroke (`Math.max(2000, …)`), making it impossible to type `1500` or clear the field. |
| `ConnectionBadge.tsx` | ✅ | Complete. |
| `RouterStatus.tsx` | ✅ | Complete. Reconnect + settings actions wired. |

---

## 11. Common components

| Component | Verdict | Findings |
|-----------|---------|----------|
| `Button.tsx` | ✅ | Loading spinner replaces icon, `aria-busy`, disabled while loading. |
| `Card.tsx` | ✅ | `Card`, `LinkCard`, `CardHead`, `Row`, `PageHeader`, `Callout` all complete. |
| `Field.tsx` | ✅ | `TextField`, `SelectField`, `PasswordField` (show/hide), `Segmented` (radiogroup) — all accessible. |
| `Overlay.tsx` | ✅ | Focus trap, Escape (top-most only), scroll lock, focus restore — solid. |
| `ConfirmDialog.tsx` | ❌ **Bug** | **`finally { onClose() }` closes the dialog even when `onConfirm` fails.** User sees the dialog vanish and must infer failure from a toast. Should only close on success. Affects Reboot, Delete rule, Apply WAN, Turn off Wi-Fi, Switch channel, Shell dangerous commands. |
| `Toasts.tsx` | ✅ | Auto-dismiss (3.2 s / 6 s warning), error toasts persist, technical details expandable, action button wired. Max 4 stacked (`slice(-3)` + new). |
| `Toggle.tsx` | ✅ | `role="switch"`, 44 px target, `stopPropagation` for table rows. |
| `Badge.tsx` / `Meter.tsx` / `States.tsx` / `DeviceIcon.tsx` / `Link.tsx` | ✅ | All complete. `Meter` uses `role="meter"` correctly. |

---

## 12. Services, hooks & lib (UI-facing)

| Area | Verdict | Findings |
|------|---------|----------|
| `routerService.ts` (1084 lines) | ⚠️ | Single god-service: connection, polling, pending, toasts, all CRUD. `run()` wrapper toasts on every success — noisy for background refreshes (mitigated by `silent` flag on devices only). `reboot()` polls every 5 s for up to 5 min with no cancel. `commit()` discards pending list on success even if `commitNvram` partially failed. |
| `useRouter.ts` | 🩹 | `useRouterState` requires "stable reference" selectors — `useRouterStatus` returns a fresh object each render, forcing re-renders of all consumers on any status change. `useAction` swallows errors (returns `undefined`, relies on toasts). |
| `useDevices` / `useWifi` / `useLan` / `useAccessRules` | ✅ | Thin wrappers, `useLoadOnConnect` lazy-loads on first visit. |
| `freshtomato-client.ts` (2126 lines) | 🩹 | Live client is the real product; simulator is the demo. Shell-command splitting, 280-char cap, `status-data.jsx` parsing, temperature fallbacks (DMU → thermal_zone → `wl phy_tempsense` → `status-data.jsx`) are all workarounds for firmware quirks, documented in BUILD.txt. Correct, but fragile. |
| `freshtomato-simulator.ts` (811 lines) | 🩹 | **Temporary by design:** fabricated devices/radios/rules/WAN, `runShell` fake-success, `probeShell` always null, `scanSpectrum` fabricated networks, temps `61 + random*2`. Great for UI development; **dangerous as a test oracle** — UI that "works" here may fail live. |
| `nvram-schema.ts` (555 lines) | ✅ | Allowlist of 22 keys, validators, protected/high-risk patterns — the safety core. `wl_bsteering` and `wan_sta` marked "No" (unverified against httpd source) — README asks users to confirm on their router. |
| `wifi-spectrum.ts` (301 lines) | ✅ | Scoring/parsing covered by selftest. |

---

## 13. What FreshTomato classic has that this UI doesn't (intentional gaps)

Per README "Notes" + in-UI hints:

1. PPTP / L2TP / 3G-LTE WAN
2. LAN IP / netmask change
3. Firmware upgrade
4. Channel width, TX power, country, WDS, MAC filtering, guest-network isolation
5. Static DHCP reservations editor
6. Port forwarding / UPnP / QoS / VPN / firewall rules (beyond device blocking)
7. Factory reset / restore defaults
8. Traffic history / per-client bandwidth

These are **deliberate scope cuts**, not bugs — but each is a dead-end hint ("remain in FreshTomato's classic interface") with no deep link to the classic page.

---

## 14. Priority fix list

**P0 (bugs):**
1. `ConfirmDialog` closes on failure — only close on success.
2. `WifiConfigPanel` prefills real WPA key in plaintext — start empty.
3. `WifiConfigPanel` hardcodes Cipher AES — read/write `wl<N>_crypto` or remove the row.
4. `InternetPage` Apply always enabled for Static/PPPoE; PPPoE username/DNS never prefilled.
5. `CommitChanges` "Clear this list" orphans uncommitted NVRAM.

**P1 (incomplete):**
6. `DiagnosticsPage` has no error state; host regex accepts garbage.
7. `ShellConsole` dangerous-command regex bypassable; no output cap.
8. `WifiScanner` React key collision on hidden SSIDs.
9. `ClientsPage` Add Device IP unvalidated.
10. `SpectrumAnalyzer` Switch-channel ignores failure; scoring overstates precision.
11. `AccessRuleEditor` can't add IP/MAC targets.
12. `NetworkPage` LAN IP read-only; `PortsCard` silently null.

**P2 (temporary / tech debt):**
13. Simulator fake-success hides live failures — add a "strict simulator" mode that throws on unknown shell commands.
14. 280-char shell cap + split commands — document per-command limits in code.
15. `MobileNav` inert hack, `App.tsx` booted flag, `labels.ts` hardcoded channels, `TrafficCard` dead ternary.
16. Add component tests (at minimum ConfirmDialog, InternetPage dirty logic, WifiConfigPanel validation).
17. Add `allowedHosts` fix (done), `public/` manifest/icons, deep links from "classic interface" hints.

---

*Build: `tsc --noEmit` clean · `vite build` clean (410 kB JS). Dev server: `npm run dev` on :5173 (simulator mode by default).*
