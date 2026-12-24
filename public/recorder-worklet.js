// Hands raw microphone samples to the page in blocks of about 40 ms.
registerProcessor('recorder', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(2048);
    this.used = 0;
  }

  process([input]) {
    for (const sample of input[0] ?? []) {
      this.block[this.used++] = sample;
      if (this.used === this.block.length) {
        this.port.postMessage(this.block.slice());
        this.used = 0;
      }
    }
    return true;
  }
});
