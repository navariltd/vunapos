// Run after both production builds. Check every cashier asset and the two
// aliases the Windows host serves for the site's hashed entry URLs.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const web = "../vunapos/public/vunapos";
const desktop = "dist/desktop/selling";
const html = await readFile(join(web, "index.html"), "utf8");
const assets = await readdir(join(web, "assets"), {
  recursive: true,
  withFileTypes: true,
});
let checked = 0;
for (const file of assets.filter((entry) => entry.isFile())) {
  const path = join(file.parentPath, file.name);
  const relative = path.slice(join(web, "assets").length + 1);
  assert.ok(
    (await readFile(path)).equals(
      await readFile(join(desktop, "assets", relative))
    ),
    relative
  );
  checked++;
}
for (const ext of ["js", "css"]) {
  const pattern = new RegExp(
    '(?:href|src)="/assets/vunapos/vunapos/(assets/index-[\\w-]+\\.' +
      ext +
      ')"',
    "g"
  );
  const matches = [...html.matchAll(pattern)];
  assert.equal(matches.length, 1, "Expected one web entry for " + ext);
  assert.ok(
    (await readFile(join(web, matches[0][1]))).equals(
      await readFile(join(desktop, "assets", "selling." + ext))
    ),
    "Windows entry differs from web: " + ext
  );
}
console.log(
  "Matched " + checked + " web cashier assets and both Windows entry aliases."
);
