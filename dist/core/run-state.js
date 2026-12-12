// Times are chart seconds. Notes arrive in the same chronological order as judgement.
export const extraTapCost = 6;
const extraTapInterval = .5;

export class RunState {
  /** @param {{time: number, path?: {time: number}[]}[]} notes @param {number} difficulty */
  constructor(notes, difficulty) {
    this.score = 0;
    this.good = 0;
    this.perfect = 0;
    this.misses = 0;
    this.combo = 0;
    this.scoringCombo = 0;
    this.maxCombo = 0;
    this.health = 100;
    this.extraTaps = 0;
    this.lastEmptyTime = -Infinity;
    this.drainPerSecond = .4 + .2 * difficulty;
    this.healthTime = 0;
    this.healthWindow = 0;
    /** @type {{start: number, end: number}[]} */
    this.healthWindows = [];
    const firstNote = notes[0]?.time ?? 0;
    const lastNote = notes.reduce((end, note) => Math.max(end, note.path?.at(-1)?.time ?? note.time), 0);
    for (const note of notes) {
      const start = Math.max(firstNote, note.time - .5);
      const end = Math.min(lastNote, (note.path?.at(-1)?.time ?? note.time) + 1.5);
      const previous = this.healthWindows.at(-1);
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else this.healthWindows.push({ start, end });
    }
  }

  increaseCombo() {
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
  }

  /** @param {boolean} perfect @param {boolean} hasPath */
  hit(perfect, hasPath) {
    this.increaseCombo();
    this.scoringCombo++;
    if (perfect) this.perfect++;
    else this.good++;
    this.health = Math.min(100, this.health + (perfect ? 5 : 3));
    const points = perfect ? 1000 : 650;
    this.score += (hasPath ? Math.round(points * 1.45) : points) + Math.min((this.scoringCombo - 1) * 12, 360);
  }

  miss() {
    this.misses++;
    this.combo = 0;
    this.scoringCombo = 0;
    this.health = Math.max(0, this.health - 12.5);
  }

  clearEmptyTaps() {
    this.lastEmptyTime = -Infinity;
  }

  // A single stray press is free. Share the chain across lanes and keep it
  // through hits, so mashing all four lanes cannot reset it with a lucky hit.
  /** @param {number} time Chart seconds. Returns true only when HP was lost. */
  emptyTap(time) {
    // Frames can lag behind input. Consult the same passages without advancing
    // the drain cursor, which may still owe HP for an earlier section.
    let i = this.healthWindow;
    while (i < this.healthWindows.length && time > this.healthWindows[i].end) i++;
    const passage = this.healthWindows[i];
    if (!passage || time < passage.start || this.health <= 0) return false;
    const previous = this.lastEmptyTime;
    this.lastEmptyTime = time;
    if (previous < passage.start || time < previous || time > previous + extraTapInterval) return false;
    this.extraTaps++;
    this.health = Math.max(0, this.health - extraTapCost);
    return true;
  }

  get accuracy() {
    const judged = this.perfect + this.good + this.misses;
    return judged ? (this.perfect + this.good * .65) / judged : null;
  }

  /** @param {number} time */
  drainHealth(time) {
    if (time - this.healthTime < .10) return;
    let active = 0;
    for (; this.healthWindow < this.healthWindows.length; this.healthWindow++) {
      const { start, end } = this.healthWindows[this.healthWindow];
      if (time <= start) break;
      active += Math.max(0, Math.min(time, end) - Math.max(start, this.healthTime));
      if (end > time) break;
    }
    this.healthTime = time;
    this.health = Math.max(0, this.health - active * this.drainPerSecond);
  }
}
