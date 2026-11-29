import { MotionConfig } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { generateDemoSampleTrack } from './audio/demoTrackGenerator';
import { MultiTrackEngine, type EngineSnapshot } from './audio/multiTrackEngine';
import { extractWaveformPeaks } from './audio/wavEncoder';
import { decodeAudioFile, runDemoDspSeparation } from './audio/webAudioSimulator';
import { EngineGuideDialog } from './components/EngineGuideDialog';
import { TopBar } from './components/TopBar';
import { MultiTrackStudio } from './components/MultiTrackStudio';
import { ProcessingView } from './components/ProcessingView';
import { UploadAndStemConfig } from './components/UploadAndStemConfig';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  DEFAULT_SELECTED_STEMS,
  MAX_CLIENT_FILE_SIZE_BYTES,
} from './constants/stems';
import { checkBackendHealth, runBackendSeparation } from './services/apiClient';
import type {
  AppViewState,
  BackendHealth,
  DemucsModelVariant,
  EngineMode,
  LoadedSourceTrack,
  ProcessingProgress,
  StemId,
  StemTrackState,
} from './types/audio';

const INITIAL_HEALTH: BackendHealth = {
  available: false,
  demucsAvailable: false,
  torchDevice: 'offline',
  maxFileSizeMb: 150,
  checkedAt: 0,
};

