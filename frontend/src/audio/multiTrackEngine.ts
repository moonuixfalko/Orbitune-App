import type { StemId, StemTrackState } from '../types/audio';

export interface EngineSnapshot {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  loop: boolean;
  masterVolume: number;
  stemLevels: Partial<Record<StemId, number>>;
}

interface ActiveStemNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
  analyser: AnalyserNode;
  dataArray: Uint8Array<ArrayBuffer>;
}

/**
 * Sample-accurate Web Audio API Multi-Track Mixer Engine.
 * Synchronizes all AudioBufferSourceNodes to a single AudioContext clock (`start(when, offset)`),
 * computes Solo/Mute precedence, and provides real-time RMS metering for each stem.
 */
export class MultiTrackEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private tracks: StemTrackState[] = [];
  private activeNodes: Map<StemId, ActiveStemNode> = new Map();

  private isPlaying = false;
  private loop = false;
  private masterVolume = 1.0;
  private duration = 0;
  private offsetAtStart = 0;
  private contextTimeAtStart = 0;
  private rafId: number | null = null;
  private listeners: Set<(snap: EngineSnapshot) => void> = new Set();

  public subscribe(listener: (snap: EngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public loadTracks(tracks: StemTrackState[]): void {
    this.stopInternal(false);
    this.tracks = tracks;
    this.duration = tracks.reduce((max, t) => Math.max(max, t.buffer.duration), 0);
    this.offsetAtStart = 0;
    this.emit();
  }

  public updateTrackStates(tracks: StemTrackState[]): void {
    this.tracks = tracks;
    this.applyGains();
  }

  public setMasterVolume(value: number): void {
    this.masterVolume = Math.max(0, Math.min(1.5, value));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.015);
    }
    this.emit();
  }

  public setLoop(enabled: boolean): void {
    this.loop = enabled;
    for (const node of this.activeNodes.values()) {
      node.source.loop = enabled;
      if (enabled && this.duration > 0) {
        node.source.loopStart = 0;
        node.source.loopEnd = this.duration;
      }
    }
    this.emit();
  }

  public async play(): Promise<void> {
    if (this.tracks.length === 0 || this.isPlaying) return;

    const ctx = await this.ensureContext();
    if (this.offsetAtStart >= this.duration - 0.02) {
      this.offsetAtStart = 0;
    }

    this.tearDownSources();
    const startWhen = ctx.currentTime + 0.02;
    this.contextTimeAtStart = startWhen;

    const anySolo = this.tracks.some((t) => t.soloed);

    for (const track of this.tracks) {
      const source = ctx.createBufferSource();
      source.buffer = track.buffer;
      source.loop = this.loop;
      if (this.loop && this.duration > 0) {
        source.loopStart = 0;
        source.loopEnd = this.duration;
      }

      const gain = ctx.createGain();
      const audible = this.computeAudibleGain(track, anySolo);
      gain.gain.setValueAtTime(audible, ctx.currentTime);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const dataArray = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      source.connect(gain).connect(analyser).connect(this.masterGain!);
      source.start(startWhen, Math.min(this.offsetAtStart, track.buffer.duration));

      this.activeNodes.set(track.id, { source, gain, analyser, dataArray });
    }

    this.isPlaying = true;
    this.startMeterLoop();
    this.emit();
  }

  public pause(): void {
    if (!this.isPlaying) return;
    this.offsetAtStart = this.getCurrentTime();
    this.stopInternal(false);
    this.emit();
  }

  public stop(): void {
    this.stopInternal(true);
    this.emit();
  }

  public async seek(seconds: number): Promise<void> {
    const clamped = Math.max(0, Math.min(this.duration, seconds));
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.tearDownSources();
      this.isPlaying = false;
    }
    this.offsetAtStart = clamped;
    if (wasPlaying) {
      await this.play();
    } else {
      this.emit();
    }
  }

  public dispose(): void {
    this.stopInternal(true);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
  }

  public getCurrentTime(): number {
    if (!this.isPlaying || !this.ctx) {
      return this.offsetAtStart;
    }
    const elapsed = Math.max(0, this.ctx.currentTime - this.contextTimeAtStart);
    const pos = this.offsetAtStart + elapsed;
    if (this.duration > 0 && this.loop) {
      return pos % this.duration;
    }
    return Math.min(this.duration, pos);
  }

  public getSnapshot(): EngineSnapshot {
    const stemLevels: Partial<Record<StemId, number>> = {};
    if (this.isPlaying) {
      for (const [id, node] of this.activeNodes.entries()) {
        node.analyser.getByteTimeDomainData(node.dataArray);
        let sumSq = 0;
        for (let i = 0; i < node.dataArray.length; i++) {
          const centered = (node.dataArray[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / node.dataArray.length);
        stemLevels[id] = Math.min(1, rms * 2.4);
      }
    }

    return {
      isPlaying: this.isPlaying,
      currentTime: this.getCurrentTime(),
      duration: this.duration,
      loop: this.loop,
      masterVolume: this.masterVolume,
      stemLevels,
    };
  }

  private computeAudibleGain(track: StemTrackState, anySolo: boolean): number {
    if (track.muted) return 0;
    if (anySolo && !track.soloed) return 0;
    return track.volume;
  }

  private applyGains(): void {
    if (!this.ctx) return;
    const anySolo = this.tracks.some((t) => t.soloed);
    for (const track of this.tracks) {
      const node = this.activeNodes.get(track.id);
      if (node) {
        const target = this.computeAudibleGain(track, anySolo);
        node.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
      }
    }
  }

  private async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  private tearDownSources(): void {
    for (const node of this.activeNodes.values()) {
      try {
        node.source.stop();
      } catch {
        // Ignore already-stopped nodes
      }
      node.source.disconnect();
      node.gain.disconnect();
      node.analyser.disconnect();
    }
    this.activeNodes.clear();
  }

  private stopInternal(resetOffset: boolean): void {
    this.tearDownSources();
    this.isPlaying = false;
    if (resetOffset) {
      this.offsetAtStart = 0;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private startMeterLoop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const tick = () => {
      if (!this.isPlaying) return;
      const nowPos = this.getCurrentTime();
      if (!this.loop && this.duration > 0 && nowPos >= this.duration - 0.015) {
        this.stopInternal(true);
        this.emit();
        return;
      }
      this.emit();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}
