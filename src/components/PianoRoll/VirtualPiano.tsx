import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ChevronDown } from '../ui/icons';
import { Pitch, Step, Accidental, NamingConvention, KeyboardInputMode } from '../../types/music';
import { LATIN_STEP_NAMES, pitchToMidi } from '../../constants/pitches';
import { getKeycapLabelForPitch } from '../../constants/keyboardLayout';
import { useTimeout } from '../../hooks/useTimeout';

interface PianoKey {
  step: Step;
  octave: number;
  accidental: Accidental;
  isBlack: boolean;
  midi: number;
}

interface VirtualPianoProps {
  onNoteClick: (pitch: Pitch) => void;
  namingConvention: NamingConvention;
  activePlaybackMidi?: number | null;
  activeMidiPitch?: number | null;
  isMidiConnected?: boolean;
  connectedDevices?: string[];
  zoom: number;
  onZoom: (zoom: number) => void;
  onToggleCollapse: () => void;
  keyboardMode?: KeyboardInputMode;
  pianoBaseOctave?: number;
  onShiftOctave?: (delta: number) => void;
  onSelectOctave?: (octave: number) => void;
}

const OCTAVE_STRUCTURE: { step: Step; accidental: Accidental; isBlack: boolean }[] = [
  { step: 'C', accidental: null, isBlack: false },
  { step: 'C', accidental: '#', isBlack: true },
  { step: 'D', accidental: null, isBlack: false },
  { step: 'D', accidental: '#', isBlack: true },
  { step: 'E', accidental: null, isBlack: false },
  { step: 'F', accidental: null, isBlack: false },
  { step: 'F', accidental: '#', isBlack: true },
  { step: 'G', accidental: null, isBlack: false },
  { step: 'G', accidental: '#', isBlack: true },
  { step: 'A', accidental: null, isBlack: false },
  { step: 'A', accidental: '#', isBlack: true },
  { step: 'B', accidental: null, isBlack: false },
];

