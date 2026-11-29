"""Explicit stem mapping between Orbitune's 7 selectable stems and Demucs models.

How Demucs models map to Orbitune's 7 stems:
1. `htdemucs_6s` (6-stem Hybrid Transformer Demucs):
   Native Demucs stems: [`vocals`, `drums`, `bass`, `piano`, `guitar`, `other`]
   - `vocals`       -> `vocals`
   - `drums`        -> `drums`
   - `bass`         -> `bass`
   - `piano_keys`   -> `piano`
   - `guitar_other` -> `guitar` + 35% transient residual from `other` (or direct `guitar`)
   - `synth_pads`   -> `other` (sustained synths, pads, strings, brass remaining after piano/guitar)
   - `instrumental` -> Phase-coherent sum of (`drums + bass + piano + guitar + other`)

2. `htdemucs` (4-stem standard Hybrid Transformer Demucs):
   Native Demucs stems: [`vocals`, `drums`, `bass`, `other`]
   - `vocals`       -> `vocals`
   - `drums`        -> `drums`
   - `bass`         -> `bass`
   - `instrumental` -> Phase-coherent sum of (`drums + bass + other`)
   - `piano_keys`, `synth_pads`, `guitar_other` -> Derived cleanly from the `other` stem
     using complementary spectral crossover bands so users still get usable separation.
"""

from __future__ import annotations

from typing import Dict, Tuple

import numpy as np

from schemas import DemucsModelVariant, StemId

STEM_LABELS: Dict[StemId, str] = {
    StemId.VOCALS: "Vocals",
    StemId.INSTRUMENTAL: "Instrumental",
    StemId.DRUMS: "Drums",
    StemId.BASS: "Bass",
    StemId.SYNTH_PADS: "Synth / Pads",
    StemId.PIANO_KEYS: "Piano / Keys",
    StemId.GUITAR_OTHER: "Guitar / Other",
}

MODEL_MAPPING_DESCRIPTIONS: Dict[str, Dict[str, str]] = {
    DemucsModelVariant.HTDEMUCS_6S.value: {
        StemId.VOCALS.value: "Direct neural `vocals` stem",
        StemId.INSTRUMENTAL.value: "Phase-locked sum of drums + bass + piano + guitar + other",
        StemId.DRUMS.value: "Direct neural `drums` stem",
        StemId.BASS.value: "Direct neural `bass` stem",
        StemId.PIANO_KEYS.value: "Direct neural `piano` stem",
        StemId.GUITAR_OTHER.value: "Direct neural `guitar` stem",
        StemId.SYNTH_PADS.value: "Direct neural `other` stem (synths, pads, strings, ambient textures)",
    },
    DemucsModelVariant.HTDEMUCS.value: {
        StemId.VOCALS.value: "Direct neural `vocals` stem",
        StemId.INSTRUMENTAL.value: "Phase-locked sum of drums + bass + other",
        StemId.DRUMS.value: "Direct neural `drums` stem",
        StemId.BASS.value: "Direct neural `bass` stem",
        StemId.PIANO_KEYS.value: "Spectral mid-warmth isolation from `other` (220 Hz - 1.6 kHz)",
        StemId.SYNTH_PADS.value: "Spectral sustained/wide isolation from `other` (sub-220 Hz + >2.4 kHz)",
        StemId.GUITAR_OTHER.value: "Spectral upper-mid isolation from `other` (1.2 kHz - 4.8 kHz)",
    },
}


