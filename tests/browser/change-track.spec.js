import { expect, test } from "@playwright/test";
import { writeFile, unlink } from "node:fs/promises";
import { waveFile } from "../fixtures/click-track.js";

test.use({ hasTouch: true, isMobile: true, locale: "ru-RU", viewport: { width: 812, height: 375 } });

const wav = (name, seconds) => ({ name, mimeType: "audio/wav", buffer: waveFile(seconds) });

async function choose(page, button, files) {
  const opened = page.waitForEvent("filechooser");
  await page.locator(button).click();
  await (await opened).setFiles(files);
}

async function checkCard(page, button) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(button)).toBeVisible();
  const overflow = await page.locator(".source-row").evaluate(row => {
    const visible = [...row.querySelectorAll("button")].filter(b => b.offsetWidth);
    const card = row.getBoundingClientRect();
    return visible.filter(b => {
      const { left, right, top, bottom, height } = b.getBoundingClientRect();
      return left < card.left || right > card.right || top < card.top || bottom > card.bottom ||
        height < 44 || b.scrollWidth > b.clientWidth + 1 ||
        !b.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    }).map(b => b.id);
  });
  expect(overflow).toEqual([]);
}

test("PW-042 a missing file can be picked again at the same path without losing the draft", async ({ page }, info) => {
  await page.setViewportSize({ width: 600, height: 320 });
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator(".difficulty-option").nth(1).click();
  const path = info.outputPath("recover.wav");
  await writeFile(path, waveFile(7));
  await choose(page, "#file-button", path);
  await expect(page.locator("#listen-file")).toHaveAttribute("aria-pressed", "true");
  await unlink(path);
  await page.locator("#generate-button").click();
  const error = page.locator("#file-error");
  await expect(error).toHaveText("Файл недоступен");
  await expect(error).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#listen-file")).toBeHidden();
  await expect(page.locator("#replace-file")).toBeFocused();
  await checkCard(page, "#replace-file");
  await choose(page, "#replace-file", []);
  await expect(page.locator("#file-name")).toHaveText("recover.wav");
  await writeFile(path, waveFile(4));
  await choose(page, "#replace-file", path);
  await expect(error).toBeHidden();
  await expect(page.locator("#listen-file")).toBeVisible();
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-source")).toContainText("0:04");
  await expect(page.locator("#ready-level")).toContainText("★★");
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-051 cancel stops a local MP3 source read before the next track loads", async ({ page }) => {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await choose(page, "#file-button", wav("first.wav", 7));
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsArrayBuffer;
    window.reads = [];
    FileReader.prototype.readAsArrayBuffer = function (file) {
      this.addEventListener("abort", () => window.reads.push("abort " + file.name));
      this.addEventListener("load", () => window.reads.push("load " + file.name));
      read.call(this, file);
      // Cancel while LOADING regardless of disk speed.
      if (file.name === "first.wav") document.querySelector("#cancel-generation").click();
    };
  });
  await page.locator("#download-mp3").click();
  await expect.poll(() => page.evaluate(() => window.reads)).toEqual(["abort first.wav"]);
  await choose(page, "#replace-file", wav("second.wav", 4));
  await page.locator("#generate-button").click();
  await expect(page.locator("#ready-title")).toHaveText("second.wav");
  expect(await page.evaluate(() => window.reads)).toEqual(["abort first.wav", "load second.wav"]);
  await expect(page.locator("#source-error")).toBeHidden();
  expect(await page.pageErrors()).toEqual([]);
});

test("native file controls stay inside the card with a long title and a narrow viewport", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => document.documentElement.classList.add("native-app"));
  await page.locator('#title-pane [data-tab="custom"]').click();
  for (const [width, height] of [[568, 320], [852, 393], [375, 812]]) {
    await page.setViewportSize({ width, height });
    await checkCard(page, "#file-button");
    await choose(page, "#file-button", wav("Концерт очень любимой группы в Санкт-Петербурге.wav", 3));
    await checkCard(page, "#replace-file");
    await page.locator("#remove-file").click();
  }
  expect(await page.pageErrors()).toEqual([]);
});

test("finish a song, cancel replacement, play another file and find both songs in the library", async ({ page }) => {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  await page.locator(".difficulty-option").nth(1).click();
  await choose(page, "#file-button", wav("first.wav", 3));
  for (const name of ["first.wav", "second.wav"]) {
    await page.locator("#generate-button").click();
    await expect(page.locator("#ready-title")).toHaveText(name);
    await expect(page.locator("#ready-level")).toContainText("★★");
    await page.locator("#start-button").click();
    await expect(page.locator("#result-back")).toBeVisible({ timeout: 15000 });
    await page.locator("#result-back").click();
    await checkCard(page, "#replace-file");
    if (name === "first.wav") {
      await choose(page, "#replace-file", []);
      await expect(page.locator("#file-name")).toHaveText(name);
      await expect(page.locator('input[name="difficulty"]:checked')).toHaveValue("2");
      await choose(page, "#replace-file", wav("second.wav", 4));
      await expect(page.locator("#file-name")).toHaveText("second.wav");
    }
  }
  await page.locator('#setup [data-tab="history"]').click();
  for (const name of ["first.wav", "second.wav"]) {
    await expect(page.locator(".history-play").filter({ hasText: name })).toBeVisible();
  }
  expect(await page.pageErrors()).toEqual([]);
});

test("a first file can accompany a link, a replacement drops the previous song's link", async ({ page }) => {
  await page.goto("./");
  await page.locator('#title-pane [data-tab="custom"]').click();
  const link = page.locator("#track-url");
  const url = "https://youtu.be/dQw4w9WgXcQ";
  await link.fill(url);
  await page.locator("#clear-url").click();
  await expect(link).toBeFocused();
  await expect(link).toHaveValue("");
  await link.fill(url);
  await choose(page, "#file-button", wav("first.wav", 3));
  await expect(link).toHaveValue(url);
  await choose(page, "#replace-file", wav("other.wav", 4));
  await expect(link).toHaveValue("");
  await expect(page.locator("#streaming-source")).toBeHidden();
  await expect(page.locator("#file-name")).toHaveText("other.wav");
});