/** Tres octavas centradas en la octava de entrada, con una única parada de tabulación. */
export const VirtualPiano: React.FC<VirtualPianoProps> = ({
  onNoteClick,
  namingConvention,
  activePlaybackMidi,
  activeMidiPitch,
  isMidiConnected,
  connectedDevices,
  zoom,
  onZoom,
  onToggleCollapse,
  keyboardMode = 'piano',
  pianoBaseOctave = 4,
  onShiftOctave,
  onSelectOctave,
}) => {
  const [activePressedMidi, setActivePressedMidi] = useState<number | null>(null);
  const [focusedMidi, setFocusedMidi] = useState<number | null>(null);
  const keyFlash = useTimeout();
  const keyRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const keys = useMemo<PianoKey[]>(() => {
    const list: PianoKey[] = [];
    const startOctave = Math.max(1, Math.min(6, pianoBaseOctave - 1));
    const endOctave = startOctave + 2;

    for (let octave = startOctave; octave <= endOctave; octave++) {
      OCTAVE_STRUCTURE.forEach((item) => {
        const pitch: Pitch = { step: item.step, octave, accidental: item.accidental };
        list.push({ ...item, octave, midi: pitchToMidi(pitch) });
      });
    }

    return list;
  }, [pianoBaseOctave]);

  const whiteCount = keys.filter((key) => !key.isBlack).length;

  const handleKeyTrigger = useCallback(
    (key: PianoKey) => {
      setActivePressedMidi(key.midi);
      onNoteClick({ step: key.step, octave: key.octave, accidental: key.accidental });
      keyFlash.schedule(() => setActivePressedMidi(null), 250);
    },
    [onNoteClick, keyFlash]
  );

  const getKeyLabel = (key: PianoKey) => {
    const base = namingConvention === 'latin' ? LATIN_STEP_NAMES[key.step] : key.step;
    return key.accidental ? `${base}♯${key.octave}` : `${base}${key.octave}`;
  };

  /** Mueve el foco entre teclas y devuelve la tecla destino. */
  const moveFocus = (fromMidi: number, direction: -1 | 1) => {
    const index = keys.findIndex((key) => key.midi === fromMidi);
    const nextIndex = Math.max(0, Math.min(keys.length - 1, index + direction));
    const next = keys[nextIndex];
    if (!next) return;
    setFocusedMidi(next.midi);
    keyRefs.current.get(next.midi)?.focus();
  };

  /** Flechas = navegar, Inicio/Fin = extremos, Intro/Espacio = tocar. */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>, key: PianoKey) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key))
      event.stopPropagation();
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocus(key.midi, 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocus(key.midi, -1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      const first = keys[0];
      if (first) {
        setFocusedMidi(first.midi);
        keyRefs.current.get(first.midi)?.focus();
      }
    } else if (event.key === 'End') {
      event.preventDefault();
      const last = keys[keys.length - 1];
      if (last) {
        setFocusedMidi(last.midi);
        keyRefs.current.get(last.midi)?.focus();
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleKeyTrigger(key);
    }
  };

  const rovingTabIndex =
    keys.find((key) => key.midi === focusedMidi)?.midi ??
    pitchToMidi({ step: 'C', octave: pianoBaseOctave, accidental: null });
  const activeMidi = activePressedMidi ?? activeMidiPitch ?? activePlaybackMidi;
  return (
    <section id="piano-container" className="studio-piano no-print" aria-label="Piano virtual">
      <div className="piano-controls">
        <div className="flex items-center gap-2 font-semibold text-sm">
          <svg
            viewBox="0 0 30 26"
            width="28"
            height="24"
            stroke="currentColor"
            strokeWidth="1.6"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 16h24v5H3zM4 16C5 10 10 3 17 3c6 0 5 5 9 6v7M6 21v3m18-3v3M9 16v2m5-2v2m5-2v2" />
          </svg>
          Piano
          {isMidiConnected && (
            <span
              className="w-2 h-2 rounded-full bg-studio-accent"
              title={'MIDI · ' + (connectedDevices?.join(', ') || 'Conectado')}
            />
          )}
        </div>
        <div className="piano-octave">
          <button
            type="button"
            disabled={pianoBaseOctave <= 1}
            aria-label="Bajar una octava (Tecla Z)"
            title="Bajar octava (Z)"
            onClick={() => onShiftOctave?.(-1)}
          >
            −
          </button>
          <select
            aria-label="Octava"
            title="Octava de entrada"
            value={pianoBaseOctave}
            onChange={(e) => onSelectOctave?.(Number(e.target.value))}
          >
            {[1, 2, 3, 4, 5, 6, 7, 8].map((octave) => (
              <option key={octave}>{octave}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={pianoBaseOctave >= 8}
            aria-label="Subir una octava (Tecla X)"
            title="Subir octava (X)"
            onClick={() => onShiftOctave?.(1)}
          >
            +
          </button>
        </div>
      </div>
      <div className="piano-scroll">
        <div
          className="piano-keys"
          role="group"
          aria-label="Teclado de piano interactivo"
          style={{ '--piano-whites': whiteCount } as React.CSSProperties}
        >
          {keys.map((key, index) => {
            const active = key.midi === activeMidi;
            const label = getKeyLabel(key);
            const shortcut =
              keyboardMode === 'piano'
                ? getKeycapLabelForPitch(key.step, key.octave, key.accidental, pianoBaseOctave)
                : null;
            const description = 'Tecla ' + label + (shortcut ? ' (Atajo: ' + shortcut + ')' : '');
            // Cada tecla negra se centra sobre la unión entre dos teclas blancas.
            const boundary = Math.floor(index / 12) * 7 + 'CDEFGAB'.indexOf(key.step) + 1;
            return (
              <button
                key={key.midi}
                type="button"
                className={key.isBlack ? 'piano-black' : 'piano-white'}
                ref={(el) => {
                  if (el) keyRefs.current.set(key.midi, el);
                  else keyRefs.current.delete(key.midi);
                }}
                tabIndex={key.midi === rovingTabIndex ? 0 : -1}
                aria-label={description}
                title={description}
                aria-pressed={active}
                onClick={() => handleKeyTrigger(key)}
                onFocus={() => setFocusedMidi(key.midi)}
                onKeyDown={(event) => handleKeyDown(event, key)}
                style={key.isBlack ? { left: (boundary / whiteCount) * 100 + '%' } : undefined}
              >
                {active ? label : key.step === 'C' && !key.isBlack ? 'C' + key.octave : null}
              </button>
            );
          })}
        </div>
      </div>
      <div className="piano-end">
        <label className="piano-zoom" title="Zoom de la partitura">
          <select
            value={zoom}
            aria-label="Zoom de la partitura"
            onChange={(e) => onZoom(Number(e.target.value))}
          >
            {Array.from({ length: 16 }, (_, i) => 50 + i * 10).map((percent) => (
              <option key={percent} value={percent}>
                {percent} %
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 w-4 h-4" />
        </label>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Ocultar piano"
          aria-label="Ocultar piano"
          className="studio-action"
        >
          <ChevronDown />
        </button>
      </div>
    </section>
  );
};
