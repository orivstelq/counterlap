#!/usr/bin/env python3
"""Check byte-for-byte reproducibility and the tracked Breakwater fixture."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "data" / "synthetic" / "breakwater-race.json"
COMMAND = [
    sys.executable, str(ROOT / "tools" / "generate_synthetic_session.py"),
    "--seed", "20261203", "--date", "2026-12-03", "--laps", "4", "--sample-ms", "4000",
]


def main():
    first, second = (
        subprocess.check_output(COMMAND, env={**os.environ, "PYTHONHASHSEED": hash_seed})
        for hash_seed in ("13", "91")
    )
    if first != second:
        sys.exit("Repeat generation produced different bytes.")
    print("Repeat generation produced identical bytes across two processes.")
    if first != FIXTURE.read_bytes():
        sys.exit("Fixture differs. Regenerate it with the command in docs/canonical-session.md.")
    print(f"Regeneration matches {FIXTURE.relative_to(ROOT)} ({len(first)} bytes).")


if __name__ == "__main__":
    main()
