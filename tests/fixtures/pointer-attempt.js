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
  await startPointerClock(page, { fps, stream });
}

export async function startPointerClock(page, { fps = 60, stream = false } = {}) {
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

// Runs inside the page. Release a selected slide like a short tap to compare
// attempts with identical pointerdown times, lanes and frame schedules.
export function playTouches(earlyRelease = -1) {
  const { track } = window.attempt;
  const driver = window.driver;
  const events = [];
  for (const [note, head] of track.notes.entries()) {
    events.push({ type: "pointerdown", time: head.time, lane: head.lane, note });
    if (note === earlyRelease) {
      events.push({ type: "pointerup", time: head.time + .020, lane: head.lane, note });
      continue;
    }
    let previous = head;
    for (const point of head.path?.slice(1) ?? []) {
      const steps = Math.ceil((point.time - previous.time) / .025);
      for (let i = 1; i < steps; i++) {
        const fraction = i / steps;
        events.push({ type: "pointermove", note, time: previous.time + (point.time - previous.time) * fraction,
          lane: previous.lane + (point.lane - previous.lane) * fraction });
      }
      events.push({ type: "pointermove", time: point.time, lane: point.lane, note });
      previous = point;
    }
    // Keep both members of a tap chord down for a nonzero interval.
    events.push({ type: "pointerup", time: previous.time + (head.path ? 0 : .020), lane: previous.lane, note });
  }
  const order = { pointermove: 0, pointerup: 1, pointerdown: 2 };
  events.sort((a, b) => a.time - b.time || order[a.type] - order[b.type]);
  const fingers = [{ id: 1, lane: 0, note: null }, { id: 2, lane: 3, note: null }];
  let peak = 0;
  for (const { time, type, lane, note } of events) {
    driver.advance(time * 1000);
    const finger = type === "pointerdown"
      ? fingers.filter(f => f.note === null).sort((a, b) => Math.abs(a.lane - lane) - Math.abs(b.lane - lane))[0]
      : fingers.find(f => f.note === note);
    if (!finger) throw Error(`No available pointer for ${type}, note ${note}, at ${time}s`);
    driver.send(driver.pointer(type, lane, finger.id));
    finger.lane = lane;
    finger.note = type === "pointerup" ? null : note;
    peak = Math.max(peak, window.attempt.pointers.size);
  }
  driver.advance((track.duration + .1) * 1000);
  return { id: track.id, peak, extraTaps: window.attempt.run.extraTaps, ...driver.state() };
}
