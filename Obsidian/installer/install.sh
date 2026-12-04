#!/usr/bin/env bash
set -euo pipefail
umask 022

EDITIONS="team personal"
EDITION_DEFAULT="team"
edition_repo_team="Orbit-Labs-AI/Orbit-in-Obsidian"
edition_name_team="Orbit in Obsidian Team"
edition_tag_team="orbit-collab-v"
edition_plugins_team="orbit-identity orbit-board orbit-decisions orbit-comments orbit-notify orbit-sync orbit-projects orbit-tweet-card orbit-split-explorer orbit-diagrams"
edition_refuses_team="orbit-personal orbit-pdf"
edition_other_team="personal"
edition_repo_personal="Orbit-Labs-AI/Orbit-in-Obsidian"
edition_name_personal="Orbit in Obsidian Personal"
edition_tag_personal="orbit-personal-v"
edition_plugins_personal="orbit-personal orbit-board orbit-notify orbit-split-explorer orbit-diagrams orbit-pdf orbit-projects orbit-tweet-card"
edition_default_plugins_personal="orbit-personal orbit-board orbit-notify orbit-split-explorer orbit-diagrams orbit-pdf"
edition_refuses_personal="orbit-identity orbit-sync orbit-decisions orbit-comments"
edition_other_personal="team"

build_files=(main.js manifest.json styles.css)
CHECKSUMS="SHA256SUMS"
API_DEFAULT="https://api.github.com"
WEB_DEFAULT="https://github.com"
API_BASE="${ORBIT_INSTALL_API:-$API_DEFAULT}"
WEB_BASE="${ORBIT_INSTALL_WEB:-$WEB_DEFAULT}"

edition="$EDITION_DEFAULT"
version="latest"
vault=""
offline=""
work=""
token=""
vault_open=0
dry_run=0
uninstall=0
assume_yes=0
prerelease=0
team_vault=0
downgrade=0
with_network=0
installing=0

say() { printf '%s\n' "$*"; }
warn() { printf 'Orbit installer: %s\n' "$*" >&2; }
die() { warn "$1"; exit "${2:-1}"; }
die_u() { die "$1 Nothing was changed." "${2:-1}"; }
usage() { say "Usage: install.sh [--vault <folder>] [--version <ver>|latest] [--pre] [--edition team|personal] [--with-network] [--offline <folder>] [--dry-run] [--uninstall] [--yes] [--downgrade] [--team-vault]"; }

on_exit() {
  local s=$?
  if [[ $s -ne 0 && $installing -eq 1 ]]; then restore; fi
  if [[ -n "$work" && -d "$work" ]]; then rm -rf -- "$work"; fi
  exit "$s"
}
trap on_exit EXIT
trap 'exit 130' INT TERM

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault)
      [[ $# -ge 2 ]] || die "--vault needs a folder."
      vault="$2"; shift 2 ;;
    --version)
      [[ $# -ge 2 ]] || die "--version needs a version."
      version="$2"; shift 2 ;;
    --edition)
      [[ $# -ge 2 ]] || die "--edition needs a name."
      edition="$2"; shift 2 ;;
    --offline)
      [[ $# -ge 2 ]] || die "--offline needs a folder."
      offline="$2"; shift 2 ;;
    --pre) prerelease=1; shift ;;
    --with-network) with_network=1; shift ;;
    --dry-run) dry_run=1; shift ;;
    --uninstall) uninstall=1; shift ;;
    --yes|-y) assume_yes=1; shift ;;
    --downgrade) downgrade=1; shift ;;
    --team-vault) team_vault=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; die "unknown option $1" ;;
  esac
done

[[ " $EDITIONS " == *" $edition "* ]] || die "unknown edition $edition (known: $EDITIONS)."
v_get() { local v="${1}_${2}"; printf '%s' "${!v:-}"; }
REPO="$(v_get edition_repo "$edition")"
PRODUCT="$(v_get edition_name "$edition")"
TAG_PREFIX="$(v_get edition_tag "$edition")"
OTHER_EDITION="$(v_get edition_other "$edition")"
OTHER_PRODUCT="$(v_get edition_name "$OTHER_EDITION")"
REFUSES="$(v_get edition_refuses "$edition")"
default_list="$(v_get edition_default_plugins "$edition")"
if [[ $uninstall -eq 0 && $with_network -eq 0 && -n "$default_list" ]]; then read -r -a plugin_ids <<< "$default_list"
else read -r -a plugin_ids <<< "$(v_get edition_plugins "$edition")"
fi

