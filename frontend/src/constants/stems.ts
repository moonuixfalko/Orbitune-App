import type { StemId, StemMetadata } from '../types/audio';

export const ALLOWED_AUDIO_EXTENSIONS = ['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac'] as const;
export const MAX_CLIENT_FILE_SIZE_BYTES = 150 * 1024 * 1024; // 150 MB

export const STEM_CATALOG: StemMetadata[] = [
  {
    id: 'vocals',
    label: 'Vocals',
    shortDesc: 'Lead voice, harmonies, breath & vocal ambience',
    accentHex: '#A9611A',
    accentHexDark: '#E9B45F',
    orbitRadiusLabel: 'CH 01',
    htdemucs6sMapping: 'Direct neural `vocals` stem',
    htdemucs4sMapping: 'Direct neural `vocals` stem',
    dspSummary: 'Centre channel band-passed 300 Hz – 4.2 kHz at 24 dB/oct',
  },
  {
    id: 'instrumental',
    label: 'Instrumental',
    shortDesc: 'Full backing arrangement minus vocals',
    accentHex: '#4E6A84',
    accentHexDark: '#8FA6BC',
    orbitRadiusLabel: 'CH 02',
    htdemucs6sMapping: 'Phase-locked sum of drums + bass + piano + guitar + other',
    htdemucs4sMapping: 'Phase-locked sum of drums + bass + other',
    dspSummary: 'Full mix minus the vocal estimate (phase-aligned subtraction)',
  },
  {
    id: 'drums',
    label: 'Drums',
    shortDesc: 'Kick punch, snare transient, cymbals & percussion',
    accentHex: '#A43F2B',
    accentHexDark: '#E0705F',
    orbitRadiusLabel: 'CH 03',
    htdemucs6sMapping: 'Direct neural `drums` stem',
    htdemucs4sMapping: 'Direct neural `drums` stem',
    dspSummary: 'Kick at 82 Hz + transients above 4.8 kHz, from the vocal-free residual',
  },
  {
    id: 'bass',
    label: 'Bass',
    shortDesc: 'Sub-bass weight, bass guitar & synth low-end',
    accentHex: '#4F4A9E',
    accentHexDark: '#A0A1E8',
    orbitRadiusLabel: 'CH 04',
    htdemucs6sMapping: 'Direct neural `bass` stem',
    htdemucs4sMapping: 'Direct neural `bass` stem',
    dspSummary: '24 dB/oct low-pass at 190 Hz, from the vocal-free residual',
  },
  {
    id: 'synth_pads',
    label: 'Synth / Pads',
    shortDesc: 'Atmospheric pads, synths, strings & textures',
    accentHex: '#23786C',
    accentHexDark: '#5FBFB2',
    orbitRadiusLabel: 'CH 05',
    htdemucs6sMapping: 'Direct neural `other` stem (remaining non-piano/guitar harmonic layer)',
    htdemucs4sMapping: 'Spectral sustained/wide split from `other` (low warmth + air)',
    dspSummary: 'Side channel 180 Hz – 6.2 kHz (centred vocals are mostly absent)',
  },
  {
    id: 'piano_keys',
    label: 'Piano / Keys',
    shortDesc: 'Acoustic piano, Rhodes, Wurli & mallet keys',
    accentHex: '#8A7C5E',
    accentHexDark: '#D8D2C4',
    orbitRadiusLabel: 'CH 06',
    htdemucs6sMapping: 'Direct neural `piano` stem',
    htdemucs4sMapping: 'Spectral mid-warmth split from `other` (220 Hz – 1.6 kHz)',
    dspSummary: '640 Hz band from the vocal-free residual',
  },
  {
    id: 'guitar_other',
    label: 'Guitar / Other',
    shortDesc: 'Electric/acoustic guitars, plucks & melodic extras',
    accentHex: '#4E7833',
    accentHexDark: '#A9CC96',
    orbitRadiusLabel: 'CH 07',
    htdemucs6sMapping: 'Direct neural `guitar` stem',
    htdemucs4sMapping: 'Spectral upper-mid split from `other` (1.2 – 4.8 kHz)',
    dspSummary: '2.3 kHz band from the vocal-free residual',
  },
];

export const STEM_MAP: Record<StemId, StemMetadata> = STEM_CATALOG.reduce(
  (acc, stem) => {
    acc[stem.id] = stem;
    return acc;
  },
  {} as Record<StemId, StemMetadata>
);

export const DEFAULT_SELECTED_STEMS: StemId[] = [
  'vocals',
  'drums',
  'bass',
  'piano_keys',
  'synth_pads',
  'guitar_other',
];
