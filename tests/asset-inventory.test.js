import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import test from "node:test";

test("bundled assets, app icons and codec notices match the reviewed inventory", async () => {
  const inventory = await readFile("docs/evidence/asset-inventory.tsv", "utf8");
  const [header, ...rows] = inventory.trimEnd().split("\n");
  assert.equal(header, "group\tpath\tsha256\tlastChange");
  const expected = new Map();
  for (const row of rows) {
    const [group, file, sha256, revision] = row.split("\t");
    assert.match(group, /^(music|covers|icons|stage|legacy|timing|barlow|unbounded|manrope|lamejs)$/);
    assert.match(revision, /^[0-9a-f]{40}$/);
    assert(!expected.has(file), "Duplicate entry " + file);
    expected.set(file, sha256);
  }
  const actual = new Map();
  for (const root of ["dist/assets", "dist/vendor", "android/res", "ios/Assets.xcassets"]) {
    const files = await readdir(root, { recursive: true, withFileTypes: true });
    for (const entry of files) {
      if (!entry.isFile()) continue;
      if (!root.startsWith("dist/") && /\.(xml|json)$/.test(entry.name)) continue;
      const path = relative(process.cwd(), resolve(entry.parentPath, entry.name)).split(sep).join("/");
      actual.set(path, createHash("sha256").update(await readFile(path)).digest("hex"));
    }
  }
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), "Check the file list and document provenance in docs/SECURITY.md");
  for (const [name, digest] of actual) assert.equal(digest, expected.get(name), name + " changed. Review its source and rights.");
  for (const font of ["unbounded", "barlow-condensed", "manrope"]) {
    assert.match(await readFile("dist/assets/" + font + "-license.txt", "utf8"), /SIL Open Font License, Version 1\.1/);
  }
  const notice = await readFile("dist/vendor/lamejs/NOTICE.txt", "utf8");
  assert.match(notice, /lamejs-1\.2\.1\.tgz/);
  assert.match(notice, /GNU Lesser General Public License version 3/);
});
