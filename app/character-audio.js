'use strict';
// Short original foley cues. No sampled dialogue or external audio files.
const characterCue = (() => {
  let ctx, output, last = -Infinity;
  return (key, action) => {
    if (!window.AudioContext) return;
    try {
      if (!ctx) {
        ctx = new AudioContext();
        output = ctx.createGain();
        output.gain.value = 0.32;
        output.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      if (now - last < 0.07 && action === 'select') return;
      last = now;
      const full = action === 'open' || action === 'preview';
      const done = action === 'done';
      function envelope(node, delay, duration, level) {
        const gain = ctx.createGain(), start = now + delay;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(level, start + .003);
        gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
        node.connect(gain).connect(output);
      }
      function ring(delay, hz, duration, volume, end = hz, type = 'sine') {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(hz, now + delay);
        o.frequency.exponentialRampToValueAtTime(end, now + delay + duration);
        envelope(o, delay, duration, volume);
        o.start(now + delay);
        o.stop(now + delay + duration);
      }
      function noise(delay, hz, duration, volume, q = 1) {
        const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
        const samples = b.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
        src.buffer = b;
        filter.type = 'bandpass';
        filter.frequency.value = hz;
        filter.Q.value = q;
        src.connect(filter);
        envelope(filter, delay, duration, volume);
        src.start(now + delay);
      }
      function metal(t, f, length) {
        noise(t, 4800, .026, .28);
        [1,1.48,2.41,3.8].forEach((ratio,i) => ring(t, f*ratio, length/(1+i*.36), .12/(1+i)));
      }
      function bubble(t, f) { ring(t, f, .078, .16, f*2.7); }
      const rezero = {
        'echidna-3': [1380, 1830, 2140],
        'ram-2': [330, 495, 660],
        'rem-2': [790, 1050, 1580],
      }[key];
      if (rezero) {
        const wind = key === 'ram-2';
        const scale = key === 'echidna-3' ? 1.14 : 1.07;
        const notes = full ? rezero : done ? rezero.slice(1) : rezero.slice(0, 1);
        notes.forEach((base, index) => {
          const frequency = base * scale;
          ring(index * .075, frequency, .32, .17, wind ? base * .72 : frequency, wind ? 'triangle' : 'sine');
        });
        return;
      }
      if (key.startsWith('reze')) {
        // Pin, dangling steel ring, then cup, rain on glass or a muffled impact.
        noise(0, 3300, .045, .54);
        metal(.019, done ? 1470 : 2120, .11);
        if (full || done) metal(.082, 1630, .21);
        if (!full) return;
        if (key === 'reze-1') { metal(.21, 960, .47); metal(.30, 1140, .30); }
        else if (key === 'reze-3') { noise(.18, 245, .47, 1.4); ring(.18, 138, .36, .44, 37); }
        else { noise(.12, 3400, .81, .10); [820,1220,740].forEach((f,i)=>bubble(.21+i*.122,f)); }
      } else if (key.startsWith('makima')) {
        // Dry finger snap followed by a tightening chain.
        noise(0, 1650, .054, .92);
        ring(0, 770, .038, .21, 310);
        if (done || full) ring(.043, 107, .32, .36, 58);
        if (!full) return;
        const rate = key === 'makima-1' ? .054 : key === 'makima-3' ? .075 : .036;
        [1280,970,1780,1200,1640].forEach((f,i)=>metal(.10+i*rate,f,.11));
        noise(.12+5*rate, 550, .12, .72);
        if (key === 'makima-3') ring(.16+5*rate, 880, .5, .09);
      } else if (key.startsWith('pukey')) {
        // Soda fizz, shot glass, or arcade pickup.
        if (key === 'pukey-3') {
          (full ? [392,523,659,1047] : done ? [784,1047] : [659]).forEach((f,i)=>ring(i*.068,f,.11,.08,f,'square'));
          return;
        }
        const soda = key === 'pukey-1';
        if (soda) bubble(0, 525);
        else metal(0,done ? 1460 : 1830,done ? .53 : .22);
        if (!full) return;
        noise(.045, soda ? 5700 : 1200, .48, .17);
        [345,470,378,553,690,825].forEach((f,i)=>bubble(.054+i*.05,soda ? f*1.35 : f));
        metal(.405, soda ? 1840 : 1150, .53);
        ring(.409, 172, .12, .19, 85);
      }
    } catch { /* An unavailable audio device must never block the UI. */ }
  };
})();