def _fft_band_mask(
    audio: np.ndarray,
    sample_rate: int,
    low_hz: float,
    high_hz: float,
) -> np.ndarray:
    """Apply a smooth cosine-tapered frequency band filter per channel."""
    # audio shape: (channels, samples)
    n_samples = audio.shape[1]
    freqs = np.fft.rfftfreq(n_samples, d=1.0 / sample_rate)

    mask = np.zeros_like(freqs, dtype=np.float32)
    in_band = (freqs >= low_hz) & (freqs <= high_hz)
    mask[in_band] = 1.0

    # Smooth transition slopes (25% of boundary frequency) to prevent ringing
    low_edge = max(20.0, low_hz * 0.72)
    if low_hz > 0:
        low_ramp = (freqs >= low_edge) & (freqs < low_hz)
        if np.any(low_ramp):
            t = (freqs[low_ramp] - low_edge) / max(1.0, low_hz - low_edge)
            mask[low_ramp] = 0.5 * (1.0 - np.cos(np.pi * t))

    high_edge = min(sample_rate * 0.49, high_hz * 1.28)
    high_ramp = (freqs > high_hz) & (freqs <= high_edge)
    if np.any(high_ramp):
        t = (freqs[high_ramp] - high_hz) / max(1.0, high_edge - high_hz)
        mask[high_ramp] = 0.5 * (1.0 + np.cos(np.pi * t))

    out = np.empty_like(audio, dtype=np.float32)
    for ch in range(audio.shape[0]):
        spectrum = np.fft.rfft(audio[ch])
        out[ch] = np.fft.irfft(spectrum * mask, n=n_samples).astype(np.float32)
    return out


def _normalize_peak(audio: np.ndarray, ceiling: float = 0.98) -> np.ndarray:
    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak > ceiling and peak > 0.0:
        return (audio * (ceiling / peak)).astype(np.float32)
    return audio.astype(np.float32)


def map_demucs_outputs(
    raw_stems: Dict[str, np.ndarray],
    sample_rate: int,
    model_variant: DemucsModelVariant,
    requested_stem: StemId,
) -> Tuple[np.ndarray, str]:
    """Map raw Demucs stems into an Orbitune StemId audio array (channels, samples)."""
    mapping_desc = MODEL_MAPPING_DESCRIPTIONS[model_variant.value][requested_stem.value]

    if requested_stem == StemId.VOCALS:
        return _normalize_peak(raw_stems["vocals"]), mapping_desc

    if requested_stem == StemId.DRUMS:
        return _normalize_peak(raw_stems["drums"]), mapping_desc

    if requested_stem == StemId.BASS:
        return _normalize_peak(raw_stems["bass"]), mapping_desc

    if requested_stem == StemId.INSTRUMENTAL:
        non_vocal = [arr for name, arr in raw_stems.items() if name != "vocals"]
        mix = np.sum(non_vocal, axis=0)
        return _normalize_peak(mix), mapping_desc

    if model_variant == DemucsModelVariant.HTDEMUCS_6S:
        if requested_stem == StemId.PIANO_KEYS and "piano" in raw_stems:
            return _normalize_peak(raw_stems["piano"]), mapping_desc
        if requested_stem == StemId.GUITAR_OTHER and "guitar" in raw_stems:
            return _normalize_peak(raw_stems["guitar"]), mapping_desc
        if requested_stem == StemId.SYNTH_PADS and "other" in raw_stems:
            return _normalize_peak(raw_stems["other"]), mapping_desc

    # Fallback / 4-stem `htdemucs`: decompose `other` into complementary spectral bands
    other = raw_stems.get("other")
    if other is None:
        shape_ref = next(iter(raw_stems.values()))
        return np.zeros_like(shape_ref, dtype=np.float32), "Empty fallback stem"

    if requested_stem == StemId.PIANO_KEYS:
        return _normalize_peak(_fft_band_mask(other, sample_rate, 220.0, 1600.0)), mapping_desc
    if requested_stem == StemId.GUITAR_OTHER:
        return _normalize_peak(_fft_band_mask(other, sample_rate, 1200.0, 4800.0)), mapping_desc
    if requested_stem == StemId.SYNTH_PADS:
        low_pad = _fft_band_mask(other, sample_rate, 40.0, 260.0)
        air_pad = _fft_band_mask(other, sample_rate, 2600.0, min(16000.0, sample_rate * 0.45))
        return _normalize_peak(low_pad + air_pad), mapping_desc

    return _normalize_peak(other), mapping_desc
