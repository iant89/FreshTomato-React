#!/usr/bin/env bash
# =============================================================================
#  start-ft-react.sh
#
#  Installs and launches the FreshTomato-React development server.
#
#  On npm 11.16+ dependency install scripts must be approved (package.json
#  "allowScripts"). The launcher lists pending approvals, approves the ones
#  this project is known to need, asks about anything else, and rebuilds the
#  approved packages so their scripts run.
#
#  Two sources are supported:
#    • Repository  – run from inside a clone of iant89/FreshTomato-React
#    • Release zip – extract a FreshTomato-React*.zip into a versioned folder
#                    (~/FreshTomato-React/<version>) so releases never mix
#
#  When no zip is given and the script lives inside a checkout, the checkout
#  is used; otherwise the newest matching zip in the downloads folder is used.
#
#  Repository: https://github.com/iant89/FreshTomato-React
#  License:    MIT
# =============================================================================

set -Eeuo pipefail

readonly SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}")"
readonly SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly PROJECT_NAME="FreshTomato-React"
readonly PACKAGE_NAME="freshtomato-react"
readonly MIN_NODE_MAJOR=18
readonly DEFAULT_ROUTER_URL="http://10.251.1.1"
readonly DEFAULT_SIM_PORT=8123
# Dependencies whose install scripts this project needs (esbuild ships Vite's native binary;
# fsevents is the macOS file watcher). Anything else is asked about, never approved silently.
readonly KNOWN_SCRIPT_PACKAGES=(esbuild fsevents)

# ---- Defaults (overridable via environment or flags) ------------------------
DOWNLOADS_DIR="${DOWNLOADS_DIR:-$HOME/Downloads}"
INSTALL_ROOT="${INSTALL_ROOT:-$HOME/FreshTomato-React}"
ROUTER_URL="${ROUTER_URL:-$DEFAULT_ROUTER_URL}"
SIM_PORT="${SIM_PORT:-$DEFAULT_SIM_PORT}"
USE_SIM="${USE_SIM:-true}"
ZIP_FILE=""
SOURCE_MODE="auto"        # auto | repo | zip
SKIP_INSTALL=false
KEEP_EXISTING=false
CHECK_ROUTER=true
APPROVE_ALL_SCRIPTS=false
HOST_FLAG=""

# ---- Output -----------------------------------------------------------------
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  readonly C_RESET=$'\e[0m' C_BOLD=$'\e[1m' C_DIM=$'\e[2m'
  readonly C_RED=$'\e[31m' C_GREEN=$'\e[32m' C_YELLOW=$'\e[33m' C_BLUE=$'\e[34m' C_CYAN=$'\e[36m'
else
  readonly C_RESET='' C_BOLD='' C_DIM='' C_RED='' C_GREEN='' C_YELLOW='' C_BLUE='' C_CYAN=''
fi

STEP=0
readonly TOTAL_STEPS=6

