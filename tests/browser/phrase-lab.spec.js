import { expect, test } from "@playwright/test";
import { startLab } from "../../scripts/phrase-lab/server.js";
import { encodeWave, waveFile } from "../fixtures/click-track.js";
import { phraseScore } from "../fixtures/phrase-score.js";
import { playTouches, startPointerClock } from "../fixtures/pointer-attempt.js";

let server, url;
test.beforeAll(async () => {
  server = await startLab();
  url = "http://127.0.0.1:" + server.address().port;
});
test.afterAll(() => server?.close());

test("PW-023 blind pair plays a local excerpt without writing a best or adding a song", async ({ page }) => {
  const outside = [];
  page.on("request", request => {
    if (request.method() !== "GET" || new URL(request.url()).origin !== url) outside.push(request.url());
  });
  await page.addInitScript(() => localStorage.setItem("ritm-timing-offset", "50"));
  await page.goto(url);
  await page.evaluate(() => localStorage.setItem("ritm-best-v1:glass-ferry-v2:1", '{"score":1234}'));
  const { samples } = phraseScore();
  const clip = new Float32Array(16000 + samples.length);
  clip.set(samples, 16000);
  await page.locator("#recording").setInputFiles({ name: "private.wav", mimeType: "audio/wav", buffer: encodeWave(clip) });
  await page.locator("#from").fill("1");
  await page.locator("#length").fill("8");
  await page.locator("#prepare button[type=submit]").click();
  await expect(page.locator("#takeB")).toBeVisible();
  await expect(page.locator("#message")).toContainText("1.00 с – 9.00 с");

  // Use real playback, input and results. Control only the media clock, as in replay.spec.
  await page.evaluate(async () => {
    const { RhythmGame } = await import("/game.js");
    RhythmGame.prototype.playedTime = function () {
      window.current = this;
      return window.clock;
    };
  });
  const patterns = [];
  for (const letter of ["B", "A"]) {
    await expect(page.locator("#inspection")).toBeHidden();
    await expect(page.locator("#verdict button")).toBeDisabled();
    await page.locator("#take" + letter).click();
    await expect(page.locator("#flag")).toBeHidden();
    await page.keyboard.press("m");
    await page.evaluate(() => { window.clock = 0; });
    await page.locator("#start-button").click();
    await expect(page.locator("#countdown")).toBeVisible();
    await expect(page.locator("#flag")).toBeHidden();
    await page.keyboard.press("m");
    await expect(page.locator("#countdown")).toBeHidden({ timeout: 10000 });
    await page.waitForFunction(() => window.current?.phase === "playing");
    await page.evaluate(() => { window.clock = .35; });
    await page.locator("#flag").click();
    await page.evaluate(() => { window.clock = .45; });
    await page.keyboard.down("m");
    await page.keyboard.down("m"); // auto-repeat
    await page.keyboard.up("m");
    await expect(page.locator("#flag span")).toHaveText("2");
    patterns.push(await page.evaluate(() => {
      const { track } = current;
      for (const note of track.notes) {
        window.clock = note.time + current.timingOffset;
        const code = ["KeyD", "KeyF", "KeyJ", "KeyK"][note.lane];
        for (const type of ["keydown", "keyup"]) document.dispatchEvent(new KeyboardEvent(type, { code }));
      }
      window.clock = track.duration + current.timingOffset;
      return track.notes;
    }));
    await expect(page.locator("#result-back")).toBeVisible();
    await expect(page.locator("#result-score")).not.toHaveText("0");
    await expect(page.locator("#result-record")).toBeHidden();
    await expect(page.locator("#result-board")).toBeHidden();
    await page.locator("#result-back").click();
    await expect(page.locator("#marks")).toContainText(letter + " · 1.30 с");
    await page.getByRole("button", { name: "Убрать отметку " + letter + " · 1.30 с" }).click();
    await expect(page.locator("#marks")).toContainText(letter + " · 1.40 с");
  }
  expect(patterns[0].map(n => n.time)).toEqual(patterns[1].map(n => n.time));
  expect(patterns[0]).not.toEqual(patterns[1]);
  expect(await page.evaluate(() => ({...localStorage}))).toEqual({
    "ritm-best-v1:glass-ferry-v2:1": '{"score":1234}', "ritm-timing-offset": "50"
  });
  await page.locator('[name=pick][value=A]').check();
  await page.locator("#label").fill("проверка 2");
  await page.locator("#comment").fill("узнаю повтор <b>тут</b>");
  await page.locator("#verdict button").click();
  await expect(page.locator("#key")).toContainText("Память фраз");
  await expect(page.locator("#matches")).toContainText("переносов");
  await page.locator("#inspection summary").click();
  await page.locator("#section").selectOption("1");
  await expect(page.locator("#notes")).toContainText("повтор фразы");
  await page.reload();
  await page.locator("#journal summary").click();
  await expect(page.locator("#entries")).toContainText("узнаю повтор <b>тут</b>");
  await expect(page.locator("#entries")).toContainText("проверка 2");
  await expect(page.locator("#entries")).toContainText("неуместные повторы — B · 1.40 с, A · 1.40 с");
  await expect(page.locator("#entries")).not.toContainText("1.30 с");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("private.wav");
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then(list => list.length))).toBe(0);
  expect(outside).toEqual([]);
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-023 bass demo changes only the returning melody, even on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(url);
  await page.locator("#duet").click();
  await expect(page.locator("#message")).toContainText("Бас и мелодия");
  await expect(page.locator("#takeB")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.evaluate(async () => {
    const { RhythmGame } = await import("/game.js");
    const open = RhythmGame.prototype.open;
    window.patterns = [];
    RhythmGame.prototype.open = function (track) {
      window.patterns.push(track.notes);
      return open.call(this, track);
    };
  });
  for (const letter of ["A", "B"]) {
    await page.locator("#take" + letter).click();
    await page.locator("#back-button").click();
    await expect(page.locator("#inspection")).toBeHidden();
    await expect(page.locator("#verdict button")).toBeDisabled();
  }
  const [a, b] = await page.evaluate(() => window.patterns);
  expect(a).toHaveLength(12);
  expect(a.map(n => n.time)).toEqual(b.map(n => n.time));
  expect(a.slice(0, 8)).toEqual(b.slice(0, 8));
  expect(a.filter((n, i) => n.lane !== b[i].lane)).toHaveLength(3);
  expect([a, b].filter(notes => notes.slice(0, 4).every((n, i) => n.lane === notes[i + 8].lane))).toHaveLength(1);
  expect(await page.pageErrors()).toEqual([]);
});

