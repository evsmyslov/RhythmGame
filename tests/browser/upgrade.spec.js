import { test, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { waveFile } from "../fixtures/click-track.js";

const versions = [
  ["a412743926e4afc06691aeb01f51be1d5ffeafc1", "ritm-v22"],
  ["ec9ceb326bf281f143af28e121b4017d3c9ef37b", "ritm-v25"],
  ["6ce437f8a78e4c72c4ffa7c25efe4ec5681dd0c3", "ritm-v26"],
  ["f0dbd30ff745a78b571c8a531434c4d6fe8f7b0a", "ritm-v27"],
  ["826bac042751d34d0c195f8e6d4606bc1e0642be", "ritm-v28"],
  ["aaedfe7b51a6411624a0aaf02b81ef40d9be9ce2", "ritm-v29"],
  ["8365bcc62585781b0fed1e59701a4d74229cf1b2", "ritm-v30"],
  ["9abd52e7d17a6f01eb3ffa039549666d79293676", "ritm-v31"],
  ["9cd0a6d98e69f6f75706095499956a41f11fbf5a", "ritm-v32"],
  ["71d15c18e967537a32c2bcd08900b7e716ff5ac2", "ritm-v33"],
  ["106e0c3fd02a63d47be0d15fecfc08749eaf8473", "ritm-v34"],
  ["1103caadfd8e3a8223d7541d9510c33a146c96b3", "ritm-v35"],
  ["6736a3b86b91a19ef98fae674e7fb879fed74e33", "ritm-v36"],
  ["2ae908deba65e8d97d1d263bfc9da31f8b802b9d", "ritm-v37"],
  ["0cb64cc18b652883e8c9c1653c930aee2e47f1e1", "ritm-v38"],
  ["312681d346f6069a7b595fad66367ffebc6c0d15", "ritm-v39"],
  ["565d574fa4d8e9414677f88bd2a71a1ca56f2111", "ritm-v40"],
  ["1eeaa49fd8b03cc87c4478829e0827b8dc1c140e", "ritm-v41"],
  ["5d581cedaa333ea86e1cfa68d443f55f4ff98a9a", "ritm-v42"],
  ["ec4da2a313e0d15ab29ee49d293b29f732a685d6", "ritm-v43"],
  ["df7275b159991c6fcde36304b88b6632ff8baa53", "ritm-v44"],
  ["d3bca5e6fd5e104dbd8a1cfa7b0ad1daa71fd7e2", "ritm-v45"],
  ["9ee04b81454d709ae0ea8c3793735674dbc818f3", "ritm-v46"],
  ["7f1a8ee14b73f4a20f47cc685352adb15c244d10", "ritm-v47"],
  ["a24aa16ab894b4a42eaef9a04ae12625b0103a83", "ritm-v48"],
  ["8d231b470f4365c6706f1c069b1ea6cf1ac23b31", "ritm-v49"],
  ["7f52f5e3f75bb83bb867a8fe36c950265119eda6", "ritm-v50"],
  ["6fcc5f2f051cd511968f1fe88df94bda0495be24", "ritm-v51"],
  ["4b10cb2b731b742b8c9870aa4904eef76499cf34", "ritm-v52"],
  ["8567a3a6ec7d7fb6d256e758483273c564def943", "ritm-v53"],
  ["d76600d2ec16f9f3ac16079ccc42246cf73441d2", "ritm-v54"],
  ["7fc88c7a13fa7f7ab5703a2b305441758d2635bc", "ritm-v55"],
  ["a5f398a7583ecd69cdc0e83366bffefeae72d418", "ritm-v56"],
  ["e9dfe81ca5136d5da56a57df0a0292271d60b18d", "ritm-v57"],
  ["575bfa7e70dea9916a9a0d9b7c561ab7ad9a6a1d", "ritm-v58"],
  ["3c769b6aebc2a4306b363de4ce92e151cea43043", "ritm-v59"],
  ["bede80ace584a3dd78f8e7f154719a5b75957e26", "ritm-v60"],
  ["d2dbb45dfd09d7329131b82ec87dbc301195fa2c", "ritm-v61"],
  ["8daa436878c5cd11ffcc2eeb453176fe82d8483c", "ritm-v62"]
];
for (const [baseline, cache] of versions) {
  test("upgrade " + cache + ", keep the library, and play offline", async ({ context }) => {
    await checkUpgrade(context, baseline, cache);
  });
}

async function checkUpgrade(context, baseline, cache) {
  const root = await mkdtemp(join(tmpdir(), "pulsewake-upgrade-"));
  let server;
  try {
    execFileSync("git", ["archive", "-o", join(root, "old.tar"), baseline, "dist"]);
    execFileSync("tar", ["-xf", join(root, "old.tar"), "-C", root]);
    await symlink(join(root, "dist"), join(root, "game"));
    server = spawn("python3", ["-u", "-m", "http.server", "0", "--bind", "127.0.0.1", "--directory", root], { stdio: ["ignore", "pipe", "ignore"] });
    const lines = createInterface({ input: server.stdout });
    const [banner] = await once(lines, "line");
    const url = "http://127.0.0.1:" + banner.match(/port (\d+)/)[1] + "/game/";
    const old = await context.newPage();
    await old.goto(url);
    await old.evaluate(() => navigator.serviceWorker.ready);
    await old.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    expect(await old.evaluate(() => caches.keys())).toContain(cache);
    await old.evaluate(() => {
      localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":7654}');
      localStorage.setItem("pulsewake-settings", '{"music":31}');
      localStorage.setItem("ritm-timing-offset", "-43");
      localStorage.setItem("pulsewake-ranking-key", "a".repeat(64));
      localStorage.setItem("pulsewake-player-name", "Ferry");
    });
    const hasProfiles = Number(cache.slice("ritm-v".length)) >= 27;
    if (hasProfiles) {
      await old.locator("#settings-button").click();
      await old.locator("#timing-button").click();
      await old.locator("#timing-profile").selectOption("wired");
      await old.locator("#timing-value").fill("-19");
      await old.locator("#timing-save").click();
      await old.locator("#settings-dialog button.icon-button").click();
    }
    await old.locator('#title-pane [data-tab="custom"]').click();
    await old.locator("#track-file").setInputFiles({ name: "before-upgrade.wav", mimeType: "audio/wav", buffer: waveFile(3) });
    await old.locator("#generate-button").click();
    await old.locator("#start-button").click();
    await expect(old.locator("#result-back")).toBeVisible({ timeout: 15000 });
    await old.locator("#result-back").click();
    await old.locator('#setup [data-tab="history"]').click();
    await expect(old.locator(".history-play").filter({ hasText: "before-upgrade.wav" })).toBeVisible();
    await expect(old.locator(".history-play").filter({ hasText: "Glass Ferry" })).toBeVisible();

    // Swap the served tree atomically. The old tab remains controlled by its original worker.
    await symlink(resolve("dist"), join(root, "next"));
    await rename(join(root, "next"), join(root, "game"));
    await old.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await expect.poll(() => old.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state)).toBe("installed");
    await old.close();

    const current = await context.newPage();
    // Hold no client in the game scope until the replacement finishes activating.
    // A new game page opened earlier can keep the old worker alive.
    await current.goto(new URL("../", url).href);
    await expect.poll(() => current.evaluate(async ({ scope, previous }) => {
      const registration = await navigator.serviceWorker.getRegistration(scope);
      return registration?.active?.state === "activated" && !registration.waiting && !(await caches.keys()).includes(previous);
    }, { scope: url, previous: cache })).toBe(true);
    await current.goto(url);
    await current.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await context.setOffline(true);
    await current.reload();
    expect(await current.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:glass-ferry-v2:1")))).toEqual({ score: 7654 });
    expect(await current.evaluate(() => localStorage.getItem("pulsewake-ranking-key") === "a".repeat(64))).toBe(true);
    await expect(current.locator("#player-name")).toHaveValue("Ferry");
    await current.locator("#settings-button").click();
    await expect(current.locator("#music-level")).toHaveValue("31");
    await current.locator("#timing-button").click();
    const profile = current.locator("#timing-profile");
    if (hasProfiles) {
      await expect(profile).toHaveValue("wired");
      await expect(current.locator("#timing-value")).toHaveValue("-19");
      await profile.selectOption("general");
    }
    await expect(profile).toHaveValue("general");
    await expect(current.locator("#timing-value")).toHaveValue("-43");
    await current.locator("#timing-dialog button.icon-button").click();
    await current.locator("#settings-dialog button.icon-button").click();
    await current.locator('#title-pane [data-tab="history"]').click();
    await current.locator("#played-source").selectOption("file");
    await expect(current.locator("#played-list li:visible")).toHaveCount(1);
    const row = current.locator("#played-list li").filter({ hasText: "before-upgrade.wav" });
    await row.locator("select").selectOption("5");
    await row.locator(".history-play").click();
    await expect(current.locator("#ready-detail")).toContainText("★★★★★");
    await current.locator("#start-button").click();
    await expect(current.locator("#countdown")).toBeVisible();
    await expect(current.locator("#countdown")).toBeHidden({ timeout: 10000 });
    await expect(current.locator("#game-progress")).not.toHaveAttribute("aria-valuenow", "0");
    expect(await current.pageErrors()).toEqual([]);
  } finally {
    server?.kill();
    await rm(root, { recursive: true, force: true });
  }
}
