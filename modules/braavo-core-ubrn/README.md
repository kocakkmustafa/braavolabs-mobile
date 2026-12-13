# Candidate 1: uniffi-bindgen-react-native (UBRN)

Skeleton only; nothing here is installed or built by CI.

Device-host steps (run by the measurement owner):

```sh
# add to package.json devDependencies first: "uniffi-bindgen-react-native"
npx ubrn build ios --config modules/braavo-core-ubrn/ubrn.config.yaml --and-generate
npx ubrn build android --config modules/braavo-core-ubrn/ubrn.config.yaml --and-generate
# bindings only (no native build):
npx ubrn generate all --config modules/braavo-core-ubrn/ubrn.config.yaml
```

One JS call to exercise (after generation):

```ts
import { verifyVectors } from "./generated/braavo_core_ffi";
const report = verifyVectors(contractJson); // { total: 75, passed: 75, failedNames: [] }
```

Record results in `rust/MEASURE.md`.