async function captureAttempt(page) {
  await page.evaluate(async () => {
    const { RhythmGame } = await import("/game.js");
    const open = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function (track) {
      window.attempt = this;
      this.countBeforePlay = async () => {};
      return open.call(this, track);
    };
  });
}

for (const demo of ["thin", "hiddenLine"]) {
  test("PW-023 blind play of thinned phrases on 2★ — " + demo, async ({ page }) => {
    const hidden = demo === "hiddenLine";
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(url);
    await page.locator("#" + demo).click();
    await expect(page.locator(hidden ? "#backing" : "#sparse")).toBeChecked();
    await expect(page.locator("#takeB")).toBeVisible();
    await expect(page.locator("#takeC")).toBeVisible({ visible: hidden });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await captureAttempt(page);
    const layouts = [];
    for (const letter of hidden ? ["A", "B", "C"] : ["A", "B"]) {
      await expect(page.locator("#inspection")).toBeHidden();
      await expect(page.locator("#verdict button")).toBeDisabled();
      await page.locator("#take" + letter).click();
      layouts.push(await page.evaluate(() => window.attempt.track.notes));
      await startPointerClock(page);
      expect(await page.evaluate(playTouches)).toMatchObject({
        phase: "finished", perfect: 6, score: 6180, misses: 0, extraTaps: 0
      });
      await page.locator("#result-back").click();
    }
    const matches = (notes, start) => notes.slice(start, start + 2).every((n, i) => n.lane === notes[i].lane);
    const pairs = layouts.map(notes => [matches(notes, 2), matches(notes, 4)]);
    expect(pairs).toContainEqual([false, false]);
    expect(pairs).toContainEqual([false, true]);
    if (hidden) expect(pairs).toContainEqual([true, true]);
    else expect(layouts[0].slice(0, 4)).toEqual(layouts[1].slice(0, 4));
    for (const notes of layouts) expect(notes.map(n => n.time)).toEqual(layouts[0].map(n => n.time));
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    await page.locator('[name=pick][value=A]').check();
    await page.locator("#verdict button").click();
    await expect(page.locator("#key")).toContainText(hidden ? "проверкой мелодии на общем фоне" :
      "Исходная / Память фраз с проверкой порядка нот");
    await page.locator("#inspection summary").click();
    if (hidden) await expect(page.locator("#summary")).toContainText("— 4.");
    await page.locator("#version").selectOption("1");
    await expect(page.locator("#matches")).toContainText("общих ударов — 2 из 4");
    await expect(page.locator("#summary")).toContainText("— 2.");
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(await page.pageErrors()).toEqual([]);
  });
}

