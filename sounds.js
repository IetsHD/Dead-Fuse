// Every sound in Dead Fuse, made from maths: no audio files. makeSounds(rate) returns { name: [variant, variant, ...] }.
// Check levels with: node tools/check_sounds.js
globalThis.makeSounds = rate => {
  let seed = 12345;
  const R = (a = 1, b = 0) => { seed = seed * 1664525 + 1013904223 >>> 0; return b + seed / 4294967296 * (a - b); };
  const TAU = Math.PI * 2;
  const buf = (sec, fn) => { const d = new Float32Array(Math.round(sec * rate)); if (fn) for (let i = 0; i < d.length; i++) d[i] = fn(i / rate, i); return d; };
  const hiss = sec => buf(sec, () => R(1, -1));
  const add = (a, b, vol = 1, at = 0) => { const o = Math.round(at * rate); for (let i = 0; i < b.length && i + o < a.length; i++) a[i + o] += b[i] * vol; return a; };
  const env = (d, fn) => { for (let i = 0; i < d.length; i++) d[i] *= fn(i / rate); return d; };
  const drive = (d, k) => { for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k); return d; };
  const pulse = (t, a, r) => t < 0 ? 0 : t < a ? t / a : Math.exp(-(t - a) / r);          // quick rise, natural fall
  const lerp = (pts, t) => {                                                               // [[time, value], ...]
    for (let i = 1; i < pts.length; i++) if (t < pts[i][0]) { const [a, x] = pts[i - 1], [b, y] = pts[i]; return x + (y - x) * (t - a) / (b - a); }
    return pts[pts.length - 1][1];
  };
  // Filter with a frequency that may move over time. type: lp, hp or bp
  function filt(d, type, freq, q = .7) {
    const out = new Float32Array(d.length), move = typeof freq === 'function'; let b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < d.length; i++) {
      if (!i || move && !(i & 31)) {
        const w = TAU * Math.min(rate * .45, Math.max(20, move ? freq(i / rate) : freq)) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
        if (type === 'lp') { b1 = (1 - c) / a0; b0 = b2 = b1 / 2; } else if (type === 'hp') { b1 = -(1 + c) / a0; b0 = b2 = -b1 / 2; } else { b0 = al / a0; b1 = 0; b2 = -b0; }
        a1 = -2 * c / a0; a2 = (1 - al) / a0;
      }
      const x = d[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y;
    }
    return out;
  }
  // Remove rumble offset, fade the ends, set the loudness.
  function done(d, peak = .9, fade = .012, tail = .05) {
    d = filt(d, 'hp', 24); let m = 0; for (const v of d) m = Math.max(m, Math.abs(v));
    const f = fade * rate, g = tail * rate; for (let i = 0; i < d.length; i++) d[i] *= peak / m * Math.min(1, i / f, (d.length - 1 - i) / g);
    return d;
  }
  const hit = (d, peak, tail) => done(d, peak, .0008, tail);
  function loop(d, sec, peak) {                                                            // blend the end into the start so it repeats without a click
    const n = Math.round(sec * rate), x = d.length - n, out = d.slice(0, n); let m = 0;
    for (let i = 0; i < x; i++) { const k = i / x; out[i] = d[i] * Math.sqrt(k) + d[n + i] * Math.sqrt(1 - k); }
    for (const v of out) m = Math.max(m, Math.abs(v)); for (let i = 0; i < n; i++) out[i] *= peak / m; return out;
  }
  // Ringing object: a list of [frequency, loudness, fade time]
  const ring = (sec, modes, detune = 1) => { const d = buf(sec); for (const [f, a, r] of modes) { const p = R(TAU); for (let i = 0; i < d.length; i++) { const t = i / rate; d[i] += Math.sin(TAU * f * detune * t + p) * a * Math.exp(-t / r); } } return d; };
  const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

  // A voice: buzzing vocal cords plus breath, pushed through moving mouth shapes (formants).
  function voice({ sec, pitch, mouth, breath = .3, rough = .5, growl = 28, shape, grit = 2.5 }) {
    let ph = 0, jit = 0, sub = 0;
    const cords = buf(sec, t => {
      jit += (R(1, -1) - jit) * .004; const f = lerp(pitch, t) * (1 + jit * 1.6); const p0 = ph; ph = (ph + f / rate) % 1; if (ph < p0) sub = R(1, .45);
      const g = ph < .6 ? Math.sin(Math.PI * ph / .6) ** 2 : -.35 * (1 - (ph - .6) / .4);  // opening and snapping shut
      return g * sub * (1 - rough * (.5 + .5 * Math.sin(TAU * growl * t + 6 * jit)));
    });
    add(cords, filt(hiss(sec), 'bp', 1500, .4), breath);
    const out = buf(sec);
    for (const [pts, q, vol] of mouth) add(out, filt(cords, 'bp', t => lerp(pts, t), q), vol);
    return done(env(drive(out, grit), t => lerp(shape, t)), .85, .02, .08);
  }
  const wet = (sec, n, lo, hi) => {                                                        // squelch: lots of tiny gooey pops
    const d = buf(sec); for (let i = 0; i < n; i++) { const f = R(hi, lo), l = R(.06, .02), up = R(2.4, 1.2); add(d, buf(l, t => Math.sin(TAU * f * (t + (up - 1) * t * t / l / 2)) * Math.sin(Math.PI * t / l) ** 2), R(1, .3), R() ** 1.6 * (sec - .08)); }
    return d;
  };
  const crack = (f, r) => add(env(filt(hiss(.12), 'bp', f, 1.2), t => Math.exp(-t / r)), ring(.12, [[f * .5, .5, r * 1.4], [f * .83, .4, r], [f * 1.37, .25, r * .7]]), .6);
  const bell = (f, sec, k = 1) => ring(sec, [[f * .5, .5, 1.6 * k], [f, 1, 1.1 * k], [f * 1.19, .6, .8 * k], [f * 1.5, .4, .6 * k], [f * 2, .5, .5 * k], [f * 2.74, .25, .3 * k], [f * 4.1, .12, .15 * k]]);
  const step = heavy => {
    const d = buf(heavy ? .6 : .22, t => Math.sin(TAU * (heavy ? 60 * t - 30 * t * t : 95 * t - 120 * t * t)) * pulse(t, .004, heavy ? .1 : .03) * (heavy ? 1.3 : .8));
    add(d, env(filt(hiss(.2), 'bp', R(1500, 900), .8), t => pulse(t, .004, .03)), .5);
    for (let i = 0; i < 9; i++) add(d, env(filt(hiss(.02), 'bp', R(4200, 1800), 2), t => Math.exp(-t / .004)), R(.5, .1), R(heavy ? .25 : .1));   // grit
    return hit(d, .8);
  };

  // Background music: one 16-bar horror tune, in three layers of exactly the same length.
  // calm = drone, sour chords, a broken music box, a bell and nervous strings (always on); beat = heartbeat, creeping bass and metal (on top during the action);
  // dread = war drums and growling brass (on top when many zombies are close).
  const beat = 60 / 88, n = Math.round(64 * beat * rate), hz = m => 440 * 2 ** ((m - 69) / 12);
  const put = (d, b, vol, at) => { for (let i = 0, o = Math.round(at * beat * rate); i < b.length; i++) d[(o + i) % n] += b[i] * vol; };      // tails run on into the start, so it loops cleanly
  const saw = (f, p = R()) => () => (p = (p + f / rate) % 1) * 2 - 1;
  const ends = (d, a, z) => env(d, t => Math.min(1, t / a, (d.length / rate - t) / z));
  function dread() {
    const d = new Float32Array(n), drum = f => buf(.6, t => (Math.sin(TAU * (f * t + 2.4 * (1 - Math.exp(-t / .03)))) + .25 * R(1, -1) * Math.exp(-t / .012)) * pulse(t, .002, .13) * Math.min(1, (.6 - t) / .1)), big = drum(52), mid = drum(74), high = drum(98);
    const anvil = ends(drive(ring(1, [[233, 1, .2], [371, .8, .16], [618, .6, .1], [1043, .4, .07]]), 1.6), .001, .3);
    const brass = (m, L) => { const b = buf(L); for (const o of [0, .13, 1, 12.07]) add(b, buf(L, saw(hz(m + o))), o === 1 ? .5 : 1); return ends(drive(filt(b, 'lp', t => 170 + 620 * Math.sin(Math.PI * Math.min(1, t / L * 1.4)) ** 2, 1.3), 1.5), .06, .35); };      // a half step rubbing against itself
    [33, 29, 33, 27, 33, 34, 27, 28].forEach((root, c) => {
      const at = c * 8; put(d, brass(root, 3.2 * beat), .4, at); put(d, brass(root + 1, 1.4 * beat), .34, at + 4); put(d, brass(root - (c % 2 ? 0 : 2), 2 * beat), .4, at + 5.5);
      for (const bar of [0, 4]) {
        for (const [b, k, v] of [[0, big, 1], [.75, mid, .5], [1.5, big, .8], [2, mid, .55], [2.75, high, .5], [3, big, .9], [3.5, mid, .5], [3.75, high, .45]]) put(d, k, v, at + bar + b);
        put(d, anvil, .22, at + bar + 2);
      }
      if (c % 2) for (let i = 0; i < 8; i++) put(d, [mid, high][i % 2], .25 + i * .08, at + 6 + i / 4);      // a roll into the next line
    });
    let m = 0; for (const v of d) m = Math.max(m, Math.abs(v)); for (let i = 0; i < n; i++) d[i] *= .6 / m; return d;
  }
  function music() {
    const calm = new Float32Array(n), drums = new Float32Array(n), made = {};
    const box = m => { const f = hz(m) * R(1.006, .99); return buf(2.2, t => { const w = TAU * f * (t + .012 * Math.sin(TAU * 3.1 * t) / 19); return (Math.sin(w) + .3 * Math.sin(2.02 * w) * Math.exp(-t / .3) + .2 * Math.sin(5.4 * w) * Math.exp(-t / .06)) * pulse(t, .004, .55) * Math.min(1, (2.2 - t) / .3); }); };   // every note a little out of tune
    const bass = m => made['s' + m] ??= ends(filt(buf(.4, saw(hz(m), 0)), 'lp', t => 180 + 900 * Math.exp(-t / .07), 1.6), .005, .25);
    const pluck = m => made['p' + m] ??= env(filt(buf(.3, saw(hz(m), 0)), 'bp', 1400, 1.2), t => pulse(t, .002, .05) * Math.min(1, (.3 - t) / .05));
    const strings = (notes, L, bend = 0) => {                                               // bows trembling on neighbouring notes
      const d = buf(L); for (const m of notes) { let p = R(); add(d, buf(L, t => (p = (p + hz(m + bend * (t / L) ** 2) / rate) % 1) * 2 - 1)); }
      return env(filt(d, 'bp', 1500, .5), t => Math.sin(Math.PI * t / L) ** 2 * (.6 + .4 * Math.sin(TAU * 8.5 * t)));
    };
    // each line is two bars: bass note, chord, then the melody as beat, note, beat, note...
    [[45, [52, 57, 60], [0, 76, 1, 77, 2, 76, 4, 72, 5, 71, 6, 69]], [41, [53, 56, 60], [0, 80, 2, 77, 4, 72, 6, 68]],
      [45, [52, 57, 60], [0, 76, 1, 77, 2, 76, 4, 81, 6, 76]], [39, [51, 54, 57], [0, 75, 2, 78, 4, 81, 6, 75]],
      [45, [52, 57, 60], [0, 76, 1, 77, 2, 76, 4, 72, 5, 71, 6, 69]], [46, [53, 58, 62], [0, 70, 1.5, 74, 3, 77, 6, 70]],
      [39, [51, 54, 57], [0, 84, 2, 81, 4, 78, 6, 75]], [40, [52, 56, 65], [0, 76, 1, 77, 2, 76, 4, 71, 5, 68]]].forEach(([root, chord, tune], c) => {
      const at = c * 8, L = 8 * beat + 1.2, pad = buf(L);
      for (const m of chord) for (const off of [.993, 1.006]) add(pad, buf(L, saw(hz(m) * off)));
      put(calm, ends(filt(pad, 'lp', t => 330 + 330 * Math.sin(Math.PI * t / L) ** 2, 1), 1.1, 1.2), .085, at);
      for (let i = 0; i < tune.length; i += 2) { const b = box(tune[i + 1]); [[0, .3], [1, .1], [2, .05]].forEach(([d, v]) => put(calm, b, v, at + tune[i] + d)); }
      if (c % 2 === 0) put(calm, ends(bell(110, 5), .004, .5), .16, at);                      // a church bell far off
      if (c % 4 === 3) put(calm, strings([81, 82, 87], L), .16, at);
      for (let i = 0; i < 16; i++) put(drums, bass(root + [0, 0, 1, 0, 0, 0, 1, -1][i % 8]), i % 4 ? .5 : .7, at + i / 2);                  // creeps a half step up and down
      for (let i = 0; i < 32; i++) if (i % 8 !== 7) put(drums, pluck(root + 36 + (i % 4 === 2 ? 1 : 0)), i % 4 ? .16 : .3, at + i / 4);       // a clock that won't stop
      if (c % 4 === 3) put(drums, strings([69, 70, 75], L, 12), .3, at);                       // a scream that keeps rising
    });
    const long = n / rate + 1, drone = buf(long); for (const f of [55, 55.45, 82.1]) add(drone, buf(long, saw(Math.round(f * n / rate) * rate / n)));      // whole number of waves, so it loops too
    put(calm, filt(drone, 'lp', 210, .8).slice(-n), .1, 0);                              // skip the first second, while the filter settles
    const thump = k => buf(.3, t => Math.sin(TAU * (48 * k * t + 3.2 * (1 - Math.exp(-t / .035)))) * pulse(t, .004, .08) * Math.min(1, (.3 - t) / .05)), lub = thump(1), dub = thump(1.25);
    const clank = ends(drive(add(ring(1.3, [[311, 1, .3], [523, .8, .22], [857, .7, .16], [1390, .5, .1], [2210, .3, .05]]), env(filt(hiss(.2), 'hp', 2500), t => Math.exp(-t / .02)), .8), 1.4), .001, .3);
    for (let bar = 0; bar < 16; bar++) {
      for (const b of [0, 2]) { put(drums, lub, .95, bar * 4 + b); put(drums, dub, .65, bar * 4 + b + .4); }
      if (bar % 2) put(drums, clank, .3, bar * 4 + 3); if (bar % 8 === 7) for (let i = 0; i < 6; i++) put(drums, dub, .3 + i * .1, bar * 4 + 2.5 + i / 4);
    }
    for (const d of [calm, drums]) { let m = 0; for (const v of d) m = Math.max(m, Math.abs(v)); for (let i = 0; i < n; i++) d[i] *= .6 / m; }
    return { calm: [calm], beat: [drums] };
  }

  return {
    boom: times(3, () => {
      const L = 2.8, d = buf(L); let ph = 0; const top = R(120, 95);
      add(d, buf(L, t => { ph += (30 + top * Math.exp(-t / .07)) / rate; return Math.sin(TAU * ph) * pulse(t, .003, .42); }), 1.25);        // chest-thumping drop
      add(d, env(filt(hiss(L), 'lp', t => 320 + 6000 * Math.exp(-t / .12), .6), t => pulse(t, .002, .32)), 2.6);                                // fireball
      add(d, env(filt(hiss(.08), 'hp', 1800), t => Math.exp(-t / .014)), 1.8);                                                                // first crack
      add(d, env(filt(hiss(L), 'lp', 210, .6), t => pulse(t, .1, .75)), 1.5);                                                                  // rolling rumble
      drive(d, 1.8);
      for (let i = 0; i < 40; i++) { const at = .22 + R() ** 1.7 * 2; add(d, env(filt(hiss(.05), 'bp', R(3600, 700), 3), t => Math.exp(-t / .009)), R(.55, .1) * Math.exp(-at * .9), at); }   // debris landing
      return hit(d, .95, .4);
    }),
    fuse: [(() => {
      const d = filt(hiss(1.7), 'hp', 3800); let k = 1; for (let i = 0; i < d.length; i++) { if (!(i % 220)) k += (R(1.5, .3) - k) * .6; d[i] *= k * .35; }
      for (let i = 0; i < 90; i++) add(d, env(filt(hiss(.012), 'bp', R(7000, 2500), 1.5), t => Math.exp(-t / .0018)), R(2.2, .5), R(1.68));
      return loop(d, 1.4, .6);
    })()],
    place: times(2, i => {
      const d = ring(.9, [[182, 1, .09], [437, .7, .13], [811, .45, .1], [1290, .3, .07], [2140, .15, .04]], 1 + i * .06);
      add(d, buf(.2, t => Math.sin(TAU * (80 * t - 90 * t * t)) * pulse(t, .002, .05)), 1.3); add(d, env(filt(hiss(.5), 'hp', 2500), t => pulse(t, .08, .1)), .5, .1);
      return hit(d, .8);
    }),
    groan: times(5, i => {
      const s = R(1.9, 1.2), p = R(98, 72), up = R(1.45, 1.1);
      return voice({ sec: s, pitch: [[0, p * .9], [s * .35, p * up], [s, p * .72]], rough: .6, growl: R(34, 22), breath: .35, shape: [[0, 0], [.12, .8], [s * .5, 1], [s, 0]],
        mouth: [[[[0, 380], [s * .4, 680], [s, 420]], 5, 1], [[[0, 820], [s * .4, 1120], [s, 760]], 7, .75], [[[0, 2300], [s, 2500]], 8, .3]] });
    }),
    screech: times(3, () => {
      const s = R(1.05, .7), p = R(300, 235);
      return voice({ sec: s, pitch: [[0, p], [s * .25, p * 1.9], [s * .7, p * 1.6], [s, p * .8]], rough: .75, growl: R(85, 60), breath: .8, grit: 3.5, shape: [[0, 0], [.04, 1], [s * .6, .85], [s, 0]],
        mouth: [[[[0, 700], [s * .3, 1050], [s, 700]], 3, 1], [[[0, 1500], [s * .3, 1900], [s, 1400]], 4, .8], [[[0, 3100], [s, 2800]], 5, .5]] });
    }),
    roar: times(2, () => {
      const s = R(2.3, 1.8), p = R(60, 48);
      const d = voice({ sec: s, pitch: [[0, p * .8], [s * .3, p * 1.5], [s, p * .7]], rough: .7, growl: 19, breath: .7, grit: 4, shape: [[0, 0], [.18, 1], [s * .6, .9], [s, 0]],
        mouth: [[[[0, 260], [s * .4, 480], [s, 280]], 3, 1.2], [[[0, 640], [s * .4, 860], [s, 560]], 5, .8], [[[0, 1900], [s, 1700]], 6, .3]] });
      return done(add(d, env(filt(hiss(s), 'lp', 160), t => Math.sin(Math.PI * Math.min(1, t / s))), 1.2), .9, .02, .1);
    }),
    attack: times(3, () => {
      const p = R(170, 125), d = voice({ sec: .5, pitch: [[0, p], [.12, p * 1.7], [.5, p * .8]], rough: .7, growl: 48, breath: .6, grit: 4, shape: [[0, 0], [.03, 1], [.25, .8], [.5, 0]], mouth: [[[[0, 600], [.15, 950], [.5, 600]], 3, 1], [[[0, 1400], [.5, 1500]], 4, .7], [[[0, 2700], [.5, 2600]], 5, .35]] });
      add(d, env(filt(hiss(.3), 'bp', t => 500 + 5000 * Math.sin(Math.PI * Math.min(1, t / .22)), 1.4), t => Math.sin(Math.PI * Math.min(1, t / .22)) ** 2), .9);   // claws through the air
      return hit(d, .9);
    }),
    die: times(3, () => {
      const s = R(1.1, .8), p = R(150, 110);
      return voice({ sec: s, pitch: [[0, p * 1.3], [.1, p * 1.5], [s, p * .45]], rough: .7, growl: 30, breath: .5, grit: 3, shape: [[0, 0], [.02, 1], [s * .5, .6], [s, 0]], mouth: [[[[0, 800], [s, 380]], 4, 1], [[[0, 1250], [s, 700]], 6, .7], [[[0, 2600], [s, 2200]], 7, .25]] });
    }),
    gore: times(3, () => {
      const d = wet(.6, 34, 140, 900); add(d, env(filt(hiss(.3), 'lp', t => 250 + 2600 * Math.exp(-t / .03), 1), t => pulse(t, .002, .06)), 1.6);
      return hit(drive(add(d, buf(.2, t => Math.sin(TAU * (90 * t - 100 * t * t)) * pulse(t, .002, .05)), 1.2), 1.5), .9);
    }),
    crate: times(3, () => {
      const d = buf(1.1); add(d, buf(.2, t => Math.sin(TAU * (130 * t - 160 * t * t)) * pulse(t, .002, .05)), 1.2);
      for (let i = 0; i < 16; i++) add(d, crack(R(2300, 450), R(.03, .012)), R(1.1, .3) * (i < 5 ? 1.2 : .7), i < 5 ? R(.05) : R() ** 1.5 * .5);
      for (let i = 0; i < 7; i++) add(d, ring(.2, [[R(520, 260), .6, .035], [R(980, 600), .35, .025]]), R(.7, .3), R(.95, .3));                   // planks bouncing
      return hit(drive(d, 1.3), .9, .1);
    }),
    claw: times(3, () => {
      const d = buf(.7); for (let k = 0; k < 3; k++) {
        const L = R(.17, .11), f = R(2400, 1500), am = R(150, 90);
        add(d, env(filt(hiss(L), 'bp', t => f * (1 + t * 2), 2.5), t => Math.sin(Math.PI * t / L) * (.4 + .6 * (Math.sin(TAU * am * t) > 0))), 1.4, k * .17); add(d, crack(R(900, 500), .015), .5, k * .17);
      } return hit(d, .8);
    }),
    step: times(5, () => step(false)),
    stomp: times(2, () => step(true)),
    hurt: times(3, () => {
      const p = R(175, 145), d = voice({ sec: .4, pitch: [[0, p * 1.25], [.4, p * .75]], rough: .25, growl: 40, breath: .5, grit: 1.8, shape: [[0, 0], [.02, 1], [.18, .6], [.4, 0]], mouth: [[[[0, 720], [.4, 520]], 5, 1], [[[0, 1180], [.4, 980]], 7, .7], [[[0, 2500], [.4, 2400]], 8, .25]] });
      return hit(add(d, buf(.25, t => Math.sin(TAU * (110 * t - 140 * t * t)) * pulse(t, .002, .06)), 1.4), .9);
    }),
    heart: [hit(add(buf(.5, t => Math.sin(TAU * (62 * t - 40 * t * t)) * pulse(t, .012, .05)), buf(.3, t => Math.sin(TAU * (74 * t - 60 * t * t)) * pulse(t, .01, .04)), .7, .17), .9)],
    pickup: [(() => { const d = buf(.9); add(d, crack(2600, .01), .5); [523, 784, 1047].forEach((f, i) => add(d, ring(.7, [[f, 1, .16], [f * 2.01, .35, .09], [f * 3.98, .12, .05]]), .7, .03 + i * .065)); return hit(d, .75, .15); })()],
    buy: [(() => { const d = buf(1.1); for (let i = 0; i < 5; i++) add(d, crack(R(3200, 2000), .006), .7, i * .035); add(d, ring(.3, [[240, 1, .05], [610, .6, .06], [1420, .4, .04]]), .9, .19); [659, 988].forEach((f, i) => add(d, ring(.8, [[f, 1, .2], [f * 2, .3, .1], [f * 4.1, .1, .05]]), .6, .22 + i * .08)); return hit(d, .75, .2); })()],
    clear: [(() => { const d = buf(3.4); [[220, 0], [261.6, .16], [329.6, .32], [440, .5]].forEach(([f, at]) => add(d, bell(f, 2.8, .9), .4, at)); return done(d, .7, .002, .6); })()],
    ko: [(() => { const d = buf(1.8); add(d, buf(.6, t => Math.sin(TAU * (58 * t - 18 * t * t)) * pulse(t, .003, .18)), 1.5); add(d, bell(294, 1.7, .6), .5); add(d, bell(440, 1.5, .6), .5, .11); return hit(drive(d, 1.3), .85, .4); })()],
    down: [(() => { const L = 2.2, d = buf(L); let p = 0; add(d, buf(L, t => { p += (38 + 130 * Math.exp(-t / .5)) / rate; return Math.sin(TAU * p) * pulse(t, .01, .7); }), 1); add(d, bell(110, L, .8), .5); add(d, env(filt(hiss(L), 'lp', 500), t => pulse(t, .02, .4)), .8); return done(drive(d, 1.4), .85, .003, .4); })()],
    kick: times(2, i => { const d = ring(.7, [[150, 1, .06], [391, .8, .1], [702, .5, .08], [1190, .3, .05]], 1 + i * .07); add(d, buf(.2, t => Math.sin(TAU * (110 * t - 150 * t * t)) * pulse(t, .002, .04)), 1.4); add(d, env(filt(hiss(.6), 'bp', 420, 1.5), t => pulse(t, .05, .16)), .9, .03); return hit(d, .85, .1); }),
    throw: times(2, () => done(env(filt(hiss(.4), 'bp', t => 350 + 1900 * Math.sin(Math.PI * Math.min(1, t / .32)), 1.6), t => Math.sin(Math.PI * Math.min(1, t / .36)) ** 2), .6)),
    stick: times(2, () => hit(add(wet(.4, 16, 180, 700), env(filt(hiss(.2), 'lp', 900, 1), t => pulse(t, .002, .035)), 1.6), .85)),
    ice: times(2, () => {
      const d = buf(1.9); add(d, env(filt(hiss(1.2), 'hp', 1500), t => pulse(t, .004, .2)), 1); add(d, buf(.4, t => Math.sin(TAU * (120 * t - 110 * t * t)) * pulse(t, .002, .08)), 1.1);
      for (let i = 0; i < 46; i++) { const f = R(6200, 1700), at = R() ** 2 * 1.3; add(d, ring(.35, [[f, 1, R(.09, .02)], [f * 1.53, .5, .03], [f * 2.32, .3, .015]]), R(.4, .1) * Math.exp(-at), at); } return hit(d, .85, .2);
    }),
    alarm: [(() => { const L = 1.12, d = buf(L); for (let i = 0; i < 28; i++) add(d, ring(.12, [[i % 2 ? 2350 : 2090, 1, .035], [i % 2 ? 3920 : 3510, .5, .02], [5600, .25, .01]]), R(1, .8), i * .04); return loop(d, 1, .55); })()],
    beep: [done(buf(.11, t => Math.sin(TAU * 1870 * t) + .3 * Math.sin(TAU * 3740 * t)), .45, .004, .02)],
    boxroll: [(() => {                                                                      // a worn-out music box, winding up
      const d = buf(3), tune = [659, 784, 988, 784, 1047, 988, 784, 740, 659, 740, 988, 1175, 1319, 1175, 988, 1319]; let at = .15;
      add(d, crack(700, .03), .9); for (let i = 0; i < tune.length; i++) { add(d, ring(.6, [[tune[i] * R(1.012, .988), 1, .16], [tune[i] * 2.76, .3, .06], [tune[i] * 5.4, .12, .02]]), .6, at); at += .2 - i * .006; } return done(d, .7, .002, .3);
    })()],
    boxwin: [(() => { const d = buf(1.5); add(d, crack(1500, .02), .6); [392, 523, 659, 784].forEach((f, i) => add(d, ring(1.2, [[f, 1, .3], [f * 2, .4, .16], [f * 3.01, .2, .08]]), .5, .04 + i * .05)); return hit(d, .75, .3); })()],
    boss: times(2, () => {
      const s = R(3.4, 3), p = R(44, 38), d = voice({ sec: s, pitch: [[0, p], [s * .25, p * 1.8], [s * .7, p * 1.5], [s, p * .7]], rough: .75, growl: 15, breath: .9, grit: 5, shape: [[0, 0], [.25, 1], [s * .7, .9], [s, 0]], mouth: [[[[0, 220], [s * .4, 420], [s, 240]], 2.5, 1.3], [[[0, 540], [s * .4, 760], [s, 480]], 4, .9], [[[0, 1600], [s, 1500]], 5, .35]] });
      add(d, buf(s, t => Math.sin(TAU * 33 * t + 2 * Math.sin(TAU * 5 * t)) * Math.sin(Math.PI * t / s)), .8); add(d, crack(500, .05), .7, .1); return done(drive(d, 1.4), .95, .02, .2);
    }),
    ...music(),
    scream: times(2, () => {                                                                // a human scream that tears
      const s = R(2.1, 1.8), p = R(560, 500), d = voice({ sec: s, pitch: [[0, p * .6], [.25, p], [.6, p * 1.75], [s * .7, p * 1.6], [s, p * .7]], rough: .7, growl: 71, breath: .8, grit: 4.5, shape: [[0, 0], [.2, .35], [.5, .6], [.65, 1], [s * .8, .9], [s, 0]], mouth: [[[[0, 700], [.6, 1250], [s, 800]], 3, 1], [[[0, 1700], [.6, 2300], [s, 1600]], 4, .9], [[[0, 3300], [s, 3600]], 5, .6]] });
      return done(drive(d, 1.5), .95, .02, .2);
    }),
    sob: times(3, () => {                                                                   // quiet crying, breath by breath
      const s = R(2, 1.6), p = R(340, 290), sobs = t => Math.max(0, Math.sin(TAU * 2.1 * t)) ** 1.5 * Math.min(1, (s - t) / .4);
      return done(env(voice({ sec: s, pitch: [[0, p], [s * .3, p * 1.25], [s, p * .8]], rough: .15, growl: 9, breath: .7, grit: 1.4, shape: [[0, 0], [.05, 1], [s, .7]], mouth: [[[[0, 420], [s, 520]], 5, 1], [[[0, 1500], [s, 1250]], 6, .4], [[[0, 2800], [s, 2700]], 7, .2]] }), sobs), .6, .02, .1);
    }),
    gulp: times(2, () => { const d = buf(.8); add(d, crack(900, .02), .9); add(d, buf(.35, t => Math.sin(TAU * (210 * t - 190 * t * t)) * pulse(t, .02, .09)), 1.2, .12); add(d, wet(.3, 10, 120, 420), .8, .16); add(d, buf(.3, t => Math.sin(TAU * (90 * t - 60 * t * t)) * pulse(t, .02, .08)), 1.2, .34); return hit(d, .9, .1); }),
    dragon: times(2, () => {                                                                // a deep roar with a torn scream on top
      const s = R(3.6, 3.2), low = voice({ sec: s, pitch: [[0, 48], [s * .2, 96], [s * .6, 84], [s, 40]], rough: .8, growl: 13, breath: 1, grit: 5, shape: [[0, 0], [.2, 1], [s * .65, .9], [s, 0]], mouth: [[[[0, 260], [s * .3, 560], [s, 260]], 2.5, 1.3], [[[0, 700], [s * .3, 1100], [s, 560]], 4, .9], [[[0, 1900], [s, 1500]], 5, .4]] });
      const top = voice({ sec: s, pitch: [[0, 210], [s * .25, 460], [s * .6, 390], [s, 150]], rough: .8, growl: 37, breath: .8, grit: 4, shape: [[0, 0], [.35, 0], [.6, 1], [s * .6, .7], [s * .9, 0], [s, 0]], mouth: [[[[0, 900], [s * .3, 1700], [s, 800]], 4, 1], [[[0, 2300], [s, 2900]], 5, .7]] });
      return done(drive(add(low, top, .55), 1.4), .95, .02, .3);
    }),
    breath: [(() => { const L = 4.4, d = env(filt(hiss(L), 'lp', t => 500 + 260 * Math.sin(t * 7), .8), t => pulse(t, .25, 1.9)); let k = 1; add(d, env(filt(hiss(L), 'bp', 1500, .8), t => { if (R() < .002) k = R(1.6); return pulse(t, .3, 1.5) * .25 * k; })); return done(drive(d, 1.8), .9, .05, .5); })()],
    zap: [(() => {                                                                          // mains hum with crackling sparks; repeats without a seam
      const L = 2, d = buf(L, t => { const h = Math.sin(TAU * 50 * t) * .5 + Math.sin(TAU * 100 * t) * .45 + Math.sin(TAU * 150 * t) * .25 + Math.sin(TAU * 350 * t) * .12; return Math.tanh(h * 1.8) * .4; });
      for (let i = 0; i < 46; i++) { const q = R(170, 70); add(d, env(filt(hiss(.05), 'hp', 1800, .7), t => Math.exp(-t * q)), R(.9, .25), R(L - .1, .02)); }
      return hit(d, .7, .001);
    })()],
    dread: [dread()],
    thud: times(2, () => { const L = 1.3, d = buf(L); let p = 0; add(d, buf(L, t => { p += (27 + 85 * Math.exp(-t / .045)) / rate; return Math.sin(TAU * p) * pulse(t, .003, .3); }), 1.6); add(d, env(filt(hiss(L), 'lp', 130), t => pulse(t, .01, .35)), 1.6); return hit(drive(d, 1.5), .95, .3); }),      // felt in your chest, right next to it
    rumble: times(3, () => { const L = 3.6, w = R(9, 6), d = env(filt(hiss(L), 'lp', t => 60 + 130 * Math.exp(-t / .8), .8), t => pulse(t, .07, .95) * (.75 + .25 * Math.sin(TAU * w * t))); add(d, buf(L, t => Math.sin(TAU * (34 * t - 1.6 * t * t)) * pulse(t, .05, .7)), .2); return done(drive(d, 2), .9, .04, .6); }),      // a blast somewhere else
    ears: [done(buf(2.1, t => (Math.sin(TAU * 3420 * t) + .5 * Math.sin(TAU * 3441 * t)) * pulse(t, .06, .6)), .5, .05, .5)],                       // soft ringing
    kill: [(() => { const d = buf(1.1); add(d, crack(1100, .012), .9); add(d, bell(392, 1, .32), .55); add(d, buf(.3, t => Math.sin(TAU * (105 * t - 90 * t * t)) * pulse(t, .002, .06)), 1); return hit(drive(d, 1.2), .8, .25); })()],
    creak: times(3, () => {                                                                  // old wood: it sticks, slips and sticks again
      const L = R(1.7, 1.1), top = R(75, 45), d = buf(L); let p = 0, k = 0; const slips = buf(L, t => { p += (14 + top * Math.sin(Math.PI * t / L) ** 2) / rate; if (p >= 1) { p -= R(1.25, .85); k = R(1, .4); return k * 6; } return 0; });
      for (const [f, q, v] of [[R(430, 340), 9, 1], [R(980, 820), 11, .8], [R(1900, 1500), 8, .45], [R(3100, 2600), 6, .2]]) add(d, filt(slips, 'bp', f, q), v);
      return done(env(d, t => Math.sin(Math.PI * t / L) ** .7), .8, .02, .15);
    }),
    whisper: times(4, () => {                                                                // breathed syllables without a voice, so never quite words
      const L = 2.8, d = buf(L); let at = .1;
      while (at < L - .5) {
        const l = R(.27, .12), a = R(850, 350), b = R(2600, 1200), h = hiss(l), y = add(filt(h, 'bp', t => a + (b - a) * .15 * t / l, 4), filt(h, 'bp', t => b * (1.15 - .3 * t / l), 5), .9); add(y, filt(h, 'hp', 5200), .05);
        add(d, env(y, t => Math.sin(Math.PI * t / l) ** 1.3), R(1, .5), at); if (R() < .45) add(d, env(filt(hiss(.13), 'bp', 6200, 1.3), t => Math.sin(Math.PI * t / .13) ** 2), .35, at + l * .8); at += l + (R() < .25 ? R(.4, .2) : R(.07, .01));
      }
      return done(d, .7, .03, .2);
    }),
    wail: times(3, () => {                                                                   // someone, a long way off
      const s = R(3.2, 2.4), p = R(470, 380); return done(voice({ sec: s, pitch: [[0, p * .8], [s * .2, p * 1.45], [s * .5, p * 1.35], [s, p * .55]], rough: .35, growl: 31, breath: .6, grit: 2, shape: [[0, 0], [s * .18, 1], [s * .55, .8], [s, 0]], mouth: [[[[0, 600], [s * .3, 950], [s, 500]], 4, 1], [[[0, 1500], [s * .3, 1800], [s, 1100]], 5, .6]] }), .85, .05, .4);
    }),
    shriek: times(3, () => {                                                                // a jump scare: everything at once, without warning
      const s = R(1.5, 1.25), p = R(1080, 900), d = voice({ sec: s, pitch: [[0, p * .7], [.06, p], [s * .6, p * 1.12], [s, p * .5]], rough: .8, growl: 57, breath: .8, grit: 4.5, shape: [[0, 0], [.012, 1], [s * .55, .85], [s, 0]], mouth: [[[[0, 1000], [.1, 1450], [s, 800]], 3, 1], [[[0, 2200], [.1, 2700], [s, 1700]], 4, .9], [[[0, 3500], [s, 3600]], 5, .5]] });
      const k = R(1.06, .94); add(d, drive(buf(s, t => [311, 330, 466, 494, 698].reduce((n, f, i) => n + Math.sin(TAU * f * k * t + i + 2 * Math.sin(TAU * f * k * t)), 0) * .3 * pulse(t, .004, .38)), 1.6), .5);      // strings, all a little too close together
      add(d, buf(s, t => Math.sin(TAU * (46 * t - 2.4 * Math.exp(-t / .05))) * pulse(t, .004, .3)), .8); return hit(drive(d, 1.5), .95, .15);
    }),
    pant: times(2, () => {                                                                  // wet, slow breathing, close to your ear
      const L = 5, d = buf(L); let at = .05;
      while (at < L - 2.2) {
        const i = R(.95, .75), o = R(1.4, 1.15), g = R(31, 24);
        add(d, env(filt(hiss(i), 'bp', t => 800 + 900 * t / i, 2.2), t => Math.sin(Math.PI * t / i) ** 1.4), .7, at);
        add(d, env(add(filt(hiss(o), 'bp', t => 720 - 330 * t / o, 2), filt(hiss(o), 'bp', 1900, 3), .3), t => Math.min(1, t / .12) * (1 - t / o) ** 1.3 * (.6 + .4 * Math.sin(TAU * g * t))), 1.3, at + i + .12); at += i + o + R(.35, .2);
      }
      return done(drive(d, 1.6), .85, .03, .2);
    }),
    chop: [(() => {                                                                         // helicopter blades: ten thumps a second over a whining engine
      const L = 1, x = .2, d = env(filt(hiss(L + x), 'lp', 420, .8), t => .25 + 1.5 * Math.exp(-((t * 10 % 1) / .22))), e = env(filt(hiss(L + x), 'bp', 2100, 2), t => .12 + .4 * Math.exp(-((t * 10 % 1) / .15)));
      add(d, e, .35); add(d, buf(L + x, t => (Math.sin(TAU * 310 * t) + .6 * Math.sin(TAU * 620 * t)) * .035 + Math.sin(TAU * 40 * t) * .3 * Math.exp(-((t * 10 % 1) / .3)))); return loop(filt(drive(d, 1.7), 'hp', 24), L, .8);
    })()],
    radio: times(2, () => {                                                                 // static, a few beeps, and a voice you cannot make out
      const L = 2.4, d = env(filt(hiss(L), 'bp', t => 1900 + 700 * Math.sin(t * 9), 1), t => .35 + .25 * Math.sin(t * 31) * Math.sin(t * 7)); let at = .12;
      for (let i = 0; i < 5; i++) { const l = R() < .5 ? .07 : .17; add(d, buf(l, t => Math.sin(TAU * 1050 * t) * Math.min(1, t / .006, (l - t) / .006)), .5, at); at += l + .07; }
      while (at < L - .4) { const l = R(.2, .1), f = R(700, 400); add(d, env(filt(hiss(l), 'bp', t => f * (1 + .4 * Math.sin(t * 20)), 5), t => Math.sin(Math.PI * t / l)), 2.2, at); at += l + R(.1, .02); }
      return done(filt(drive(d, 2.2), 'bp', 1500, .6), .75, .01, .1);
    }),
    crack: times(3, () => {                                                                 // ice giving way: a sharp snap that runs off through the whole sheet
      const L = 1.6, d = buf(L); let at = 0; for (let i = 0; i < 16; i++) { const q = R(70, 25); add(d, env(filt(hiss(.12), 'bp', R(4200, 1300), 1.5), t => Math.exp(-t * q)), R(1, .3) * Math.exp(-at), at); at += R(.14, .01) * (1 + i * .05); }
      add(d, buf(L, t => Math.sin(TAU * (1500 * t * Math.exp(-t * 2.2) + 130 * t)) * pulse(t, .002, .22)), .5); add(d, buf(L, t => Math.sin(TAU * 62 * t) * pulse(t, .004, .2)), .9); return hit(drive(d, 1.6), .9, .2);
    }),
  };
};