export default function App() {
  const engineRef = useRef<MultiTrackEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const engineTouchedRef = useRef(false);

  if (!engineRef.current) {
    engineRef.current = new MultiTrackEngine();
  }

  const [viewState, setViewState] = useState<AppViewState>('configure');
  const [engineMode, setEngineMode] = useState<EngineMode>('demo_dsp');
  const [demucsModel, setDemucsModel] = useState<DemucsModelVariant>('htdemucs_6s');
  const [health, setHealth] = useState<BackendHealth>(INITIAL_HEALTH);

  const [guideOpen, setGuideOpen] = useState(false);

  const [loadedTrack, setLoadedTrack] = useState<LoadedSourceTrack | null>(null);
  const [isDecodingFile, setIsDecodingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedStems, setSelectedStems] = useState<StemId[]>(DEFAULT_SELECTED_STEMS);

  const [progress, setProgress] = useState<ProcessingProgress>({
    progress: 0,
    stageLabel: 'Preparing Studio',
    detail: 'Initializing offline audio pipeline...',
  });

  const [studioTracks, setStudioTracks] = useState<StemTrackState[]>([]);
  const [zipDownloadUrl, setZipDownloadUrl] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<EngineSnapshot>(() =>
    engineRef.current!.getSnapshot()
  );

  useEffect(() => {
    const engine = engineRef.current!;
    const unsubscribe = engine.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      const result = await checkBackendHealth();
      if (!active) return;
      setHealth(result);
      // Once the neural engine answers, prefer it: it is the only path that
      // actually isolates sources instead of filtering the stereo field.
      if (result.demucsAvailable && !engineTouchedRef.current) {
        setEngineMode('local_demucs');
      }
    };
    void poll();
    const timer = window.setInterval(poll, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const handleModeChange = useCallback((mode: EngineMode) => {
    engineTouchedRef.current = true;
    setEngineMode(mode);
  }, []);

  const handleSelectFile = useCallback(async (file: File) => {
    setUploadError(null);
    const lower = file.name.toLowerCase();
    const hasValidExt = ALLOWED_AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!hasValidExt && !file.type.startsWith('audio/')) {
      setUploadError(
        `Unsupported file "${file.name}". Use an .mp3, .wav, .flac, .m4a, .ogg, or .aac file.`
      );
      return;
    }
    if (file.size === 0) {
      setUploadError('That file is empty (0 bytes).');
      return;
    }
    if (file.size > MAX_CLIENT_FILE_SIZE_BYTES) {
      setUploadError('File is over the 150 MB limit. Pick a smaller audio file.');
      return;
    }

    setIsDecodingFile(true);
    try {
      const buffer = await decodeAudioFile(file);
      setLoadedTrack({
        file,
        name: file.name,
        sizeBytes: file.size,
        durationSeconds: buffer.duration,
        sampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
        isDemoSample: false,
        previewPeaks: extractWaveformPeaks(buffer, 96),
        masterBuffer: buffer,
      });
    } catch {
      setUploadError(
        `Could not decode "${file.name}". Convert it to standard MP3 or WAV if it uses an uncommon codec.`
      );
    } finally {
      setIsDecodingFile(false);
    }
  }, []);

  const handleLoadDemoSample = useCallback(async () => {
    setUploadError(null);
    setIsDecodingFile(true);
    try {
      const sample = await generateDemoSampleTrack();
      setLoadedTrack(sample);
    } catch {
      setUploadError('Failed to synthesize the built-in sample.');
    } finally {
      setIsDecodingFile(false);
    }
  }, []);

  const handleToggleStem = useCallback((stemId: StemId) => {
    setSelectedStems((prev) =>
      prev.includes(stemId) ? prev.filter((id) => id !== stemId) : [...prev, stemId]
    );
  }, []);

  const handleStartSeparation = useCallback(async () => {
    if (!loadedTrack || selectedStems.length === 0) return;

    if (engineMode === 'local_demucs' && (!health.available || !health.demucsAvailable)) {
      setUploadError(
        !health.available
          ? 'Local AI needs the Python API on 127.0.0.1:8000. Run: pip install -r requirements.txt, then uvicorn main:app --port 8000 (inside backend/). Or switch to Browser DSP.'
          : 'The API is running, but Demucs or PyTorch is missing. Install the backend requirements, then try again.'
      );
      setViewState('configure');
      return;
    }

    setUploadError(null);
    engineRef.current?.stop();
    setViewState('processing');
    setProgress({
      progress: 5,
      stageLabel: 'Initializing Pipeline',
      detail: 'Preparing audio frames...',
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (engineMode === 'demo_dsp') {
        const tracks = await runDemoDspSeparation(
          loadedTrack,
          selectedStems,
          setProgress,
          controller.signal
        );
        setStudioTracks(tracks);
        setZipDownloadUrl(null);
        engineRef.current?.loadTracks(tracks);
        setViewState('studio');
      } else {
        const result = await runBackendSeparation({
          file: loadedTrack.file,
          selectedStems,
          model: demucsModel,
          onProgress: setProgress,
          signal: controller.signal,
        });
        setStudioTracks(result.stems);
        setZipDownloadUrl(result.zipDownloadUrl);
        engineRef.current?.loadTracks(result.stems);
        setViewState('studio');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setViewState('configure');
        return;
      }
      const message =
        err instanceof TypeError
          ? 'Could not reach the local API at 127.0.0.1:8000. Start the backend, or switch to Browser DSP.'
          : err instanceof Error
            ? err.message
            : 'Unexpected separation error occurred.';
      setUploadError(message);
      setViewState('configure');
    } finally {
      abortRef.current = null;
    }
  }, [loadedTrack, selectedStems, engineMode, demucsModel]);

  const handleCancelProcessing = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleTogglePlay = useCallback(() => {
    const engine = engineRef.current!;
    if (snapshot.isPlaying) {
      engine.pause();
    } else {
      void engine.play();
    }
  }, [snapshot.isPlaying]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
  }, []);

  const handleSeek = useCallback((seconds: number) => {
    void engineRef.current?.seek(seconds);
  }, []);

  const handleToggleLoop = useCallback(() => {
    engineRef.current?.setLoop(!snapshot.loop);
  }, [snapshot.loop]);

  const handleMasterVolume = useCallback((vol: number) => {
    engineRef.current?.setMasterVolume(vol);
  }, []);

  const updateTracks = useCallback((updater: (prev: StemTrackState[]) => StemTrackState[]) => {
    setStudioTracks((prev) => {
      const next = updater(prev);
      engineRef.current?.updateTrackStates(next);
      return next;
    });
  }, []);

  const handleStemVolume = useCallback(
    (id: StemId, volume: number) => {
      updateTracks((prev) => prev.map((t) => (t.id === id ? { ...t, volume } : t)));
    },
    [updateTracks]
  );

  const handleToggleMute = useCallback(
    (id: StemId) => {
      updateTracks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, muted: !t.muted } : t))
      );
    },
    [updateTracks]
  );

  const handleToggleSolo = useCallback(
    (id: StemId) => {
      updateTracks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, soloed: !t.soloed } : t))
      );
    },
    [updateTracks]
  );

  const handleResetAllMix = useCallback(() => {
    const hasIndividualBacking = studioTracks.some((t) =>
      ['drums', 'bass', 'synth_pads', 'piano_keys', 'guitar_other'].includes(t.id)
    );
    updateTracks((prev) =>
      prev.map((t) => ({
        ...t,
        volume: 1.0,
        soloed: false,
        muted: t.id === 'instrumental' && hasIndividualBacking,
      }))
    );
    engineRef.current?.setMasterVolume(1.0);
  }, [studioTracks, updateTracks]);

  const handleBackToConfigure = useCallback(() => {
    engineRef.current?.stop();
    setViewState('configure');
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[var(--bg)]">
        <a href="#main-content" className="visually-hidden btn btn-primary fixed left-3 top-3 z-50">
          Skip to main content
        </a>

        <TopBar
          mode={engineMode}
          onModeChange={handleModeChange}
          health={health}
          onOpenGuide={() => setGuideOpen(true)}
        />

        <main id="main-content" tabIndex={-1}>
          <>
            {viewState === 'configure' && (
              <UploadAndStemConfig
                key="configure"
                loadedTrack={loadedTrack}
                isDecodingFile={isDecodingFile}
                uploadError={uploadError}
                selectedStems={selectedStems}
                demucsModel={demucsModel}
                engineMode={engineMode}
                health={health}
                onSelectFile={handleSelectFile}
                onLoadDemoSample={handleLoadDemoSample}
                onToggleStem={handleToggleStem}
                onApplyPreset={setSelectedStems}
                onChangeModel={setDemucsModel}
                onStartSeparation={handleStartSeparation}
                onSwitchToDemo={() => {
                  handleModeChange('demo_dsp');
                  setUploadError(null);
                }}
                onSwitchToLocalAi={() => {
                  handleModeChange('local_demucs');
                  setUploadError(null);
                }}
              />
            )}

            {viewState === 'processing' && loadedTrack && (
              <ProcessingView
                key="processing"
                trackName={loadedTrack.name}
                progress={progress}
                stemIds={selectedStems}
                onCancel={handleCancelProcessing}
              />
            )}

            {viewState === 'studio' && loadedTrack && (
              <MultiTrackStudio
                key="studio"
                trackName={loadedTrack.name}
                tracks={studioTracks}
                snapshot={snapshot}
                zipDownloadUrl={zipDownloadUrl}
                onTogglePlay={handleTogglePlay}
                onStop={handleStop}
                onSeek={handleSeek}
                onToggleLoop={handleToggleLoop}
                onMasterVolumeChange={handleMasterVolume}
                onStemVolumeChange={handleStemVolume}
                onToggleMute={handleToggleMute}
                onToggleSolo={handleToggleSolo}
                onResetAllMix={handleResetAllMix}
                onBackToConfigure={handleBackToConfigure}
              />
            )}
          </>
        </main>

        <EngineGuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
      </div>
    </MotionConfig>
  );
}
