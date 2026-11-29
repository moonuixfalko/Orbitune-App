/**
 * Encodes a Web Audio AudioBuffer into a standard 16-bit PCM WAV Blob.
 * Produces clean, universally playable .wav downloads in Demo Mode and ZIP export.
 */
export function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const totalSize = 44 + dataSize;

  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

export function extractWaveformPeaks(buffer: AudioBuffer, bucketCount = 180): Float32Array {
  const length = buffer.length;
  const channels = buffer.numberOfChannels;
  const peaks = new Float32Array(bucketCount);
  if (length === 0) return peaks;

  const blockSize = Math.max(1, Math.floor(length / bucketCount));
  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  let globalMax = 0.001;
  for (let i = 0; i < bucketCount; i++) {
    const start = i * blockSize;
    const end = Math.min(length, start + blockSize);
    // Stride inside large blocks for fast UI responsiveness
    const stride = Math.max(1, Math.floor((end - start) / 64));
    let maxVal = 0;
    for (let j = start; j < end; j += stride) {
      let sum = 0;
      for (let c = 0; c < channels; c++) {
        sum += Math.abs(chData[c][j]);
      }
      const avg = sum / channels;
      if (avg > maxVal) maxVal = avg;
    }
    peaks[i] = maxVal;
    if (maxVal > globalMax) globalMax = maxVal;
  }

  // Soft normalization so quiet stems remain visually legible while preserving relative dynamics
  const scale = globalMax > 0.02 ? 1 / Math.max(0.35, globalMax) : 1;
  for (let i = 0; i < bucketCount; i++) {
    peaks[i] = Math.min(1, peaks[i] * scale);
  }
  return peaks;
}
