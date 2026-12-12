// Lanternwick Labyrinth — every sound is synthesized with WebAudio; the game
// ships no audio files. A soft two-oscillator pad breathes under the maze,
// and short plucked notes mark steps, keys, gems, the gate and the wardens.

let ctx = null, master = null, muted = false, padNodes = null;

export function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.5;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp); comp.connect(ctx.destination);
  startPad();
}

function startPad() {
  // A slow dusk chord (D–A–F#) through a wandering lowpass: garden at night.
  const gain = ctx.createGain(); gain.gain.value = 0.035;
  const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 520; filter.Q.value = 0.6;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 190;
  lfo.connect(lfoGain); lfoGain.connect(filter.frequency); lfo.start();
  for (const [freq, type, vol] of [[146.83, 'triangle', 1], [220, 'sine', 0.7], [369.99, 'sine', 0.35]]) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain(); g.gain.value = vol;
    o.connect(g); g.connect(filter); o.start();
  }
  filter.connect(gain); gain.connect(master);
  padNodes = { gain };
}

function tone(freq, dur, { type = 'sine', vol = 0.22, slide = 0, delay = 0 } = {}) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.05);
}

function noise(dur, vol, freq, delay = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, (ctx.sampleRate * dur) | 0);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.9;
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master); src.start(t0);
}

export const sfx = {
  step(alt) { noise(0.05, 0.05, alt ? 900 : 720); },
  bump() { tone(120, 0.09, { type: 'triangle', vol: 0.1, slide: -40 }); },
  key(n) { [880, 1174.7, 1568].forEach((f, i) => tone(f * (1 + n * 0.06), 0.34, { type: 'triangle', vol: 0.2, delay: i * 0.07 })); },
  gem() { tone(1568, 0.22, { vol: 0.14 }); tone(2093, 0.3, { vol: 0.1, delay: 0.06 }); },
  unlock() { tone(392, 0.5, { type: 'triangle', vol: 0.22 }); tone(587.3, 0.6, { type: 'triangle', vol: 0.2, delay: 0.12 }); noise(0.3, 0.08, 2400, 0.05); },
  locked() { tone(196, 0.16, { type: 'square', vol: 0.07 }); tone(185, 0.2, { type: 'square', vol: 0.07, delay: 0.13 }); },
  thorn() { noise(0.14, 0.16, 1800); tone(330, 0.18, { type: 'sawtooth', vol: 0.06, slide: -140 }); },
  caught() { tone(523.3, 0.4, { type: 'sawtooth', vol: 0.1, slide: -320 }); noise(0.35, 0.12, 500); },
  warn() { tone(1046.5, 0.12, { vol: 0.06 }); },
  click() { tone(740, 0.07, { type: 'triangle', vol: 0.1 }); },
  win() { [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => tone(f, 0.55, { type: 'triangle', vol: 0.2, delay: i * 0.11 })); },
  lose() { [392, 349.2, 311.1, 261.6].forEach((f, i) => tone(f, 0.5, { type: 'triangle', vol: 0.16, delay: i * 0.16 })); },
};

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}
export const isMuted = () => muted;
