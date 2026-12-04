// Use the game's DOM listeners, frame callback, scoring, finish and CSV writer.
// The test controls delivery order, DOM/media clocks and chart, without sleeping.
export async function openAttempt(page, { fps = 60, notes, mapTitle, duration = 3, offsetMs, stream = false, practice = false }) {
  await page.addInitScript(() => localStorage.setItem("pulsewake-settings", '{"frameStats":true}'));
  await page.goto("./");
  await page.evaluate(async ({ notes, duration, offsetMs }) => {
    const url = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/game.js")).name;
    const { RhythmGame } = await import(url);
    const open = RhythmGame.prototype.open;
    RhythmGame.prototype.open = function (track) {
      window.attempt = this;
      this.countBeforePlay = async () => {};
      if (offsetMs !== undefined) this.timingOffset = offsetMs / 1000;
      return open.call(this, notes ? { ...track, id: null, songId: "pw-010-test", notes, duration, difficulty: 1 } : track);
    };
  }, { notes, duration, offsetMs });
  await page.locator('#title-pane [data-tab="maps"]').click();
  if (mapTitle) await page.locator("#map-list button").filter({ hasText: mapTitle }).click();
  await page.locator("#play-map").click();
  await page.waitForFunction(() => window.attempt?.phase === "ready");
  if (practice) {
    await page.locator("#practice-button").click();
    await page.waitForFunction(() => window.attempt.phase === "playing");
  }
  await page.evaluate(async ({ fps, stream }) => {
    const game = window.attempt;
    const origin = 10000;
    let wallMs = 0;
    let nextFrame = 1;
    performance.now = () => origin + wallMs;
    const media = { state: "playing", time: 0 };
    game.playedTime = () => wallMs / 1000;
    if (game.phase !== "playing") await game.start();
    cancelAnimationFrame(game.animation);
    if (stream) {
      const url = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname.endsWith("/stream-clock.js")).name;
      const { StreamClock } = await import(url);
      game.streamClock = new StreamClock(0, performance.now());
      game.stream = { player: { read: () => media, pause() {} } };
    }

    const controls = document.getElementById("lane-controls");
    function pointer(type, lane, id = lane + 1) {
      const field = game.field;
      const axis = field.inputOrigin + field.hitLeft + (lane + .5) * field.hitLaneWidth;
      const event = new PointerEvent(type, { pointerType: "touch", pointerId: id,
        button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1, bubbles: true,
        clientX: field.rotated ? 0 : axis, clientY: field.rotated ? axis : 0 });
      // Chromium's native timestamp origin is real time; both test clocks use the virtual origin.
      Object.defineProperty(event, "timeStamp", { value: performance.now() });
      return event;
    }
    function send(event) { controls.dispatchEvent(event); }
    window.driver = {
      media, pointer, send,
      tap(lane) { send(pointer("pointerdown", lane)); send(pointer("pointerup", lane)); },
      advance(toMs, frames = true) {
        if (toMs < wallMs) throw Error("Virtual clock moved backwards");
        while (nextFrame * 1000 / fps <= toMs) {
          wallMs = nextFrame++ * 1000 / fps;
          if (frames) {
            game.tick(performance.now());
            cancelAnimationFrame(game.animation);
          }
        }
        wallMs = toMs;
      },
      state() {
        const { health, combo, scoringCombo, maxCombo, score, accuracy, misses, good, perfect } = game.run;
        return { phase: game.phase, health, combo, scoringCombo, maxCombo, score, accuracy, misses, good, perfect };
      },
      rows() {
        const lines = game.inputTiming?.report().csv.split("\n") || [];
        const header = lines.shift()?.split(",");
        return lines.map(line => Object.fromEntries(line.split(",").map((s, i) => [header[i], s])));
      }
    };
  }, { fps, stream });
}
