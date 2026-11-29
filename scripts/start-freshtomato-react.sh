#!/usr/bin/env bash
# =============================================================================
#  start-freshtomato-react.sh
#
#  Installs and launches the FreshTomato-React development server.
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

# ---- Defaults (overridable via environment or flags) ------------------------
DOWNLOADS_DIR="${DOWNLOADS_DIR:-$HOME/Downloads}"
INSTALL_ROOT="${INSTALL_ROOT:-$HOME/FreshTomato-React}"
ROUTER_URL="${ROUTER_URL:-$DEFAULT_ROUTER_URL}"
ZIP_FILE=""
SOURCE_MODE="auto"        # auto | repo | zip
SKIP_INSTALL=false
KEEP_EXISTING=false
CHECK_ROUTER=true
HOST_FLAG=""

# ---- Output -----------------------------------------------------------------
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  readonly C_RESET=$'\e[0m' C_BOLD=$'\e[1m' C_DIM=$'\e[2m'
  readonly C_RED=$'\e[31m' C_GREEN=$'\e[32m' C_YELLOW=$'\e[33m' C_BLUE=$'\e[34m' C_CYAN=$'\e[36m'
else
  readonly C_RESET='' C_BOLD='' C_DIM='' C_RED='' C_GREEN='' C_YELLOW='' C_BLUE='' C_CYAN=''
fi

STEP=0
readonly TOTAL_STEPS=5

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
  Installs dependencies and starts the $PROJECT_NAME Vite dev server. The UI
  opens in simulator mode; switch to "Live Router" in Router Connection to use
  the proxy to your router.

${C_BOLD}Source${C_RESET}
  -z, --zip FILE          Use this release zip
      --repo              Use the checkout this script belongs to
      --downloads DIR     Where to look for the newest zip   (default: $DOWNLOADS_DIR)
      --install-root DIR  Where zips are extracted           (default: $INSTALL_ROOT)
      --keep              Reuse an already-extracted version instead of replacing it

${C_BOLD}Server${C_RESET}
  -r, --router URL        Router address for the /api/router proxy (default: $ROUTER_URL)
      --host              Listen on all interfaces (open the UI from other devices)
      --no-router-check   Skip the router reachability check
      --skip-install      Don't run npm install / npm ci

${C_BOLD}Other${C_RESET}
  -h, --help              Show this help and exit

${C_BOLD}Environment${C_RESET}
  ROUTER_URL, DOWNLOADS_DIR, INSTALL_ROOT, NO_COLOR, BASH_XTRACE

${C_BOLD}Examples${C_RESET}
  $SCRIPT_NAME                              # checkout, or newest zip in Downloads
  $SCRIPT_NAME ~/Downloads/FreshTomato-React-v2.6.4.zip
  $SCRIPT_NAME --router http://192.168.1.1 --host

${C_BOLD}Exit codes${C_RESET}
  0 success · 2 bad arguments · 3 missing dependency · 4 source not found · 5 install failed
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
      -r|--router)       [[ $# -ge 2 ]] || fail 2 "$1 needs a URL"; ROUTER_URL="$2"; shift 2 ;;
      --host)            HOST_FLAG="--host"; shift ;;
      --no-router-check) CHECK_ROUTER=false; shift ;;
      --skip-install)    SKIP_INSTALL=true; shift ;;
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

  if [[ -z "$ZIP_FILE" ]]; then
    # Newest release zip; legacy freshtomato-ui*.zip names are still recognised
    ZIP_FILE="$(ls -t "$DOWNLOADS_DIR"/[Ff]resh[Tt]omato-[Rr]eact*.zip "$DOWNLOADS_DIR"/freshtomato-ui*.zip 2>/dev/null | head -n 1 || true)"
    [[ -n "$ZIP_FILE" ]] || fail 4 "No $PROJECT_NAME*.zip found in $DOWNLOADS_DIR. Pass one with --zip FILE."
  fi
  [[ -f "$ZIP_FILE" ]] || fail 4 "Zip not found: $ZIP_FILE"
  ok "Using release zip"
  detail "Zip" "$ZIP_FILE"
  extract_zip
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

check_router() {
  step "Checking router"
  detail "Proxy target" "$ROUTER_URL"
  if ! $CHECK_ROUTER; then info "Skipped (--no-router-check)"; return; fi
  if ! command -v curl >/dev/null 2>&1; then info "curl not available; skipping reachability check"; return; fi
  local code
  code="$(curl -s -o /dev/null -m 4 -w '%{http_code}' "$ROUTER_URL/" || true)"
  case "$code" in
    000) warn "No response from $ROUTER_URL. Simulator mode still works; Live mode needs the router reachable." ;;
    *)   ok "Router responded (HTTP $code)" ;;
  esac
}

start_server() {
  step "Starting development server"
  cd "$PROJECT_DIR"
  local version
  version="$(node -p "require('./package.json').version")"
  detail "Version" "$version"
  detail "Mode" "Simulator by default · Live via Router Connection → /api/router"
  [[ -n "$HOST_FLAG" ]] && detail "Network" "Listening on all interfaces"
  printf '\n%s  Open the Local URL below in your browser. Press Ctrl+C to stop.%s\n\n' "$C_CYAN" "$C_RESET"
  export ROUTER_URL
  # --force clears Vite's dependency cache so a newly extracted version never serves stale modules
  exec npm run dev -- --force ${HOST_FLAG:+"$HOST_FLAG"}
}

main() {
  parse_args "$@"
  banner
  check_requirements
  resolve_source
  install_dependencies
  check_router
  start_server
}

main "$@"
