// Used only by measure:core. The client imports e.g. frame-intervals.js?v=1
// while unit tests import frame-intervals.js. V8 otherwise records two modules
// for the same source path and Node can report the unused copy.
import { readdirSync } from "node:fs";
import { registerHooks } from "node:module";

const core = new URL("../dist/core/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (!result.url.startsWith(core.href)) return result;
    return { ...result, url: result.url.replace(/\?v=\d+$/, "") };
  }
});

// Load each pure module even if its tests exercise it only indirectly.
for (const file of readdirSync(core).sort()) {
  if (!file.endsWith(".js")) continue;
  await import(new URL(file, core));
  await import("../tests/" + file.slice(0, -3) + ".test.js");
}