[[ "$version" == "latest" || "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "the version must look like 0.1.0 or 0.1.0-dev.18, or be latest."
[[ "$API_BASE" == https://* && "$WEB_BASE" == https://* ]] || die "only HTTPS addresses are allowed."
if [[ "$API_BASE" != "$API_DEFAULT" || "$WEB_BASE" != "$WEB_DEFAULT" ]]; then
  warn "using the release addresses $API_BASE and $WEB_BASE (ORBIT_INSTALL_API, ORBIT_INSTALL_WEB)."
fi

work="$(mktemp -d "${TMPDIR:-/tmp}/orbit-install.XXXXXX")"
chmod 700 "$work"
backup="$work/backup"

interactive=0
if [[ $assume_yes -eq 0 ]] && { : </dev/tty; } 2>/dev/null; then interactive=1; fi

ask() {
  local answer=""
  [[ $interactive -eq 1 ]] || return 1
  printf '%s' "$1" >/dev/tty
  IFS= read -r answer </dev/tty || return 1
  printf '%s' "$answer"
}
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required but not installed."; }

os="$(uname -s)"
case "$os" in
  Darwin) config_candidates=("$HOME/Library/Application Support/obsidian/obsidian.json") ;;
  Linux)
    config_candidates=(
      "${XDG_CONFIG_HOME:-$HOME/.config}/obsidian/obsidian.json"
      "$HOME/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json"
      "$HOME/snap/obsidian/current/.config/obsidian/obsidian.json"
    ) ;;
  *) die "this installer runs on macOS and Linux; on Windows use install.ps1." ;;
esac

if command -v python3 >/dev/null 2>&1; then json_engine="python3"
elif [[ "$os" == "Darwin" ]] && command -v osascript >/dev/null 2>&1; then json_engine="osascript"
else die "python3 is required on Linux (it reads Obsidian's JSON files)."
fi

PY_HELPER=$(cat <<'PYTHON'
import json, os, re, sys, zipfile
def vkey(t):
    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?", t)
    if not m: return None
    p = m.group(4)
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)), 0 if p else 1, tuple((0, int(x), "") if x.isdigit() else (1, 0, x) for x in (p.split(".") if p else [])))
def load(p, fb=None):
    if not os.path.exists(p): return fb
    with open(p, encoding="utf-8") as f: return json.load(f)
