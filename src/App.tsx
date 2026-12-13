import { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense } from 'react';
import { useScore } from './hooks/useScore';
import { useAudio } from './hooks/useAudio';
import { useKeyboard } from './hooks/useKeyboard';
import { Sidebar, Preferences } from './components/Sidebar/Sidebar';
import { Navbar } from './components/Navbar/Navbar';
import { Transport } from './components/Navbar/Transport';
import { ModalBase } from './components/ui/ModalBase';
import {
  FilePlus,
  BookOpen,
  Upload,
  Download,
  Mic,
  Headphones,
  Target,
  Sliders,
  HelpCircle,
  GraduationCap,
} from './components/ui/icons';
import { DropdownItem } from './components/ui/Dropdown';
import { ScoreInspector } from './components/Inspector/ScoreInspector';
import { ScoreView } from './components/ScoreView/ScoreView';
import { Toolbar } from './components/Toolbar/Toolbar';
import { VirtualPiano } from './components/PianoRoll/VirtualPiano';
/**
 * Modales de diálogo cargados por demanda. Entre los diez suman miles de líneas
 * y ninguno hace falta para pintar el editor, así que con `lazy` cada uno viaja
 * en su propio chunk y solo se descarga al abrirse: el render los monta bajo un
 * `Suspense` únicamente cuando su condición se cumple.
 */
const ImportModal = lazy(() =>
  import('./components/Modals/ImportModal').then((module) => ({ default: module.ImportModal }))
);
const OmrReviewModal = lazy(() =>
  import('./components/Modals/OmrReviewPanel').then((module) => ({
    default: module.OmrReviewModal,
  }))
);
import type { OmrResult } from './omr/omrEngine';

const ExportModal = lazy(() =>
  import('./components/Modals/ExportModal').then((module) => ({ default: module.ExportModal }))
);

const TemplatesModal = lazy(() =>
  import('./components/Modals/TemplatesModal').then((module) => ({
    default: module.TemplatesModal,
  }))
);

const MixerModal = lazy(() =>
  import('./components/Modals/MixerModal').then((module) => ({ default: module.MixerModal }))
);

const ShortcutsModal = lazy(() =>
  import('./components/Modals/ShortcutsModal').then((module) => ({
    default: module.ShortcutsModal,
  }))
);

const DonateModal = lazy(() =>
  import('./components/Modals/DonateModal').then((module) => ({ default: module.DonateModal }))
);

const TunerModal = lazy(() =>
  import('./components/Modals/TunerModal').then((module) => ({ default: module.TunerModal }))
);

const PlayAlongModal = lazy(() =>
  import('./components/Modals/PlayAlongModal').then((module) => ({
    default: module.PlayAlongModal,
  }))
);

const PracticeResultModal = lazy(() =>
  import('./components/Modals/PracticeResultModal').then((module) => ({
    default: module.PracticeResultModal,
  }))
);
import { OnboardingTour, TUTORIAL_STORAGE_KEY } from './components/Onboarding/OnboardingTour';
import { useMidiInput } from './hooks/useMidiInput';
import { usePracticeMode } from './hooks/usePracticeMode';
import { useMicPitch } from './hooks/useMicPitch';
import { usePlayAlong } from './hooks/usePlayAlong';
import { useTimeout } from './hooks/useTimeout';
import { decompressScoreFromHash } from './utils/shareUrl';
import { normalizeScore } from './utils/scoreSchema';
import { loadOmrDraft } from './omr/omrDraftPersistence';

import {
  loadThemePreference,
  saveThemePreference,
  loadNamingPreference,
  saveNamingPreference,
  loadKeyboardModePreference,
  saveKeyboardModePreference,
} from './utils/storage';
import {
  NamingConvention,
  Pitch,
  Step,
  Accidental,
  Clef,
  KeyboardInputMode,
  getItemPitches,
} from './types/music';
import {
  pitchToMidi,
  midiToPitch,
  KEY_SIGNATURE_DATA,
  formatPitchName,
  DURATION_SPANISH_NAMES,
} from './constants/pitches';
import { audioEngine } from './audio/synth';

// Identificadores de los modales de la aplicación. El estado `activeModal`
// garantiza que solo haya uno abierto a la vez (Fase 6 del plan de UI).
type AppModal =
  | 'export'
  | 'import'
  | 'shortcuts'
  | 'donate'
  | 'templates'
  | 'mixer'
  | 'tuner'
  | 'playalong'
  | 'properties'
  | 'settings'
  | 'omr-review';

