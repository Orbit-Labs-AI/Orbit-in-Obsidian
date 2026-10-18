"""Offline tests for pi-notify. Run: python3 -m unittest discover -s test -v"""

from __future__ import annotations

import contextlib
import io
import unittest

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pi_notify


class AppleScriptQuoteTests(unittest.TestCase):
    def test_plain_text(self):
        self.assertEqual(pi_notify.applescript_quote("Ready for input"), '"Ready for input"')

    def test_quotes_and_backslashes_are_escaped(self):
        self.assertEqual(pi_notify.applescript_quote('say "hi" \\ now'), '"say \\"hi\\" \\\\ now"')


class DryRunTests(unittest.TestCase):
    def run_cli(self, *argv: str) -> tuple[int, str]:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = pi_notify.main(list(argv))
        return code, out.getvalue()

    def test_default_mode_is_dialog(self):
        code, out = self.run_cli("hello", "--dry-run")
        self.assertEqual(code, 0)
        self.assertIn("dialog(title='pi-notify', message='hello', timeout=15)", out)
        self.assertNotIn("banner(", out)

    def test_all_options(self):
        code, out = self.run_cli(
            "done", "--title", "Pi", "--mode", "both",
            "--timeout", "5", "--sound", "Ping", "--bell", "--dry-run",
        )
        self.assertEqual(code, 0)
        self.assertIn("dialog(title='Pi', message='done', timeout=5)", out)
        self.assertIn("banner(title='Pi', message='done')", out)
        self.assertIn("sound(Ping)", out)
        self.assertIn("bell()", out)

    def test_silent_mode_has_no_visual_action(self):
        code, out = self.run_cli("quiet", "--mode", "silent", "--sound", "--dry-run")
        self.assertEqual(code, 0)
        self.assertNotIn("dialog(", out)
        self.assertNotIn("banner(", out)
        self.assertIn("sound(Glass)", out)

    def test_timeout_is_clamped_to_one(self):
        code, out = self.run_cli("zero", "--timeout", "0", "--dry-run")
        self.assertEqual(code, 0)
        self.assertIn("timeout=1", out)


class DependencyCheckTests(unittest.TestCase):
    def test_missing_sound_file_warns(self):
        warnings = pi_notify.check_dependencies("NoSuchSoundName123")
        self.assertTrue(any("sound file not found" in w for w in warnings))

    def test_existing_sound_file_no_warning(self):
        warnings = pi_notify.check_dependencies("Glass")
        self.assertFalse(any("sound file not found" in w for w in warnings))


if __name__ == "__main__":
    unittest.main()
