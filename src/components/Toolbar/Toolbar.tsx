import { NoteGlyph } from '../ui/NoteGlyph';
import { ChevronDown } from '../ui/icons';
import { DURATION_SPANISH_NAMES } from '../../constants/pitches';
import { NoteDuration, Accidental } from '../../types/music';
import { ACCIDENTAL_GLYPHS } from '../../engraver/glyphPaths';

interface ToolbarProps {
  activeVoice: 1 | 2;
  onSelectVoice: (voice: 1 | 2) => void;
  activeDuration: NoteDuration;
  onSelectDuration: (duration: NoteDuration) => void;
  isRestMode: boolean;
  onToggleRestMode: () => void;
  activeAccidental: Accidental;
  onSelectAccidental: (acc: Accidental) => void;
  isDotted: boolean;
  onToggleDot: () => void;
  isTuplet?: boolean;
  onToggleTuplet?: () => void;
  isTied?: boolean;
  onToggleTie?: () => void;
}

const durations: NoteDuration[] = ['w', 'h', 'q', '8', '16', '32'];
const accidentals = [
  ['#', 'Sostenido (+ / #)'],
  ['b', 'Bemol (- / _)'],
  ['n', 'Becuadro (N)'],
] as const;

export function Toolbar({
  activeDuration,
  onSelectDuration,
  isRestMode,
  onToggleRestMode,
  activeAccidental,
  onSelectAccidental,
  isDotted,
  onToggleDot,
  isTuplet,
  onToggleTuplet,
  isTied,
  onToggleTie,
  activeVoice,
  onSelectVoice,
}: ToolbarProps) {
  return (
    <div
      id="toolbar-container"
      role="group"
      aria-label="Barra de escritura"
      className="note-palette no-print no-scrollbar"
    >
      <div role="group" aria-label="Figuras rítmicas">
        {durations.map((duration, index) => {
          const label = DURATION_SPANISH_NAMES[duration] + ' (Tecla ' + (index + 1) + ')';
          return (
            <button
              key={duration}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={activeDuration === duration}
              onClick={() => onSelectDuration(duration)}
            >
              <NoteGlyph duration={duration} className="w-6 h-8" />
            </button>
          );
        })}
        <button
          type="button"
          title="Modo Silencio (Tecla R)"
          aria-label="Modo Silencio (Tecla R)"
          aria-pressed={isRestMode}
          onClick={onToggleRestMode}
        >
          <NoteGlyph duration="q" rest className="w-6 h-7" />
        </button>
        <button
          type="button"
          title="Puntillo (Tecla .)"
          aria-label="Puntillo (Tecla .)"
          aria-pressed={isDotted}
          onClick={onToggleDot}
        >
          <span className="w-1.5 h-1.5 bg-current rounded-full" />
        </button>
      </div>
      <div role="group" aria-label="Alteraciones">
        {accidentals.map(([key, label]) => (
          <button
            key={key}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={activeAccidental === key}
            onClick={() => onSelectAccidental(activeAccidental === key ? null : key)}
          >
            <svg viewBox={ACCIDENTAL_GLYPHS[key].viewBox} className="w-4 h-6" aria-hidden="true">
              <path d={ACCIDENTAL_GLYPHS[key].d} fill="currentColor" />
            </svg>
          </button>
        ))}
        <button
          type="button"
          title="Ligadura de prolongación (Tecla L)"
          aria-label="Ligadura de prolongación (Tecla L)"
          aria-pressed={isTied}
          onClick={onToggleTie}
        >
          <svg className="w-7" viewBox="0 0 32 18" aria-hidden="true">
            <path fill="currentColor" d="M1 14Q16 -5 31 14Q16 1 1 14Z" />
          </svg>
        </button>
        <button
          type="button"
          title="Tresillo (Tecla T)"
          aria-label="Tresillo (Tecla T)"
          aria-pressed={isTuplet}
          onClick={onToggleTuplet}
        >
          <svg className="w-7" viewBox="0 0 32 24" aria-hidden="true">
            <path d="M1 15V8H10M22 8H31V15" stroke="currentColor" strokeWidth="1.6" fill="none" />
            <text
              x="16"
              y="16"
              fontSize="16"
              fontWeight="600"
              textAnchor="middle"
              fill="currentColor"
            >
              3
            </text>
          </svg>
        </button>
      </div>
      <div className="relative">
        <select
          aria-label="Voz activa"
          className="appearance-none bg-transparent cursor-pointer text-sm font-medium pl-2 pr-7 h-10"
          value={activeVoice}
          onChange={(e) => onSelectVoice(e.target.value === '1' ? 1 : 2)}
        >
          <option value="1">Voz 1</option>
          <option value="2">Voz 2</option>
        </select>
        <ChevronDown className="w-4 h-4 absolute right-1 pointer-events-none" />
      </div>
    </div>
  );
}
