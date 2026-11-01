# Dependency compatibility patches

`decode-uri-component@0.5.1.patch` preserves the published 0.5.1 decoding algorithm
and its denial-of-service corrections (0.5.1 closes GHSA-qr28-fpjm-wq7f). It only restores the CommonJS package type
and function export required by Expo Router's `query-string@7.1.3` caller. Native
ESM default imports continue to receive that same function. The package's license
and TypeScript declarations remain unchanged.

`lib/urlDecodeSafety.test.ts` checks the real query-string caller, native Node CJS
and ESM consumers, and bounded malformed input. Verify both Expo native-platform
exports after changing this patch. Remove it when the supported Expo dependency
chain adopts a compatible patched decoder without overriding its export contract.

The pre-existing Reanimated patch remains independent of this URL decoder change.

`metro@0.83.3.patch` and `metro@0.83.7.patch` (the copy React Native's CLI plugin
uses; same change) route full asset-file dimension reads through the supported
`image-size/fromFile` asynchronous API in image-size 2.0.4. The existing ZIP-backed
Buffer branch and `getAssetSize` buffer caller remain unchanged. Image decoder
security checks are supplied by the unmodified upstream image-size package.
`lib/imageSizeSafety.test.ts` covers the full file/ZIP branch and malformed buffers.
Both metro versions are patched because the hoisted `node_modules/metro` copy can be
either one, and image-size 2.x rejects a file path in its buffer API.
