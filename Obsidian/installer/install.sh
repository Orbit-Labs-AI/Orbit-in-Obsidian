#!/usr/bin/env bash
set -euo pipefail
umask 022

EDITIONS="team"
EDITION_DEFAULT="team"
edition_repo_team="Orbit-Labs-AI/Orbit-Tools"
edition_name_team="Orbit Collab"
edition_tag_team="orbit-collab-v"
edition_plugins_team="orbit-identity orbit-board orbit-decisions orbit-comments orbit-notify orbit-sync orbit-projects orbit-tweet-card orbit-split-explorer orbit-diagrams"

build_files=(main.js manifest.json styles.css)
CHECKSUMS="SHA256SUMS"
API_BASE="${ORBIT_INSTALL_API:-https://api.github.com}"
WEB_BASE="${ORBIT_INSTALL_WEB:-https://github.com}"

edition="$EDITION_DEFAULT"
version="latest"
vault=""
vault_open=0
offline=""
dry_run=0
uninstall=0
assume_yes=0
prerelease=0
installing=0
work=""
token=""

say() { printf '%s\n' "$*"; }
warn() { printf 'Orbit installer: %s\n' "$*" >&2; }
die() { warn "$1"; exit "${2:-1}"; }

usage() {
  cat <<'USAGE'
Install the Orbit plugins into an Obsidian vault.

Usage: install.sh [--vault <folder>] [--version <version>|latest] [--pre]
                  [--edition team] [--offline <folder>] [--dry-run] [--uninstall] [--yes]

  --vault <folder>    the vault to install into; without it the vaults that
                      Obsidian knows are listed to choose from
  --version <version> a release such as 0.1.0 or 0.1.0-dev.18 (default: latest)
  --pre               let "latest" also take a pre-release (development build)
  --edition team      the edition to install (team is the only one so far)
  --offline <folder>  install from a folder that holds the release's archives
                      and its SHA256SUMS file instead of downloading
  --dry-run           check everything and print the plan, change nothing
  --uninstall         remove the plugins' program files and disable them;
                      their settings (data.json) stay
  --yes               do not ask; fail instead of prompting

A private repository needs a token: GITHUB_TOKEN or GH_TOKEN, or a signed-in
GitHub CLI (gh auth login).
USAGE
}

cleanup() {
  if [[ -n "$work" && -d "$work" ]]; then rm -rf -- "$work"; fi
}

on_exit() {
  local status=$?
  if [[ $status -ne 0 && $installing -eq 1 ]]; then restore; fi
  cleanup
  exit "$status"
}
trap on_exit EXIT
trap 'exit 130' INT TERM

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault) [[ $# -ge 2 ]] || die "--vault needs a folder."; vault="$2"; shift 2 ;;
    --version) [[ $# -ge 2 ]] || die "--version needs a version."; version="$2"; shift 2 ;;
    --edition) [[ $# -ge 2 ]] || die "--edition needs a name."; edition="$2"; shift 2 ;;
    --offline) [[ $# -ge 2 ]] || die "--offline needs a folder."; offline="$2"; shift 2 ;;
    --pre) prerelease=1; shift ;;
    --dry-run) dry_run=1; shift ;;
    --uninstall) uninstall=1; shift ;;
    --yes|-y) assume_yes=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; die "unknown option $1" ;;
  esac
done

case " $EDITIONS " in
  *" $edition "*) ;;
  *) die "unknown edition $edition (known: $EDITIONS)." ;;
esac
repo_var="edition_repo_$edition"; name_var="edition_name_$edition"; tag_var="edition_tag_$edition"; plugins_var="edition_plugins_$edition"
REPO="${!repo_var}"; PRODUCT="${!name_var}"; TAG_PREFIX="${!tag_var}"
read -r -a plugin_ids <<< "${!plugins_var}"

