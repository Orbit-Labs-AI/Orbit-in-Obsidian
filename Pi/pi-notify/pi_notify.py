#!/usr/bin/env python3
"""pi-notify — reliable macOS notifications from the command line.

Notification Center banners from `osascript display notification` and
legacy NSUserNotification tools (terminal-notifier, alerter) can be
silently suppressed on modern macOS. pi-notify defaults to a lightweight
dialog that appears on top of all windows and auto-dismisses, which
bypasses Notification Center entirely.

Pure standard library; macOS 12+.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys

SOUNDS_DIR = "/System/Library/Sounds"
DEFAULT_SOUND = "Glass"


def run_detached(argv: list[str]) -> None:
    """Run a command without waiting; failures are intentionally ignored."""
    try:
        subprocess.Popen(
            argv,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError:
        pass


def applescript_quote(text: str) -> str:
    """Quote a string for embedding in an AppleScript source literal."""
    escaped = text.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def notify_dialog(title: str, message: str, timeout: int) -> None:
    """Show an alert dialog on top of all windows; auto-dismisses."""
    script = (
        f"display alert {applescript_quote(title)} "
        f"message {applescript_quote(message)} "
        f"giving up after {timeout}"
    )
    run_detached(["osascript", "-e", script])


def notify_banner(title: str, message: str, sound: str | None) -> None:
    """Post a Notification Center banner via osascript.

    Attributed to "Script Editor"; requires banners or alerts enabled in
    System Settings > Notifications > Script Editor.
    """
    script = f"display notification {applescript_quote(message)} with title {applescript_quote(title)}"
    if sound:
        script += f" sound name {applescript_quote(sound)}"
    run_detached(["osascript", "-e", script])


def play_sound(sound: str) -> None:
    """Play a system sound, e.g. Glass, Ping, Hero, Submarine."""
    run_detached(["afplay", f"{SOUNDS_DIR}/{sound}.aiff"])


def ring_bell() -> None:
    """Ring the terminal bell; Terminal.app bounces its Dock icon."""
    sys.stdout.write("\a")
    sys.stdout.flush()


def check_dependencies(sound: str | None) -> list[str]:
    """Return warnings for missing executables or sound files."""
    warnings = []
    if shutil.which("osascript") is None:
        warnings.append("osascript not found; dialog/banner modes unavailable")
    if sound and shutil.which("afplay") is None:
        warnings.append("afplay not found; sound unavailable")
    if sound and not os.path.exists(f"{SOUNDS_DIR}/{sound}.aiff"):
        warnings.append(f"sound file not found: {SOUNDS_DIR}/{sound}.aiff")
    return warnings


def plan_actions(args: argparse.Namespace) -> list[str]:
    """Describe the actions a run would perform, in execution order."""
    actions = []
    if args.mode in ("dialog", "both"):
        actions.append(f"dialog(title={args.title!r}, message={args.message!r}, timeout={max(args.timeout, 1)})")
    if args.mode in ("banner", "both"):
        actions.append(f"banner(title={args.title!r}, message={args.message!r})")
    if args.sound:
        actions.append(f"sound({args.sound})")
    if args.bell:
        actions.append("bell()")
    return actions


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pi-notify",
        description="Reliable macOS notifications: dialog (default, always "
        "visible), Notification Center banner, sound, and terminal bell.",
    )
    parser.add_argument("message", help="notification body text")
    parser.add_argument("--title", default="pi-notify", help="notification title (default: pi-notify)")
    parser.add_argument(
        "--mode",
        choices=["dialog", "banner", "both", "silent"],
        default="dialog",
        help="dialog: alert window on top, auto-dismisses (default); "
        "banner: Notification Center banner; both; silent: sound/bell only",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=15,
        metavar="SECONDS",
        help="dialog auto-dismiss delay (default: 15)",
    )
    parser.add_argument(
        "--sound",
        nargs="?",
        const=DEFAULT_SOUND,
        default=None,
        metavar="NAME",
        help=f"play a system sound from {SOUNDS_DIR} (default name: {DEFAULT_SOUND})",
    )
    parser.add_argument("--bell", action="store_true", help="ring the terminal bell")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="print the planned actions without executing them",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    if args.dry_run:
        actions = plan_actions(args)
        print("pi-notify dry run:", "; ".join(actions) or "(nothing)")
        return 0

    for warning in check_dependencies(args.sound):
        print(f"pi-notify: warning: {warning}", file=sys.stderr)

    if args.mode in ("dialog", "both"):
        notify_dialog(args.title, args.message, max(args.timeout, 1))
    if args.mode in ("banner", "both"):
        notify_banner(args.title, args.message, args.sound)
    if args.sound:
        play_sound(args.sound)
    if args.bell:
        ring_bell()
    return 0


if __name__ == "__main__":
    sys.exit(main())
