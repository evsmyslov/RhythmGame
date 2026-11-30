import { test, expect } from "@playwright/test";

// Diagnostic sample only. Display refresh, browser and host load affect these values.
test("sample the opening four seconds of Glass Ferry during playback", async ({ page }, info) => {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
  const sample = await page.evaluate(() => new Promise(resolve => {
    const intervals = [];
    let first, previous;
    function frame(now) {
      first ??= now;
      if (previous !== undefined) intervals.push(now - previous);
      previous = now;
      if (now - first < 4000) requestAnimationFrame(frame);
      else {
        intervals.sort((a, b) => a - b);
        const q = fraction => Number(intervals[Math.ceil(fraction * intervals.length) - 1].toFixed(2));
        resolve({ callbacks: intervals.length, p50ms: q(.5), p95ms: q(.95), p99ms: q(.99) });
      }
    }
    requestAnimationFrame(frame);
  }));
  await expect(page.locator("#game-progress")).not.toHaveAttribute("aria-valuenow", "0");
  console.log("Glass Ferry rAF", JSON.stringify(sample));
  await info.attach("frame-intervals", { body: JSON.stringify(sample), contentType: "application/json" });
  await page.screenshot({ path: info.outputPath("field.jpg"), type: "jpeg", quality: 80 });
});
