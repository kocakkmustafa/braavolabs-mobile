"""Link the Rust core as a test cdylib and verify Android ELF LOAD alignment."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parent
TARGETS = {
    "armv7-linux-androideabi": "armv7a-linux-androideabi24-clang",
    "aarch64-linux-android": "aarch64-linux-android24-clang",
    "x86_64-linux-android": "x86_64-linux-android24-clang",
}
PAGE = 16 * 1024


def check_loads(headers):
    rows = (line.split() for line in headers.splitlines())
    loads = [row for row in rows if row and row[0] == "LOAD"]
    if not loads:
        raise ValueError("No ELF LOAD segments found")
    for row in loads:
        if len(row) < 8:
            raise ValueError(f"Truncated ELF LOAD header: {row}")
        offset, address, align = (int(row[i], 16) for i in (1, 2, -1))
        if align < PAGE or align & (align - 1) or (address - offset) % align:
            raise ValueError(f"Invalid 16 KiB alignment: {' '.join(row)}")
    return [row[-1] for row in loads]


def main():
    host = {"darwin": "darwin-x86_64", "linux": "linux-x86_64"}[sys.platform]
    tools = Path(os.environ["ANDROID_NDK_HOME"]) / "toolchains/llvm/prebuilt" / host / "bin"
    with tempfile.TemporaryDirectory() as out:
        for target, clang in TARGETS.items():
            print(f"Checking {target}", flush=True)
            linker = "CARGO_TARGET_" + target.upper().replace("-", "_") + "_LINKER"
            subprocess.run(
                ["cargo", "rustc", "--quiet", "--locked", "--release", "--target", target,
                 "--target-dir", out, "-p", "braavo-core", "--lib", "--crate-type", "cdylib"],
                cwd=ROOT, env={**os.environ, linker: str(tools / clang)}, check=True,
            )
            library = Path(out) / target / "release/libbraavo_core.so"
            headers = subprocess.check_output([tools / "llvm-readelf", "-lW", library], text=True)
            print("LOAD alignments:", *check_loads(headers), flush=True)


if __name__ == "__main__":
    main()
