import { useMemo, type CSSProperties } from 'react';
import type { PlaybackState } from '../../audio/player';
import { getItemPitches, type Score } from '../../types/music';
import { pitchToMidi } from '../../constants/pitches';
import { getMeasureTimings, getMeasureItemStreamTimings } from '../../utils/measureTiming';
import { Repeat, Square, Volume2, VolumeX } from '../ui/icons';

interface TransportProps {
  score: Score;
  playback: PlaybackState;
  onTogglePlay: () => void;
  onStop: () => void;
  onSeek: (index: number) => void;
  isLooping: boolean;
  onToggleLoop: () => void;
  metronomeEnabled: boolean;
  onToggleMetronome: () => void;
  onUpdateTempo: (bpm: number) => void;
  volume: number;
  onToggleMute: () => void;
  onSetVolume: (volume: number) => void;
  pianoVisible: boolean;
  onTogglePiano: () => void;
}

// Cada compás ocupa el mismo ancho. Las notas conservan su posición dentro del compás.
function scorePreview(score: Score) {
  const timings = getMeasureTimings(score);
  const notes: { x: number; length: number; pitch: number }[] = [];
  let low = 127;
  let high = 0;
  for (const staff of score.staves) {
    staff.measures.forEach((measure, i) => {
      const beats = measure.pickupBeats || timings[i]?.beatsPerMeasure || 4;
      for (const { item, startBeat, durationBeats } of getMeasureItemStreamTimings(
        measure.items,
        beats
      )) {
        if (item.type === 'rest') continue;
        for (const pitch of getItemPitches(item)) {
          const midi = pitchToMidi(pitch);
          low = Math.min(low, midi);
          high = Math.max(high, midi);
          notes.push({ x: i + startBeat / beats, length: durationBeats / beats, pitch: midi });
        }
      }
    });
  }
  const span = Math.max(12, high - low);
  const mid = (low + high) / 2;
  const path = notes
    .map(
      ({ x, length, pitch }) =>
        'M' +
        (x * 100).toFixed(2) +
        ' ' +
        (21 - ((pitch - mid) * 32) / span).toFixed(1) +
        'h' +
        (length * 90).toFixed(2)
    )
    .join('');
  return { path, timings };
}

function Timeline({
  score,
  playback,
  onSeek,
}: Pick<TransportProps, 'score' | 'playback' | 'onSeek'>) {
  const { path, timings } = useMemo(() => scorePreview(score), [score]);
  const count = timings.length;
  if (!count) return null;
  const index = Math.min(playback.currentMeasureIndex, count - 1);
  const beats = score.staves[0].measures[index]?.pickupBeats || timings[index].beatsPerMeasure;
  const cursor = (index + playback.currentBeat / beats) / count;
  const interval = Math.ceil(count / 10);
  return (
    <div className="studio-timeline">
      <div
        className="timeline-selection"
        style={{ left: (index / count) * 100 + '%', width: 100 / count + '%' }}
      />
      <svg viewBox={'0 0 ' + count * 100 + ' 42'} preserveAspectRatio="none" aria-hidden="true">
        <path
          d={path}
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1.75"
          fill="none"
        />
      </svg>
      {Array.from({ length: Math.ceil(count / interval) }, (_, i) => (
        <span key={i} style={{ left: ((i * interval) / count) * 100 + '%' }}>
          <b>{i * interval + 1}</b>
        </span>
      ))}
      <i style={{ left: cursor * 100 + '%' }} />
      <input
        type="range"
        min="0"
        max={count}
        step="any"
        value={index}
        aria-label="Ir al compás"
        aria-valuetext={'Compás ' + (index + 1) + ' de ' + count}
        onChange={(e) => onSeek(Math.min(count - 1, Math.floor(e.target.valueAsNumber)))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            onSeek(Math.min(count - 1, Math.max(0, index + (e.key === 'ArrowLeft' ? -1 : 1))));
          }
        }}
      />
    </div>
  );
}

