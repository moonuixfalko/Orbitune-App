import type { LoadedSourceTrack, StemId } from '../types/audio';
import { encodeAudioBufferToWav, extractWaveformPeaks } from './wavEncoder';

const SAMPLE_RATE = 44100;
const DURATION_SECONDS = 16;

function createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

async function renderStemBuffer(
  buildGraph: (ctx: OfflineAudioContext, noiseBuf: AudioBuffer) => void
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, SAMPLE_RATE * DURATION_SECONDS, SAMPLE_RATE);
  const noiseBuf = createNoiseBuffer(ctx, 1.0);
  buildGraph(ctx, noiseBuf);
  return ctx.startRendering();
}

function mixBuffers(buffers: AudioBuffer[]): AudioBuffer {
  const ctx = new OfflineAudioContext(2, SAMPLE_RATE * DURATION_SECONDS, SAMPLE_RATE);
  const out = ctx.createBuffer(2, SAMPLE_RATE * DURATION_SECONDS, SAMPLE_RATE);
  const outL = out.getChannelData(0);
  const outR = out.getChannelData(1);

  for (const buf of buffers) {
    const l = buf.getChannelData(0);
    const r = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1));
    for (let i = 0; i < out.length; i++) {
      outL[i] += l[i];
      outR[i] += r[i];
    }
  }

  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
  }
  if (peak > 0.94) {
    const gain = 0.94 / peak;
    for (let i = 0; i < out.length; i++) {
      outL[i] *= gain;
      outR[i] *= gain;
    }
  }
  return out;
}