def write_list(p, items):
    data = (json.dumps(items, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    for _ in range(20):
        st = os.path.join(os.path.dirname(p), ".orbit-list." + os.urandom(8).hex())
        try: fd = os.open(st, flags, 0o644); break
        except FileExistsError: continue
    else: raise SystemExit("cannot create a temporary file next to " + p)
    with os.fdopen(fd, "wb") as s: s.write(data)
    os.replace(st, p)
def plist(p):
    v = load(p, [])
    if not isinstance(v, list) or not all(isinstance(x, str) for x in v): raise SystemExit("not a JSON list of plugin IDs: " + p)
    return v
op, args = sys.argv[1], sys.argv[2:]
if op == "vaults":
    for e in ((load(args[0], {}) or {}).get("vaults") or {}).values():
        p = e.get("path") if isinstance(e, dict) else None
        if isinstance(p, str) and p and "\n" not in p and "\t" not in p: print(("1" if e.get("open") else "0") + "\t" + p)
elif op == "count":
    v = load(args[0], []); print(len(v) if isinstance(v, list) else 0)
elif op == "release":
    pref, want, pre = args[0], args[1], args[2] == "1"
    best = None
    for f in args[3:]:
        for r in load(f, []) or []:
            tag = r.get("tag_name") or ""
            if not tag.startswith(pref) or r.get("draft"): continue
            num = tag[len(pref):]; k = vkey(num)
            if k is None: continue
            if want != "latest":
                if num == want: best = (k, tag)
            elif not (r.get("prerelease") and not pre) and (best is None or k > best[0]): best = (k, tag)
    if best: print(best[1])
elif op == "assets":
    for a in (load(args[0], {}) or {}).get("assets") or []:
        if not isinstance(a, dict): continue
        i, n = a.get("id"), a.get("name")
        if not isinstance(i, bool) and isinstance(i, (int, str)) and re.fullmatch(r"[0-9]+", str(i)) and isinstance(n, str) and re.fullmatch(r"[0-9A-Za-z.+_-]+", n): print(f"{i}\t{n}")
elif op == "compare":
    a, b = vkey(args[0]), vkey(args[1]); print("?" if a is None or b is None else (a > b) - (a < b))
elif op == "manifest":
    v = load(args[0], {}) or {}; print(f"{v.get('id', '')}\t{v.get('version', '')}")
elif op == "check": plist(args[0])
elif op in ("enable", "disable"):
    it = plist(args[0])
    if op == "enable":
        add = [x for x in args[1:] if x not in it]
        if add or not os.path.exists(args[0]): write_list(args[0], it + add)
        print(len(add))
    else:
        kept = [x for x in it if x not in args[1:]]
        if len(kept) != len(it): write_list(args[0], kept)
        print(len(it) - len(kept))
elif op == "unpack":
    arc, pid, stage = args; name = os.path.basename(arc)
    allowed = {pid + "/", pid + "/main.js", pid + "/manifest.json", pid + "/styles.css"}
    try: zf = zipfile.ZipFile(arc)
    except Exception: raise SystemExit(f"{name} is not a readable zip archive. Nothing was changed.")
    with zf:
        for info in zf.infolist():
            if info.filename not in allowed: raise SystemExit(f"{name} holds an unexpected entry ({info.filename}); refusing it. Nothing was changed.")
            if ((info.external_attr >> 16) & 0o170000) == 0o120000: raise SystemExit(f"{name} holds a symbolic link; refusing it. Nothing was changed.")
        out = os.path.join(stage, pid); os.makedirs(out, exist_ok=True)
        for info in zf.infolist():
            if not info.filename.endswith("/"): open(os.path.join(out, os.path.basename(info.filename)), "wb").write(zf.read(info))
else: raise SystemExit("unknown operation " + op)
PYTHON
)

JXA_HELPER=$(cat <<'JXA'
ObjC.import("Foundation");
const read = p => { const t = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null); return t.isNil() ? null : ObjC.unwrap(t); };
const load = (p, fb) => { const t = read(p); return t === null ? fb : JSON.parse(t); };
const writeList = (p, it) => {
  const s = $.NSString.alloc.initWithUTF8String(JSON.stringify(it, null, 2) + "\n");
  if (!s.writeToFileAtomicallyEncodingError(p, true, $.NSUTF8StringEncoding, null)) throw new Error("cannot write " + p);
};
const vkey = t => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(t); return m ? { c: [+m[1], +m[2], +m[3]], p: m[4] ? m[4].split(".") : [] } : null; };
const cmp = (a, b) => {
  for (let i = 0; i < 3; i++) if (a.c[i] !== b.c[i]) return a.c[i] - b.c[i];
  if (!a.p.length || !b.p.length) return (a.p.length ? 0 : 1) - (b.p.length ? 0 : 1);
  for (let i = 0; i < Math.max(a.p.length, b.p.length); i++) {
    const x = a.p[i], y = b.p[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny && +x !== +y) return +x - +y;
    if (nx !== ny) return nx ? -1 : 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};
const plist = p => { const v = load(p, []); if (!Array.isArray(v) || !v.every(x => typeof x === "string")) throw new Error("not a JSON list of plugin IDs: " + p); return v; };
function run(argv) {
  const op = argv[0], args = argv.slice(1);
  if (op === "vaults") {
    return Object.values((load(args[0], {}) || {}).vaults || {})
      .filter(e => e && typeof e.path === "string" && e.path && !/[\n\t]/.test(e.path))
      .map(e => (e.open ? "1" : "0") + "\t" + e.path)
      .join("\n");
  }
  if (op === "count") { const v = load(args[0], []); return String(Array.isArray(v) ? v.length : 0); }
  if (op === "release") {
    const [pref, want, pre] = [args[0], args[1], args[2] === "1"]; let best = null;
    for (const f of args.slice(3)) for (const r of load(f, []) || []) {
      const tag = r.tag_name || ""; if (!tag.startsWith(pref) || r.draft) continue;
      const num = tag.slice(pref.length), k = vkey(num); if (!k) continue;
      if (want !== "latest") { if (num === want) best = { k, tag }; }
      else if (!(r.prerelease && !pre) && (!best || cmp(k, best.k) > 0)) best = { k, tag };
    }
    return best ? best.tag : "";
  }
  if (op === "assets") {
    return ((load(args[0], {}) || {}).assets || [])
      .filter(a => a && (typeof a.id === "number" || typeof a.id === "string") && /^[0-9]+$/.test(String(a.id)) && typeof a.name === "string" && /^[0-9A-Za-z.+_-]+$/.test(a.name))
      .map(a => a.id + "\t" + a.name)
      .join("\n");
  }
  if (op === "compare") { const a = vkey(args[0]), b = vkey(args[1]); return a && b ? String(Math.sign(cmp(a, b))) : "?"; }
  if (op === "manifest") { const v = load(args[0], {}) || {}; return (v.id || "") + "\t" + (v.version || ""); }
  if (op === "check") { plist(args[0]); return ""; }
  if (op === "enable") {
    const ex = read(args[0]) !== null;
    const it = plist(args[0]);
    const add = args.slice(1).filter(x => !it.includes(x));
    if (add.length || !ex) writeList(args[0], it.concat(add));
    return String(add.length);
  }
  if (op === "disable") {
    const it = plist(args[0]);
    const kept = it.filter(x => !args.slice(1).includes(x));
    if (kept.length !== it.length) writeList(args[0], kept);
    return String(it.length - kept.length);
  }
  throw new Error("unknown operation " + op);
}
JXA
)