export function Transport({
  score,
  playback,
  onTogglePlay,
  onStop,
  onSeek,
  isLooping,
  onToggleLoop,
  metronomeEnabled,
  onToggleMetronome,
  onUpdateTempo,
  volume,
  onToggleMute,
  onSetVolume,
  pianoVisible,
  onTogglePiano,
}: TransportProps) {
  const index = playback.currentMeasureIndex;
  const last = (score.staves[0]?.measures.length ?? 0) - 1;
  return (
    <footer id="navbar-transport" aria-label="Reproductor" className="studio-transport no-print">
      <div className="flex items-center justify-center gap-0.5 lg:gap-2">
        <button
          type="button"
          title="Compás anterior"
          aria-label="Compás anterior"
          disabled={index <= 0}
          className="studio-action"
          onClick={() => onSeek(index - 1)}
        >
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M5 5h2v14H5zM19 5 8 12l11 7z" />
          </svg>
        </button>
        <button
          type="button"
          className="play-button"
          onClick={onTogglePlay}
          title="Espacio: Reproducir / Pausar"
          aria-label={playback.isPlaying ? 'Pausar' : 'Reproducir'}
        >
          <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
            <path d={playback.isPlaying ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M6 3.5 21 12 6 20.5z'} />
          </svg>
        </button>
        <button
          type="button"
          title="Compás siguiente"
          aria-label="Compás siguiente"
          disabled={index >= last}
          className="studio-action"
          onClick={() => onSeek(index + 1)}
        >
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M17 5h2v14h-2zM5 5l11 7-11 7z" />
          </svg>
        </button>
        <button
          type="button"
          className="studio-action"
          title="Detener"
          aria-label="Detener"
          onClick={onStop}
        >
          <Square className="fill-current !w-4 !h-4" />
        </button>
        <button
          type="button"
          className="studio-action"
          title="Repetir en bucle"
          aria-label="Repetir en bucle"
          aria-pressed={isLooping}
          onClick={onToggleLoop}
        >
          <Repeat />
        </button>
        <button
          type="button"
          className="studio-action"
          title="Metrónomo"
          aria-label="Metrónomo"
          aria-pressed={metronomeEnabled}
          onClick={onToggleMetronome}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          >
            <path d="M10 3h4l5 18H5zM7 15h10M12 15l7-12M15 6l4 2" />
          </svg>
        </button>
        <label className="flex items-center text-xs gap-1 pr-1">
          <input
            key={score.tempo}
            type="number"
            aria-label="Tempo en pulsaciones por minuto"
            min="30"
            max="300"
            defaultValue={score.tempo}
            className="w-10 rounded py-1 text-center font-semibold text-sm bg-white/5 hover:bg-white/10"
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const bpm = Math.max(
                30,
                Math.min(300, Math.round(e.target.valueAsNumber) || score.tempo)
              );
              e.target.value = String(bpm);
              if (bpm !== score.tempo) onUpdateTempo(bpm);
            }}
          />
          BPM
        </label>
      </div>
      <Timeline score={score} playback={playback} onSeek={onSeek} />
      <div className="flex items-center gap-1 lg:gap-3">
        <button
          id="piano-toggle"
          type="button"
          className="studio-action"
          aria-pressed={pianoVisible}
          title={pianoVisible ? 'Ocultar piano' : 'Mostrar piano'}
          aria-label="Piano virtual"
          aria-expanded={pianoVisible}
          onClick={onTogglePiano}
        >
          <svg viewBox="0 0 28 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="1" y="3" width="26" height="18" rx="3" />
            <path d="M7 4v16M14 4v16M21 4v16" />
            <path strokeWidth="3.6" d="M7 4v9M14 4v9M21 4v9" />
          </svg>
        </button>
        <button
          type="button"
          className="studio-action"
          title={volume ? 'Silenciar' : 'Reactivar sonido'}
          aria-label={volume ? 'Silenciar' : 'Reactivar sonido'}
          onClick={onToggleMute}
        >
          {volume ? <Volume2 /> : <VolumeX />}
        </button>
        <input
          type="range"
          className="studio-range w-16 lg:w-24"
          min="0"
          max="1"
          step="0.01"
          value={volume}
          style={{ '--range-progress': volume * 100 + '%' } as CSSProperties}
          onChange={(e) => onSetVolume(e.target.valueAsNumber)}
          aria-label="Volumen general"
          title="Volumen general"
        />
      </div>
    </footer>
  );
}
