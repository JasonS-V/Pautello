import type { NamingConvention } from '../../types/music';
import {
  Edit2,
  Github,
  GraduationCap,
  Heart,
  HelpCircle,
  Layers,
  Plus,
  Settings,
  Sliders,
  Type,
  X,
} from '../ui/icons';

interface SidebarProps {
  writing: boolean;
  onChangeTool: (write: boolean) => void;
  onLyrics: () => void;
  onSlur: () => void;
  hasNote: boolean;
  slurActive: boolean;
  onProperties: () => void;
  onAddMeasure: () => void;
  onMixer: () => void;
  onSettings: () => void;
}

export function Sidebar({
  writing,
  onChangeTool,
  onLyrics,
  onSlur,
  hasNote,
  slurActive,
  onProperties,
  onAddMeasure,
  onMixer,
  onSettings,
}: SidebarProps) {
  return (
    <nav
      id="sidebar-container"
      className="studio-rail no-scrollbar no-print"
      aria-label="Herramientas de edición"
    >
      <button
        type="button"
        className="studio-action"
        title="Seleccionar"
        aria-label="Seleccionar"
        aria-pressed={!writing}
        onClick={() => onChangeTool(false)}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        >
          <path d="M5 2v17l4.6-4.1 3.6 7 3-1.5-3.6-7.1 6.4-.7z" />
        </svg>
      </button>
      <button
        type="button"
        className="studio-action"
        title="Insertar notas"
        aria-label="Insertar notas"
        aria-pressed={writing}
        onClick={() => onChangeTool(true)}
      >
        <Edit2 />
      </button>
      <button
        type="button"
        className="studio-action"
        title={hasNote ? 'Editar letra' : 'Selecciona una nota para añadir letra'}
        aria-label="Editar letra"
        disabled={!hasNote}
        onClick={onLyrics}
      >
        <Type />
      </button>
      <button
        type="button"
        className="studio-action"
        title={hasNote ? 'Ligadura de expresión' : 'Selecciona una nota para ligar'}
        disabled={!hasNote}
        aria-label="Ligadura de expresión"
        aria-pressed={slurActive}
        onClick={onSlur}
      >
        <svg viewBox="0 0 26 18" fill="currentColor">
          <path d="M0 14Q13 -6 26 14Q13 0 0 14Z" />
        </svg>
      </button>
      <button
        type="button"
        id="properties-toggle"
        className="studio-action"
        title="Propiedades de nota, compás y partitura"
        aria-label="Propiedades"
        onClick={onProperties}
      >
        <Layers />
      </button>
      <button
        type="button"
        className="studio-action"
        title="Añadir compás"
        aria-label="Añadir compás"
        onClick={onAddMeasure}
      >
        <Plus />
      </button>
      <button
        type="button"
        className="studio-action"
        title="Instrumentos y audio"
        aria-label="Instrumentos y audio"
        onClick={onMixer}
      >
        <Sliders />
      </button>
      <button
        type="button"
        className="studio-action mt-auto"
        title="Ajustes"
        aria-label="Ajustes"
        onClick={onSettings}
      >
        <Settings />
      </button>
    </nav>
  );
}

interface PreferencesProps {
  keyboardMode: 'piano' | 'notation';
  onToggleKeyboardMode: () => void;
  isOctaveLockEnabled: boolean;
  onToggleOctaveLock: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  namingConvention: NamingConvention;
  onToggleNamingConvention: () => void;
  showNoteNames: boolean;
  onToggleShowNoteNames: () => void;
  showTablature: boolean;
  onToggleTablature: () => void;
  onOpenDonate: () => void;
  onOpenTutorial: () => void;
  onOpenShortcuts: () => void;
  onClose: () => void;
}

export function Preferences(props: PreferencesProps) {
  const options = [
    {
      name: 'Tema',
      value: props.theme === 'dark' ? 'Oscuro' : 'Claro',
      toggle: props.onToggleTheme,
    },
    {
      name: 'Teclado',
      value: props.keyboardMode === 'piano' ? 'Piano QWERTY' : 'Cifrado A-G',
      toggle: props.onToggleKeyboardMode,
    },
    {
      name: 'Guía de octava',
      value: props.isOctaveLockEnabled ? 'Activa' : 'Libre',
      toggle: props.onToggleOctaveLock,
    },
    {
      name: 'Notación',
      value: props.namingConvention === 'latin' ? 'Do-Re-Mi' : 'C-D-E',
      toggle: props.onToggleNamingConvention,
    },
    {
      name: 'Guía de notas',
      value: props.showNoteNames ? 'Visible' : 'Oculta',
      toggle: props.onToggleShowNoteNames,
    },
    {
      name: 'Tablatura',
      value: props.showTablature ? 'Visible' : 'Oculta',
      toggle: props.onToggleTablature,
    },
  ];
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex items-center justify-between px-2 mb-2">
        <h2 className="text-xl font-semibold">Ajustes</h2>
        <button
          type="button"
          className="studio-action"
          aria-label="Cerrar ajustes"
          onClick={props.onClose}
        >
          <X />
        </button>
      </div>
      {options.map(({ name, value, toggle }) => (
        <button
          type="button"
          key={name}
          className="flex justify-between p-3 rounded-lg hover:bg-slate-500/10"
          onClick={toggle}
        >
          {name}
          <span className="text-studio-selection dark:text-studio-accent">{value}</span>
        </button>
      ))}
      <hr className="border-slate-500/20 my-2" />
      <button type="button" className="pref-link" onClick={props.onOpenShortcuts}>
        <HelpCircle />
        Atajos de teclado
      </button>
      <button type="button" className="pref-link" onClick={props.onOpenTutorial}>
        <GraduationCap />
        Tutorial de bienvenida
      </button>
      <button type="button" className="pref-link" onClick={props.onOpenDonate}>
        <Heart />
        Apoyar el proyecto
      </button>
      <a
        className="pref-link"
        href="https://github.com/JasonS-V/Pautello"
        target="_blank"
        rel="noopener noreferrer"
      >
        <Github />
        GitHub
      </a>
    </div>
  );
}