banner() {
  printf '\n%s%s%s %s\n' "$C_BOLD" "$PROJECT_NAME" "$C_RESET" "${C_DIM}· development launcher${C_RESET}"
  printf '%s\n' "${C_DIM}$(printf '%.0s─' {1..60})${C_RESET}"
}
step()    { STEP=$((STEP + 1)); printf '\n%s[%d/%d]%s %s%s%s\n' "$C_BLUE" "$STEP" "$TOTAL_STEPS" "$C_RESET" "$C_BOLD" "$*" "$C_RESET"; }
info()    { printf '      %s\n' "$*"; }
detail()  { printf '      %s%-14s%s %s\n' "$C_DIM" "$1" "$C_RESET" "$2"; }
ok()      { printf '      %s✔%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn()    { printf '      %s!%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
# fail <exit-code> <message>
fail()    { local code="$1"; shift; printf '\n%s✖ Error:%s %s\n' "$C_RED$C_BOLD" "$C_RESET" "$*" >&2; exit "$code"; }

on_error() {
  local code=$? line=$1
  printf '\n%s✖ Unexpected failure%s (exit %d at line %d). Re-run with %sBASH_XTRACE=1%s for a trace.\n' \
    "$C_RED$C_BOLD" "$C_RESET" "$code" "$line" "$C_BOLD" "$C_RESET" >&2
  exit "$code"
}
trap 'on_error $LINENO' ERR
[[ -n "${BASH_XTRACE:-}" ]] && set -x

# ---- Help -------------------------------------------------------------------
usage() {
  cat <<EOF
${C_BOLD}Usage${C_RESET}
  $SCRIPT_NAME [options] [release.zip]

${C_BOLD}Description${C_RESET}
  Installs dependencies, starts the local FreshTomato simulator and the
  $PROJECT_NAME UI, and points the UI at the simulator so it is connected with
  no typing. Use --no-sim to skip the simulator and connect to a physical
  router instead (the UI then opens Router Connection on first load).

${C_BOLD}Source${C_RESET}
  -z, --zip FILE          Use this release zip
      --repo              Use the checkout this script belongs to
      --downloads DIR     Where to look for release zips   (default: $DOWNLOADS_DIR)
      --install-root DIR  Where zips are extracted           (default: $INSTALL_ROOT)
      --keep              Reuse an already-extracted version instead of replacing it

${C_BOLD}Server${C_RESET}
  -S, --sim               Run the local simulator and point the UI at it (default)
      --no-sim            Skip the simulator; connect to a physical router
      --sim-port N        Simulator port (default $DEFAULT_SIM_PORT, on 127.0.0.1)
  -r, --router URL        Real-router mode: proxy target (default: $ROUTER_URL)
      --host              Listen on all interfaces (open the UI from other devices)
      --no-router-check   Skip the router reachability check
      --skip-install      Don't run npm install / npm ci
      --approve-all-scripts
                          Approve every pending dependency install script without asking
                          (default: approve known packages, ask about the rest)

${C_BOLD}Other${C_RESET}
  -h, --help              Show this help and exit

${C_BOLD}Environment${C_RESET}
  ROUTER_URL, SIM_PORT, USE_SIM, DOWNLOADS_DIR, INSTALL_ROOT, NO_COLOR, BASH_XTRACE

${C_BOLD}Examples${C_RESET}
  $SCRIPT_NAME                              # checkout, or pick a release zip from Downloads (Enter = newest)
  $SCRIPT_NAME ~/Downloads/FreshTomato-React-v2.6.4.zip
  $SCRIPT_NAME --no-sim --router http://192.168.1.1 --host

${C_BOLD}Exit codes${C_RESET}
  0 success · 2 bad arguments · 3 missing dependency · 4 source not found · 5 install failed
  6 script approval failed
EOF
}

# ---- Arguments --------------------------------------------------------------
parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      -z|--zip)          [[ $# -ge 2 ]] || fail 2 "$1 needs a file path"; ZIP_FILE="$2"; SOURCE_MODE="zip"; shift 2 ;;
      --repo)            SOURCE_MODE="repo"; shift ;;
      --downloads)       [[ $# -ge 2 ]] || fail 2 "$1 needs a directory"; DOWNLOADS_DIR="$2"; shift 2 ;;
      --install-root)    [[ $# -ge 2 ]] || fail 2 "$1 needs a directory"; INSTALL_ROOT="$2"; shift 2 ;;
      --keep)            KEEP_EXISTING=true; shift ;;
      -r|--router)       [[ $# -ge 2 ]] || fail 2 "$1 needs a URL"; ROUTER_URL="$2"; USE_SIM=false; shift 2 ;;
      -S|--sim)          USE_SIM=true; shift ;;
      --no-sim|--real-router) USE_SIM=false; shift ;;
      --sim-port)        [[ $# -ge 2 ]] || fail 2 "$1 needs a port"; SIM_PORT="$2"; shift 2 ;;
      --host)            HOST_FLAG="--host"; shift ;;
      --no-router-check) CHECK_ROUTER=false; shift ;;
      --skip-install)    SKIP_INSTALL=true; shift ;;
      --approve-all-scripts) APPROVE_ALL_SCRIPTS=true; shift ;;
      -h|--help)         usage; exit 0 ;;
      -*)                fail 2 "Unknown option: $1 (see --help)" ;;
      *)                 ZIP_FILE="$1"; SOURCE_MODE="zip"; shift ;;
    esac
  done
  [[ "$ROUTER_URL" =~ ^https?:// ]] || fail 2 "Router URL must start with http:// or https:// (got '$ROUTER_URL')"
}

# ---- Steps ------------------------------------------------------------------
check_requirements() {
  step "Checking requirements"
  local cmd missing=()
  for cmd in node npm; do command -v "$cmd" >/dev/null 2>&1 || missing+=("$cmd"); done
  if [[ ${#missing[@]} -gt 0 ]]; then
    fail 3 "Missing: ${missing[*]}. On Ubuntu/Debian: sudo apt install ${missing[*]/node/nodejs} (Node $MIN_NODE_MAJOR+ recommended via nodesource or nvm)."
  fi
  local node_version node_major
  node_version="$(node --version)"
  node_major="${node_version#v}"; node_major="${node_major%%.*}"
  if (( node_major < MIN_NODE_MAJOR )); then
    fail 3 "Node $node_version is too old; $PROJECT_NAME needs Node $MIN_NODE_MAJOR or newer."
  fi
  ok "node $node_version · npm $(npm --version)"
}

is_checkout() {
  local root="$1"
  [[ -f "$root/package.json" ]] && grep -q "\"name\": *\"$PACKAGE_NAME\"" "$root/package.json"
}

# ── release-zip discovery ──────────────────────────────────────────────────────

# Prints the version a zip contains, or nothing if it isn't a $PACKAGE_NAME release.
zip_version() {
  local zip="$1" entry name version
  entry="$(unzip -Z1 "$zip" 2>/dev/null | grep -E '^([^/]+/)?package\.json$' | head -n 1 || true)"
  [[ -n "$entry" ]] || return 0
  read -r name version < <(unzip -p "$zip" "$entry" 2>/dev/null \
    | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const j=JSON.parse(d);process.stdout.write(`${j.name} ${j.version}`)}catch{}})' 2>/dev/null) || true
  [[ "$name" == "$PACKAGE_NAME" && -n "$version" ]] && printf '%s\n' "$version"
  return 0
}

# Prints every version folder under INSTALL_ROOT that holds a package.json.
extracted_versions() {
  local dir name
  [[ -d "$INSTALL_ROOT" ]] || return 0
  for dir in "$INSTALL_ROOT"/*/; do
    dir="${dir%/}"; name="${dir##*/}"
    [[ "$name" =~ ^[0-9]+(\.[0-9]+)*$ && -f "$dir/package.json" ]] && printf '%s\n' "$name"
  done
  return 0
}

# Succeeds when version $1 is strictly newer than $2.
version_gt() {
  [[ "$1" != "$2" && "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" == "$1" ]]
}

# Yes/no prompt. Non-interactive runs always answer no, so nothing is built, extracted or deleted unasked.
ask_yes_no() {
  local question="$1" default="$2" reply="" hint
  [[ -t 0 ]] || return 1
  if [[ "$default" == Y ]]; then hint="Y/n"; else hint="y/N"; fi
  read -r -p "      ? ${question} [${hint}] " reply || reply=""
  reply="${reply:-$default}"
  [[ "$reply" =~ ^[Yy]([Ee][Ss])?$ ]]
}

resolve_source() {
  step "Locating source"
  local repo_root
  repo_root="$(cd "$SCRIPT_DIR/.." && pwd)"

  if [[ "$SOURCE_MODE" == "auto" ]]; then
    if is_checkout "$repo_root"; then SOURCE_MODE="repo"; else SOURCE_MODE="zip"; fi
  fi

  if [[ "$SOURCE_MODE" == "repo" ]]; then
    is_checkout "$repo_root" || fail 4 "$SCRIPT_DIR is not inside a $PROJECT_NAME checkout."
    PROJECT_DIR="$repo_root"
    ok "Using repository checkout"
    detail "Folder" "$PROJECT_DIR"
    if command -v git >/dev/null 2>&1 && git -C "$PROJECT_DIR" rev-parse --git-dir >/dev/null 2>&1; then
      detail "Revision" "$(git -C "$PROJECT_DIR" rev-parse --abbrev-ref HEAD) @ $(git -C "$PROJECT_DIR" rev-parse --short HEAD)"
    fi
    return
  fi

  # An explicit zip always wins: extract it and launch it.
  if [[ -n "$ZIP_FILE" ]]; then
    [[ -f "$ZIP_FILE" ]] || fail 4 "Zip not found: $ZIP_FILE"
    ok "Using release zip"
    detail "Zip" "$ZIP_FILE"
    extract_zip
    return
  fi

  resolve_from_downloads
}

# Scans Downloads and the install root, then decides what to build and launch.
resolve_from_downloads() {
  local -a found=() entries=() zips=() versions=() extracted=() pending_zips=() pending_versions=()
  local f v i choice line newest_zip newest_extracted label is_extracted

  shopt -s nullglob nocaseglob
  found=("$DOWNLOADS_DIR"/freshtomato-react*.zip "$DOWNLOADS_DIR"/freshtomato-ui*.zip)
  shopt -u nullglob nocaseglob

  for f in "${found[@]}"; do
    v="$(zip_version "$f")"
    [[ -n "$v" ]] && entries+=("$v"$'\t'"$f")
  done
  if (( ${#entries[@]} > 0 )); then
    mapfile -t entries < <(printf '%s\n' "${entries[@]}" | sort -t $'\t' -k1,1Vr)
  fi
  for line in "${entries[@]}"; do
    versions+=("${line%%$'\t'*}"); zips+=("${line#*$'\t'}")
  done

  mapfile -t extracted < <(extracted_versions | sort -V)
  newest_extracted=""
  (( ${#extracted[@]} > 0 )) && newest_extracted="${extracted[${#extracted[@]}-1]}"
  newest_zip="${versions[0]:-}"

  info "Found ${#zips[@]} release zip(s) in $DOWNLOADS_DIR and ${#extracted[@]} extracted version(s) in $INSTALL_ROOT"

  # 1. Is an extracted build newer than the latest zip? Offer to build and launch it.
  if [[ -n "$newest_zip" && -n "$newest_extracted" ]] && version_gt "$newest_extracted" "$newest_zip"; then
    warn "Extracted version $newest_extracted is newer than the latest zip ($newest_zip)"
    if ask_yes_no "Build and launch $newest_extracted?" Y; then
      PROJECT_DIR="$INSTALL_ROOT/$newest_extracted"
      ok "Launching extracted version $newest_extracted"
      detail "Folder" "$PROJECT_DIR"
      return
    fi
  fi

  # 2. Zips that haven't been extracted yet, newest first.
  for i in "${!zips[@]}"; do
    is_extracted=false
    for v in "${extracted[@]}"; do [[ "$v" == "${versions[$i]}" ]] && is_extracted=true; done
    $is_extracted || { pending_zips+=("${zips[$i]}"); pending_versions+=("${versions[$i]}"); }
  done

  if (( ${#pending_zips[@]} > 0 )); then
    info "Zips not yet extracted (newest first):"
    for i in "${!pending_zips[@]}"; do
      label=""
      (( i == 0 )) && label="  ${C_DIM}(newest)${C_RESET}"
      printf '      %s%d)%s %s  %s%s\n' "$C_BOLD" "$((i + 1))" "$C_RESET" "$(basename "${pending_zips[$i]}")" "${pending_versions[$i]}" "$label"
    done
  fi

  if (( ${#pending_zips[@]} > 0 )) && [[ -t 0 ]]; then
    while true; do
      read -r -p "      ? Extract which one? [1] (number, or n to skip) " choice || choice="n"
      choice="${choice:-1}"
      if [[ "$choice" =~ ^[Nn]$ ]]; then choice=""; break; fi
      if [[ "$choice" =~ ^[0-9]+$ ]] && (( choice >= 1 && choice <= ${#pending_zips[@]} )); then break; fi
      warn "Enter a number from 1 to ${#pending_zips[@]}, or n to skip."
    done
    if [[ -n "$choice" ]]; then
      ZIP_FILE="${pending_zips[$((choice - 1))]}"
      ok "Extracting $(basename "$ZIP_FILE")"
      extract_zip
      # 3. Offer to delete the archive now that it is extracted.
      if ask_yes_no "Delete $(basename "$ZIP_FILE") now that it is extracted?" N; then
        rm -f "$ZIP_FILE"
        ok "Deleted $(basename "$ZIP_FILE")"
      else
        info "Kept $(basename "$ZIP_FILE")"
      fi
      return
    fi
  elif (( ${#pending_zips[@]} > 0 )); then
    info "Not running interactively; not extracting ${pending_zips[0]##*/}"
  fi

  # 4. Launch the newest extracted build.
  if [[ -n "$newest_extracted" ]]; then
    PROJECT_DIR="$INSTALL_ROOT/$newest_extracted"
    ok "Launching extracted version $newest_extracted"
    detail "Folder" "$PROJECT_DIR"
    return
  fi
  fail 4 "Nothing to launch: no extracted version in $INSTALL_ROOT. Run interactively to extract a zip from $DOWNLOADS_DIR, or pass --zip FILE."
}

extract_zip() {
  command -v unzip >/dev/null 2>&1 || fail 3 "Missing: unzip. On Ubuntu/Debian: sudo apt install unzip"
  local tmp src version
  tmp="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  unzip -q "$ZIP_FILE" -d "$tmp" || fail 4 "Could not extract $ZIP_FILE (is it a complete download?)."

  # The project is the folder holding package.json (top level or one level down)
  src="$(dirname "$(find "$tmp" -maxdepth 2 -name package.json -print -quit)")"
  [[ -n "$src" && -f "$src/package.json" ]] || fail 4 "The zip doesn't contain a package.json."

  version="$(node -p "require(process.argv[1]).version" "$src/package.json")"
  PROJECT_DIR="$INSTALL_ROOT/$version"

  if [[ -d "$PROJECT_DIR" ]]; then
    if $KEEP_EXISTING; then
      rm -rf "$tmp"; trap - EXIT
      ok "Version $version already extracted; reusing it (--keep)"
      detail "Folder" "$PROJECT_DIR"
      return
    fi
    warn "Replacing existing $PROJECT_DIR"
    rm -rf "$PROJECT_DIR"
  fi
  mkdir -p "$INSTALL_ROOT"
  mv "$src" "$PROJECT_DIR"
  rm -rf "$tmp"   # exec later skips EXIT traps, so clean up now
  trap - EXIT
  ok "Extracted version $version"
  detail "Folder" "$PROJECT_DIR"
}

install_dependencies() {
  step "Installing dependencies"
  cd "$PROJECT_DIR"
  if $SKIP_INSTALL; then
    [[ -d node_modules ]] || warn "node_modules is missing; the server will likely fail to start."
    info "Skipped (--skip-install)"
    return
  fi
  local started=$SECONDS cmd=(npm install --no-fund --no-audit)
  [[ -f package-lock.json ]] && cmd=(npm ci --no-fund --no-audit)
  info "${C_DIM}\$ ${cmd[*]}${C_RESET}"
  if ! "${cmd[@]}" --loglevel=error; then
    fail 5 "Dependency install failed. Check your network connection, or delete node_modules and retry."
  fi
  ok "Dependencies installed in $((SECONDS - started))s"
}

# Prints one package name per line from `npm install-scripts ls` / `approve-scripts
# --allow-scripts-pending` output. Accepts JSON (array, or object keyed by package) or text.
parse_pending() {
  node -e '
    const raw = require("fs").readFileSync(0, "utf8");
    const names = new Set();
    const strip = (s) => String(s).trim().replace(/^(@[^/@\s]+\/[^@\s]+|[^@\s]+)@.*$/, "$1");
    const add = (s) => { const n = strip(s); if (/^(@[a-z0-9._~-]+\/)?[a-z0-9._~-]+$/i.test(n)) names.add(n); };
    const walk = (v) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (typeof v === "string") return add(v);
      if (v && typeof v === "object") {
        const n = v.name ?? v.pkg ?? v.package;
        if (n) return add(n);
        Object.entries(v).forEach(([k, x]) => (x && typeof x === "object" ? walk({ name: k, ...x }) : add(k)));
      }
    };
    try { walk(JSON.parse(raw)); }
    catch {
      for (const m of raw.matchAll(/(?:^|[\s"`(])((?:@[a-z0-9._~-]+\/)?[a-z0-9._~-]+)@\d[^\s,)"`]*/gim)) add(m[1]);
    }
    process.stdout.write([...names].join("\n"));
  '
}

approve_install_scripts() {
  step "Reviewing dependency install scripts"
  cd "$PROJECT_DIR"
  if $SKIP_INSTALL; then info "Skipped (--skip-install)"; return; fi

  # Find a supported command: newer npm has `install-scripts`, 11.16+ has `approve-scripts`
  local list_cmd="" approve_cmd="" out="" rc=0
  for pair in "install-scripts ls|install-scripts approve" "approve-scripts --allow-scripts-pending|approve-scripts"; do
    rc=0
    # shellcheck disable=SC2086
    out="$(npm ${pair%%|*} --json 2>&1)" || rc=$?
    if grep -qiE 'unknown command|not a npm command|unknown cli config|usage: npm <command>' <<<"$out"; then continue; fi
    list_cmd="${pair%%|*}"; approve_cmd="${pair##*|}"
    break
  done
  if [[ -z "$list_cmd" ]]; then
    ok "npm $(npm --version) runs dependency install scripts without approval; nothing to do"
    return
  fi
  if (( rc != 0 )); then
    warn "Couldn't read pending approvals (npm $list_cmd exited $rc); continuing."
    return
  fi

  local pending=()
  mapfile -t pending < <(parse_pending <<<"$out" | sed '/^$/d')
  if [[ ${#pending[@]} -eq 0 ]]; then
    ok "No install scripts waiting for approval"
    return
  fi
  info "${#pending[@]} package(s) have install scripts waiting for approval: ${pending[*]}"

  local pkg approve=() skipped=() known
  for pkg in "${pending[@]}"; do
    known=false
    for k in "${KNOWN_SCRIPT_PACKAGES[@]}"; do [[ "$pkg" == "$k" ]] && known=true; done
    if $known || $APPROVE_ALL_SCRIPTS; then
      approve+=("$pkg")
    elif [[ -t 0 ]]; then
      local reply=""
      read -r -p "      ? Allow install scripts for ${C_BOLD}${pkg}${C_RESET}? Review it on npmjs.com first. [y/N] " reply || true
      [[ "$reply" =~ ^[Yy]([Ee][Ss])?$ ]] && approve+=("$pkg") || skipped+=("$pkg")
    else
      skipped+=("$pkg")
    fi
  done

  if [[ ${#approve[@]} -gt 0 ]]; then
    info "${C_DIM}\$ npm $approve_cmd ${approve[*]}${C_RESET}"
    # shellcheck disable=SC2086
    npm $approve_cmd "${approve[@]}" --loglevel=error >/dev/null \
      || fail 6 "npm $approve_cmd failed for: ${approve[*]}. Approve them yourself with: npm $approve_cmd <package>"
    ok "Approved: ${approve[*]} (saved to allowScripts in package.json)"
    info "${C_DIM}\$ npm rebuild ${approve[*]}${C_RESET}"
    npm rebuild "${approve[@]}" --loglevel=error >/dev/null \
      || fail 6 "npm rebuild failed for: ${approve[*]}."
    ok "Install scripts ran for: ${approve[*]}"
  fi
  if [[ ${#skipped[@]} -gt 0 ]]; then
    warn "Not approved: ${skipped[*]}. If something breaks, review and run: npm $approve_cmd ${skipped[*]} && npm rebuild ${skipped[*]}"
  fi
}

check_router() {
  step "Checking router"
  if $USE_SIM; then
    info "Using the local simulator on 127.0.0.1:$SIM_PORT (the UI connects to it automatically)"
    info "Talk to a physical router instead with: $SCRIPT_NAME --no-sim --router http://<router-ip>"
    return
  fi
  detail "Proxy target" "$ROUTER_URL"
  if ! $CHECK_ROUTER; then info "Skipped (--no-router-check)"; return; fi
  if ! command -v curl >/dev/null 2>&1; then info "curl not available; skipping reachability check"; return; fi
  local code
  code="$(curl -s -o /dev/null -m 4 -w '%{http_code}' "$ROUTER_URL/" || true)"
  case "$code" in
    000) warn "No response from $ROUTER_URL. The UI still loads; connecting needs the router reachable." ;;
    *)   ok "Router responded (HTTP $code)" ;;
  esac
}

start_server() {
  step "Starting development server"
  cd "$PROJECT_DIR"
  local version
  version="$(node -p "require('./package.json').version")"
  detail "Version" "$version"
  [[ -n "$HOST_FLAG" ]] && detail "Network" "Listening on all interfaces"
  if $USE_SIM; then
    printf '\n%s  Open the Local URL below in your browser. Press Ctrl+C to stop the simulator and the UI.%s\n\n' "$C_CYAN" "$C_RESET"
  else
    printf '\n%s  Open the Local URL below in your browser. Press Ctrl+C to stop.%s\n\n' "$C_CYAN" "$C_RESET"
  fi
  # --force clears Vite's dependency cache so a newly extracted version never serves stale modules
  if $USE_SIM; then
    detail "Simulator" "127.0.0.1:$SIM_PORT · UI auto-connects"
    exec npm run dev:sim -- --sim-port "$SIM_PORT" --force ${HOST_FLAG:+"$HOST_FLAG"}
  fi
  detail "Router" "Enter the router IP in Router Connection (empty = /api/router proxy)"
  export ROUTER_URL
  exec npm run dev -- --force ${HOST_FLAG:+"$HOST_FLAG"}
}

main() {
  parse_args "$@"
  banner
  check_requirements
  resolve_source
  install_dependencies
  approve_install_scripts
  check_router
  start_server
}

main "$@"
