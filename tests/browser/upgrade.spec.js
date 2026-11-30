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
  ["ec9ceb326bf281f143af28e121b4017d3c9ef37b", "ritm-v25"]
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
    });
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
    await old.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting));
    await old.close();

    const current = await context.newPage();
    await current.goto(url);
    await current.waitForFunction(async previous => !(await caches.keys()).includes(previous), cache);
    await context.setOffline(true);
    await current.reload();
    expect(await current.evaluate(() => JSON.parse(localStorage.getItem("ritm-best-v1:glass-ferry-v2:1")))).toEqual({ score: 7654 });
    await current.locator("#settings-button").click();
    await expect(current.locator("#music-level")).toHaveValue("31");
    await current.locator("#settings-dialog button.icon-button").click();
    await current.locator('#title-pane [data-tab="history"]').click();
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