export default function App() {
  const [omrReview, setOmrReview] = useState<OmrResult | null>(null);
  const {
    score,
    saveState,
    loadScoreDirectly,
    selectedItemId,
    selectedMeasureIdx,
    selectedStaffIdx,
    setSelectedStaffIdx,
    toggleGrandStaff,
    isGrandStaff,
    activeDuration,
    setActiveDuration,
    activeAccidental,
    setActiveAccidental,
    isRestMode,
    setIsRestMode,
    isDotted,
    setIsDotted,
    isTuplet,
    setIsTuplet,
    toggleSelectedTuplet,
    activeVoice,
    setActiveVoice,
    setSelectedItemVoice,
    selectItem,
    insertNoteAt,
    insertRestAt,
    deleteSelected,
    transposeSelected,
    changeSelectedDuration,
    toggleSelectedDot,
    toggleSelectedTie,
    toggleSelectedSlur,
    setSelectedAccidental,
    setSelectedArticulation,
    setSelectedDynamic,
    updateSelectedLyric,
    updateSelectedChord,
    updateSelectedStep,
    moveScoreItem,
    addPitchToSelectedChord,
    removePitchFromSelectedChord,
    addMeasure,
    deleteMeasure,
    toggleMeasureRepeatStart,
    toggleMeasureRepeatEnd,
    setMeasureVolta,
    setMeasureAnacrusis,
    updateTitle,
    updateComposer,
    updateTempo,
    updateTimeSignature,
    updateKeySignature,
    transposeScore,
    changeKeySignatureAndTranspose,
    updateClef,
    loadTemplate,
    clearScore,
    undo,
    redo,
    canUndo,
    canRedo,
    viewMode,
    setViewMode,
    activePartStaffIdx,
    setActivePartStaffIdx,
    layoutMode,
    setLayoutMode,
    measuresPerSystem,
    setMeasuresPerSystem,
    toggleMeasureSystemBreak,
    toggleMeasurePageBreak,
    setMeasureMultimeasureRest,
    addStaff,
    removeStaff,
    updateStaffName,
    updateStaffClef,
    measureRange,
    clipboard,
    selectMeasure,
    extendMeasureRange,
    copySelectedMeasures,
    pasteMeasures,
    deleteSelectedMeasures,
    navigatePreviousItem,
    navigateNextItem,
    setSelectedOrnament,
    setSelectedHairpin,
    setSelectedNoteType,
    setSelectedFingering,
    setSelectedPedal,
    setMeasureBarline,
    setMeasureNavigationMark,
    setMeasureRehearsalMark,
    toggleMeasureRepeatSign,
    toggleMeasureCaesura,
    toggleMeasureBreathMark,
    setMeasureTempoText,
    setMeasureTimeSignatureChange,
    setMeasureKeySignatureChange,
    updateScoreMetadata,
    updateStaffShortName,
    updateStaffTransposition,
  } = useScore();

  useEffect(() => {
    let cancelled = false;
    loadOmrDraft()
      .then((draft) => {
        if (!cancelled && draft?.result.reviewStatus && draft.score.id === score.id)
          setOmrReview({ ...draft.result, score: draft.score });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [score.id]);

  const {
    playbackState,
    isLooping,
    metronomeEnabled,
    instrument,
    volume,
    togglePlay,
    seekMeasure,
    stop,
    toggleLoop,
    toggleMetronome,
    setInstrument,
    setVolume,
  } = useAudio(score);

  // Layout & Navigation State
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadThemePreference());
  const [namingConvention, setNamingConvention] = useState<NamingConvention>(() =>
    loadNamingPreference()
  );
  const [keyboardMode, setKeyboardMode] = useState<KeyboardInputMode>(() =>
    loadKeyboardModePreference()
  );
  const [pianoBaseOctave, setPianoBaseOctave] = useState<number>(4);
  const [isOctaveLockEnabled, setIsOctaveLockEnabled] = useState<boolean>(true);
  const [showNoteNames, setShowNoteNames] = useState(false);
  const [showTablature, setShowTablature] = useState<boolean>(false);
  const [isPianoCollapsed, setIsPianoCollapsed] = useState(
    () => window.innerHeight < 660 || window.innerWidth < 701
  );
  const [writing, setWriting] = useState(true);
  const [editingLyrics, setEditingLyrics] = useState(false);
  const [zoom, setZoom] = useState(100);
  const selectedItem = score.staves[selectedStaffIdx]?.measures[selectedMeasureIdx]?.items.find(
    (item) => item.id === selectedItemId
  );
  const togglePiano = () => setIsPianoCollapsed((prev) => !prev);

  // Gestor de modales exclusivo: `activeModal` a lo sumo contiene uno.
  // El tour de bienvenida bloquea las aperturas mientras está activo.
  const [activeModal, setActiveModal] = useState<AppModal | null>(null);
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(() => {
    try {
      // Limpiar claves obsoletas de prototipos anteriores (Sonata/Stavio) para que no bloqueen el nuevo tutorial de Pautello
      localStorage.removeItem('stavio_tutorial_completed');
      localStorage.removeItem('sonata_tutorial_completed');
    } catch {
      // Almacenamiento no disponible
    }
    return localStorage.getItem(TUTORIAL_STORAGE_KEY) !== 'true';
  });
  const openModal = useCallback(
    (id: AppModal) => {
      if (!isTutorialOpen) setActiveModal(id);
    },
    [isTutorialOpen]
  );
  const closeModal = useCallback(() => setActiveModal(null), []);

  // Interactive Practice Mode ("Toca conmigo")
  const {
    isActive: isPracticeActive,
    targetNote: practiceTargetNote,
    accuracy: practiceAccuracy,
    streak: practiceStreak,
    lastHitResult: practiceHitResult,
    isCompleted: isPracticeCompleted,
    startPractice,
    stopPractice,
    resetPractice,
    checkPlayedMidi,
  } = usePracticeMode({
    score,
    onNoteHit: (mIdx) => {
      selectItem(mIdx, null);
    },
  });

  // Web MIDI & External Keyboard state
  const [activeMidiPitch, setActiveMidiPitch] = useState<number | null>(null);
  // El resalte de la nota MIDI se apaga solo; una nota nueva reinicia el apagado.
  const midiFlash = useTimeout();

  const { isConnected: isMidiConnected, connectedDevices } = useMidiInput({
    onNoteOn: (midi, velocity) => {
      setActiveMidiPitch(midi);
      if (isPracticeActive) {
        checkPlayedMidi(midi);
      } else {
        const pitch = midiToPitch(midi);
        // insertNoteAt ya emite la nota al insertarla: no duplicar el sonido aquí.
        insertNoteAt(selectedMeasureIdx, pitch, undefined, undefined, true, velocity / 127);
      }
      midiFlash.schedule(() => setActiveMidiPitch(null), 250);
    },
    onNoteOff: () => {
      setActiveMidiPitch(null);
    },
  });

  const toggleKeyboardMode = useCallback(() => {
    setKeyboardMode((prev) => {
      const next = prev === 'piano' ? 'notation' : 'piano';
      saveKeyboardModePreference(next);
      return next;
    });
  }, []);

  const handleSelectKeyboardMode = useCallback((mode: KeyboardInputMode) => {
    setKeyboardMode(mode);
    saveKeyboardModePreference(mode);
  }, []);

  const handleShiftPianoOctave = useCallback((delta: number) => {
    setPianoBaseOctave((prev) => Math.max(1, Math.min(8, prev + delta)));
  }, []);

  const handleToggleOctaveLock = useCallback(() => {
    setIsOctaveLockEnabled((prev) => !prev);
  }, []);

  const handleInsertPitchDirect = useCallback(
    (pitch: Pitch) => {
      const midi = pitchToMidi(pitch);
      setActiveMidiPitch(midi);
      midiFlash.schedule(() => setActiveMidiPitch(null), 250);
      if (isPracticeActive) {
        if (!checkPlayedMidi(midi)) audioEngine.playStaffMidi(score, 0, midi, 0.4, 0.85);
      } else {
        insertNoteAt(selectedMeasureIdx, pitch, undefined, undefined, true);
      }
    },
    [isPracticeActive, checkPlayedMidi, insertNoteAt, selectedMeasureIdx, midiFlash, score]
  );

  const handleAddPitchDirectToChord = useCallback(
    (pitch: Pitch) => {
      const midi = pitchToMidi(pitch);
      setActiveMidiPitch(midi);
      midiFlash.schedule(() => setActiveMidiPitch(null), 250);
      addPitchToSelectedChord(pitch);
    },
    [addPitchToSelectedChord, midiFlash]
  );

  // (Afinador y Play-Along se abren vía el gestor `activeModal`.)

  // Phase 3: Play-Along Multimedia Backing Track
  const {
    audioName: playAlongName,
    audioDuration: playAlongDuration,
    currentTime: playAlongTime,
    isPlaying: isPlayAlongPlaying,
    playbackRate: playAlongSpeed,
    volume: playAlongVolume,
    isAudioLoaded: isPlayAlongLoaded,
    loadAudioFile: loadPlayAlongAudio,
    removeAudio: removePlayAlongAudio,
    play: playPlayAlong,
    pause: pausePlayAlong,
    stop: stopPlayAlong,
    seek: seekPlayAlong,
    setPlaybackRate: setPlayAlongSpeed,
    setVolume: setPlayAlongVolume,
  } = usePlayAlong();

  // Phase 3: Real-time Microphone Pitch Detection for Acoustic Practice
  const { startListening: startMicPractice, stopListening: stopMicPractice } = useMicPitch({
    onPitchDetected: (res) => {
      if (isPracticeActive) {
        checkPlayedMidi(res.midi);
      }
    },
  });

  const endPractice = useCallback(() => {
    stopMicPractice();
    stopPractice();
    resetPractice();
  }, [stopMicPractice, stopPractice, resetPractice]);

  const handleTogglePlay = () => {
    if (isPracticeActive) endPractice();
    togglePlay();
    if (isPlayAlongLoaded) {
      if (playbackState.isPlaying) {
        pausePlayAlong();
      } else {
        playPlayAlong();
      }
    }
  };

  const handleStop = useCallback(() => {
    stop();
    if (isPlayAlongLoaded) {
      stopPlayAlong();
    }
  }, [stop, isPlayAlongLoaded, stopPlayAlong]);

  const togglePractice = useCallback(() => {
    if (isPracticeActive) {
      endPractice();
    } else {
      handleStop();
      startPractice();
      startMicPractice().catch(() => {});
    }
  }, [isPracticeActive, endPractice, handleStop, startPractice, startMicPractice]);

  const chooseTool = (write: boolean) => {
    if (isPracticeActive) endPractice();
    if (playbackState.isPlaying || playbackState.isPaused) handleStop();
    setWriting(write);
  };

  const goToMeasure = (index: number) => {
    if (isPracticeActive) endPractice();
    const seconds = seekMeasure(index);
    if (seconds !== undefined && isPlayAlongLoaded) seekPlayAlong(seconds);
    selectMeasure(index, false, selectedStaffIdx);
    document
      .querySelector('#score-canvas [data-measure-idx="' + index + '"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  // Recuerda el último volumen audible para que el botón de mute lo restaure
  const lastAudibleVolumeRef = useRef<number>(0.8);

  const handleToggleMute = () => {
    if (volume > 0) {
      lastAudibleVolumeRef.current = volume;
      setVolume(0);
    } else {
      setVolume(lastAudibleVolumeRef.current);
    }
  };

  // Auto-load shared score from URL hash on mount
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#share=')) {
      decompressScoreFromHash(window.location.hash)
        .then((sharedScore) => {
          // El enlace lo pudo generar cualquier versión de la app: se valida antes de cargarlo.
          const normalized = sharedScore ? normalizeScore(sharedScore) : null;
          if (!normalized) {
            if (sharedScore)
              console.error('El enlace compartido no contiene una partitura legible.');
            return;
          }
          loadTemplate({
            id: 'shared',
            name: normalized.title || 'Partitura Compartida',
            description: `Por ${normalized.composer || 'Anónimo'} (abierta desde enlace)`,
            score: normalized,
          });
        })
        .catch((err) => console.error('Error al cargar enlace de partitura:', err));
    }
  }, [loadTemplate]);

  // Sync theme with HTML root class
  useEffect(() => {
    saveThemePreference(theme);
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const toggleNamingConvention = () => {
    setNamingConvention((prev) => {
      const next = prev === 'latin' ? 'english' : 'latin';
      saveNamingPreference(next);
      return next;
    });
  };

  // Active MIDI pitch for visual feedback on the Virtual Piano during playback
  const activePlaybackMidi = useMemo(() => {
    if (!playbackState.isPlaying) return null;
    const staff = score.staves[0];
    if (!staff) return null;
    const measure = staff.measures[playbackState.currentMeasureIndex];
    if (!measure) return null;
    const item = measure.items[playbackState.currentItemIndex];
    if (item && item.type === 'note' && item.pitch) {
      return pitchToMidi(item.pitch);
    }
    return null;
  }, [playbackState, score]);

  // Texto que se anuncia al cambiar la selección. El pentagrama es puramente
  // visual: sin este anuncio, quien navega con el teclado y un lector de
  // pantalla mueve el resaltado sin recibir ninguna confirmación de dónde está.
  const selectionAnnouncement = useMemo(() => {
    const total = score.staves[0]?.measures.length ?? 0;
    if (total === 0) return 'Partitura vacía.';

    if (measureRange) {
      const first = Math.min(measureRange.start, measureRange.end) + 1;
      const last = Math.max(measureRange.start, measureRange.end) + 1;
      return first === last
        ? `Compás ${first} de ${total}.`
        : `Compases ${first} a ${last} de ${total} seleccionados.`;
    }

    const measureNumber = selectedMeasureIdx + 1;
    const item = selectedItem;
    if (!item) return `Compás ${measureNumber} de ${total}.`;

    const durationName = DURATION_SPANISH_NAMES[item.duration].toLowerCase();
    if (item.type === 'rest') {
      return `Compás ${measureNumber}: silencio de ${durationName}.`;
    }

    const names = getItemPitches(item)
      .map((pitch) => formatPitchName(pitch, namingConvention))
      .join(', ');
    return `Compás ${measureNumber}: ${names}, ${durationName}.`;
  }, [score, selectedItem, selectedMeasureIdx, measureRange, namingConvention]);

  const changeDuration = (duration: typeof activeDuration) => {
    if (!writing && selectedItem) {
      changeSelectedDuration(duration);
      return;
    }
    setActiveDuration(duration);
    setIsRestMode(false);
  };

  // Keyboard shortcut handlers
  useKeyboard({
    inputMode: keyboardMode,
    pianoBaseOctave,
    onShiftOctave: handleShiftPianoOctave,
    onInsertPitchDirect: handleInsertPitchDirect,
    onAddPitchDirectToChord: handleAddPitchDirectToChord,
    onTogglePlay: handleTogglePlay,
    onDeleteSelected: deleteSelected,
    onAddMeasure: () => addMeasure(selectedMeasureIdx),
    onExtendMeasureRange: extendMeasureRange,
    onTransposeSelected: transposeSelected,
    onSelectDuration: changeDuration,
    onInsertNoteStep: (step: Step) => {
      const pitch: Pitch = {
        step,
        octave: pianoBaseOctave,
        accidental: activeAccidental,
      };
      if (isPracticeActive) checkPlayedMidi(pitchToMidi(pitch));
      else insertNoteAt(selectedMeasureIdx, pitch, undefined, undefined, true);
    },
    onAddPitchToChord: (step: Step) => {
      const pitch: Pitch = {
        step,
        octave: pianoBaseOctave,
        accidental: activeAccidental,
      };
      addPitchToSelectedChord(pitch);
    },
    onToggleRestMode: () => setIsRestMode((prev) => !prev),
    onToggleDot: () => {
      setIsDotted((prev) => !prev);
      if (selectedItemId) toggleSelectedDot();
    },
    onToggleTuplet: () => {
      setIsTuplet((prev) => !prev);
      if (selectedItemId) toggleSelectedTuplet();
    },
    onToggleTie: () => {
      if (selectedItemId) toggleSelectedTie();
    },
    onToggleSlur: () => {
      if (selectedItemId) toggleSelectedSlur();
    },
    onSetAccidental: (acc: Accidental) => {
      setActiveAccidental(acc);
      if (selectedItemId) setSelectedAccidental(acc);
    },
    onUndo: undo,
    onRedo: redo,
    onDeselect: () => selectItem(selectedMeasureIdx, null),
    onOpenShortcuts: () => openModal('shortcuts'),
    onNavigatePreviousItem: navigatePreviousItem,
    onNavigateNextItem: navigateNextItem,
    onCopyMeasureRange: copySelectedMeasures,
    onPasteMeasureRange: pasteMeasures,
    onToggleVoice: () => setActiveVoice((prev) => (prev === 1 ? 2 : 1)),
    onSelectVoice: setActiveVoice,
  });

  const primaryClef: Clef = score.staves[0]?.clef || 'treble';
  const keyLabel = KEY_SIGNATURE_DATA[score.keySignature]?.name || score.keySignature;

  const fileItems: DropdownItem[] = useMemo(
    () => [
      {
        id: 'new',
        label: 'Nueva Partitura en Blanco',
        description: 'Limpiar lienzo actual',
        icon: <FilePlus className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => {
          if (window.confirm('¿Deseas reiniciar la partitura con un lienzo en blanco?')) {
            clearScore();
          }
        },
      },
      {
        id: 'templates',
        label: 'Obras y Plantillas...',
        description: 'Obras maestras y ejercicios',
        icon: <BookOpen className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('templates'),
      },
      {
        id: 'import',
        label: 'Importar...',
        description: 'MusicXML, MIDI, JSON, PDF',
        icon: <Upload className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('import'),
      },
      {
        id: 'export',
        label: 'Exportar...',
        description: 'PDF, MIDI, WAV, MusicXML',
        icon: <Download className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('export'),
      },
    ],
    [clearScore, openModal]
  );

  const toolsItems: DropdownItem[] = useMemo(
    () => [
      {
        id: 'tuner',
        label: 'Afinador en Vivo',
        description: 'Detección por micrófono',
        icon: <Mic className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('tuner'),
      },
      {
        id: 'playalong',
        label: 'Play-Along Multimedia',
        description: 'Pista de audio MP3',
        icon: <Headphones className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('playalong'),
      },
      {
        id: 'practice',
        label: isPracticeActive ? 'Detener Práctica' : 'Modo Práctica ("Toca conmigo")',
        description: 'Espera a que toques cada nota',
        active: isPracticeActive,
        icon: <Target className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: togglePractice,
      },
      {
        id: 'mixer',
        label: 'Instrumentos y audio',
        description: 'Sonido por pista, volumen y tempo',
        icon: <Sliders className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('mixer'),
      },
      {
        id: 'shortcuts',
        label: 'Atajos de Teclado',
        description: 'Ver combinaciones rápidas (?)',
        shortcut: '?',
        icon: <HelpCircle className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => openModal('shortcuts'),
      },
      {
        id: 'tutorial',
        label: 'Tutorial de Bienvenida',
        description: 'Guía interactiva inicial',
        icon: <GraduationCap className="w-4 h-4 text-studio-selection dark:text-studio-accent" />,
        onSelect: () => setIsTutorialOpen(true),
      },
    ],
    [isPracticeActive, togglePractice, openModal]
  );

  return (
    <div className="studio flex flex-col h-dvh w-full overflow-hidden bg-slate-200 dark:bg-studio-bg text-slate-900 dark:text-slate-100 font-sans print:block print:overflow-visible print:h-auto">
      <Navbar
        score={score}
        saveState={saveState}
        onUpdateTitle={updateTitle}
        isPlaying={playbackState.isPlaying}
        isPracticeMode={isPracticeActive}
        onWrite={() => chooseTool(true)}
        onListen={handleTogglePlay}
        onTogglePractice={togglePractice}
        onExport={() => openModal('export')}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        fileItems={fileItems}
        toolsItems={toolsItems}
      />
      {omrReview && omrReview.score.id === score.id && (
        <div className="px-4 sm:px-6 pb-3 print:hidden">
          <button
            type="button"
            className="text-xs font-semibold text-amber-800 dark:text-amber-300 underline"
            onClick={() => openModal('omr-review')}
          >
            Revisar lectura OMR: fuente y {omrReview.warnings.length} aviso(s)
          </button>
        </div>
      )}

      <div className="flex flex-1 min-h-0 print:block">
        <Sidebar
          writing={writing}
          onChangeTool={chooseTool}
          hasNote={selectedItem?.type === 'note'}
          onLyrics={() => setEditingLyrics(true)}
          slurActive={!!selectedItem?.slur}
          onSlur={toggleSelectedSlur}
          onProperties={() => openModal('properties')}
          onAddMeasure={() => addMeasure(selectedMeasureIdx)}
          onMixer={() => openModal('mixer')}
          onSettings={() => openModal('settings')}
        />
        <main className="relative flex flex-col flex-1 min-w-0 min-h-0 print:block">
          <div className="score-controls no-print">
            <button
              type="button"
              className="flex min-w-0 items-center gap-3 truncate hover:underline"
              onClick={() => openModal('properties')}
              title="Propiedades de la partitura"
            >
              <span className="truncate">
                {isGrandStaff
                  ? 'Piano'
                  : score.staves.length > 1
                    ? score.staves.length + ' instrumentos'
                    : score.staves[0]?.name || 'Partitura'}
              </span>
              <span className="border-x border-current/20 px-3">
                {keyLabel.split('/')[0].trim()}
              </span>
              <span>
                {score.timeSignature.beats}/{score.timeSignature.beatType}
              </span>
            </button>
            {isPracticeActive && (
              <span className="text-studio-selection dark:text-studio-accent text-xs">
                {practiceAccuracy}% · Racha {practiceStreak}
              </span>
            )}
            {isPianoCollapsed && (
              <div className="flex items-center rounded-lg border border-slate-400/30 shrink-0 overflow-hidden">
                <button
                  type="button"
                  aria-label="Alejar"
                  disabled={zoom <= 50}
                  onClick={() => setZoom(zoom - 10)}
                >
                  −
                </button>
                <button type="button" title="Restablecer zoom" onClick={() => setZoom(100)}>
                  {zoom} %
                </button>
                <button
                  type="button"
                  aria-label="Acercar"
                  disabled={zoom >= 200}
                  onClick={() => setZoom(zoom + 10)}
                >
                  +
                </button>
              </div>
            )}
          </div>
          <div
            id="score-canvas"
            role="region"
            aria-label="Partitura"
            aria-describedby="score-selection-status"
            className="flex flex-1 min-h-0 overflow-hidden relative print:block print:overflow-visible"
          >
            <p id="score-selection-status" aria-live="polite" className="sr-only">
              {selectionAnnouncement}
            </p>
            <ScoreView
              zoom={zoom}
              canInsert={writing && !isPracticeActive && !playbackState.isPlaying}
              isEditingLyrics={editingLyrics}
              onUpdateLyric={updateSelectedLyric}
              onCloseLyrics={() => setEditingLyrics(false)}
              onNavigatePreviousItem={navigatePreviousItem}
              onNavigateNextItem={navigateNextItem}
              score={score}
              selectedItemId={selectedItemId}
              selectedMeasureIdx={selectedMeasureIdx}
              selectedStaffIdx={selectedStaffIdx}
              onSelectItem={(mIdx, itemId, sIdx) => selectItem(mIdx, itemId, sIdx)}
              onInsertNoteAt={(mIdx, pitch, sIdx) =>
                insertNoteAt(mIdx, pitch, undefined, sIdx, true)
              }
              onInsertRestAt={(mIdx, sIdx) => insertRestAt(mIdx, undefined, sIdx, true)}
              onDeleteMeasure={deleteMeasure}
              activeDuration={activeDuration}
              isDotted={isDotted}
              isTuplet={isTuplet}
              activeAccidental={activeAccidental}
              isRestMode={isRestMode}
              namingConvention={namingConvention}
              showNoteNames={showNoteNames}
              playbackState={playbackState}
              showTablature={showTablature}
              practiceTargetNote={
                isPracticeActive && practiceTargetNote
                  ? {
                      measureIdx: practiceTargetNote.measureIdx,
                      itemIdx: practiceTargetNote.itemIdx,
                    }
                  : null
              }
              practiceHitResult={practiceHitResult}
              viewMode={viewMode}
              activePartStaffIdx={activePartStaffIdx}
              layoutMode={layoutMode}
              measuresPerSystem={measuresPerSystem}
              onToggleSystemBreak={toggleMeasureSystemBreak}
              onTogglePageBreak={toggleMeasurePageBreak}
              onSetMultimeasureRest={setMeasureMultimeasureRest}
              measureRange={measureRange}
              onSelectMeasure={selectMeasure}
              activeOctave={pianoBaseOctave}
              isOctaveLockEnabled={isOctaveLockEnabled}
              onMoveItem={moveScoreItem}
              onAddMeasureAfter={addMeasure}
            />
          </div>
          <Toolbar
            activeVoice={activeVoice}
            onSelectVoice={setActiveVoice}
            activeDuration={!writing && selectedItem ? selectedItem.duration : activeDuration}
            onSelectDuration={changeDuration}
            isRestMode={isRestMode}
            onToggleRestMode={() => setIsRestMode((prev) => !prev)}
            activeAccidental={activeAccidental}
            onSelectAccidental={(acc) => {
              setActiveAccidental(acc);
              if (selectedItemId) setSelectedAccidental(acc);
            }}
            isDotted={isDotted}
            onToggleDot={() => {
              setIsDotted((prev) => !prev);
              if (selectedItemId) toggleSelectedDot();
            }}
            isTuplet={isTuplet}
            onToggleTuplet={() => {
              setIsTuplet((prev) => !prev);
              if (selectedItemId) toggleSelectedTuplet();
            }}
            isTied={!!selectedItem?.isTied}
            onToggleTie={() => {
              if (selectedItemId) toggleSelectedTie();
            }}
          />
        </main>
      </div>
      {!isPianoCollapsed && (
        <VirtualPiano
          onNoteClick={handleInsertPitchDirect}
          namingConvention={namingConvention}
          activePlaybackMidi={activePlaybackMidi}
          activeMidiPitch={activeMidiPitch}
          isMidiConnected={isMidiConnected}
          connectedDevices={connectedDevices}
          zoom={zoom}
          onZoom={setZoom}
          onToggleCollapse={togglePiano}
          keyboardMode={keyboardMode}
          pianoBaseOctave={pianoBaseOctave}
          onShiftOctave={handleShiftPianoOctave}
          onSelectOctave={(oct) => setPianoBaseOctave(oct)}
        />
      )}
      <Transport
        score={score}
        playback={playbackState}
        onTogglePlay={handleTogglePlay}
        onStop={handleStop}
        onSeek={goToMeasure}
        isLooping={isLooping}
        onToggleLoop={toggleLoop}
        metronomeEnabled={metronomeEnabled}
        onToggleMetronome={toggleMetronome}
        onUpdateTempo={updateTempo}
        volume={volume}
        onSetVolume={setVolume}
        onToggleMute={handleToggleMute}
        pianoVisible={!isPianoCollapsed}
        onTogglePiano={togglePiano}
      />
      {activeModal === 'properties' && (
        <ModalBase isOpen onClose={closeModal} ariaLabel="Propiedades" maxWidth="max-w-lg">
          <div className="-m-5">
            <div className="px-4 py-2 flex gap-2 text-sm bg-white dark:bg-studio-surface">
              <input
                aria-label="Título de la obra"
                value={score.title}
                placeholder="Título"
                onChange={(e) => updateTitle(e.target.value)}
                className="w-1/2 bg-transparent px-2 py-1 border-b border-slate-500/40"
              />
              <input
                aria-label="Compositor de la obra"
                value={score.composer}
                placeholder="Compositor"
                onChange={(e) => updateComposer(e.target.value)}
                className="w-1/2 bg-transparent px-2 py-1 border-b border-slate-500/40"
              />
            </div>
            <ScoreInspector
              initialTab={selectedItem ? 'note' : measureRange ? 'measure' : 'score'}
              score={score}
              selectedMeasureIdx={selectedMeasureIdx}
              selectedItemId={selectedItemId}
              namingConvention={namingConvention}
              clef={primaryClef}
              onUpdateClef={updateClef}
              timeSignature={score.timeSignature}
              onUpdateTimeSignature={updateTimeSignature}
              keySignature={score.keySignature}
              onUpdateKeySignature={updateKeySignature}
              onChangeKeySignatureAndTranspose={changeKeySignatureAndTranspose}
              onTransposeScore={transposeScore}
              onAddMeasure={addMeasure}
              onDeleteMeasure={() => deleteMeasure(selectedMeasureIdx)}
              onDeleteSelected={deleteSelected}
              onTransposeSelected={transposeSelected}
              onChangeDuration={changeSelectedDuration}
              onToggleDot={toggleSelectedDot}
              onToggleTuplet={toggleSelectedTuplet}
              onToggleTie={toggleSelectedTie}
              onToggleSlur={toggleSelectedSlur}
              onSetAccidental={setSelectedAccidental}
              onSetArticulation={setSelectedArticulation}
              onSetDynamic={setSelectedDynamic}
              onUpdateLyric={updateSelectedLyric}
              onUpdateChord={updateSelectedChord}
              onUpdateStep={updateSelectedStep}
              onAddPitchToChord={addPitchToSelectedChord}
              onRemovePitchFromChord={removePitchFromSelectedChord}
              onClearScore={clearScore}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={undo}
              onRedo={redo}
              isGrandStaff={isGrandStaff}
              onToggleGrandStaff={toggleGrandStaff}
              onToggleRepeatStart={toggleMeasureRepeatStart}
              onToggleRepeatEnd={toggleMeasureRepeatEnd}
              onSetVolta={setMeasureVolta}
              onSetAnacrusis={setMeasureAnacrusis}
              onToggleSystemBreak={toggleMeasureSystemBreak}
              onTogglePageBreak={toggleMeasurePageBreak}
              onSetMultimeasureRest={setMeasureMultimeasureRest}
              measuresPerSystem={measuresPerSystem}
              onSetMeasuresPerSystem={setMeasuresPerSystem}
              layoutMode={layoutMode}
              onSelectLayoutMode={setLayoutMode}
              viewMode={viewMode}
              activePartStaffIdx={activePartStaffIdx}
              onSelectViewMode={setViewMode}
              onSelectPartStaffIdx={setActivePartStaffIdx}
              selectedStaffIdx={selectedStaffIdx}
              onSelectStaff={setSelectedStaffIdx}
              onAddStaff={addStaff}
              onRemoveStaff={removeStaff}
              onUpdateStaffName={updateStaffName}
              onUpdateStaffClef={updateStaffClef}
              measureRange={measureRange}
              onCopyMeasureRange={copySelectedMeasures}
              onPasteMeasureRange={pasteMeasures}
              onDeleteSelectedMeasures={deleteSelectedMeasures}
              hasClipboardMeasures={!!(clipboard && clipboard.stavesMeasures.length > 0)}
              onToggleCollapse={closeModal}
              onSetOrnament={setSelectedOrnament}
              onSetHairpin={setSelectedHairpin}
              onSetNoteType={setSelectedNoteType}
              onSetFingering={setSelectedFingering}
              onSetPedal={setSelectedPedal}
              onSetBarline={setMeasureBarline}
              onSetNavigationMark={setMeasureNavigationMark}
              onSetRehearsalMark={setMeasureRehearsalMark}
              onToggleRepeatSign={toggleMeasureRepeatSign}
              onToggleCaesura={toggleMeasureCaesura}
              onToggleBreathMark={toggleMeasureBreathMark}
              onSetTempoText={setMeasureTempoText}
              onSetTimeSignatureChange={setMeasureTimeSignatureChange}
              onSetKeySignatureChange={setMeasureKeySignatureChange}
              onUpdateScoreMetadata={updateScoreMetadata}
              onUpdateStaffShortName={updateStaffShortName}
              onUpdateStaffTransposition={updateStaffTransposition}
              onSetItemVoice={setSelectedItemVoice}
            />
          </div>
        </ModalBase>
      )}
      {activeModal === 'settings' && (
        <ModalBase isOpen onClose={closeModal} ariaLabel="Ajustes" maxWidth="max-w-sm">
          <Preferences
            keyboardMode={keyboardMode}
            onToggleKeyboardMode={toggleKeyboardMode}
            isOctaveLockEnabled={isOctaveLockEnabled}
            onToggleOctaveLock={handleToggleOctaveLock}
            theme={theme}
            onToggleTheme={toggleTheme}
            namingConvention={namingConvention}
            onToggleNamingConvention={toggleNamingConvention}
            showNoteNames={showNoteNames}
            onToggleShowNoteNames={() => setShowNoteNames((prev) => !prev)}
            showTablature={showTablature}
            onToggleTablature={() => setShowTablature((prev) => !prev)}
            onOpenDonate={() => openModal('donate')}
            onOpenShortcuts={() => openModal('shortcuts')}
            onOpenTutorial={() => {
              closeModal();
              setIsTutorialOpen(true);
            }}
            onClose={closeModal}
          />
        </ModalBase>
      )}

      {/* Dialog Modals. Solo se monta el que está abierto, para que su código
          llegue en su propio chunk y no en el arranque. */}
      <Suspense fallback={null}>
        {activeModal === 'import' && (
          <ImportModal
            isOpen
            onClose={closeModal}
            onImportScore={(importedScore, session) => {
              setOmrReview(session ?? null);
              loadScoreDirectly(importedScore);
            }}
          />
        )}

        {activeModal === 'omr-review' && omrReview && omrReview.score.id === score.id && (
          <OmrReviewModal result={omrReview} onClose={closeModal} />
        )}

        {activeModal === 'export' && (
          <ExportModal
            score={score}
            instrument={instrument}
            isOpen
            onClose={closeModal}
            onOpenImport={() => openModal('import')}
            onImportScore={(importedScore) => {
              loadTemplate({
                id: 'imported',
                name: importedScore.title,
                description: 'Partitura importada',
                score: importedScore,
              });
            }}
          />
        )}

        {activeModal === 'templates' && (
          <TemplatesModal isOpen onClose={closeModal} onLoadTemplate={loadTemplate} />
        )}

        {activeModal === 'mixer' && (
          <MixerModal
            isOpen
            score={score}
            onClose={closeModal}
            instrument={instrument}
            onSetInstrument={setInstrument}
            volume={volume}
            onSetVolume={setVolume}
            tempo={score.tempo}
            onSetTempo={updateTempo}
            metronomeEnabled={metronomeEnabled}
            onToggleMetronome={toggleMetronome}
          />
        )}

        {activeModal === 'shortcuts' && (
          <ShortcutsModal
            isOpen
            onClose={closeModal}
            keyboardMode={keyboardMode}
            onToggleKeyboardMode={toggleKeyboardMode}
          />
        )}

        {activeModal === 'donate' && <DonateModal isOpen onClose={closeModal} />}

        {/* Real-time Chromatic Tuner Modal */}
        {activeModal === 'tuner' && (
          <TunerModal isOpen onClose={closeModal} namingConvention={namingConvention} />
        )}

        {/* Play-Along Audio Backing Track Modal */}
        {activeModal === 'playalong' && (
          <PlayAlongModal
            isOpen
            onClose={closeModal}
            audioName={playAlongName}
            audioDuration={playAlongDuration}
            currentTime={playAlongTime}
            isPlaying={isPlayAlongPlaying}
            playbackRate={playAlongSpeed}
            volume={playAlongVolume}
            isAudioLoaded={isPlayAlongLoaded}
            onLoadAudio={loadPlayAlongAudio}
            onRemoveAudio={removePlayAlongAudio}
            onPlay={playPlayAlong}
            onPause={pausePlayAlong}
            onStop={stopPlayAlong}
            onSeek={seekPlayAlong}
            onSetPlaybackRate={setPlayAlongSpeed}
            onSetVolume={setPlayAlongVolume}
          />
        )}

        {/* Practice Mode Completion Scorecard */}
        {isPracticeCompleted && (
          <PracticeResultModal
            isOpen
            accuracy={practiceAccuracy}
            streak={practiceStreak}
            onRestart={() => {
              resetPractice();
              startPractice();
            }}
            onClose={endPractice}
          />
        )}
      </Suspense>

      {/* Interactive First-Launch Onboarding Walkthrough */}
      <OnboardingTour
        isOpen={isTutorialOpen}
        onClose={() => setIsTutorialOpen(false)}
        onComplete={() => setIsTutorialOpen(false)}
        keyboardMode={keyboardMode}
        onSelectKeyboardMode={handleSelectKeyboardMode}
      />
    </div>
  );
}
