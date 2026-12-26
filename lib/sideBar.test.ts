import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// KOD-02. In Arabic the iPhone swaps left and right for the room and the colour of a border but not for the width it
// draws, so a bar written with "left" is drawn on the other side, through the text. "start" is right on both phones.
it("no side bar is written with left or right", () => {
  const root = join(__dirname, "..");
  const found = ["app", "components"].flatMap(dir => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".tsx"))
    .flatMap(file => readFileSync(join(root, dir, file), "utf8").split("\n")
      .flatMap((line, i) => (/border(Left|Right)(Width|Color)/.test(line) ? [`${dir}/${file}:${i + 1}`] : []))));
  expect(found).toEqual([]);
});