if [[ "$version" != "latest" && ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  die "the version must look like 0.1.0 or 0.1.0-dev.18, or be latest."
fi
[[ "$API_BASE" == https://* && "$WEB_BASE" == https://* ]] || die "only HTTPS addresses are allowed."

interactive=0
if [[ $assume_yes -eq 0 ]] && { : </dev/tty; } 2>/dev/null; then interactive=1; fi

ask() {
  local prompt="$1" answer=""
  [[ $interactive -eq 1 ]] || return 1
  printf '%s' "$prompt" >/dev/tty
  IFS= read -r answer </dev/tty || return 1
  printf '%s' "$answer"
}

need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required but not installed."; }

os="$(uname -s)"
case "$os" in
  Darwin) config_candidates=("$HOME/Library/Application Support/obsidian/obsidian.json") ;;
  Linux) config_candidates=("${XDG_CONFIG_HOME:-$HOME/.config}/obsidian/obsidian.json" "$HOME/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json" "$HOME/snap/obsidian/current/.config/obsidian/obsidian.json") ;;
  *) die "this installer runs on macOS and Linux; on Windows use install.ps1." ;;
esac

json_engine=""
if command -v python3 >/dev/null 2>&1; then json_engine="python3"
elif [[ "$os" == "Darwin" ]] && command -v osascript >/dev/null 2>&1; then json_engine="osascript"
else die "python3 is required on Linux (it reads Obsidian's JSON files)."
fi

PY_HELPER=$(cat <<'PYTHON'
import json, os, re, sys

def version_key(text):
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?", text)
    if not match:
        return None
    pre = match.group(4)
    parts = []
    for item in (pre.split(".") if pre else []):
        parts.append((0, int(item), "") if item.isdigit() else (1, 0, item))
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)), 0 if pre else 1, tuple(parts))

def load(path, fallback=None):
    if not os.path.exists(path):
        return fallback
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)

def write_list(path, items):
    staged = path + ".orbit-" + str(os.getpid())
    with open(staged, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(items, indent=2, ensure_ascii=False) + "\n")
    os.replace(staged, path)

def plugin_list(path):
    value = load(path, [])
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise SystemExit("not a JSON list of plugin IDs: " + path)
    return value

op, args = sys.argv[1], sys.argv[2:]
if op == "vaults":
    value = load(args[0], {}) or {}
    for entry in (value.get("vaults") or {}).values():
        path = entry.get("path") if isinstance(entry, dict) else None
        if isinstance(path, str) and path and "\n" not in path and "\t" not in path:
            print(("1" if entry.get("open") else "0") + "\t" + path)
elif op == "release":
    prefix, wanted, allow_pre = args[1], args[2], args[3] == "1"
    best = None
    for release in load(args[0], []) or []:
        tag = release.get("tag_name") or ""
        if not tag.startswith(prefix) or release.get("draft"):
            continue
        number = tag[len(prefix):]
        key = version_key(number)
        if key is None:
            continue
        if wanted != "latest":
            if number == wanted:
                best = (key, tag)
            continue
        if release.get("prerelease") and not allow_pre:
            continue
        if best is None or key > best[0]:
            best = (key, tag)
    if best:
        print(best[1])
elif op == "assets":
    release = load(args[0], {}) or {}
    for asset in release.get("assets") or []:
        print(str(asset.get("id")) + "\t" + str(asset.get("name")))
elif op == "manifest":
    value = load(args[0], {}) or {}
    print(str(value.get("id", "")) + "\t" + str(value.get("version", "")))
elif op == "check":
    plugin_list(args[0])
elif op == "enable":
    items = plugin_list(args[0])
    added = [item for item in args[1:] if item not in items]
    if added or not os.path.exists(args[0]):
        write_list(args[0], items + added)
    print(len(added))
elif op == "disable":
    items = plugin_list(args[0])
    kept = [item for item in items if item not in args[1:]]
    if len(kept) != len(items):
        write_list(args[0], kept)
    print(len(items) - len(kept))
else:
    raise SystemExit("unknown operation " + op)
PYTHON
)

