// Run from the repository root with Playwright Chromium installed.
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const html = readFileSync("dist/index.html", "utf8");
const background = readFileSync("android/res/values/app.xml", "utf8")
  .match(/name="pulsewake_background">(#[a-f0-9]{6})</i)[1];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  // Reuse the actual face and glove, without menu animation or extra limbs.
  await page.setContent(html.match(/<svg class="record-dancer"[\s\S]*?<\/svg>/)[0]);
  const disc = await page.locator(".record-body > g").first().evaluate(el => el.outerHTML);
  const wave = await page.locator(".record-body > .wave-hand").evaluate(el => el.outerHTML);

  async function render(path, size, scale = 1, transparent = false) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"
        fill="none" color="#14142a" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"
        stroke-width="7" style="--paper:#fff8ea;--punch:#ff7189">
      <g transform="translate(256 256) rotate(-5) scale(${scale}) translate(-256 -256)">
        <path d="M159 339 Q98 422 162 435 Q222 446 240 378" stroke-width="23"/>
        <g transform="translate(269 249) scale(1.15) translate(-259 -191)">${disc}</g>
        <g transform="translate(116 318) rotate(-13) scale(1.3) translate(-65 -160)">${wave}</g>
        <path d="m390 73 7-26m13 42 21-24m-5 45 30-11" stroke-width="10"/>
      </g>
    </svg>`;
    mkdirSync(dirname(path), { recursive: true });
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0;background:${transparent ? "transparent" : background}}svg{display:block;width:100%}</style>${svg}`);
    await page.screenshot({ path, omitBackground: transparent });
  }

  await render("dist/assets/icon-192.png", 192);
  await render("dist/assets/icon-512.png", 512);
  await render("ios/Assets.xcassets/AppIcon.appiconset/AppIcon.png", 1024);
  // Leave the platform mask to the launcher. Preserve the 80% PWA and 66/108 Android safe circles.
  await render("dist/assets/icon-maskable.png", 512, .76);
  await render("android/res/drawable-xxxhdpi/pulsewake_disc.png", 432, .58, true);
} finally {
  await browser.close();
}
