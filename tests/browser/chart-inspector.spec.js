import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

test("offline chart inspector explains skipped pulses, follows tempo changes and locates an interior crossing", async ({ page, context }, info) => {
  const output = info.outputPath("inspector.html");
  execFileSync(process.execPath, ["scripts/inspect-chart.js", output]);
  const requests = [];
  page.on("request", request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  await context.setOffline(true);
  await page.setContent(await readFile(output, "utf8"));
  await expect(page.getByRole("heading", { name: "Pulsewake · Инспектор карт" })).toBeVisible();
  await expect(page.locator("#decision")).toHaveText("Низкая энергия");
  await expect(page.locator("#summary")).toContainText("позиций 1 · голов 2 · контактов 0");
  await expect(page.locator("#prev")).toBeDisabled();
  await page.locator("#track").selectOption({ label: "tempo-96-160" });
  await expect(page.locator("#bpm")).toHaveText("96,00 BPM");
  await page.locator("#section").selectOption("3");
  await expect(page.locator("#bpm")).toHaveText("160,00 BPM");
  await expect(page.locator("#score")).toHaveText(/0,8/);
  await page.locator("#level").selectOption("5");
  await expect(page.locator("#section")).toHaveValue("3");
  await page.locator("#next").click();
  await expect(page.locator("#next")).toBeDisabled();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.locator("#track").selectOption({ label: "PW-022 · контроль пересечения" });
  const row = page.locator("tbody tr");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Пересечение");
  await expect(row).toContainText("x = 1,50");
  await row.getByRole("button", { name: "2,000 с" }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("crossing.png"), fullPage: true });
  await page.locator("#track").selectOption({ label: "silence" });
  await expect(page.locator("#summary")).toContainText("атак 0 · пиков 0 · голов по полосам 0");
  await expect(page.locator("#conflicts")).toBeHidden();
  await page.locator("#track").selectOption({ label: "musicnet/1819 · 0–8 с" });
  await expect(page.locator("#provenance")).toContainText("Soni Ventorum Wind Quintet");
  await expect(page.locator("#section option")).toHaveCount(2);
  await expect(page.locator("#summary")).toContainText("В отрывке");
  expect(requests).toEqual([]);
  expect(await page.pageErrors()).toEqual([]);
});

test("missing musical references stay unscored in CSV and in the offline inspector", async ({ page }, info) => {
  const directory = info.outputPath("musicnet-control");
  await mkdir(directory, { recursive: true });
  // A silent miniature with one score label exposes both absent references and an actual missed onset.
  const track = { id: "musicnet/control", title: "Тест", source: "Тестовая фикстура", split: "test",
    pcm: "test.f32le", frames: 48000, onsetFrames: [16000], accentFrames: null, beatFrames: null };
  await writeFile(join(directory, track.pcm), Buffer.alloc(track.frames * 4));
  await writeFile(join(directory, "index.json"), JSON.stringify({ corpus: "musicnet", sampleRate: 16000, tracks: [track] }));
  const csv = execFileSync(process.execPath, ["scripts/measure-rhythm.js", directory, "--summary-csv"], { encoding: "utf8" });
  const [header, values] = csv.trimEnd().split("\n").map(line => line.split(","));
  const row = Object.fromEntries(header.map((key, i) => [key, values[i]]));
  expect(row).toMatchObject({ peak_hits: "0", peak_missed: "1", grid_hits: "", grid_extra: "", grid_missed: "",
    strong_ref: "", strong_peak_hits: "", strong_head3_hits: "" });
  const output = info.outputPath("musicnet.html");
  execFileSync(process.execPath, ["scripts/inspect-chart.js", output, directory]);
  await page.setContent(await readFile(output, "utf8"));
  await expect(page.locator("#provenance")).toContainText("Тестовая фикстура");
  await expect(page.locator("#provenance")).toContainText("разметки нет");
  await expect(page.locator("#summary")).toContainText("атак 1 · пиков 0");
  expect(await page.pageErrors()).toEqual([]);
});