JXA_HELPER=$(cat <<'JXA'
ObjC.import("Foundation");
function read(path) {
  const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  return text.isNil() ? null : ObjC.unwrap(text);
}
function load(path, fallback) { const text = read(path); return text === null ? fallback : JSON.parse(text); }
function writeList(path, items) {
  const text = $.NSString.alloc.initWithUTF8String(JSON.stringify(items, null, 2) + "\n");
  if (!text.writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null)) throw new Error("cannot write " + path);
}
function versionKey(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(text);
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split(".") : [] };
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] - b.core[i];
  if (!a.pre.length || !b.pre.length) return (a.pre.length ? 0 : 1) - (b.pre.length ? 0 : 1);
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
function pluginList(path) {
  const value = load(path, []);
  if (!Array.isArray(value) || !value.every(item => typeof item === "string")) throw new Error("not a JSON list of plugin IDs: " + path);
  return value;
}
function run(argv) {
  const op = argv[0], args = argv.slice(1);
  if (op === "vaults") {
    const value = load(args[0], {}) || {};
    return Object.values(value.vaults || {}).filter(entry => entry && typeof entry.path === "string" && entry.path && !/[\n\t]/.test(entry.path))
      .map(entry => (entry.open ? "1" : "0") + "\t" + entry.path).join("\n");
  }
  if (op === "release") {
    const prefix = args[1], wanted = args[2], allowPre = args[3] === "1";
    let best = null;
    for (const release of load(args[0], []) || []) {
      const tag = release.tag_name || "";
      if (!tag.startsWith(prefix) || release.draft) continue;
      const number = tag.slice(prefix.length), key = versionKey(number);
      if (!key) continue;
      if (wanted !== "latest") { if (number === wanted) best = { key, tag }; continue; }
      if (release.prerelease && !allowPre) continue;
      if (!best || compare(key, best.key) > 0) best = { key, tag };
    }
    return best ? best.tag : "";
  }
  if (op === "assets") return ((load(args[0], {}) || {}).assets || []).map(asset => asset.id + "\t" + asset.name).join("\n");
  if (op === "manifest") { const value = load(args[0], {}) || {}; return (value.id || "") + "\t" + (value.version || ""); }
  if (op === "check") { pluginList(args[0]); return ""; }
  if (op === "enable") {
    const exists = read(args[0]) !== null, items = pluginList(args[0]), added = args.slice(1).filter(item => !items.includes(item));
    if (added.length || !exists) writeList(args[0], items.concat(added));
    return String(added.length);
  }
  if (op === "disable") {
    const items = pluginList(args[0]), kept = items.filter(item => !args.slice(1).includes(item));
    if (kept.length !== items.length) writeList(args[0], kept);
    return String(items.length - kept.length);
  }
  throw new Error("unknown operation " + op);
}
JXA
)

json() {
  if [[ "$json_engine" == "python3" ]]; then python3 -c "$PY_HELPER" "$@"
  else osascript -l JavaScript -e "$JXA_HELPER" "$@"
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum -- "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 -- "$1" | awk '{print $1}'
  else die "sha256sum or shasum is required to verify the downloads."
  fi
}

find_token() {
  if [[ -n "${GITHUB_TOKEN:-}" ]]; then token="$GITHUB_TOKEN"; return; fi
  if [[ -n "${GH_TOKEN:-}" ]]; then token="$GH_TOKEN"; return; fi
  if command -v gh >/dev/null 2>&1; then token="$(gh auth token 2>/dev/null || true)"; fi
}

