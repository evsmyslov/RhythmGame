// Fixed before evaluating the proposal. Reference is the foreground attack in the score.
// In the bleed control, injections deliberately represent an unwanted background click.
import { sampleRate } from "../fixtures/click-track.js";
import { renderRhythmScore } from "../fixtures/rhythm-corpus.js";

export function* sparseControls() {
  const quarter = "K... x... x... x...";
  const rest = ".... .... .... ....";
  const isolated = "K... .... .... ....";
  const cases = [
    ["single-76", [isolated, rest, rest, rest]],
    ["break-76", [quarter, quarter, rest, quarter]],
    ["irregular-76", ["K..x .... .x.. ...x", "..x. .x.. .... x...", ".x.. ...x ..x. ....", "...x .... .x.. x..."]],
    ["click-bleed-76", [quarter, rest, rest, rest]]
  ];
  for (const [id, bars] of cases) {
    const { samples, onsets, beats } = renderRhythmScore({ id, sections: [{ bpm: 76, bars }] });
    if (id === "click-bleed-76") {
      const background = renderRhythmScore({ id, sections: [{ bpm: 76, bars: [rest, quarter, quarter, quarter] }] });
      for (let i = 0; i < samples.length; i++) samples[i] += background.samples[i] * .015;
    }
    yield { id, samples, truth: onsets.map(event => event.frame), beats };
  }
}
