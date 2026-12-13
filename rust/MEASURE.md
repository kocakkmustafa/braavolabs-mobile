# Bridge measurement (device host)

Goal: pick between UBRN (`modules/braavo-core-ubrn`) and Expo Modules + UniFFI (`modules/braavo-core-expo`).

## Thresholds

- extra work per slice <= 1 day
- iOS and Android vector tests green (`verifyVectors` reports 75/75)
- Android 16 KB page alignment OK
- <= 6 MB per ABI
- cold start delta <= 100 ms

## What to measure and how

| Item | Command / method |
| --- | --- |
| Build time | `time cargo build -p braavo-core-ffi --release --target <triple>` (cold and warm), then the candidate's own build step |
| `.so` size per ABI | `ls -l` / `stat` on each `libbraavo_core_ffi.so` (after strip, release profile) |
| Cold start delta | app cold start with and without the module (same device, 10 runs, median) |
| Android 16 KB alignment | `llvm-readelf -l <so> \| grep LOAD` -> every `Align` must be `0x4000` |
| Reanimated patch interaction | build and launch with the existing reanimated patch applied; note any native link/duplicate-symbol or startup issue |
| Vector tests | call `verifyVectors(contractJson)` on both platforms, expect 75/75 |

## Results

| Item | UBRN iOS | UBRN Android | Expo iOS | Expo Android |
| --- | --- | --- | --- | --- |
| Build time (cold) | | | | |
| Build time (warm) | | | | |
| `.so` / lib size (arm64) | | | | |
| `.so` size armv7 | | | | |
| `.so` size x86_64 | | | | |
| Cold start delta | | | | |
| 16 KB alignment | n/a | | n/a | |
| Reanimated interaction | | | | |
| Vector tests 75/75 | | | | |
| Extra work (days) | | | | |
