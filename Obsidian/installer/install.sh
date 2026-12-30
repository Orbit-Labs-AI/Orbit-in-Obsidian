#!/usr/bin/env bash
set -euo pipefail
umask 022

EDITIONS="orbit team personal"
EDITION_DEFAULT="orbit"
PINNED_RELEASE=""
BUNDLED=0
edition_repo_orbit="Orbit-Labs-AI/Orbit-in-Obsidian"
edition_name_orbit="Orbit in Obsidian"
edition_tag_orbit="orbit-v"
edition_plugins_orbit="orbit"
edition_refuses_orbit="orbit-identity orbit-board orbit-decisions orbit-comments orbit-notify orbit-sync orbit-projects orbit-tweet-card orbit-split-explorer orbit-diagrams orbit-personal orbit-pdf orbit-collab"
edition_other_orbit=""
edition_repo_team="Orbit-Labs-AI/Orbit-in-Obsidian"
edition_name_team="Orbit in Obsidian Team"
edition_tag_team="orbit-collab-v"
edition_plugins_team="orbit-identity orbit-board orbit-decisions orbit-comments orbit-notify orbit-sync orbit-projects orbit-tweet-card orbit-split-explorer orbit-diagrams"
edition_refuses_team="orbit-personal orbit-pdf"
edition_refuses_enabled_team="orbit"
edition_other_team="personal"
edition_repo_personal="Orbit-Labs-AI/Orbit-in-Obsidian"
edition_name_personal="Orbit in Obsidian Personal"
edition_tag_personal="orbit-personal-v"
edition_plugins_personal="orbit-personal orbit-board orbit-notify orbit-split-explorer orbit-diagrams orbit-pdf orbit-projects orbit-tweet-card"
edition_default_plugins_personal="orbit-personal orbit-board orbit-notify orbit-split-explorer orbit-diagrams orbit-pdf"
edition_refuses_personal="orbit-identity orbit-sync orbit-decisions orbit-comments"
edition_refuses_enabled_personal="orbit"
edition_other_personal="team"

build_files=(manifest.json styles.css main.js)
CHECKSUMS="SHA256SUMS"
API_DEFAULT="https://api.github.com"
WEB_DEFAULT="https://github.com"
API_BASE="${ORBIT_INSTALL_API:-$API_DEFAULT}"
WEB_BASE="${ORBIT_INSTALL_WEB:-$WEB_DEFAULT}"

edition="$EDITION_DEFAULT"
pinned="$PINNED_RELEASE"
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
preserved_list=0
shared_list=0

say() { printf '%s\n' "$*"; }
warn() { printf 'Orbit installer: %s\n' "$*" >&2; }
die() { warn "$1"; exit "${2:-1}"; }
die_u() { die "$1 Nothing was changed." "${2:-1}"; }
orbit_info() {
  say "Orbit in Obsidian is one plugin with PDF export. Team spaces require Git."
  say "Use a new, empty test vault for development builds. The installer leaves Orbit/ and Orbit-Ob/ untouched."
}
usage() {
  say "Usage: install.sh [--vault <folder>] [--version <ver>|latest] [--pre] [--edition orbit|team|personal] [--with-network] [--offline <folder>] [--dry-run] [--uninstall] [--yes] [--downgrade] [--team-vault]"
  say "Default: $EDITION_DEFAULT. Use team or personal only for legacy releases."
  if [[ "$EDITION_DEFAULT" == "orbit" ]]; then orbit_info; fi
}

