"""Measure the shared UniFFI library on macOS without running a device or building the app."""

import os
from pathlib import Path
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parent
ANDROID = {
    "aarch64-linux-android": "aarch64-linux-android24-clang",
    "armv7-linux-androideabi": "armv7a-linux-androideabi24-clang",
    "x86_64-linux-android": "x86_64-linux-android24-clang",
}


def timed_build(target, directory, env, kind):
    # The armv7 linker defaults to 4 KiB. Apply the spike's 16 KiB criterion
    # to the measured library only, leaving the application build unchanged.
    extra = ["--", "-C", "link-arg=-Wl,-z,max-page-size=16384"] if target == "armv7-linux-androideabi" else []
    start = time.perf_counter()
    subprocess.run(
        ["cargo", "rustc", "--locked", "--offline", "--release", "--quiet",
         "-p", "braavo-core-ffi", "--target", target, "--target-dir", directory,
         "--crate-type", kind, *extra],
        cwd=ROOT, env=env, check=True,
    )
    return time.perf_counter() - start


def load_alignments(readelf, library):
    headers = subprocess.check_output([readelf, "-lW", library], text=True)
    loads = [line.split() for line in headers.splitlines() if line.lstrip().startswith("LOAD ")]
    if not loads:
        raise ValueError("No LOAD segments in the Android library")
    alignments = [int(row[-1], 16) for row in loads]
    if min(alignments) < 16384:
        raise ValueError(f"Android LOAD segment alignment below 16 KiB: {alignments}")
    return alignments


def main():
    tools = Path(os.environ["ANDROID_NDK_HOME"]) / "toolchains/llvm/prebuilt/darwin-x86_64/bin"
    out = ROOT / "target"
    out.mkdir(exist_ok=True)
    print("target,clean_s,warm_s,bytes,load_alignments", flush=True)
    for target in [*ANDROID, "aarch64-apple-ios"]:
        env = os.environ.copy()
        android = target in ANDROID
        if android:
            key = target.replace("-", "_").upper()
            env[f"CARGO_TARGET_{key}_LINKER"] = str(tools / ANDROID[target])
        kind = "cdylib" if android else "staticlib"
        with tempfile.TemporaryDirectory(dir=out, prefix="measure-") as tmp:
            clean, warm = [timed_build(target, tmp, env, kind) for _ in range(2)]
            release = Path(tmp) / target / "release"
            if android:
                library = release / "libbraavo_core_ffi.so"
                subprocess.run([tools / "llvm-strip", "--strip-unneeded", library], check=True)
                aligns = " ".join(map(hex, load_alignments(tools / "llvm-readelf", library)))
            else:
                library = release / "libbraavo_core_ffi.a"
                aligns = "n/a"
            print(f"{target},{clean:.2f},{warm:.2f},{library.stat().st_size},{aligns}", flush=True)


if __name__ == "__main__":
    main()
