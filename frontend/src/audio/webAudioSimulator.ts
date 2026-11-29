import { STEM_MAP } from '../constants/stems';
import type { LoadedSourceTrack, ProcessingProgress, StemId, StemTrackState } from '../types/audio';
import { extractWaveformPeaks } from './wavEncoder';

/**
 * Decodes any browser-supported audio File (.mp3, .wav, .flac) into an AudioBuffer.
 */
export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(arrayBuffer);
  } finally {
    await ctx.close();
  }
}

/**
 * Mid/Side decomposition.
 * Mid  = (L + R) / 2 — centred material (lead vocal, kick, bass, snare).
 * Side = (L - R) / 2 — stereo material (pads, room, wide guitars).
 */
function createMidSideBuffers(source: AudioBuffer): { mid: AudioBuffer; side: AudioBuffer } {
  const sr = source.sampleRate;
  const len = source.length;
  const ctx = new OfflineAudioContext(2, len, sr);
  const mid = ctx.createBuffer(2, len, sr);
  const side = ctx.createBuffer(2, len, sr);

  const l = source.getChannelData(0);
  const r = source.getChannelData(Math.min(1, source.numberOfChannels - 1));

  const midL = mid.getChannelData(0);
  const midR = mid.getChannelData(1);
  const sideL = side.getChannelData(0);
  const sideR = side.getChannelData(1);

  for (let i = 0; i < len; i++) {
    const m = (l[i] + r[i]) * 0.5;
    const s = (l[i] - r[i]) * 0.5;
    midL[i] = m;
    midR[i] = m;
    sideL[i] = s;
    sideR[i] = -s;
  }

  return { mid, side };
}

async function renderFilteredBuffer(
  source: AudioBuffer,
  configure: (ctx: OfflineAudioContext, input: AudioBufferSourceNode) => AudioNode
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, source.length, source.sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = source;
  const outNode = configure(ctx, src);
  outNode.connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}

/**
 * Vocal estimate: the centred channel, constricted to the vocal formant range with a
 * 24 dB/oct slope (two cascaded biquads per side) so kick, bass and cymbal energy stay out.
 */
async function createVocalEstimate(mid: AudioBuffer): Promise<AudioBuffer> {
  return renderFilteredBuffer(mid, (ctx, src) => {
    const hp1 = ctx.createBiquadFilter();
    hp1.type = 'highpass';
    hp1.frequency.value = 300;
    hp1.Q.value = 0.7;

    const hp2 = ctx.createBiquadFilter();
    hp2.type = 'highpass';
    hp2.frequency.value = 300;
    hp2.Q.value = 0.7;

    const lp1 = ctx.createBiquadFilter();
    lp1.type = 'lowpass';
    lp1.frequency.value = 4200;
    lp1.Q.value = 0.7;

    const lp2 = ctx.createBiquadFilter();
    lp2.type = 'lowpass';
    lp2.frequency.value = 4200;
    lp2.Q.value = 0.7;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2100;
    presence.Q.value = 1.1;
    presence.gain.value = 3.5;

    const gain = ctx.createGain();
    gain.gain.value = 1.1;

    src.connect(hp1).connect(hp2).connect(lp1).connect(lp2).connect(presence).connect(gain);
    return gain;
  });
}

/**
 * Residual = full mix minus the vocal estimate, sample aligned. Every instrument stem is
 * filtered from this instead of the original mix, which is what removes the vocal bleed.
 */
function createVocalFreeResidual(source: AudioBuffer, vocalEstimate: AudioBuffer): AudioBuffer {
  const len = source.length;
  const sr = source.sampleRate;
  const ctx = new OfflineAudioContext(2, len, sr);
  const out = ctx.createBuffer(2, len, sr);

  for (let ch = 0; ch < 2; ch++) {
    const srcData = source.getChannelData(Math.min(ch, source.numberOfChannels - 1));
    const vocData = vocalEstimate.getChannelData(Math.min(ch, vocalEstimate.numberOfChannels - 1));
    const outData = out.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      outData[i] = srcData[i] - vocData[i];
    }
  }

  return out;
}

interface StemSources {
  source: AudioBuffer;
  side: AudioBuffer;
  residual: AudioBuffer;
}

