# NVRAM keys written by this UI

Generated from `src/lib/nvram-schema.ts` — do not edit by hand (`npx tsx scripts/gen-nvram-doc.ts`).

Every write goes through `FreshTomatoClient.setNvram()`, which:

1. refuses keys that are not listed here, and keys matching the protected patterns below;
2. validates each value with the rule shown in **Allowed values**;
3. sends `_commit=0` so nothing reaches flash until you press **Commit**;
4. reads every key back with `nvram get` and fails loudly if the router stored something different.

**Verified** = key name and validation confirmed against the Tomato httpd source (`router/httpd/tomato.c`, `nvset_list`, ARM tree). **No** = FreshTomato-era key not found in that table; written with `nvram set` over the shell and always read back. Confirm these on your firmware before relying on them.

`<N>` is the radio unit: `wl0` = first radio, `wl1` = second, `wl0.1` = first virtual (guest) network on radio 0.

| Key | Meaning | Allowed values | Risk | What a bad value does | Restarts | Path | Verified |
|---|---|---|---|---|---|---|---|
| `wl<N>_radio` | **Radio enabled**. Whether this radio / virtual network is switched on at start-up. | `0` Off<br>`1` On | low | Wi-Fi on this band turns off; wired access is unaffected. | wireless-restart | cgi | Yes |
| `wl<N>_mode` | **Wireless mode**. Role of the physical radio. | `ap` Access Point — broadcasts a network for your devices<br>`sta` Wireless Client — joins another network and uses it as WAN<br>`wet` Wireless Ethernet Bridge — joins another network on the same subnet<br>`psta` Media Bridge (ARM SDK6/7 builds)<br>`wds` WDS — links access points together | high | Wrong mode takes this radio off your network; sta/wet also change how WAN/LAN work. Recover over a wired port. | net-restart | cgi | Yes |
| `wl<N>_ssid` | **Network name (SSID)**. Name broadcast in AP mode, or the upstream network to join in client modes. | 1–32 bytes, no line breaks | medium | Wireless devices must reconnect to the new name. | wireless-restart | cgi | Yes |
| `wl<N>_channel` | **Channel**. Control channel; 0 lets the driver choose automatically. | 0 (Auto) or 1–216; must be legal for the band and country | medium | A channel not valid for the band/country can leave the radio unable to start. | wireless-restart | cgi | Yes |
| `wl<N>_security_mode` | **Security mode**. Authentication method for the network. | `disabled` Open — no password<br>`wpa_personal` WPA Personal<br>`wpa2_personal` WPA2 Personal<br>`wpaX_personal` WPA / WPA2 Personal (mixed) | medium | Devices that do not support the mode cannot connect. | wireless-restart | cgi | Yes |
| `wl<N>_crypto` | **Cipher**. WPA data encryption cipher. | `aes` AES (CCMP)<br>`tkip` TKIP (legacy)<br>`tkip+aes` TKIP + AES | low | Old devices may not support AES-only. | wireless-restart | cgi | Yes |
| `wl<N>_wpa_psk` 🔒 | **Wi-Fi password**. WPA pre-shared key. | 8–63 printable ASCII characters, or 64 hex digits | medium | Every wireless device must re-enter the password. | wireless-restart | cgi | Yes |
| `wl_bsteering` | **Band steering**. Moves dual-band clients between 2.4 and 5 GHz (FreshTomato SDK7 feature). Must be off when a radio is a client/bridge. | `0` Off<br>`1` On | low | Clients may stick to a weaker band. | wireless-restart | shell | **No** |
| `wan_proto` | **Internet connection type**. How the router obtains its WAN address. | `dhcp` Automatic (DHCP)<br>`static` Static IP<br>`pppoe` PPPoE | high | Wrong type means no internet until corrected; LAN access is unaffected. | wan-restart | cgi | Yes |
| `wan_ipaddr` | **WAN IP address**. Static WAN address (only used when wan_proto=static). | IPv4 address | high | No internet if wrong. | wan-restart | cgi | Yes |
| `wan_netmask` | **WAN subnet mask**. Static WAN netmask. | contiguous IPv4 netmask | high | No internet if wrong. | wan-restart | cgi | Yes |
| `wan_gateway` | **WAN gateway**. Static default gateway. | IPv4 address | high | No internet if wrong. | wan-restart | cgi | Yes |
| `wan_dns` | **Static DNS servers**. Space-separated DNS servers. Empty = use the ISP-provided servers. | up to 3 IPv4 addresses separated by spaces (50 chars max) | medium | Name lookups fail for every device if the servers are unreachable. | dnsmasq-restart | cgi | Yes |
| `wan_dns_auto` | **Use ISP DNS**. When 1, the router uses the DNS servers handed out by the ISP and ignores wan_dns. Must be 0 for wan_dns (custom / Pi-hole) to take effect. | `0` Use wan_dns (manual)<br>`1` Use ISP-provided DNS | medium | With 1, custom DNS servers are silently ignored. | dnsmasq-restart | cgi | Yes |
| `wan_sta` | **Wireless Client WAN interface**. Physical radio interface used as WAN in Wireless Client mode (e.g. eth1). | interface name, or empty | high | WAN binds to the wrong interface: no internet in Wireless Client mode. | net-restart | shell | **No** |
| `wan_ppp_username` | **PPPoE username**. ISP account username for PPPoE. | up to 60 characters | medium | PPPoE login fails. | wan-restart | cgi | Yes |
| `wan_ppp_passwd` 🔒 | **PPPoE password**. ISP account password for PPPoE. | up to 60 characters | medium | PPPoE login fails. | wan-restart | cgi | Yes |
| `lan_proto` | **DHCP server**. Whether dnsmasq hands out addresses on the LAN. | `dhcp` DHCP server on<br>`static` DHCP server off | medium | With DHCP off, new devices get no address unless another DHCP server exists. | dnsmasq-restart | cgi | Yes |
| `dhcpd_startip` | **DHCP pool start**. First address handed out by the DHCP server. | IPv4 address inside the LAN subnet | medium | Devices may get no address or addresses outside the LAN. | dnsmasq-restart | cgi | Yes |
| `dhcpd_endip` | **DHCP pool end**. Last address handed out by the DHCP server. | IPv4 address inside the LAN subnet, after the start | medium | Devices may get no address or addresses outside the LAN. | dnsmasq-restart | cgi | Yes |
| `dhcp_lease` | **DHCP lease time**. Lease duration in minutes. | minutes, 1–99999 | low | Very short leases cause frequent renewals. | dnsmasq-restart | cgi | Yes |
| `rrule<N>` | **Access restriction rule**. enabled\|startMin\|endMin\|daysMask\|targets\|…\|description. start/end are minutes after midnight (-1 = all day), daysMask Sun=1…Sat=64 (127 = every day), targets joined by ">". | pipe-separated rule (see description), max 2048 chars, slot 0–49 | medium | A broad target can block internet for every device. | restrict-restart | cgi | Yes |

