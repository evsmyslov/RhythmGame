import { expect, test } from "@playwright/test";

const profilesKey = "pulsewake-timing-profiles-v1";
async function openCalibration(page) {
  const settings = page.locator("#settings-dialog");
  if (!await settings.isVisible()) await page.locator("#settings-button").click();
  await page.locator("#timing-button").click();
  await expect(page.locator("#timing-dialog")).toBeVisible();
}
async function adjust(page, ms) {
  await page.locator("#timing-value").fill(String(ms));
  await expect(page.locator("#timing-value")).toHaveValue(String(ms));
}

test("calibration preserves the general offset, saves each output and applies the selected one in a run", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.setItem("ritm-timing-offset", "31");
    localStorage.setItem("pulsewake-settings", '{"frameStats":true}');
  });
  await page.reload();
  await openCalibration(page);
  const profile = page.locator("#timing-profile");
  const slider = page.locator("#timing-value");
  await expect(profile).toHaveValue("general");
  await expect(slider).toHaveValue("31");
  await profile.selectOption("speaker");
  await adjust(page, 12);
  await profile.selectOption("wired");
  await adjust(page, -19);
  await profile.selectOption("bluetooth");
  await expect(slider).toHaveValue("31");
  await adjust(page, 101);
  await page.locator("#timing-save").click();
  expect(await page.evaluate(() => localStorage.getItem("ritm-timing-offset"))).toBe("31");
  await page.reload();
  await openCalibration(page);
  await expect(profile).toHaveValue("bluetooth");
  await expect(slider).toHaveValue("101");
  await profile.selectOption("speaker");
  await expect(slider).toHaveValue("12");
  await page.locator("#timing-reset").click();
  await page.keyboard.press("Escape");
  await openCalibration(page);
  await expect(profile).toHaveValue("bluetooth");
  await profile.selectOption("speaker");
  await expect(slider).toHaveValue("12");
  await profile.selectOption("wired");
  await expect(slider).toHaveValue("-19");
  await page.locator("#timing-save").click();
  await page.locator("#settings-dialog .icon-button").first().click();
  await page.locator('#title-pane [data-tab="maps"]').click();
  await page.locator("#play-map").click();
  await page.locator("#start-button").click();
  await expect(page.locator("#countdown")).toBeVisible();
  await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
  await page.keyboard.press("d");
  await page.locator("#pause-button").click();
  await page.locator("#ready-frames-input").click();
  const csv = await page.locator("#input-timing-data").inputValue();
  const [header, row] = csv.split("\n").map(line => line.split(","));
  expect(Number(row[header.indexOf("offsetSec")])).toBe(-.019);
  expect(await page.pageErrors()).toEqual([]);
});

test("changing calibration profile stops the metronome and closing discards the experiment", async ({ page }) => {
  await page.goto("./");
  await openCalibration(page);
  const start = page.locator("#timing-start");
  const tap = page.locator("#timing-tap");
  await start.click();
  await expect(tap).toBeEnabled();
  await page.locator("#timing-profile").selectOption("bluetooth");
  await expect(start).toBeEnabled();
  await expect(tap).toBeDisabled();
  await expect(page.locator("#timing-status")).toBeEmpty();
  await adjust(page, 100);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(key => localStorage.getItem(key), profilesKey)).toBeNull();
  await openCalibration(page);
  await expect(page.locator("#timing-profile")).toHaveValue("general");
  await expect(page.locator("#timing-value")).toHaveValue("0");
});

test("damaged calibration data falls back to legacy and failed storage saves last for this visit", async ({ page }) => {
  await page.addInitScript(key => {
    localStorage.setItem("ritm-timing-offset", "-260");
    localStorage.setItem(key, "{");
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Test quota", "QuotaExceededError");
      return set.call(this, name, value);
    };
  }, profilesKey);
  await page.goto("./");
  await openCalibration(page);
  await expect(page.locator("#timing-value")).toHaveValue("-220");
  await page.locator("#timing-profile").selectOption("wired");
  await adjust(page, -27);
  await page.locator("#timing-save").click();
  await openCalibration(page);
  await expect(page.locator("#timing-profile")).toHaveValue("wired");
  await expect(page.locator("#timing-value")).toHaveValue("-27");
  expect(await page.pageErrors()).toEqual([]);
});

test("saves from two calibration dialogs preserve independent outputs and the legacy setting", async ({ page, context }) => {
  await page.goto("./");
  const other = await context.newPage();
  await other.goto("./");
  await openCalibration(page);
  await openCalibration(other);
  await page.locator("#timing-profile").selectOption("speaker");
  await adjust(page, 18);
  await other.locator("#timing-profile").selectOption("wired");
  await adjust(other, -33);
  await page.locator("#timing-save").click();
  await other.locator("#timing-save").click();
  await openCalibration(page);
  await expect(page.locator("#timing-profile")).toHaveValue("wired");
  await page.locator("#timing-profile").selectOption("general");
  await adjust(page, 51);
  await page.locator("#timing-save").click();
  expect(await page.evaluate(() => localStorage.getItem("ritm-timing-offset"))).toBe("51");
  await openCalibration(page);
  const profile = page.locator("#timing-profile");
  for (const [id, value] of [["speaker", "18"], ["wired", "-33"], ["bluetooth", "51"]]) {
    await profile.selectOption(id);
    await expect(page.locator("#timing-value")).toHaveValue(value);
  }
});
