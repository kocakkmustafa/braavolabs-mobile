import { readFileSync } from "node:fs";

/** Tests only: the platform's artifact-review-vectors.json, unchanged. Its half pair stops the JSON import of the test runner. */
export const vectors: typeof import("./artifact-review-vectors.fixture.json") =
  JSON.parse(readFileSync(new URL("./artifact-review-vectors.fixture.json", import.meta.url), "utf8"));
