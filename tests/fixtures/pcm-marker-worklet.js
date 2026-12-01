// The integer second is encoded in the plateau amplitude. Capture the edge
// in the audio rendering thread, even when it straddles two render quanta.
class MarkerProbe extends AudioWorkletProcessor {
  positiveFrames = 0;

  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) { this.positiveFrames = 0; return true; }
    for (let i = 0; i < channel.length; i++) {
      this.positiveFrames = channel[i] > 0 ? this.positiveFrames + 1 : 0;
      if (this.positiveFrames === 4) {
        this.port.postMessage({
          second: Math.round(channel[i] * 512),
          renderFrame: currentFrame + i - 3,
          quantum: channel.length
        });
      }
    }
    return true;
  }
}
registerProcessor("pcm-marker", MarkerProbe);