export async function generateDemoSampleTrack(): Promise<LoadedSourceTrack> {
  const beat = 0.5;
  const bar = beat * 4;

  const chords = [
    { root: 146.83, bass: 73.42, notes: [293.66, 349.23, 440.0, 523.25, 659.25] },
    { root: 196.0, bass: 98.0, notes: [293.66, 349.23, 440.0, 493.88, 659.25] },
    { root: 116.54, bass: 58.27, notes: [233.08, 293.66, 349.23, 440.0, 523.25] },
    { root: 110.0, bass: 55.0, notes: [220.0, 277.18, 329.63, 392.0, 466.16] },
  ];

  const drums = await renderStemBuffer((ctx, noiseBuf) => {
    const master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(ctx.destination);

    const totalBeats = DURATION_SECONDS / beat;
    for (let b = 0; b < totalBeats; b++) {
      const t = b * beat;
      const inBar = b % 4;

      if (inBar === 0 || inBar === 2) {
        const kickTime = inBar === 2 ? t + beat * 0.5 : t;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(125, kickTime);
        osc.frequency.exponentialRampToValueAtTime(42, kickTime + 0.14);
        g.gain.setValueAtTime(0.85, kickTime);
        g.gain.exponentialRampToValueAtTime(0.001, kickTime + 0.28);
        osc.connect(g).connect(master);
        osc.start(kickTime);
        osc.stop(kickTime + 0.3);
      }

      if (inBar === 1 || inBar === 3) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1850;
        filter.Q.value = 1.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.36, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        src.connect(filter).connect(g).connect(master);
        src.start(t);
        src.stop(t + 0.18);

        const body = ctx.createOscillator();
        const bg = ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(190, t);
        body.frequency.exponentialRampToValueAtTime(110, t + 0.08);
        bg.gain.setValueAtTime(0.28, t);
        bg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        body.connect(bg).connect(master);
        body.start(t);
        body.stop(t + 0.1);
      }

      for (let sub = 0; sub < 2; sub++) {
        const ht = t + sub * (beat * 0.54);
        const hat = ctx.createBufferSource();
        hat.buffer = noiseBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6800;
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(sub === 0 ? 0.11 : 0.06, ht);
        hg.gain.exponentialRampToValueAtTime(0.001, ht + 0.045);
        hat.connect(hp).connect(hg).connect(master);
        hat.start(ht);
        hat.stop(ht + 0.05);
      }
    }
  });

  const bass = await renderStemBuffer((ctx) => {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    lp.Q.value = 1.2;
    lp.connect(ctx.destination);

    for (let barIdx = 0; barIdx < 8; barIdx++) {
      const chord = chords[barIdx % chords.length];
      const barStart = barIdx * bar;
      const pattern = [
        { offset: 0, dur: 0.72, freq: chord.bass },
        { offset: 0.75, dur: 0.35, freq: chord.bass * 1.5 },
        { offset: 1.25, dur: 0.55, freq: chord.bass },
      ];
      for (const note of pattern) {
        const t = barStart + note.offset;
        const osc = ctx.createOscillator();
        const sub = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        sub.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, t);
        sub.frequency.setValueAtTime(note.freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.32, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + note.dur);
        osc.connect(g);
        sub.connect(g);
        g.connect(lp);
        osc.start(t);
        sub.start(t);
        osc.stop(t + note.dur + 0.02);
        sub.stop(t + note.dur + 0.02);
      }
    }
  });

  const pianoKeys = await renderStemBuffer((ctx) => {
    const pan = ctx.createStereoPanner();
    pan.pan.value = -0.18;
    pan.connect(ctx.destination);

    for (let barIdx = 0; barIdx < 8; barIdx++) {
      const chord = chords[barIdx % chords.length];
      const barStart = barIdx * bar;
      const hits = [0, 1.15];
      for (const h of hits) {
        const t = barStart + h;
        const dur = h === 0 ? 1.0 : 0.75;
        for (const freq of chord.notes) {
          const osc = ctx.createOscillator();
          const tine = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          tine.type = 'triangle';
          osc.frequency.setValueAtTime(freq, t);
          tine.frequency.setValueAtTime(freq * 2, t);
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.075, t + 0.015);
          g.gain.exponentialRampToValueAtTime(0.001, t + dur);
          osc.connect(g);

          const tineGain = ctx.createGain();
          tineGain.gain.setValueAtTime(0.03, t);
          tineGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.14);
          tine.connect(tineGain).connect(pan);

          g.connect(pan);
          osc.start(t);
          tine.start(t);
          osc.stop(t + dur + 0.03);
          tine.stop(t + 0.16);
        }
      }
    }
  });

  const synthPads = await renderStemBuffer((ctx) => {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(650, 0);
    filter.frequency.linearRampToValueAtTime(1450, 8);
    filter.frequency.linearRampToValueAtTime(750, 16);
    filter.connect(ctx.destination);

    for (let barIdx = 0; barIdx < 8; barIdx++) {
      const chord = chords[barIdx % chords.length];
      const t = barIdx * bar;
      for (const freq of chord.notes.slice(0, 3)) {
        for (const detune of [-7, 7]) {
          const osc = ctx.createOscillator();
          const pan = ctx.createStereoPanner();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.value = freq;
          osc.detune.value = detune;
          pan.pan.value = detune < 0 ? -0.45 : 0.45;
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.042, t + 0.45);
          g.gain.setValueAtTime(0.042, t + bar - 0.35);
          g.gain.linearRampToValueAtTime(0.001, t + bar);
          osc.connect(g).connect(pan).connect(filter);
          osc.start(t);
          osc.stop(t + bar + 0.02);
        }
      }
    }
  });

  const guitarOther = await renderStemBuffer((ctx) => {
    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.28;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1750;
    bp.Q.value = 0.7;
    bp.connect(pan).connect(ctx.destination);

    const step = beat * 0.5;
    const totalSteps = DURATION_SECONDS / step;
    for (let s = 0; s < totalSteps; s++) {
      if (s % 4 === 2) continue;
      const barIdx = Math.floor((s * step) / bar);
      const chord = chords[barIdx % chords.length];
      const noteFreq = chord.notes[s % chord.notes.length] * 1.5;
      const t = s * step;

      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(noteFreq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(g).connect(bp);
      osc.start(t);
      osc.stop(t + 0.28);
    }
  });

  const vocals = await renderStemBuffer((ctx) => {
    const formant1 = ctx.createBiquadFilter();
    formant1.type = 'bandpass';
    formant1.frequency.value = 720;
    formant1.Q.value = 3.2;

    const formant2 = ctx.createBiquadFilter();
    formant2.type = 'bandpass';
    formant2.frequency.value = 1480;
    formant2.Q.value = 4.0;

    const sum = ctx.createGain();
    sum.gain.value = 0.85;
    formant1.connect(sum);
    formant2.connect(sum);
    sum.connect(ctx.destination);

    const melody = [
      { t: 0.5, dur: 1.2, freq: 587.33 },
      { t: 1.85, dur: 0.9, freq: 659.25 },
      { t: 2.9, dur: 1.3, freq: 523.25 },
      { t: 4.5, dur: 1.1, freq: 587.33 },
      { t: 5.8, dur: 1.4, freq: 440.0 },
      { t: 8.5, dur: 1.2, freq: 698.46 },
      { t: 9.8, dur: 0.9, freq: 659.25 },
      { t: 10.9, dur: 1.4, freq: 587.33 },
      { t: 12.6, dur: 1.1, freq: 523.25 },
      { t: 13.9, dur: 1.6, freq: 440.0 },
    ];

    for (const m of melody) {
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const g = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(m.freq, m.t);

      lfo.frequency.value = 5.2;
      lfoGain.gain.value = 5.5;
      lfo.connect(lfoGain).connect(osc.frequency);

      g.gain.setValueAtTime(0.001, m.t);
      g.gain.linearRampToValueAtTime(0.24, m.t + 0.12);
      g.gain.setValueAtTime(0.2, m.t + m.dur - 0.18);
      g.gain.exponentialRampToValueAtTime(0.001, m.t + m.dur);

      osc.connect(g);
      g.connect(formant1);
      g.connect(formant2);

      osc.start(m.t);
      lfo.start(m.t + 0.12);
      osc.stop(m.t + m.dur + 0.05);
      lfo.stop(m.t + m.dur + 0.05);
    }
  });

  const instrumental = mixBuffers([drums, bass, pianoKeys, synthPads, guitarOther]);
  const masterBuffer = mixBuffers([vocals, instrumental]);
  const masterBlob = encodeAudioBufferToWav(masterBuffer);
  const file = new File([masterBlob], 'Kepler_Nocturne_Demo_120BPM.wav', {
    type: 'audio/wav',
  });

  const preRenderedStems: Partial<Record<StemId, AudioBuffer>> = {
    vocals,
    instrumental,
    drums,
    bass,
    synth_pads: synthPads,
    piano_keys: pianoKeys,
    guitar_other: guitarOther,
  };

  return {
    file,
    name: file.name,
    sizeBytes: file.size,
    durationSeconds: masterBuffer.duration,
    sampleRate: masterBuffer.sampleRate,
    channels: masterBuffer.numberOfChannels,
    isDemoSample: true,
    previewPeaks: extractWaveformPeaks(masterBuffer, 96),
    preRenderedStems,
    masterBuffer,
  };
}