fetch() {
  local url="$1" out="$2" accept="${3:-}"
  [[ "$url" == https://* ]] || die "refusing a non-HTTPS address."
  local -a options=(--fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 --connect-timeout 20 --max-time 600 --output "$out" --header "User-Agent: orbit-installer")
  if [[ -n "$accept" ]]; then options+=(--header "Accept: $accept"); fi
  rm -f -- "$out"
  if [[ -n "$token" && "$url" == "$API_BASE"/* ]]; then
    printf 'header = "Authorization: Bearer %s"\n' "$token" | curl --config - "${options[@]}" "$url" || return 1
  else
    curl "${options[@]}" "$url" || return 1
  fi
  [[ -f "$out" ]]
}

real_dir() { (cd -- "$1" && pwd -P); }

choose_vault() {
  local config="" open path count=0 candidate
  local -a paths=() opens=()
  for candidate in "${config_candidates[@]}"; do
    if [[ -f "$candidate" ]]; then config="$candidate"; break; fi
  done
  if [[ -n "$vault" ]]; then
    [[ -d "$vault" ]] || die "the vault folder $vault does not exist."
    vault="$(real_dir "$vault")"
    if [[ -n "$config" ]]; then
      while IFS=$'\t' read -r open path; do
        [[ -n "$path" && -d "$path" ]] || continue
        if [[ "$(real_dir "$path")" == "$vault" ]]; then vault_open="$open"; fi
      done < <(json vaults "$config")
    fi
    return
  fi
  [[ -n "$config" ]] || die "Obsidian has no vault on this computer yet. Open or create a vault in Obsidian once, or pass --vault <folder>."
  while IFS=$'\t' read -r open path; do
    [[ -n "$path" && -d "$path" ]] || continue
    paths+=("$path"); opens+=("$open"); count=$((count + 1))
  done < <(json vaults "$config")
  [[ $count -gt 0 ]] || die "none of the vaults that Obsidian lists exists on this computer. Pass --vault <folder>."
  say "Vaults that Obsidian knows on this computer:"
  local i
  for ((i = 0; i < count; i++)); do say "  $((i + 1))) ${paths[$i]}"; done
  local pick=""
  if [[ $count -eq 1 ]]; then
    if [[ $interactive -eq 1 ]]; then
      pick="$(ask "Install into this vault? [Y/n] " || true)"
      [[ -z "$pick" || "$pick" =~ ^[Yy] ]] || die "nothing was changed."
    elif [[ $assume_yes -eq 0 ]]; then
      die "pass --vault <folder>, or --yes to take this vault without a question."
    fi
    pick=1
  else
    [[ $interactive -eq 1 ]] || die "several vaults found: pass --vault <folder>."
    pick="$(ask "Number of the vault to install into: " || true)"
    [[ "$pick" =~ ^[0-9]+$ ]] && (( pick >= 1 && pick <= count )) || die "no vault chosen; nothing was changed."
  fi
  vault="$(real_dir "${paths[$((pick - 1))]}")"
  vault_open="${opens[$((pick - 1))]}"
}

obsidian_running() {
  if [[ "$os" == "Darwin" ]]; then pgrep -x Obsidian >/dev/null 2>&1
  else pgrep -ix obsidian >/dev/null 2>&1
  fi
}

wait_for_obsidian() {
  [[ "$vault_open" == "1" ]] || return 0
  local answer
  while obsidian_running; do
    [[ $interactive -eq 1 ]] || die "Obsidian is running with this vault open. Quit Obsidian and run the installer again; nothing was changed." 3
    answer="$(ask "Obsidian is running with this vault open. Quit Obsidian, then press Enter (q stops): " || printf 'q')"
    [[ "$answer" != "q" ]] || die "nothing was changed." 3
  done
}

checked_dir() {
  if [[ -L "$1" ]]; then die "$1 is a symbolic link; refusing to write through it. Nothing was changed."; fi
  if [[ -e "$1" && ! -d "$1" ]]; then die "$1 is not a folder. Nothing was changed."; fi
}

checked_file() {
  if [[ -L "$1" ]]; then die "$1 is a symbolic link; refusing to write through it. Nothing was changed."; fi
  if [[ -e "$1" && ! -f "$1" ]]; then die "$1 is not a regular file. Nothing was changed."; fi
}

created=()
config_created=0
plugins_created=0
restore() {
  warn "the installation failed; putting the vault back as it was."
  local id name
  for id in "${plugin_ids[@]}"; do
    for name in "${build_files[@]}"; do
      rm -f -- "$plugins_dir/$id/.$name.orbit-new"
      if [[ -f "$backup/$id/$name" ]]; then cp -p -- "$backup/$id/$name" "$plugins_dir/$id/$name" 2>/dev/null || true
      elif [[ -d "$backup/$id" || " ${created[*]:-} " == *" $id "* ]]; then rm -f -- "$plugins_dir/$id/$name"; fi
    done
  done
  for id in "${created[@]:-}"; do
    if [[ -n "$id" ]]; then rmdir -- "$plugins_dir/$id" 2>/dev/null || true; fi
  done
  if [[ -f "$backup/community-plugins.json" ]]; then cp -p -- "$backup/community-plugins.json" "$enabled_file"
  elif [[ -f "$backup/.no-community-plugins" ]]; then rm -f -- "$enabled_file"; fi
  if [[ $plugins_created -eq 1 ]]; then rmdir -- "$plugins_dir" 2>/dev/null || true; fi
  if [[ $config_created -eq 1 ]]; then rmdir -- "$config_dir" 2>/dev/null || true; fi
}

need curl
need unzip
need awk
choose_vault
config_dir="$vault/.obsidian"
plugins_dir="$config_dir/plugins"
enabled_file="$config_dir/community-plugins.json"
checked_dir "$config_dir"
checked_dir "$plugins_dir"
checked_file "$enabled_file"
if [[ -f "$enabled_file" ]]; then json check "$enabled_file" >/dev/null || die "$enabled_file is not a list of plugin IDs; fix or remove it. Nothing was changed."; fi
for id in "${plugin_ids[@]}"; do
  checked_dir "$plugins_dir/$id"
  for name in "${build_files[@]}" data.json; do checked_file "$plugins_dir/$id/$name"; done
done
work="$(mktemp -d "${TMPDIR:-/tmp}/orbit-install.XXXXXX")"
chmod 700 "$work"
backup="$work/backup"

if [[ $uninstall -eq 1 ]]; then
  say "$PRODUCT: removing the program files of its plugins from $vault"
  removed=0
  for id in "${plugin_ids[@]}"; do
    for name in "${build_files[@]}"; do
      if [[ -f "$plugins_dir/$id/$name" ]]; then say "  remove $id/$name"; removed=$((removed + 1)); fi
    done
  done
  if [[ $dry_run -eq 1 ]]; then say "Dry run: nothing was changed."; exit 0; fi
  wait_for_obsidian
  if [[ -f "$enabled_file" ]]; then json disable "$enabled_file" "${plugin_ids[@]}" >/dev/null; fi
  for id in "${plugin_ids[@]}"; do
    for name in "${build_files[@]}"; do rm -f -- "$plugins_dir/$id/$name"; done
    rmdir -- "$plugins_dir/$id" 2>/dev/null || true
  done
  say "Removed $removed files and disabled the plugins. Their settings (data.json) were kept."
  exit 0
fi

source_dir="$work/download"
mkdir -p "$source_dir"
tag=""
assets="$work/assets.tsv"
asset_url() {
  local name="$1" id
  if [[ -n "$token" ]]; then
    id="$(awk -F '\t' -v n="$name" '$2 == n {print $1; exit}' "$assets")"
    [[ -n "$id" ]] || return 1
    printf '%s/repos/%s/releases/assets/%s' "$API_BASE" "$REPO" "$id"
  else
    awk -F '\t' -v n="$name" '$2 == n {found = 1} END {exit !found}' "$assets" || return 1
    printf '%s/%s/releases/download/%s/%s' "$WEB_BASE" "$REPO" "$tag" "$name"
  fi
}
if [[ -n "$offline" ]]; then
  [[ -d "$offline" ]] || die "the offline folder $offline does not exist."
  source_dir="$(real_dir "$offline")"
  [[ -f "$source_dir/$CHECKSUMS" ]] || die "$source_dir has no $CHECKSUMS file. Nothing was changed."
  tag="offline"
else
  find_token
  releases="$work/releases.json"
  fetch "$API_BASE/repos/$REPO/releases?per_page=100" "$releases" "application/vnd.github+json" \
    || die "cannot reach $REPO's releases: no network, or a private repository without a token (set GITHUB_TOKEN or run gh auth login). Nothing was changed." 4
  tag="$(json release "$releases" "$TAG_PREFIX" "$version" "$prerelease")"
  if [[ -z "$tag" ]]; then
    hint=""
    if [[ $prerelease -eq 0 && "$version" == "latest" ]]; then hint=" (pass --pre to include development builds)"; fi
    die "no release $version of $PRODUCT in $REPO$hint. Nothing was changed." 4
  fi
  release="$work/release.json"
  fetch "$API_BASE/repos/$REPO/releases/tags/$tag" "$release" "application/vnd.github+json" || die "cannot read release $tag. Nothing was changed." 4
  json assets "$release" > "$assets"
  url="$(asset_url "$CHECKSUMS")" || die "release $tag has no $CHECKSUMS file, so it cannot be verified. Nothing was changed." 4
  fetch "$url" "$source_dir/$CHECKSUMS" "application/octet-stream" || die "cannot download $CHECKSUMS. Nothing was changed." 4
fi

stage="$work/stage"
mkdir -p "$stage"
plan=()
for id in "${plugin_ids[@]}"; do
  line="$(awk -v id="$id" '{name = $2; sub(/^\*/, "", name)} index(name, id "-") == 1 && name ~ /^[0-9A-Za-z.+_-]+\.zip$/ && substr(name, length(id) + 2) ~ /^[0-9]/ {print $1 "\t" name}' "$source_dir/$CHECKSUMS")"
  [[ -n "$line" ]] || die "$CHECKSUMS names no archive of $id. Nothing was changed." 5
  [[ "$(printf '%s\n' "$line" | wc -l | tr -d ' ')" == "1" ]] || die "$CHECKSUMS names more than one archive of $id. Nothing was changed." 5
  expected="${line%%$'\t'*}"; archive="${line#*$'\t'}"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die "$CHECKSUMS has no valid SHA-256 for $archive. Nothing was changed." 5
  if [[ -z "$offline" ]]; then
    url="$(asset_url "$archive")" || die "release $tag lists $archive in $CHECKSUMS but does not carry it. Nothing was changed." 4
    fetch "$url" "$source_dir/$archive" "application/octet-stream" || die "cannot download $archive. Nothing was changed." 4
  fi
  [[ -f "$source_dir/$archive" && ! -L "$source_dir/$archive" ]] || die "$archive is missing. Nothing was changed." 5
  actual="$(sha256_of "$source_dir/$archive")"
  [[ "$actual" == "$expected" ]] || die "$archive does not match its SHA-256 in $CHECKSUMS (expected $expected, got $actual). Nothing was changed." 5
  entries="$(unzip -Z1 -- "$source_dir/$archive" 2>/dev/null)" || die "$archive is not a readable zip archive. Nothing was changed." 5
  while IFS= read -r entry; do
    case "$entry" in
      "$id/"|"$id/main.js"|"$id/manifest.json"|"$id/styles.css") ;;
      *) die "$archive holds an unexpected entry ($entry); refusing it. Nothing was changed." 5 ;;
    esac
  done <<< "$entries"
  if unzip -Z -- "$source_dir/$archive" 2>/dev/null | awk '$1 ~ /^l/ {bad = 1} END {exit !bad}'; then die "$archive holds a symbolic link; refusing it. Nothing was changed." 5; fi
  unzip -q -o -- "$source_dir/$archive" -d "$stage" >/dev/null 2>&1 || die "$archive could not be unpacked. Nothing was changed." 5
  for name in "${build_files[@]}"; do
    [[ -f "$stage/$id/$name" && ! -L "$stage/$id/$name" ]] || die "$archive lacks $name. Nothing was changed." 5
  done
  manifest="$(json manifest "$stage/$id/manifest.json")" || die "$archive carries an unreadable manifest. Nothing was changed." 5
  [[ "${manifest%%$'\t'*}" == "$id" ]] || die "$archive carries the manifest of ${manifest%%$'\t'*}, not $id. Nothing was changed." 5
  plan+=("$id"$'\t'"${manifest#*$'\t'}")
done

say "$PRODUCT ($tag) into $vault:"
for entry in "${plan[@]}"; do
  IFS=$'\t' read -r id plugin_version <<< "$entry"
  if [[ -f "$plugins_dir/$id/manifest.json" ]]; then
    old="$(json manifest "$plugins_dir/$id/manifest.json" 2>/dev/null || printf '\t?')"
    say "  update  $id ${old#*$'\t'} -> $plugin_version"
  else
    say "  install $id $plugin_version"
  fi
done
if [[ $dry_run -eq 1 ]]; then say "Dry run: every archive was verified; nothing was changed."; exit 0; fi

wait_for_obsidian

mkdir -p "$backup"
installing=1
if [[ ! -d "$config_dir" ]]; then mkdir -- "$config_dir"; config_created=1; fi
if [[ ! -d "$plugins_dir" ]]; then mkdir -- "$plugins_dir"; plugins_created=1; fi
if [[ -f "$enabled_file" ]]; then cp -p -- "$enabled_file" "$backup/community-plugins.json"; else : > "$backup/.no-community-plugins"; fi
for entry in "${plan[@]}"; do
  id="${entry%%$'\t'*}"
  if [[ -d "$plugins_dir/$id" ]]; then
    mkdir -p "$backup/$id"
    for name in "${build_files[@]}"; do
      if [[ -f "$plugins_dir/$id/$name" ]]; then cp -p -- "$plugins_dir/$id/$name" "$backup/$id/$name"; fi
    done
  else
    mkdir -- "$plugins_dir/$id"; created+=("$id")
  fi
  for name in "${build_files[@]}"; do
    cp -- "$stage/$id/$name" "$plugins_dir/$id/.$name.orbit-new"
    mv -f -- "$plugins_dir/$id/.$name.orbit-new" "$plugins_dir/$id/$name"
  done
done
enabled="$(json enable "$enabled_file" "${plugin_ids[@]}")"
installing=0

say "Installed ${#plan[@]} plugins of $PRODUCT; $enabled newly enabled. Settings already in the vault were kept."
say "Next: open the vault in Obsidian and, if it asks, trust the vault's plugins. The $PRODUCT guide then opens and takes you through the first steps."