async function isolateStemViaWebAudioDsp(
  sources: StemSources,
  stemId: StemId
): Promise<AudioBuffer> {
  const { side, residual, source } = sources;

  switch (stemId) {
    case 'vocals':
      return createVocalEstimate(source);

    case 'instrumental':
      // The residual already has the vocal estimate subtracted; a shallow dip at the
      // vocal formant cleans up what the estimate missed without gutting the midrange.
      return renderFilteredBuffer(residual, (ctx, src) => {
        const dip = ctx.createBiquadFilter();
        dip.type = 'peaking';
        dip.frequency.value = 1200;
        dip.Q.value = 0.8;
        dip.gain.value = -2.5;

        const gain = ctx.createGain();
        gain.gain.value = 1.0;

        src.connect(dip).connect(gain);
        return gain;
      });

    case 'drums':
      return renderFilteredBuffer(residual, (ctx, src) => {
        const merger = ctx.createGain();
        merger.gain.value = 0.98;

        const kickBp = ctx.createBiquadFilter();
        kickBp.type = 'bandpass';
        kickBp.frequency.value = 82;
        kickBp.Q.value = 1.3;
        const kickGain = ctx.createGain();
        kickGain.gain.value = 1.45;

        const snapHp = ctx.createBiquadFilter();
        snapHp.type = 'highpass';
        snapHp.frequency.value = 4800;
        snapHp.Q.value = 0.9;
        const snapGain = ctx.createGain();
        snapGain.gain.value = 1.4;

        src.connect(kickBp).connect(kickGain).connect(merger);
        src.connect(snapHp).connect(snapGain).connect(merger);
        return merger;
      });

    case 'bass':
      return renderFilteredBuffer(residual, (ctx, src) => {
        const lp1 = ctx.createBiquadFilter();
        lp1.type = 'lowpass';
        lp1.frequency.value = 185;
        lp1.Q.value = 0.85;

        const lp2 = ctx.createBiquadFilter();
        lp2.type = 'lowpass';
        lp2.frequency.value = 190;
        lp2.Q.value = 0.8;

        const gain = ctx.createGain();
        gain.gain.value = 1.4;

        src.connect(lp1).connect(lp2).connect(gain);
        return gain;
      });

    case 'piano_keys':
      return renderFilteredBuffer(residual, (ctx, src) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 640;
        bp.Q.value = 0.85;

        const warm = ctx.createBiquadFilter();
        warm.type = 'peaking';
        warm.frequency.value = 420;
        warm.gain.value = 3;

        src.connect(bp).connect(warm);
        return warm;
      });

    case 'synth_pads':
      // Side channel: centred vocals are largely absent here by construction.
      return renderFilteredBuffer(side, (ctx, src) => {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 180;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 6200;

        const gain = ctx.createGain();
        gain.gain.value = 1.35;

        src.connect(hp).connect(lp).connect(gain);
        return gain;
      });

    case 'guitar_other':
      return renderFilteredBuffer(residual, (ctx, src) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 2300;
        bp.Q.value = 0.95;

        const gain = ctx.createGain();
        gain.gain.value = 1.3;

        src.connect(bp).connect(gain);
        return gain;
      });
  }
}

/**
 * Browser-side separation. This is spectral filtering over the stereo field: it removes
 * vocal bleed from the instrument stems, but it cannot separate two sources that occupy the
 * same frequencies and the same stereo position. Neural separation (Local AI) is required
 * for that.
 */
export async function runDemoDspSeparation(
  track: LoadedSourceTrack,
  selectedStems: StemId[],
  onProgress: (p: ProcessingProgress) => void,
  signal: AbortSignal
): Promise<StemTrackState[]> {
  const hasIndividualBacking = selectedStems.some((s) =>
    ['drums', 'bass', 'synth_pads', 'piano_keys', 'guitar_other'].includes(s)
  );

  onProgress({
    progress: 10,
    stageLabel: 'Analyzing Stereo Field',
    detail: 'Computing Mid/Side matrices...',
  });

  const { mid, side } = track.preRenderedStems
    ? { mid: track.masterBuffer, side: track.masterBuffer }
    : createMidSideBuffers(track.masterBuffer);

  onProgress({
    progress: 16,
    stageLabel: 'Estimating Vocal Range',
    detail: 'Constraining the centre channel to 300 Hz – 4.2 kHz...',
  });

  const vocalEstimate = await createVocalEstimate(mid);
  if (signal.aborted) throw new DOMException('Separation cancelled by user', 'AbortError');

  onProgress({
    progress: 22,
    stageLabel: 'Building Vocal-Free Residual',
    detail: 'Subtracting the vocal estimate from the mix...',
  });

  const residual = createVocalFreeResidual(track.masterBuffer, vocalEstimate);
  const sources: StemSources = { source: track.masterBuffer, side, residual };

  const results: StemTrackState[] = [];
  const total = selectedStems.length;

  for (let i = 0; i < total; i++) {
    if (signal.aborted) {
      throw new DOMException('Separation cancelled by user', 'AbortError');
    }

    const stemId = selectedStems[i];
    const meta = STEM_MAP[stemId];

    onProgress({
      progress: 24 + Math.round((i / total) * 70),
      stageLabel: `Isolating ${meta.label}`,
      detail: meta.dspSummary,
    });

    const preRendered = track.preRenderedStems?.[stemId];
    const stemBuffer =
      preRendered ?? (await isolateStemViaWebAudioDsp(sources, stemId));

    const peaks = extractWaveformPeaks(stemBuffer);
    const shouldAutoMuteInstrumental = stemId === 'instrumental' && hasIndividualBacking;

    results.push({
      id: stemId,
      label: meta.label,
      accentHex: meta.accentHex,
      sourceMapping: track.isDemoSample
        ? 'Demo Multi-Track Synthesis · Phase-Locked'
        : `Browser DSP · ${meta.dspSummary}`,
      buffer: stemBuffer,
      peaks,
      volume: 1.0,
      muted: shouldAutoMuteInstrumental,
      soloed: false,
    });
  }

  onProgress({
    progress: 100,
    stageLabel: 'Stems Ready',
    detail: `${results.length} channels rendered from the vocal-free residual`,
  });

  return results;
}