json() {
  if [[ "$json_engine" == "python3" ]]; then (cd -- "$work" && python3 -I -c "$PY_HELPER" "$@")
  else (cd -- "$work" && osascript -l JavaScript -e "$JXA_HELPER" "$@")
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum -- "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 -- "$1" | awk '{print $1}'
  else die "sha256sum or shasum is required to verify the downloads."
  fi
}

find_token() {
  if [[ "$API_BASE" != "$API_DEFAULT" && "${ORBIT_INSTALL_SEND_TOKEN:-}" != "1" ]]; then
    warn "no token is sent to $API_BASE: it is not api.github.com."
    return 0
  fi
  token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
  if [[ -z "$token" ]] && command -v gh >/dev/null 2>&1; then token="$(gh auth token 2>/dev/null || true)"; fi
  return 0
}

fetch() {
  local url="$1" out="$2" accept="${3:-}"
  [[ "$url" == https://* ]] || die "refusing a non-HTTPS address."
  local -a opts=(--fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 --connect-timeout 20 --max-time 600 --output "$out" --header "User-Agent: orbit-installer")
  if [[ -n "$accept" ]]; then opts+=(--header "Accept: $accept"); fi
  rm -f -- "$out"
  if [[ -n "$token" && "$url" == "$API_BASE"/* ]]; then printf 'header = "Authorization: Bearer %s"\n' "$token" | curl --config - "${opts[@]}" "$url" || return 1
  else curl "${opts[@]}" "$url" || return 1
  fi
  [[ -f "$out" ]]
}

real_dir() { (cd -- "$1" && pwd -P); }

choose_vault() {
  local config="" open path count=0 c
  local -a paths=() opens=()
  for c in "${config_candidates[@]}"; do if [[ -f "$c" ]]; then config="$c"; break; fi; done
  if [[ -n "$vault" ]]; then
    [[ -d "$vault" ]] || die "the vault folder $vault does not exist."
    vault="$(real_dir "$vault")"
    if [[ -n "$config" ]]; then
      while IFS=$'\t' read -r open path; do
        if [[ -n "$path" && -d "$path" && "$(real_dir "$path")" == "$vault" ]]; then vault_open="$open"; fi
      done < <(json vaults "$config")
    fi
    return 0
  fi
  [[ -n "$config" ]] || die "Obsidian has no vault on this computer yet. Open or create a vault in Obsidian once, or pass --vault <folder>."
  while IFS=$'\t' read -r open path; do
    if [[ -n "$path" && -d "$path" ]]; then paths+=("$path"); opens+=("$open"); count=$((count + 1)); fi
  done < <(json vaults "$config")
  [[ $count -gt 0 ]] || die "none of the vaults that Obsidian lists exists on this computer. Pass --vault <folder>."
  say "Vaults that Obsidian knows on this computer:"
  for ((i = 0; i < count; i++)); do say "  $((i + 1))) ${paths[$i]}"; done
  local pick=1
  if [[ $count -eq 1 ]]; then
    if [[ $interactive -eq 1 ]]; then pick="$(ask "Install into this vault? [Y/n] " || true)"; [[ -z "$pick" || "$pick" =~ ^[Yy] ]] || die "nothing was changed."; pick=1
    elif [[ $assume_yes -eq 0 ]]; then die "pass --vault <folder>, or --yes to take this vault without a question."
    fi
  else
    [[ $interactive -eq 1 ]] || die "several vaults found: pass --vault <folder>."
    pick="$(ask "Number of the vault to install into: " || true)"
    [[ "$pick" =~ ^[0-9]+$ ]] && (( pick >= 1 && pick <= count )) || die "no vault chosen; nothing was changed."
  fi
  vault="$(real_dir "${paths[$((pick - 1))]}")"; vault_open="${opens[$((pick - 1))]}"
}

wait_for_obsidian() {
  [[ "$vault_open" == "1" ]] || return 0
  local ans flag="-ix" name="obsidian"
  if [[ "$os" == "Darwin" ]]; then flag="-x"; name="Obsidian"; fi
  while pgrep "$flag" "$name" >/dev/null 2>&1; do
    [[ $interactive -eq 1 ]] || die "Obsidian is running with this vault open. Quit Obsidian and run the installer again; nothing was changed." 3
    ans="$(ask "Obsidian is running with this vault open. Quit Obsidian, then press Enter (q stops): " || printf 'q')"
    [[ "$ans" != "q" ]] || die "nothing was changed." 3
  done
}

checked() {
  [[ ! -L "$2" ]] || die_u "$2 is a symbolic link; refusing to write through it."
  if [[ "$1" == "d" ]]; then [[ ! -e "$2" || -d "$2" ]] || die_u "$2 is not a folder."
  else [[ ! -e "$2" || -f "$2" ]] || die_u "$2 is not a regular file."
  fi
}

team_vault_reason() {
  local s f
  for s in Tools tools; do for f in sync.json collaboration-plugins.json; do
    if [[ -e "$vault/$s/obsidian/$f" || -L "$vault/$s/obsidian/$f" ]]; then printf '%s' "$s/obsidian/$f"; return 0; fi
  done; done
  if [[ -d "$vault/.git/orbit-sync" ]]; then printf '%s' ".git/orbit-sync"; return 0; fi
  return 1
}

check_paths() {
  checked d "$config_dir"; checked d "$plugins_dir"; checked f "$enabled_file"
  if [[ -f "$enabled_file" ]]; then json check "$enabled_file" >/dev/null || die_u "$enabled_file is not a list of plugin IDs; fix or remove it."; fi
  local id name
  for id in "${plugin_ids[@]}"; do
    checked d "$plugins_dir/$id"
    for name in "${build_files[@]}" data.json; do checked f "$plugins_dir/$id/$name"; done
  done
}

put_file() {
  local dir="${2%/*}" tmp
  checked d "$dir"; checked f "$2"
  tmp="$(mktemp "$dir/.orbit-new.XXXXXX")" || die "cannot create a temporary file in $dir."
  staged_files+=("$tmp")
  cat -- "$1" > "$tmp"
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$2"
  [[ -f "$2" && ! -L "$2" ]] || die "$2 is not a regular file after the copy; refusing it."
}

unpack_archive() {
  local arc="$1" id="$2" msg entries entry
  if [[ "$json_engine" == "python3" ]]; then msg="$(json unpack "$arc" "$id" "$stage" 2>&1)" || die "$msg" 5; return; fi
  if entries="$(unzip -Z1 -- "$arc" 2>/dev/null)"; then
    unzip -Z -- "$arc" 2>/dev/null | awk '$1 ~ /^l/ {bad = 1} END {exit !bad}' && die_u "${arc##*/} holds a symbolic link; refusing it." 5
  else
    entries="$(unzip -l -- "$arc" 2>/dev/null | awk 'NR > 3 && NF >= 4 && $1 ~ /^[0-9]+$/ {print $4}')" || die_u "${arc##*/} is not a readable zip archive." 5
    [[ -n "$entries" ]] || die_u "${arc##*/} is not a readable zip archive." 5
  fi
  while IFS= read -r entry; do
    case "$entry" in "$id/"|"$id/main.js"|"$id/manifest.json"|"$id/styles.css") ;; *) die_u "${arc##*/} holds an unexpected entry ($entry); refusing it." 5 ;; esac
  done <<< "$entries"
  unzip -q -o -- "$arc" -d "$stage" >/dev/null 2>&1 || die_u "${arc##*/} could not be unpacked." 5
}

created=(); staged_files=(); config_created=0; plugins_created=0
restore() {
  warn "the installation failed; putting the vault back as it was."
  local id name file
  for file in "${staged_files[@]:-}"; do if [[ -n "$file" ]]; then rm -f -- "$file"; fi; done
  for id in "${plugin_ids[@]}"; do for name in "${build_files[@]}"; do
    if [[ -f "$backup/$id/$name" ]]; then rm -f -- "$plugins_dir/$id/$name"; cp -p -- "$backup/$id/$name" "$plugins_dir/$id/$name" 2>/dev/null || true
    elif [[ -d "$backup/$id" || " ${created[*]:-} " == *" $id "* ]]; then rm -f -- "$plugins_dir/$id/$name"; fi
  done; done
  for id in "${created[@]:-}"; do if [[ -n "$id" ]]; then rmdir -- "$plugins_dir/$id" 2>/dev/null || true; fi; done
  if [[ -f "$backup/community-plugins.json" ]]; then rm -f -- "$enabled_file"; cp -p -- "$backup/community-plugins.json" "$enabled_file"
  elif [[ -f "$backup/.no-community-plugins" ]]; then rm -f -- "$enabled_file"; fi
  if [[ $plugins_created -eq 1 ]]; then rmdir -- "$plugins_dir" 2>/dev/null || true; fi
  if [[ $config_created -eq 1 ]]; then rmdir -- "$config_dir" 2>/dev/null || true; fi
}

need curl
need awk
[[ "$json_engine" == "python3" ]] || need unzip
choose_vault
config_dir="$vault/.obsidian"
plugins_dir="$config_dir/plugins"
enabled_file="$config_dir/community-plugins.json"
check_paths
team_reason="$(team_vault_reason || true)"
if [[ -n "$team_reason" && "$edition" != "team" ]]; then
  die_u "this is a team vault ($team_reason): $PRODUCT is for one person's vault and is never mixed with Orbit in Obsidian Team."
fi
for id in $REFUSES; do
  if [[ -e "$plugins_dir/$id" || -L "$plugins_dir/$id" ]]; then
    hint=""
    if [[ "$edition" == "personal" && "$id" == "orbit-identity" ]]; then
      hint=" (orbit-identity is also the record service of Orbit Personal 0.0.1, whose own install.mjs updates such a vault)"
    fi
    die "this vault runs $OTHER_PRODUCT: it has the plugin $id$hint. $PRODUCT is never installed beside $OTHER_PRODUCT, "\
"and removing it here would delete plugins that both editions share. Nothing was changed. "\
"Keep $OTHER_PRODUCT in this vault, or remove it first with its own installer (--edition $OTHER_EDITION --uninstall) and run this one again."
  fi
done
if [[ -n "$team_reason" ]]; then
  if [[ $uninstall -ne 0 ]]; then
    die_u "this is a team vault ($team_reason): Orbit Sync shares its plugins with the whole team, "\
"so the installer removes nothing here; a maintainer changes the team's plugins for everyone."
  fi
  if [[ $team_vault -ne 1 ]]; then
    die "this is a team vault ($team_reason): Orbit Sync brings the team's plugins and keeps every device on the team's build. "\
"Nothing was changed. A maintainer who means to replace the team's builds here passes --team-vault."
  fi
  warn "team vault ($team_reason): installing because of --team-vault; Orbit Sync will share these builds and the plugin list with the team."
fi

if [[ $uninstall -eq 1 ]]; then
  say "$PRODUCT: removing the program files of its plugins from $vault"
  removed=0
  for id in "${plugin_ids[@]}"; do for name in "${build_files[@]}"; do
    if [[ -f "$plugins_dir/$id/$name" ]]; then say "  remove $id/$name"; removed=$((removed + 1)); fi
  done; done
  if [[ $dry_run -eq 1 ]]; then say "Dry run: nothing was changed."; exit 0; fi
  wait_for_obsidian; check_paths
  if [[ -f "$enabled_file" ]]; then json disable "$enabled_file" "${plugin_ids[@]}" >/dev/null; fi
  for id in "${plugin_ids[@]}"; do
    for name in "${build_files[@]}"; do rm -f -- "$plugins_dir/$id/$name"; done
    rmdir -- "$plugins_dir/$id" 2>/dev/null || true
  done
  say "Removed $removed files and disabled the plugins. Their settings (data.json) were kept."
  exit 0
fi

source_dir="$work/download"; mkdir -p "$source_dir"; tag=""; assets="$work/assets.tsv"
asset_url() {
  local id
  if [[ -n "$token" ]]; then
    id="$(awk -F '\t' -v n="$1" '$2 == n {print $1; exit}' "$assets")"; [[ -n "$id" ]] || return 1
    printf '%s/repos/%s/releases/assets/%s' "$API_BASE" "$REPO" "$id"
  else
    awk -F '\t' -v n="$1" '$2 == n {f = 1} END {exit !f}' "$assets" || return 1
    printf '%s/%s/releases/download/%s/%s' "$WEB_BASE" "$REPO" "$tag" "$1"
  fi
}

if [[ -n "$offline" ]]; then
  [[ -d "$offline" ]] || die "the offline folder $offline does not exist."
  source_dir="$(real_dir "$offline")"
  [[ -f "$source_dir/$CHECKSUMS" ]] || die_u "$source_dir has no $CHECKSUMS file."
  tag="offline"
else
  find_token
  release="$work/release.json"
  if [[ "$version" != "latest" ]]; then
    tag="${TAG_PREFIX}${version}"
    fetch "$API_BASE/repos/$REPO/releases/tags/$tag" "$release" "application/vnd.github+json" || die_u "no release $version of $PRODUCT in $REPO." 4
  else
    pages=()
    for p in $(seq 1 20); do
      pf="$work/releases-$p.json"
      fetch "$API_BASE/repos/$REPO/releases?per_page=100&page=$p" "$pf" "application/vnd.github+json" \
        || die_u "cannot reach $REPO's releases: no network, or a private repository without a token (set GITHUB_TOKEN or run gh auth login)." 4
      pages+=("$pf")
      if [[ "$(json count "$pf")" -lt 100 ]]; then break; fi
    done
    tag="$(json release "$TAG_PREFIX" "$version" "$prerelease" "${pages[@]}")"
    if [[ -z "$tag" ]]; then
      hint=""
      if [[ $prerelease -eq 0 ]]; then hint=" (pass --pre to include development builds)"; fi
      die_u "no release $version of $PRODUCT in $REPO$hint." 4
    fi
    fetch "$API_BASE/repos/$REPO/releases/tags/$tag" "$release" "application/vnd.github+json" || die_u "cannot read release $tag." 4
  fi
  json assets "$release" > "$assets"
  url="$(asset_url "$CHECKSUMS")" || die_u "release $tag has no $CHECKSUMS file, so it cannot be verified." 4
  fetch "$url" "$source_dir/$CHECKSUMS" "application/octet-stream" || die_u "cannot download $CHECKSUMS." 4
fi

stage="$work/stage"; mkdir -p "$stage"; plan=()
for id in "${plugin_ids[@]}"; do
  line="$(awk -v id="$id" '{n = $2; sub(/^\*/, "", n)} index(n, id "-") == 1 && n ~ /^[0-9A-Za-z.+_-]+\.zip$/ && substr(n, length(id) + 2) ~ /^[0-9]/ {print $1 "\t" n}' "$source_dir/$CHECKSUMS")"
  [[ -n "$line" ]] || die_u "$CHECKSUMS names no archive of $id." 5
  [[ "$(printf '%s\n' "$line" | wc -l | tr -d ' ')" == "1" ]] || die_u "$CHECKSUMS names more than one archive of $id." 5
  expected="${line%%$'\t'*}"; archive="${line#*$'\t'}"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die_u "$CHECKSUMS has no valid SHA-256 for $archive." 5
  if [[ -z "$offline" ]]; then
    url="$(asset_url "$archive")" || die_u "release $tag lists $archive in $CHECKSUMS but does not carry it." 4
    fetch "$url" "$source_dir/$archive" "application/octet-stream" || die_u "cannot download $archive." 4
  fi
  [[ -f "$source_dir/$archive" && ! -L "$source_dir/$archive" ]] || die_u "$archive is missing." 5
  actual="$(sha256_of "$source_dir/$archive")"
  [[ "$actual" == "$expected" ]] || die_u "$archive does not match its SHA-256 in $CHECKSUMS (expected $expected, got $actual)." 5
  unpack_archive "$source_dir/$archive" "$id"
  for name in "${build_files[@]}"; do [[ -f "$stage/$id/$name" && ! -L "$stage/$id/$name" ]] || die_u "$archive lacks $name." 5; done
  manifest="$(json manifest "$stage/$id/manifest.json")" || die_u "$archive carries an unreadable manifest." 5
  [[ "${manifest%%$'\t'*}" == "$id" ]] || die_u "$archive carries the manifest of ${manifest%%$'\t'*}, not $id." 5
  plan+=("$id"$'\t'"${manifest#*$'\t'}")
done

say "$PRODUCT ($tag) into $vault:"
older=""
for entry in "${plan[@]}"; do
  IFS=$'\t' read -r id pv <<< "$entry"
  if [[ -f "$plugins_dir/$id/manifest.json" ]]; then
    old="$(json manifest "$plugins_dir/$id/manifest.json" 2>/dev/null || printf '\t?')"; ov="${old#*$'\t'}"
    if [[ "$(json compare "$pv" "$ov" 2>/dev/null || true)" == "-1" ]]; then say "  downgrade $id $ov -> $pv"; older="$older${older:+, }$id $ov -> $pv"
    else say "  update  $id $ov -> $pv"
    fi
  else say "  install $id $pv"
  fi
done
say "Every archive matches $CHECKSUMS. The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them."
[[ -z "$older" || $downgrade -eq 1 ]] || die_u "the release is older than what the vault has ($older). Pass --downgrade to install it anyway."
if [[ $dry_run -eq 1 ]]; then say "Dry run: every archive was verified; nothing was changed."; exit 0; fi

wait_for_obsidian; check_paths
mkdir -p "$backup"; installing=1
if [[ ! -d "$config_dir" ]]; then mkdir -- "$config_dir"; config_created=1; fi
if [[ ! -d "$plugins_dir" ]]; then mkdir -- "$plugins_dir"; plugins_created=1; fi
if [[ -f "$enabled_file" ]]; then cp -p -- "$enabled_file" "$backup/community-plugins.json"; else : > "$backup/.no-community-plugins"; fi
for entry in "${plan[@]}"; do
  id="${entry%%$'\t'*}"
  if [[ -d "$plugins_dir/$id" ]]; then
    mkdir -p "$backup/$id"
    for name in "${build_files[@]}"; do if [[ -f "$plugins_dir/$id/$name" ]]; then cp -p -- "$plugins_dir/$id/$name" "$backup/$id/$name"; fi; done
  else mkdir -- "$plugins_dir/$id"; created+=("$id")
  fi
  for name in "${build_files[@]}"; do put_file "$stage/$id/$name" "$plugins_dir/$id/$name"; done
done
enabled="$(json enable "$enabled_file" "${plugin_ids[@]}")"
installing=0

say "Installed ${#plan[@]} plugins of $PRODUCT; $enabled newly enabled. Settings already in the vault were kept."
say "Next: open the vault in Obsidian and, if it asks, trust the vault's plugins. The $PRODUCT guide then opens and takes you through the first steps."