for (const demo of ["shift", "ending"]) {
  test("PW-023 blind comparison of melody order — " + demo, async ({ page }) => {
    const ending = demo === "ending";
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(url);
    await page.locator("#" + demo).click();
    await expect(page.locator(ending ? "#order" : "#sustain")).toBeChecked();
    await expect(page.locator("#takeB")).toBeVisible();
    await expect(page.locator("#takeC")).toBeVisible({ visible: ending });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await captureAttempt(page);
    const layouts = [];
    for (const letter of ending ? ["A", "B", "C"] : ["A", "B"]) {
      await expect(page.locator("#inspection")).toBeHidden();
      await expect(page.locator("#verdict button")).toBeDisabled();
      await page.locator("#take" + letter).click();
      layouts.push(await page.evaluate(() => window.attempt.track.notes));
      await startPointerClock(page);
      expect(await page.evaluate(playTouches)).toMatchObject({ phase: "finished", perfect: 12, misses: 0, extraTaps: 0 });
      await page.locator("#result-back").click();
    }
    const matches = (notes, offset) => notes.slice(0, 4).every((n, i) => n.lane === notes[i + offset].lane);
    const sequences = layouts.map(notes => [matches(notes, 4), matches(notes, 8)]);
    expect(sequences).toContainEqual([false, false]);
    expect(sequences).toContainEqual([false, true]);
    if (ending) expect(sequences).toContainEqual([true, true]);
    else expect(layouts[0].slice(0, 8)).toEqual(layouts[1].slice(0, 8));
    for (const notes of layouts) expect(notes.map(n => n.time)).toEqual(layouts[0].map(n => n.time));
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    await page.locator('[name=pick][value=A]').check();
    await page.locator("#verdict button").click();
    await expect(page.locator("#key")).toContainText(ending ? "проверкой порядка нот" : "Исходная / Верхняя полоса · короткое окно");
    await expect(page.locator("#key")).toContainText("продлённое окно");
    await page.locator("#inspection summary").click();
    await expect(page.locator("#summary")).toContainText(ending ? "— 7." : "— 0.");
    await page.locator("#version").selectOption("1");
    await expect(page.locator("#summary")).toContainText("— 3.");
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(await page.pageErrors()).toEqual([]);
  });
}

