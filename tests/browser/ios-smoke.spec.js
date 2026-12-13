import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Use the simulator's actual JS body. Only Xcode CI exercises the Swift bridge.
const swift = readFileSync(new URL("../../ios/Smoke.swift", import.meta.url), "utf8");
const [, script] = swift.match(/let script = """\n([\s\S]+?)\n        """/);
const smoke = page => page.evaluate(`(async mode => {\n${script}\n})('--smoke')`);
const origin = "http://127.0.0.1:48726";

test.use({ userAgent: "Pulsewake-iOS/1", viewport: { width: 852, height: 393 } });
test.beforeEach(async ({ page, baseURL }) => {
  await page.route(origin + "/**", async route => {
    const { pathname, search } = new URL(route.request().url());
    const response = await route.fetch({ url: new URL(pathname + search, baseURL).href });
    if (route.request().headers().range === "bytes=0-15") {
      const data = await response.body();
      return route.fulfill({ status: 206, contentType: "audio/mpeg",
        headers: { "Content-Range": "bytes 0-15/" + data.length }, body: data.subarray(0, 16) });
    }
    await route.fulfill({ response });
  });
  await page.goto(origin + "/index.html");
  await page.waitForFunction(() => typeof window.pulsewakeBack === "function");
});

test("simulator script verifies Glass Ferry, a moving audio clock and the pause bridge", async ({ page }) => {
  expect(await smoke(page)).toBe("PASS Glass Ferry");
  await page.evaluate(() => window.dispatchEvent(new Event("pulsewake-pause")));
  await expect(page.locator("#pause-actions")).toBeVisible();
});

test("the bridge receives a printable failure for a rejected Web API promise", async ({ page }) => {
  await page.evaluate(() => {
    window.fetch = async () => { throw new DOMException("range interrupted", "AbortError"); };
  });
  expect(await smoke(page)).toBe("FAIL audio range: range interrupted");
});

test("playing another built-in chart cannot pass the Glass Ferry check", async ({ page }) => {
  await page.locator("#play-map").evaluate(play => {
    play.addEventListener("click", () => document.getElementById("next-map").click(), { capture: true, once: true });
  });
  expect(await smoke(page)).toBe("FAIL chart: wrong song");
  await expect(page.locator("#start-button")).toBeVisible();
});