on_exit() {
  trap '' INT TERM HUP
  trap - EXIT
  local s=$1 keep=0
  if [[ $installing -eq 1 ]]; then
    if restore; then
      if [[ $preserved_list -eq 1 ]]; then warn "the operation failed; the previous plugins were restored, keeping the concurrent changes in $enabled_file."
      else warn "the operation failed; the previous installation was restored."
      fi
    else keep=1; warn "could not restore every file; recover the originals from $backup"
    fi
    if [[ $s -eq 0 ]]; then s=1; fi
  fi
  if [[ $keep -eq 0 && -n "$work" && -d "$work" ]]; then rm -rf -- "$work" || warn "cannot remove $work."; fi
  exit "$s"
}
trap 'on_exit "$?"' EXIT
trap 'on_exit 130' INT TERM HUP

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault)
      [[ $# -ge 2 ]] || die "--vault needs a folder."
      vault="$2"; shift 2 ;;
    --version)
      [[ $# -ge 2 ]] || die "--version needs a version."
      version="$2"; pinned=""; shift 2 ;;
    --edition)
      [[ $# -ge 2 ]] || die "--edition needs a name."
      edition="$2"; shift 2 ;;
    --offline)
      [[ $# -ge 2 ]] || die "--offline needs a folder."
      offline="$2"; shift 2 ;;
    --pre) prerelease=1; pinned=""; shift ;;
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

if [[ $BUNDLED -eq 1 ]]; then
  [[ "$edition" == "orbit" && "$pinned" == "$PINNED_RELEASE" ]] || die_u "This offline installer installs only $PINNED_RELEASE."
  if [[ -z "$offline" ]]; then offline="$(dirname -- "${BASH_SOURCE[0]}")"; fi
fi

[[ " $EDITIONS " == *" $edition "* ]] || die "unknown edition $edition (known: $EDITIONS)."
v_get() { local v="${1}_${2}"; printf '%s' "${!v:-}"; }
REPO="$(v_get edition_repo "$edition")"
PRODUCT="$(v_get edition_name "$edition")"
TAG_PREFIX="$(v_get edition_tag "$edition")"
OTHER_EDITION="$(v_get edition_other "$edition")"
OTHER_PRODUCT="$(v_get edition_name "$OTHER_EDITION")"
ORBIT_PRODUCT="$edition_name_orbit"
REFUSES="$(v_get edition_refuses "$edition")"
REFUSES_ENABLED="$(v_get edition_refuses_enabled "$edition")"
EXCLUSIVE="$(v_get edition_refuses "$OTHER_EDITION")"
default_list="$(v_get edition_default_plugins "$edition")"
personal_hint=""
if [[ "$edition" == "personal" ]]; then personal_hint=" For a trusted single-archive Personal release, unpack it separately and follow its README for install.mjs instead."
elif [[ "$edition" == "orbit" ]]; then personal_hint=" Use the Orbit package with SHA256SUMS, not a legacy single-archive release."
fi
if [[ $with_network -eq 0 && -n "$default_list" ]]; then read -r -a plugin_ids <<< "$default_list"
else read -r -a plugin_ids <<< "$(v_get edition_plugins "$edition")"
fi

if [[ "$pinned" == "$TAG_PREFIX"* ]]; then version="${pinned#"$TAG_PREFIX"}"; fi
[[ "$version" == "latest" || "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "the version must look like 0.1.0 or 0.1.0-dev.24, or be latest."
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

usable_python() {
  local python
  python="$(command -v python3)" || return 1
  if [[ "$os" == "Darwin" && "$python" == "/usr/bin/python3" ]]; then xcode-select -p >/dev/null 2>&1 || return 1; fi
  (cd -- "$work" && python3 -I -c 'import json, zipfile') >/dev/null 2>&1
}

if usable_python; then json_engine="python3"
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
elif op == "field":
    v = load(args[0], {})
    if not isinstance(v, dict): raise SystemExit(1)
    x = v.get(args[1], "")
    print(x if isinstance(x, str) else "")
elif op == "descriptor":
    d, m, arc = load(args[0]), load(args[1]), args[2]
    files = {args[i]: {"size": int(args[i+1]), "sha256": args[i+2]} for i in range(2, len(args), 3)}
    v = m["version"]
    if (type(d["schema"]) is not int or d["schema"] != 1 or d["tag"] != "orbit-v" + v
        or d["prerelease"] is not ("-" in v) or d["archive"] != arc or arc != "orbit-" + v + ".zip"
        or any(not m[k] or d[k] != m[k] for k in ("id", "name", "version", "minAppVersion"))
        or d["assets"][arc] != files.pop(arc) or d["pluginFiles"] != files):
        raise SystemExit(1)
elif op == "check":
    it = plist(args[0]); print(next((x for x in args[1:] if x in it), ""))
elif op == "matches":
    it = plist(args[0])
    for x in it:
        if any(x.startswith(p[:-1]) if p.endswith("*") else x == p for p in args[1:]): print(x)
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
  if (op === "field") { const v = load(args[0], null); if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object"); const x = v[args[1]]; return typeof x === "string" ? x : ""; }
  if (op === "descriptor") {
    const d = load(args[0]), m = load(args[1]), arc = args[2], v = m.version;
    if (d.schema !== 1 || d.tag !== "orbit-v" + v || d.prerelease !== v.includes("-") ||
        d.archive !== arc || arc !== "orbit-" + v + ".zip" || Object.keys(d.pluginFiles).length !== 3 ||
        ["id", "name", "version", "minAppVersion"].some(k => !m[k] || d[k] !== m[k])) throw new Error("Invalid release.json");
    for (let i = 2; i < args.length; i += 3) {
      const r = (i === 2 ? d.assets : d.pluginFiles)[args[i]];
      if (Object.keys(r).length !== 2 || r.size !== Number(args[i+1]) || r.sha256 !== args[i+2]) throw new Error("Invalid digest in release.json");
    }
    return "";
  }
  if (op === "check") { const it = plist(args[0]); return args.slice(1).find(x => it.includes(x)) || ""; }
  if (op === "matches") { const it = plist(args[0]), ps = args.slice(1); return it.filter(x => ps.some(p => p.endsWith("*") ? x.startsWith(p.slice(0, -1)) : x === p)).join("\n"); }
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
  local config open path count=0 found=0 i
  local -a paths=() opens=()
  if [[ -n "$vault" ]]; then
    [[ -d "$vault" ]] || die "the vault folder $vault does not exist."
    vault="$(real_dir "$vault")"
  fi
  for config in "${config_candidates[@]}"; do
    [[ -f "$config" ]] || continue
    found=1
    json vaults "$config" > "$work/vaults" || die_u "cannot read the vault list in $config."
    while IFS=$'\t' read -r open path; do
      [[ -n "$path" && -d "$path" ]] || continue
      if [[ -n "$vault" ]]; then
        if [[ "$open" == 1 && "$path" -ef "$vault" ]]; then vault_open=1; fi
        continue
      fi
      for ((i = 0; i < count; i++)); do
        if [[ "$path" -ef "${paths[$i]}" ]]; then break; fi
      done
      if [[ $i -eq $count ]]; then paths+=("$path"); opens+=("$open"); count=$((count + 1))
      elif [[ "$open" == 1 ]]; then opens[$i]=1
      fi
    done < "$work/vaults"
  done
  if [[ -n "$vault" ]]; then
    if [[ "$os" == Linux && $found -eq 0 ]]; then vault_open=unknown; fi
    return 0
  fi
  [[ $found -eq 1 ]] || die "Obsidian has no vault on this computer yet. Open or create a vault in Obsidian once, or pass --vault <folder>."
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

obsidian_running() {
  if [[ "$os" == "Darwin" ]]; then pgrep -x Obsidian >/dev/null 2>&1; return; fi
  if [[ "$vault_open" == 1 ]] && pgrep -ix obsidian >/dev/null 2>&1; then return 0; fi
  local packaged apps
  packaged="$(ps -eww -o args= | awk '
    function obsidian(name) { return name ~ /^snap\.obsidian(\.obsidian)?$/ || name == "md.obsidian.Obsidian" }
    $1 ~ /^\/snap\/obsidian\// || obsidian($1) { found=1 }
    $1 ~ /(^|\/)(snap-confine|bwrap)$/ || ($1 ~ /(^|\/)flatpak$/ && $2 == "run") {
      for (i=2; i<=NF; i++) if (obsidian($i)) found=1
    }
    END { print found+0 }
  ')" || die_u "cannot check running processes. Quit Obsidian and run the installer again."
  if [[ "$packaged" == 1 ]]; then return 0; fi
  command -v flatpak >/dev/null 2>&1 || return 1
  apps="$(flatpak ps --columns=application)" || die_u "cannot check running Flatpak apps. Quit Obsidian and run the installer again."
  awk '$1 == "md.obsidian.Obsidian" { found=1 } END { exit !found }' <<< "$apps"
}

wait_for_obsidian() {
  [[ "$vault_open" != "0" ]] || return 0
  local ans status="Obsidian is running"
  if [[ "$vault_open" == 1 ]]; then status="$status with this vault open"; fi
  while obsidian_running; do
    [[ $interactive -eq 1 ]] || die "$status. Quit Obsidian and run the installer again; nothing was changed." 3
    ans="$(ask "$status. Quit Obsidian, then press Enter (q stops): " || printf 'q')"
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
  for s in Tools tools; do for f in sync.json collaboration-plugins.json team-plugins.json protection.json; do
    if [[ -e "$vault/$s/obsidian/$f" || -L "$vault/$s/obsidian/$f" ]]; then printf '%s' "$s/obsidian/$f"; return 0; fi
  done; done
  if [[ -d "$vault/.git/orbit-sync" ]]; then printf '%s' ".git/orbit-sync"; return 0; fi
  return 1
}

refuse_edition() {
  local id="$1" hint=""
  if [[ "$id" == "orbit" ]]; then
    die "this vault has $ORBIT_PRODUCT ($id) enabled. $PRODUCT is never installed alongside it. Nothing was changed. "\
"Keep $ORBIT_PRODUCT in this vault, or remove it first with --edition orbit --uninstall and run this installer again."
  fi
  if [[ "$edition" == "personal" && "$id" == "orbit-identity" ]]; then
    hint=" (orbit-identity is also the record service of Orbit Personal 0.0.1, whose own install.mjs updates such a vault)"
  fi
  die "this vault runs $OTHER_PRODUCT: it has the plugin $id$hint. $PRODUCT is never installed beside $OTHER_PRODUCT, "\
"and removing it here would delete plugins that both editions share. Nothing was changed. "\
"Keep $OTHER_PRODUCT in this vault, or remove it first with its own installer (--edition $OTHER_EDITION --uninstall) and run this one again."
}

refuse_unsupported_v001() {
  local marker="" id ver name collab
  for id in orbit-service orbit-core-service; do
    if [[ -e "$plugins_dir/$id" || -L "$plugins_dir/$id" ]]; then
      die_u "Orbit cannot migrate this Team 0.0.1 vault directly (plugins/$id). Keep the original vault intact and ask a maintainer to plan the upgrade using a full backup."
    fi
  done
  if [[ -e "$vault/Orbit/store-v1.json" || -L "$vault/Orbit/store-v1.json" ]]; then marker="Orbit/store-v1.json"
  elif [[ -e "$vault/.orbit-personal-v1" || -L "$vault/.orbit-personal-v1" ]]; then marker=".orbit-personal-v1"
  else
    if [[ -f "$plugins_dir/orbit-personal/manifest.json" && ! -L "$plugins_dir/orbit-personal/manifest.json" ]]; then
      ver="$(json manifest "$plugins_dir/orbit-personal/manifest.json" 2>/dev/null)" || die_u "this vault may hold an unsupported Personal 0.0.1, but plugins/orbit-personal/manifest.json cannot be read as JSON. Repair or remove it, then run this installer again."
      ver="${ver#*$'\t'}"
      if [[ "$ver" =~ ^0\.0\.1([+-]|$) ]]; then marker="plugins/orbit-personal 0.0.1"; fi
    fi
    if [[ -z "$marker" && -f "$plugins_dir/orbit-identity/manifest.json" && ! -L "$plugins_dir/orbit-identity/manifest.json" ]]; then
      name="$(json field "$plugins_dir/orbit-identity/manifest.json" name 2>/dev/null)" || die_u "this vault may hold an unsupported Personal 0.0.1, but plugins/orbit-identity/manifest.json cannot be read as JSON. Repair or remove it, then run this installer again."
      if [[ "$name" == "Orbit Personal" || "$name" == "Orbit in Obsidian Personal" ]]; then marker="plugins/orbit-identity"; fi
    fi
    if [[ -z "$marker" ]]; then
      for collab in "$vault"/*; do
        [[ -d "$collab" && ! -L "$collab" ]] || continue
        [[ "${collab##*/}" == [Cc][Oo][Ll][Ll][Aa][Bb][Oo][Rr][Aa][Tt][Ii][Oo][Nn] ]] || continue
        [[ -f "$collab/store.json" && ! -L "$collab/store.json" ]] || continue
        name="$(json field "$collab/store.json" movedBy 2>/dev/null)" || die_u "this vault may hold an unsupported Personal 0.0.1, but ${collab##*/}/store.json cannot be read as JSON. Repair or remove it, then run this installer again."
        if [[ "$name" == "me" ]]; then marker="${collab##*/}/store.json"; fi
        break
      done
    fi
  fi
  [[ -z "$marker" ]] || die_u "This vault runs an unsupported Personal 0.0.1 with its old store ($marker). Upgrade to Orbit Personal 0.0.9 or later and open the vault in Obsidian once, then run the installer again."
}

list_shared_old_sync() {
  [[ "$edition" == "orbit" && $uninstall -eq 0 && -n "$team_reason" ]] || return 1
  [[ -e "$vault/.git" || -L "$vault/.git" ]] || return 1
  local rel=".obsidian/community-plugins.json" rc
  if command -v git >/dev/null 2>&1; then
    if git -C "$vault" --no-optional-locks ls-files --error-unmatch -- "$rel" >/dev/null 2>&1; then return 0; fi
    git -C "$vault" --no-optional-locks check-ignore -q -- "$rel" >/dev/null 2>&1
    rc=$?
    if [[ $rc -eq 1 ]]; then return 0; fi
    if [[ $rc -eq 0 ]]; then return 1; fi
  fi
  [[ -f "$vault/.gitignore" && ! -L "$vault/.gitignore" ]] || return 0
  local line ignored=0 neg pat
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [[ -n "$line" ]] || continue
    [[ "$line" == \#* ]] && continue
    neg=0
    if [[ "$line" == !* ]]; then neg=1; line="${line#!}"; fi
    while [[ "$line" == /* ]]; do line="${line#/}"; done
    while [[ "$line" == */ ]]; do line="${line%/}"; done
    [[ -n "$line" ]] || continue
    pat="$line"
    case "$pat" in
      ".obsidian"|".obsidian/*"|".obsidian/**"|".obsidian/community-plugins.json"|"community-plugins.json")
        if [[ $neg -eq 1 ]]; then ignored=0; else ignored=1; fi ;;
    esac
  done < "$vault/.gitignore"
  [[ $ignored -eq 0 ]]
}

check_paths() {
  local list_file="${1:-$enabled_file}"
  local id name dir conflict="" orbit_conflict=""
  checked d "$config_dir"; checked d "$plugins_dir"; checked f "$enabled_file"
  if [[ "$edition" == "orbit" ]]; then
    if [[ -f "$list_file" ]]; then
      json matches "$list_file" "${plugin_ids[@]}" >/dev/null || die_u "$enabled_file is not a list of plugin IDs; fix or remove it."
    fi
    if [[ $uninstall -eq 0 ]]; then refuse_unsupported_v001; fi
    for id in "${plugin_ids[@]}"; do
      checked d "$plugins_dir/$id"
      for name in "${build_files[@]}" data.json; do checked f "$plugins_dir/$id/$name"; done
    done
    return 0
  fi
  if [[ $uninstall -eq 0 && -f "$list_file" && -n "$REFUSES_ENABLED" ]]; then
    orbit_conflict="$(json check "$list_file" $REFUSES_ENABLED)" || die_u "$enabled_file is not a list of plugin IDs; fix or remove it."
    if [[ -n "$orbit_conflict" ]]; then refuse_edition "$orbit_conflict"; fi
  fi
  if [[ -f "$list_file" ]]; then
    conflict="$(json check "$list_file" $REFUSES)" || die_u "$enabled_file is not a list of plugin IDs; fix or remove it."
  fi
  for id in $REFUSES; do
    dir="$plugins_dir/$id"
    checked d "$dir"
    [[ -d "$dir" ]] || continue
    [[ -x "$dir" ]] || die_u "cannot check $dir."
    for name in "${build_files[@]}"; do
      if [[ -e "$dir/$name" || -L "$dir/$name" ]]; then refuse_edition "$id"; fi
    done
  done
  for id in "${plugin_ids[@]}"; do
    checked d "$plugins_dir/$id"
    for name in "${build_files[@]}" data.json; do checked f "$plugins_dir/$id/$name"; done
    if [[ " $EXCLUSIVE " == *" $id "* && -f "$plugins_dir/$id/main.js" ]]; then conflict=""; fi
  done
  if [[ -n "$conflict" ]]; then refuse_edition "$conflict"; fi
}

safe_target() {
  [[ ! -L "$config_dir" && ! -L "$plugins_dir" && -d "${1%/*}" && ! -L "${1%/*}" && ! -L "$1" && ( ! -e "$1" || -f "$1" ) ]]
}

matches() {
  safe_target "$1" || return 1
  if [[ -n "$2" ]]; then command -p cmp -s "$1" "$2"
  else [[ ! -e "$1" ]]
  fi
}

staged_file=""
discard_stage() {
  [[ -n "$staged_file" ]] || return 0
  safe_target "$staged_file" && rm -f -- "$staged_file" || { warn "cannot remove $staged_file."; return 1; }
  staged_file=""
}

stage_file() {
  safe_target "$2" || return 1
  staged_file="$(trap '' INT TERM HUP; exec mktemp "${2%/*}/.orbit-new.XXXXXX")" || return 1
  cp -p -- "$1" "$staged_file" || return 1
  command -p cmp -s "$1" "$staged_file" || return 1
  if [[ "$1" != "$backup/"* ]]; then chmod 644 "$staged_file" || return 1; fi
}

put_file() {
  stage_file "$1" "$2" || return 1
  mv -f -- "$staged_file" "$2" || return 1
  staged_file=""
}

unpack_archive() {
  local arc="$1" id="$2" msg entries entry
  if [[ "$json_engine" == "python3" ]]; then msg="$(json unpack "$arc" "$id" "$stage" 2>&1)" || die "$msg$personal_hint" 5; return; fi
  if entries="$(unzip -Z1 -- "$arc" 2>/dev/null)"; then
    unzip -Z -- "$arc" 2>/dev/null | awk '$1 ~ /^l/ {bad = 1} END {exit !bad}' && die_u "${arc##*/} holds a symbolic link; refusing it." 5
  else
    entries="$(unzip -l -- "$arc" 2>/dev/null | awk 'NR > 3 && NF >= 4 && $1 ~ /^[0-9]+$/ {print $4}')" || die_u "${arc##*/} is not a readable zip archive." 5
    [[ -n "$entries" ]] || die_u "${arc##*/} is not a readable zip archive." 5
  fi
  while IFS= read -r entry; do
    case "$entry" in "$id/"|"$id/main.js"|"$id/manifest.json"|"$id/styles.css") ;; *) die_u "${arc##*/} holds an unexpected entry ($entry); refusing it.$personal_hint" 5 ;; esac
  done <<< "$entries"
  unzip -q -o -- "$arc" -d "$stage" >/dev/null 2>&1 || die_u "${arc##*/} could not be unpacked." 5
}

created=(); targets=(); originals=(); replacements=()
save_original() {
  [[ ! -L "$1" ]] || die_u "$1 is a symbolic link; refusing to write through it."
  [[ ! -e "$1" || -f "$1" ]] || die_u "$1 is not a regular file."
  [[ -f "$1" ]] || return 0
  cp -p -- "$1" "$2" && command -p cmp -s "$1" "$2" || die_u "cannot back up $1."
}

enabled_unchanged() {
  if [[ -n "$1" ]]; then matches "$enabled_file" "$1"
  else [[ ! -L "$config_dir" && ! -L "$enabled_file" && ! -e "$enabled_file" ]]
  fi
}

create_dir() {
  if [[ ! -d "$1" ]]; then created+=("$1"); mkdir -- "$1"; fi
}

change_file() {
  local target="$1" old="$2" next="$3"
  if [[ ! -f "$old" ]]; then old=""; fi
  if [[ -z "$old" && -z "$next" ]]; then
    matches "$target" "$old" || die "$target changed during installation."
    return 0
  fi
  if [[ -n "$next" ]]; then
    stage_file "$next" "$target" || die "cannot replace $target."
    matches "$target" "$old" || die "$target changed during installation."
    originals+=("$old"); replacements+=("$next"); targets+=("$target")
    mv -f -- "$staged_file" "$target" || die "cannot replace $target."
    staged_file=""
  else
    matches "$target" "$old" || die "$target changed during installation."
    originals+=("$old"); replacements+=("$next"); targets+=("$target")
    rm -f -- "$target" || die "cannot remove $target."
  fi
}

restore() {
  local i file old next failed=0
  discard_stage || failed=1
  for ((i = ${#targets[@]} - 1; i >= 0; i--)); do
    file="${targets[$i]}"; old="${originals[$i]}"; next="${replacements[$i]}"
    if matches "$file" "$old"; then continue; fi
    if [[ "$file" == "$enabled_file" ]]; then
      if ! matches "$file" "$next"; then
        preserved_list=1
        warn "keeping $file because it changed after the installer wrote it."
        continue
      fi
      if [[ -n "$old" ]]; then
        if stage_file "$old" "$file"; then
          if ! matches "$file" "$next"; then
            discard_stage || failed=1
            preserved_list=1
            warn "keeping $file because it changed after the installer wrote it."
            continue
          fi
          mv -f -- "$staged_file" "$file" || failed=1
          staged_file=""
        else failed=1
        fi
        discard_stage || failed=1
      else
        if ! matches "$file" "$next"; then
          preserved_list=1
          warn "keeping $file because it changed after the installer wrote it."
          continue
        fi
        rm -f -- "$file" || failed=1
      fi
      matches "$file" "$old" || { warn "cannot restore $file."; failed=1; }
      continue
    fi
    if safe_target "$file"; then
      if [[ -n "$old" ]]; then
        put_file "$old" "$file" || failed=1
        discard_stage || failed=1
      else rm -f -- "$file" || failed=1
      fi
    fi
    matches "$file" "$old" || { warn "cannot restore $file."; failed=1; }
  done
  for ((i = ${#created[@]} - 1; i >= 0; i--)); do
    if [[ "${created[$i]}" == "$config_dir" && $preserved_list -eq 1 ]]; then continue; fi
    if [[ -d "${created[$i]}" ]]; then rmdir -- "${created[$i]}" || failed=1; fi
  done
  return "$failed"
}

apply_changes() {
  local id name dir i next_list="$work/next-list" saved_list="$backup/community-plugins.json" old_list="" action="enable" next
  if [[ $uninstall -eq 1 ]]; then action="disable"; fi
  wait_for_obsidian
  checked d "$config_dir"; checked d "$plugins_dir"; checked f "$enabled_file"
  mkdir -- "$backup"
  save_original "$enabled_file" "$saved_list"
  if [[ -f "$saved_list" ]]; then old_list="$saved_list"; fi
  check_paths "$saved_list"
  if [[ $shared_list -eq 1 ]]; then enabled=0
  else
    save_original "$saved_list" "$next_list"
    enabled="$(json "$action" "$next_list" "${plugin_ids[@]}")" || die_u "cannot prepare $enabled_file."
  fi
  for id in "${plugin_ids[@]}"; do
    dir="$plugins_dir/$id"
    if [[ -d "$dir" ]]; then
      mkdir -- "$backup/$id"
      for name in "${build_files[@]}"; do save_original "$dir/$name" "$backup/$id/$name"; done
    fi
  done
  enabled_unchanged "$old_list" || die_u "$enabled_file changed during installation."
  installing=1
  if [[ $uninstall -eq 0 ]]; then
    create_dir "$config_dir"; create_dir "$plugins_dir"
    for id in "${plugin_ids[@]}"; do
      dir="$plugins_dir/$id"; create_dir "$dir"
      for name in styles.css manifest.json main.js; do change_file "$dir/$name" "$backup/$id/$name" "$stage/$id/$name"; done
    done
    for id in "${plugin_ids[@]}"; do
      dir="$plugins_dir/$id"
      matches "$dir/main.js" "$stage/$id/main.js" || die "verification failed for $dir/main.js."
    done
    if [[ "$enabled" != 0 ]]; then change_file "$enabled_file" "$saved_list" "$next_list"
    else enabled_unchanged "$old_list" || die "$enabled_file changed during installation."
    fi
  else
    if [[ "$enabled" != 0 ]]; then change_file "$enabled_file" "$saved_list" "$next_list"
    else enabled_unchanged "$old_list" || die "$enabled_file changed during installation."
    fi
    for id in "${plugin_ids[@]}"; do
      dir="$plugins_dir/$id"
      if [[ -d "$dir" ]]; then change_file "$dir/main.js" "$backup/$id/main.js" ""; fi
    done
    for id in "${plugin_ids[@]}"; do
      dir="$plugins_dir/$id"
      if [[ -d "$dir" ]]; then
        for name in styles.css manifest.json; do change_file "$dir/$name" "$backup/$id/$name" ""; done
      fi
    done
  fi
  for ((i = 0; i < ${#targets[@]}; i++)); do
    matches "${targets[$i]}" "${replacements[$i]}" || die "verification failed for ${targets[$i]}."
  done
  if [[ "$enabled" == 0 ]]; then
    enabled_unchanged "$old_list" || die "$enabled_file changed during installation."
  fi
  installing=0
}

need awk
if [[ $uninstall -eq 0 ]]; then
  [[ -n "$offline" ]] || need curl
  [[ "$json_engine" == "python3" ]] || need unzip
fi
if [[ "$edition" == "orbit" && $uninstall -eq 0 ]]; then orbit_info; fi
choose_vault
config_dir="$vault/.obsidian"
plugins_dir="$config_dir/plugins"
enabled_file="$config_dir/community-plugins.json"
team_reason="$(team_vault_reason || true)"
if [[ -n "$team_reason" && "$edition" == "personal" ]]; then
  die_u "this is a team vault ($team_reason): $PRODUCT is for one person's vault and is never mixed with Orbit in Obsidian Team."
fi
check_paths
if [[ -n "$team_reason" ]]; then
  if [[ $uninstall -ne 0 ]]; then
    die_u "this is a team vault ($team_reason): the installer removes nothing here. Ask a maintainer to manage the team's plugins."
  fi
  if [[ $team_vault -ne 1 ]]; then
    if [[ $interactive -ne 1 ]]; then
      die "this is a team vault ($team_reason): changing plugins here may affect other members. "\
"Nothing was changed. A maintainer can pass --team-vault to proceed."
    fi
    team_answer="$(ask "Vault: $vault"$'\n'"This is a team vault ($team_reason): changing plugins here may affect other members. Install anyway? [y/N] " || true)"
    if [[ ! "$team_answer" =~ ^[[:space:]]*([Yy]|[Yy][Ee][Ss])[[:space:]]*$ ]]; then
      die "Nothing was changed. A maintainer can pass --team-vault to proceed."
    fi
    warn "team vault ($team_reason): installing after confirmation. Check the plugin versions on every device."
  else
    warn "team vault ($team_reason): installing because of --team-vault. Check the plugin versions on every device."
  fi
fi
if [[ "$edition" == "orbit" && $uninstall -eq 0 ]] && list_shared_old_sync; then shared_list=1; fi

if [[ $uninstall -eq 1 ]]; then
  say "$PRODUCT: removing the program files of its plugins from $vault"
  removed=0
  for id in "${plugin_ids[@]}"; do for name in "${build_files[@]}"; do
    if [[ -f "$plugins_dir/$id/$name" ]]; then say "  remove $id/$name"; removed=$((removed + 1)); fi
  done; done
  if [[ $dry_run -eq 1 ]]; then
    to_disable=""
    if [[ -f "$enabled_file" ]]; then to_disable="$(json matches "$enabled_file" "${plugin_ids[@]}" | tr '\n' ' ' | sed 's/ *$//')"; fi
    if [[ -n "$to_disable" ]]; then say "  community-plugins.json: disable $to_disable"
    else say "  community-plugins.json: no change"
    fi
    say "Dry run: nothing was changed."
    exit 0
  fi
  apply_changes
  for id in "${plugin_ids[@]}"; do rmdir -- "$plugins_dir/$id" 2>/dev/null || true; done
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
  [[ -f "$source_dir/$CHECKSUMS" && ! -L "$source_dir/$CHECKSUMS" ]] || die_u "$source_dir has no $CHECKSUMS file.$personal_hint"
  tag="offline"
else
  find_token
  release="$work/release.json"
  unreachable="no network, or a private repository without a token (set GITHUB_TOKEN or run gh auth login)."
  if [[ "$version" != "latest" ]]; then
    tag="${TAG_PREFIX}${version}"
    fetch "$API_BASE/repos/$REPO/releases/tags/$tag" "$release" "application/vnd.github+json" \
      || die_u "cannot reach release $version of $PRODUCT in $REPO: no such release, $unreachable" 4
  else
    pages=()
    for p in $(seq 1 20); do
      pf="$work/releases-$p.json"
      fetch "$API_BASE/repos/$REPO/releases?per_page=100&page=$p" "$pf" "application/vnd.github+json" \
        || die_u "cannot reach $REPO's releases: $unreachable" 4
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
  url="$(asset_url "$CHECKSUMS")" || die_u "release $tag has no $CHECKSUMS file, so it cannot be verified.$personal_hint" 4
  fetch "$url" "$source_dir/$CHECKSUMS" "application/octet-stream" || die_u "cannot download $CHECKSUMS." 4
fi

verify_descriptor() {
  local descriptor="$source_dir/release.json" sum name file
  local -a records=()
  if [[ -z "$offline" ]]; then
    url="$(asset_url release.json)" || die_u "release $tag has no release.json." 4
    fetch "$url" "$descriptor" "application/octet-stream" || die_u "cannot download release.json." 4
  fi
  [[ -f "$descriptor" && ! -L "$descriptor" ]] || die_u "release.json is missing or linked. Extract the complete installer ZIP and retry." 5
  sum="$(awk '$2 == "release.json" {print $1}' "$source_dir/$CHECKSUMS")"
  [[ "$sum" == "$(sha256_of "$descriptor")" ]] || die_u "release.json does not match $CHECKSUMS." 5
  records+=("$archive" "$(wc -c < "$source_dir/$archive")" "$actual")
  for name in "${build_files[@]}"; do
    file="$stage/$id/$name"
    records+=("$name" "$(wc -c < "$file")" "$(sha256_of "$file")")
  done
  json descriptor "$descriptor" "$stage/$id/manifest.json" "${records[@]}" 2>/dev/null ||
    die_u "release.json does not match this build. Extract the complete installer ZIP and retry." 5
}

stage="$work/stage"; mkdir -p "$stage"; plan=()
for id in "${plugin_ids[@]}"; do
  line="$(awk -v id="$id" -v ed="$edition" '{n = $2; sub(/^\*/, "", n)} (ed == "orbit" && n == id ".zip") || (index(n, id "-") == 1 && n ~ /^[0-9A-Za-z.+_-]+\.zip$/ && substr(n, length(id) + 2) ~ /^[0-9]/) {print $1 "\t" n}' "$source_dir/$CHECKSUMS")"
  [[ -n "$line" ]] || die_u "$CHECKSUMS names no archive of $id.$personal_hint" 5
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
  pv="${manifest#*$'\t'}"
  if [[ "$edition" == "orbit" ]]; then
    [[ "$pv" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die_u "$archive carries an invalid manifest version ($pv)." 5
    expected_ver=""
    if [[ "$version" != "latest" ]]; then expected_ver="$version"
    elif [[ "$tag" == "${TAG_PREFIX}"* ]]; then expected_ver="${tag#"$TAG_PREFIX"}"
    elif [[ "$archive" == "${id}-"*.zip ]]; then expected_ver="${archive#"${id}-"}"; expected_ver="${expected_ver%.zip}"
    fi
    if [[ -n "$expected_ver" && "$pv" != "$expected_ver" ]]; then
      die_u "$archive carries manifest version $pv, expected $expected_ver." 5
    fi
    if [[ $BUNDLED -eq 1 || -z "$offline" || "$archive" != orbit.zip || -e "$source_dir/release.json" ]]; then verify_descriptor; fi
  fi
  plan+=("$id"$'\t'"$pv")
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
if [[ $dry_run -eq 1 ]]; then
  for id in "${plugin_ids[@]}"; do for name in "${build_files[@]}"; do say "  file    $id/$name"; done; done
  if [[ $shared_list -eq 1 ]]; then say "  community-plugins.json: no change (this team shares its plugin list through Orbit Sync)"
  else
    already=""
    if [[ -f "$enabled_file" ]]; then already=" $(json matches "$enabled_file" "${plugin_ids[@]}" | tr '\n' ' ') "; fi
    to_enable=""
    for id in "${plugin_ids[@]}"; do
      if [[ "$already" != *" $id "* ]]; then to_enable="${to_enable}${to_enable:+ }$id"; fi
    done
    if [[ -n "$to_enable" ]]; then say "  community-plugins.json: enable $to_enable"
    else say "  community-plugins.json: no change"
    fi
  fi
fi
say "Every archive matches $CHECKSUMS. The checksums come from the same release as the archives: they show that the downloads are complete and undamaged, not who published them."
[[ -z "$older" || $downgrade -eq 1 ]] || die_u "the release is older than what the vault has ($older). Pass --downgrade to install it anyway."
if [[ $dry_run -eq 1 ]]; then say "Dry run: every archive was verified; nothing was changed."; exit 0; fi

apply_changes
if [[ $shared_list -eq 1 ]]; then
  say "Installed $PRODUCT. Plugins: ${#plan[@]} total, community-plugins.json was left unchanged because this team shares its plugin list through Orbit Sync."
  say "Next: stop sharing the active plugin list (or let a maintainer roll Orbit out), then enable Orbit in Settings > Community plugins."
else
  say "Installed $PRODUCT. Plugins: ${#plan[@]} total, $enabled newly enabled. Existing settings were kept."
  say "Next: open the vault in Obsidian; if old Orbit plugins are enabled, choose Switch in the status bar."
fi