for (const variant of ["previous", "upper"]) {
  test("PW-023 Copper Wire needs all three distinct runs — " + variant, async ({ page }) => {
    const upper = variant === "upper";
    await page.goto(url);
    if (upper) {
      await page.setViewportSize({ width: 360, height: 740 });
      await page.locator("#upper").check();
    }
    await page.locator("#copper").click();
    await expect(page.locator("#takeC")).toBeVisible();
    await expect(page.locator("#" + variant)).toBeChecked();
    if (upper) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.evaluate(async () => {
      const { RhythmGame } = await import("/game.js");
      const open = RhythmGame.prototype.open;
      RhythmGame.prototype.open = function (track) {
        window.attempt = this;
        this.countBeforePlay = async () => {};
        return open.call(this, track);
      };
    });
    // Stop just before the two memory versions diverge. A comparison with
    // the released chart alone would already have allowed this attempt.
    await page.locator("#takeB").click();
    await page.evaluate(time => window.attempt.endRun(true, time), upper ? 46.85 : 46);
    await page.locator("#defeat-home").click();
    const layouts = [];
    for (const letter of ["C", "A", "B"]) {
      await expect(page.locator("#verdict button")).toBeDisabled();
      await expect(page.locator("#inspection")).toBeHidden();
      await page.locator("#take" + letter).click();
      layouts.push(await page.evaluate(() => window.attempt.track.notes));
      await startPointerClock(page);
      const report = await page.evaluate(playTouches);
      expect(report).toMatchObject({ phase: "finished", peak: 2, perfect: 107, score: 145790, misses: 0, extraTaps: 0 });
      await page.locator("#result-back").click();
    }
    expect(new Set(layouts.map(notes => JSON.stringify(notes.map(n => n.lane)))).size).toBe(3);
    const gestures = notes => notes.map(n => [n.time, n.path]);
    expect(gestures(layouts[1])).toEqual(gestures(layouts[0]));
    expect(gestures(layouts[2])).toEqual(gestures(layouts[0]));
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    await page.locator('[name=pick][value=C]').check();
    await page.locator("#verdict button").click();
    await expect(page.locator("#key")).toContainText("Исходная");
    await expect(page.locator("#key")).toContainText(upper ? "верхней полосы" : "по первой атаке");
    await expect(page.locator("#entries")).toContainText("выбор — C");
    await page.locator("#inspection summary").click();
    await page.locator("#section").selectOption("11");
    await expect(page.locator("#summary")).toContainText("— 4.");
    await page.locator("#version").selectOption("1");
    await expect(page.locator("#summary")).toContainText(upper ? "— 3." : "— 6.");
    await expect(page.locator("#section")).toHaveValue("11");
    if (!upper) await expect(page.locator("#notes")).toContainText("46.03 с · 3 · повтор фразы");
    expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(await page.pageErrors()).toEqual([]);
  });
}

test("PW-024 changing inputs invalidates a pair and a uniform click track stays playable without a fake vote", async ({page, request}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(url);
  await page.locator("#demo").click();
  await expect(page.locator("#takeB")).toBeVisible();
  await page.locator("#previous").check();
  await page.locator("#prepare button[type=submit]").click();
  await expect(page.locator("#takeB")).toBeVisible();
  await expect(page.locator("#takeC")).toBeHidden();
  await expect(page.locator("#pickC")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.locator("#level").selectOption("3");
  await expect(page.locator("#pair")).toBeHidden();
  await page.locator("#recording").setInputFiles({ name: "pulse.wav", mimeType:"audio/wav", buffer:waveFile(9) });
  await page.locator("#prepare button[type=submit]").click();
  await expect(page.locator("#message")).toContainText("Различий нет");
  await expect(page.locator("#takeB")).toBeHidden();
  await expect(page.locator("#verdict")).toBeHidden();
  await page.locator("#takeA").click();
  await expect(page.locator("#start-button")).toBeVisible();
  await page.locator("#back-button").click();
  await expect(page.locator("#lab")).toBeVisible();
  for (const path of ["/sw.js", "/app.js", "/APP.JS", "/.git/config", "/scripts/phrase-lab/server.js"]) {
    expect((await request.get(url + path)).status()).toBe(404);
  }
  expect(await page.pageErrors()).toEqual([]);
});

test("PW-024 early defeats before either pattern changes do not unlock voting", async ({ page }) => {
  await page.goto(url);
  await page.locator("#demo").click();
  await page.evaluate(async () => {
    const { RhythmGame } = await import("/game.js");
    // Inject a defeat in the shared introduction, without changing the lab's result handler.
    RhythmGame.prototype.start = function () { this.endRun(true, .75); };
  });
  for (const letter of ["A", "B"]) {
    await page.locator("#take" + letter).click();
    await page.locator("#start-button").click();
    await page.locator("#defeat-home").click();
  }
  await expect(page.locator("#verdict button")).toBeDisabled();
  await expect(page.locator("#inspection")).toBeHidden();
});
