// 程序化音效引擎：全部声音由 WebAudio 实时合成，无需任何外部音频文件
const AudioSys = (() => {
  let ctx = null, master, sfx, ambGain, tensionGain, noiseBuf, distCurve;

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4;
    comp.connect(ctx.destination);
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(comp);
    sfx = ctx.createGain(); sfx.gain.value = 1; sfx.connect(master);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    distCurve = makeDistortion(380);
    buildAmbient();
  }

  function makeDistortion(k) {
    const n = 44100, c = new Float32Array(n), deg = Math.PI / 180;
    for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; c[i] = (3 + k) * x * 20 * deg / (Math.PI + k * Math.abs(x)); }
    return c;
  }
  function noise(loop = false) { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = loop; return s; }
  function panner(p) {
    if (ctx.createStereoPanner) { const n = ctx.createStereoPanner(); n.pan.value = Math.max(-1, Math.min(1, p || 0)); return n; }
    return ctx.createGain();
  }
  function filter(type, freq, q) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; return f; }
  function env(g, t, a, peak, d) {
    peak = Math.max(peak, 0.0002);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  // ---------- 环境底噪：低频嗡鸣 + 风声 + 紧张层 ----------
  function buildAmbient() {
    ambGain = ctx.createGain(); ambGain.gain.value = 0; ambGain.connect(master);
    [[41.2, 'sawtooth', 0.07], [41.9, 'sawtooth', 0.07], [61.7, 'triangle', 0.05], [29.1, 'sine', 0.12]].forEach(([f, type, v], i) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const lp = filter('lowpass', 170);
      const g = ctx.createGain(); g.gain.value = v;
      o.connect(lp); lp.connect(g); g.connect(ambGain); o.start();
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.04 + i * 0.027;
      const lg = ctx.createGain(); lg.gain.value = v * 0.6; lfo.connect(lg); lg.connect(g.gain); lfo.start();
    });
    const n = noise(true), bp = filter('bandpass', 420, 0.8), ng = ctx.createGain(); ng.gain.value = 0.07;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 260; lfo.connect(lg); lg.connect(bp.frequency); lfo.start();
    n.connect(bp); bp.connect(ng); ng.connect(ambGain); n.start();

    // 紧张层：不和谐的高频持续音，音量随危险度变化
    tensionGain = ctx.createGain(); tensionGain.gain.value = 0; tensionGain.connect(master);
    [[880, 0.5], [932.3, 0.5], [1318.5, 0.25], [110, 0.6]].forEach(([f, v]) => {
      const o = ctx.createOscillator(); o.type = f < 200 ? 'sawtooth' : 'sine'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = v * (f < 200 ? 0.35 : 0.2);
      const lp = filter('lowpass', f < 200 ? 400 : 3000);
      const vib = ctx.createOscillator(); vib.frequency.value = 5 + Math.random() * 2;
      const vg = ctx.createGain(); vg.gain.value = f * 0.006; vib.connect(vg); vg.connect(o.frequency); vib.start();
      o.connect(lp); lp.connect(g); g.connect(tensionGain); o.start();
    });
  }

  function startAmbient() {
    if (!ctx) return;
    const t = ctx.currentTime;
    ambGain.gain.cancelScheduledValues(t);
    ambGain.gain.setValueAtTime(ambGain.gain.value, t);
    ambGain.gain.linearRampToValueAtTime(0.38, t + 3);
    master.gain.setValueAtTime(0.9, t);
  }
  function fadeAmbient(time = 2) {
    if (!ctx) return;
    const t = ctx.currentTime;
    ambGain.gain.cancelScheduledValues(t);
    ambGain.gain.setValueAtTime(ambGain.gain.value, t);
    ambGain.gain.linearRampToValueAtTime(0, t + time);
    setTension(0);
  }
  function setTension(x) {
    if (!ctx) return;
    tensionGain.gain.setTargetAtTime(Math.max(0, x) * 0.13, ctx.currentTime, 0.4);
  }

  // ---------- 音效 ----------
  function heartbeat(vol) {
    if (!ctx) return;
    const t = ctx.currentTime;
    [0, 0.17].forEach((off, i) => {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(72, t + off); o.frequency.exponentialRampToValueAtTime(34, t + off + 0.16);
      const g = ctx.createGain(); env(g, t + off, 0.015, vol * (i ? 0.65 : 1), 0.2);
      o.connect(g); g.connect(sfx); o.start(t + off); o.stop(t + off + 0.3);
    });
  }

  function step(vol, pan = 0, heavy = false) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const s = noise(), f = filter('lowpass', heavy ? 260 : 700 + Math.random() * 500);
    const g = ctx.createGain(); env(g, t, 0.005, vol, heavy ? 0.28 : 0.09);
    const p = panner(pan);
    s.connect(f); f.connect(g); g.connect(p); p.connect(sfx);
    s.start(t, Math.random() * 1.5); s.stop(t + 0.4);
    if (heavy) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(58, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.2);
      const og = ctx.createGain(); env(og, t, 0.01, vol * 1.3, 0.25);
      o.connect(og); og.connect(p); o.start(t); o.stop(t + 0.35);
    }
  }

  function growl(vol = 0.5, pan = 0) {
    if (!ctx) return;
    const t = ctx.currentTime, dur = 1.5;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(65, t); o.frequency.linearRampToValueAtTime(105, t + 0.35); o.frequency.linearRampToValueAtTime(48, t + dur);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 23;
    const lg = ctx.createGain(); lg.gain.value = 28; lfo.connect(lg); lg.connect(o.frequency);
    const ws = ctx.createWaveShaper(); ws.curve = distCurve;
    const lp = filter('lowpass', 850);
    const n = noise(), nb = filter('bandpass', 320, 1.2), ng = ctx.createGain(); ng.gain.value = 0.6;
    const g = ctx.createGain(); env(g, t, 0.18, vol, dur);
    const p = panner(pan);
    o.connect(ws); n.connect(nb); nb.connect(ng); ng.connect(ws);
    ws.connect(lp); lp.connect(g); g.connect(p); p.connect(sfx);
    o.start(t); lfo.start(t); n.start(t); o.stop(t + dur + 0.3); lfo.stop(t + dur + 0.3); n.stop(t + dur + 0.3);
  }

  function hiss(vol = 0.3, pan = 0) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = noise(), hp = filter('highpass', 2200), bp = filter('peaking', 4200, 3);
    bp.gain.value = 10;
    const g = ctx.createGain(); env(g, t, 0.05, vol, 0.7);
    const p = panner(pan);
    n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(p); p.connect(sfx);
    n.start(t); n.stop(t + 1);
  }

  function scream() {
    if (!ctx) return;
    const t = ctx.currentTime, dur = 1.9;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(1.0, t + 0.02);
    out.gain.setValueAtTime(1.0, t + dur * 0.55);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    out.connect(master);
    const ws = ctx.createWaveShaper(); ws.curve = distCurve;
    const lp = filter('lowpass', 5200);
    ws.connect(lp); lp.connect(out);
    [523, 740, 1046, 1480, 311].forEach(f => {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.6, t + 0.18); o.frequency.exponentialRampToValueAtTime(f * 0.62, t + dur);
      const vib = ctx.createOscillator(); vib.frequency.value = 8 + Math.random() * 4;
      const vg = ctx.createGain(); vg.gain.value = f * 0.06; vib.connect(vg); vg.connect(o.frequency);
      const g = ctx.createGain(); g.gain.value = 0.18;
      o.connect(g); g.connect(ws);
      o.start(t); vib.start(t); o.stop(t + dur); vib.stop(t + dur);
    });
    const n = noise(), hp = filter('highpass', 900), ng = ctx.createGain(); ng.gain.value = 0.5;
    n.connect(hp); hp.connect(ng); ng.connect(ws); n.start(t); n.stop(t + dur);
    const b = ctx.createOscillator(); b.type = 'sine';
    b.frequency.setValueAtTime(90, t); b.frequency.exponentialRampToValueAtTime(28, t + 0.8);
    const bg = ctx.createGain(); env(bg, t, 0.01, 1.0, 0.9);
    b.connect(bg); bg.connect(master); b.start(t); b.stop(t + 1);
  }

  function pickup() {
    if (!ctx) return;
    const t = ctx.currentTime;
    [[392, 0], [587.3, 0.12]].forEach(([f, off]) => {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const g = ctx.createGain(); env(g, t + off, 0.01, 0.12, 0.6);
      o.connect(g); g.connect(sfx); o.start(t + off); o.stop(t + off + 0.8);
    });
  }

  function click() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const n = noise(), hp = filter('highpass', 2500), g = ctx.createGain();
    env(g, t, 0.002, 0.25, 0.03);
    n.connect(hp); hp.connect(g); g.connect(sfx); n.start(t); n.stop(t + 0.06);
  }

  function whisper(pan = 0) {
    if (!ctx) return;
    const t = ctx.currentTime, dur = 2.4;
    for (let k = 0; k < 2; k++) {
      const n = noise(), bp = filter('bandpass', 1500, 9), g = ctx.createGain();
      for (let i = 0; i < 10; i++) bp.frequency.setValueAtTime(700 + Math.random() * 2200, t + i * dur / 10);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.5 + k * 0.3);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      const am = ctx.createOscillator(); am.frequency.value = 6 + Math.random() * 5;
      const amg = ctx.createGain(); amg.gain.value = 0.12; am.connect(amg); amg.connect(g.gain);
      const p = panner(pan + (k ? 0.3 : -0.3));
      n.connect(bp); bp.connect(g); g.connect(p); p.connect(sfx);
      n.start(t, Math.random()); am.start(t); n.stop(t + dur); am.stop(t + dur);
    }
  }

  function knock(pan = 0, vol = 0.35) {
    if (!ctx) return;
    const t0 = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = t0 + i * 0.28 + Math.random() * 0.05;
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.12);
      const g = ctx.createGain(); env(g, t, 0.004, vol, 0.18);
      const n = noise(), lp = filter('lowpass', 500), ng = ctx.createGain(); env(ng, t, 0.002, vol * 0.6, 0.06);
      const p = panner(pan);
      o.connect(g); g.connect(p); n.connect(lp); lp.connect(ng); ng.connect(p); p.connect(sfx);
      o.start(t); o.stop(t + 0.3); n.start(t, Math.random()); n.stop(t + 0.1);
    }
  }

  function creak(pan = 0, vol = 0.12) {
    if (!ctx) return;
    const t = ctx.currentTime, dur = 0.9 + Math.random() * 0.5;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(260 + Math.random() * 80, t); o.frequency.linearRampToValueAtTime(170, t + dur);
    const jit = ctx.createOscillator(); jit.type = 'square'; jit.frequency.value = 28 + Math.random() * 14;
    const jg = ctx.createGain(); jg.gain.value = 18; jit.connect(jg); jg.connect(o.frequency);
    const bp = filter('bandpass', 900, 4), g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.15); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    const p = panner(pan);
    o.connect(bp); bp.connect(g); g.connect(p); p.connect(sfx);
    o.start(t); jit.start(t); o.stop(t + dur); jit.stop(t + dur);
  }

  function breath() {
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const n = noise(), bp = filter('bandpass', 1100 + i * 80, 1.5), g = ctx.createGain();
      env(g, t + i * 0.55, 0.12, 0.09, 0.35);
      n.connect(bp); bp.connect(g); g.connect(sfx); n.start(t + i * 0.55, Math.random()); n.stop(t + i * 0.55 + 0.6);
    }
  }

  function unlock() {
    if (!ctx) return;
    const t = ctx.currentTime;
    [220, 563, 891, 1224, 1630].forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain(); env(g, t, 0.003, 0.14 / (i + 1) + 0.03, 1.8);
      o.connect(g); g.connect(sfx); o.start(t); o.stop(t + 2);
    });
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 50;
    const lp = filter('lowpass', 140), g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + 0.3); g.gain.linearRampToValueAtTime(0.25, t + 1); g.gain.linearRampToValueAtTime(0.0001, t + 3.5);
    o.connect(lp); lp.connect(g); g.connect(sfx); o.start(t); o.stop(t + 3.6);
  }

  return { init, startAmbient, fadeAmbient, setTension, heartbeat, step, growl, hiss, scream, pickup, click, whisper, knock, creak, breath, unlock };
})();
