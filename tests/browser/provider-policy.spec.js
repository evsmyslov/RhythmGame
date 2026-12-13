import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("the packaged page permits the player APIs and frames without opening them on menu load", async ({ page }) => {
  const scripts = ["https://www.youtube.com/iframe_api", "https://open.spotify.com/embed/iframe-api/v1", "https://w.soundcloud.com/player/api.js"];
  const frames = ["https://www.youtube-nocookie.com/embed/test", "https://open.spotify.com/embed/track/test", "https://w.soundcloud.com/player/"];
  const requested = [];
  await page.route("https://**/*", route => {
    const url = route.request().url();
    requested.push(url);
    if (scripts.includes(url)) return route.fulfill({ contentType: "text/javascript", body: "/* provider fixture */" });
    if (frames.includes(url)) return route.fulfill({ contentType: "text/html", body: "<title>Fixture</title>" });
    return route.abort();
  });
  await page.addInitScript(() => {
    window.violations = [];
    document.addEventListener("securitypolicyviolation", event => window.violations.push(event.effectiveDirective));
  });
  await page.goto("./");
  expect(requested).toEqual([]);
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(policy).toContain("worker-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).not.toContain("'unsafe-inline'");
  await page.evaluate(async ({ scripts, frames }) => {
    for (const url of [...scripts, ...frames]) {
      const node = document.createElement(scripts.includes(url) ? "script" : "iframe");
      node.src = url;
      await new Promise((resolve, reject) => {
        node.onload = resolve;
        node.onerror = reject;
        document.body.append(node);
      });
      node.remove();
    }
  }, { scripts, frames });
  expect(requested).toEqual([...scripts, ...frames]);
  expect(await page.evaluate(() => window.violations)).toEqual([]);
  expect(await page.pageErrors()).toEqual([]);
});