🔒 = secret; never shown in logs, toasts or restore previews.

## Protected keys — never written

Not even by Restore. These describe hardware, bootloader and radio calibration; wrong values can stop the router from booting.

| Pattern | Why |
|---|---|
| `^\d+:` | Per-radio SROM calibration (e.g. 0:boardflags, 1:pa2ga0) |
| `^(pci\|sb)\/` | Radio/PCI hardware calibration |
| `^devpath\d+$` | Hardware device path |
| `^board(type\|num\|rev\|flags\d*\|vendor\|_id)$` | Board identification |
| `^(sromrev\|ccode\|regrev\|xtalfreq\|clkfreq\|cpurev\|chiprev\|chipnum)$` | Chip, clock or regulatory hardware setting |
| `^sdram_` | Memory timing — wrong values prevent booting |
| `^(bootflags\|bootnv_ver\|boot_wait\|wait_time\|partialboots\|reset_gpio\|watchdog\|nvram_ver\|manual_boot_nv)$` | Bootloader behaviour |
| `^(cfe_\|pmon_\|os_(flash\|ram)_addr)` | Bootloader (CFE) setting |
| `^(et\d*\|il\d*\|wl\d*(\.\d+)?_hw\|wan_hw\|lan_hw\|)macaddr$\|_hwaddr$` | Hardware MAC address |
| `^(model\|modelNumber\|productid\|odmpid\|hardware_version\|firmver\|secret_code\|wps_device_pin)$` | Factory identification |
| `^(os_version\|os_date\|t_model\|t_model_name\|t_fix1\|t_features\|http_id\|restore_defaults)$` | Set by firmware at boot |
| `^gpio\d+$` | GPIO wiring |

## Restore: needs explicit opt-in

Device-specific; a mismatch usually means a lock-out fixable only with a factory reset.

| Pattern | Why |
|---|---|
| `^vlan\d+(ports\|hwname\|vid)$` | Switch port / VLAN layout |
| `^(lan\|wan\|wl\|lan\d)_ifnames?$\|^(lan\|wan)\d*_ifname$` | Interface bindings |
| `^(lan_ipaddr\|lan_netmask)$` | Router LAN address — you may lose access to this page |
| `^(http_lanport\|https_lanport\|http_enable\|https_enable\|web_wl_filter\|remote_management\|http_passwd)$` | Admin access |
| `^wl\d*_country(_code\|_rev)?$` | Wireless regulatory domain |

## Read-only keys used for display

`wan_iface`, `wan_ifname`, `wan_gateway_get`, `wan_get_dns`, `wl<N>_ifname`, `wl<N>_nband`, `dhcp_start`, `dhcp_num`, `dhcpd_static`, `t_model_name`, `model`, `router_name`, `os_version`, `os_date`, `lan_hwaddr`, `et0macaddr`, `lan_ipaddr`, `lan_netmask`.

## Other tomato.cgi parameters

| Parameter | Meaning |
|---|---|
| `_http_id` | Anti-CSRF token, auto-detected from `/admin-access.asp` |
| `_commit` | `1` (default) commits to flash after saving; this UI always sends `0` and commits explicitly via `nvram commit` |
| `_service` | Service to restart after saving, e.g. `wireless-restart`, `wan-restart`, `dnsmasq-restart`, `restrict-restart`, `net-restart` |
