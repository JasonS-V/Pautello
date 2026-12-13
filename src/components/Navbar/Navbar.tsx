import type { Score } from '../../types/music';
import { Dropdown, type DropdownItem } from '../ui/Dropdown';
import {
  Check,
  Edit2,
  FolderOpen,
  Headphones,
  Loader2,
  Mic,
  Redo,
  Undo,
  Upload,
  Wrench,
} from '../ui/icons';

interface NavbarProps {
  score: Score;
  saveState: 'saving' | 'saved';
  onUpdateTitle: (title: string) => void;
  isPlaying: boolean;
  isPracticeMode: boolean;
  onWrite: () => void;
  onListen: () => void;
  onTogglePractice: () => void;
  onExport: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  fileItems: DropdownItem[];
  toolsItems: DropdownItem[];
}

export function Navbar({
  score,
  saveState,
  onUpdateTitle,
  isPlaying,
  isPracticeMode,
  onWrite,
  onListen,
  onTogglePractice,
  onExport,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  fileItems,
  toolsItems,
}: NavbarProps) {
  const modes = [
    { label: 'Escribir', Icon: Edit2, active: !isPlaying && !isPracticeMode, onClick: onWrite },
    { label: 'Escuchar', Icon: Headphones, active: isPlaying, onClick: onListen },
    { label: 'Practicar', Icon: Mic, active: isPracticeMode, onClick: onTogglePractice },
  ];
  return (
    <header className="studio-header no-print" id="navbar-menus">
      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        <div className="flex items-center gap-2 sm:pr-4 sm:mr-1 sm:border-r border-white/20">
          <img src="./icon.svg" alt="" className="w-6 h-8" />
          <span className="hidden sm:inline text-xl xl:text-2xl font-bold tracking-tight text-white">
            Pautello
          </span>
        </div>
        <Dropdown
          label="Archivo"
          labelClassName="sr-only"
          align="left"
          items={fileItems}
          icon={<FolderOpen className="w-5 h-5" />}
          sectionLabel="Archivo"
          triggerClassName="studio-action flex gap-1 px-1"
        />
        <input
          value={score.title}
          onChange={(e) => onUpdateTitle(e.target.value)}
          aria-label="Título de la obra"
          title="Renombrar la partitura"
          placeholder="Sin título"
          className="w-full max-w-52 min-w-0 truncate bg-transparent px-1 py-1 text-sm font-medium rounded hover:bg-white/10 focus:bg-white/10"
          style={{ width: Math.max(6, score.title.length + 1) + 'ch' }}
        />
        <span
          className="hidden lg:block text-studio-accent"
          title={saveState === 'saved' ? 'Guardado' : 'Guardando…'}
        >
          {saveState === 'saved' ? (
            <Check className="w-4 h-4" />
          ) : (
            <Loader2 className="w-4 h-4 animate-spin" />
          )}
        </span>
      </div>
      <div className="studio-modes" role="group" aria-label="Modo de trabajo">
        {modes.map(({ label, Icon, active, onClick }) => (
          <button key={label} type="button" onClick={onClick} aria-pressed={active} title={label}>
            <Icon className="w-[18px] h-[18px]" />
            {label}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-end gap-1 sm:gap-2">
        <button
          type="button"
          className="studio-action"
          title="Deshacer (Ctrl+Z)"
          aria-label="Deshacer"
          onClick={onUndo}
          disabled={!canUndo}
        >
          <Undo />
        </button>
        <button
          type="button"
          className="studio-action"
          title="Rehacer (Ctrl+Y)"
          aria-label="Rehacer"
          onClick={onRedo}
          disabled={!canRedo}
        >
          <Redo />
        </button>
        <Dropdown
          label="Herramientas"
          labelClassName="sr-only"
          items={toolsItems}
          icon={<Wrench className="w-[18px] h-[18px]" />}
          sectionLabel="Herramientas"
          triggerClassName="studio-action flex gap-1 px-1"
        />
        <button
          type="button"
          onClick={onExport}
          className="studio-export"
          aria-label="Exportar"
          title="Exportar"
        >
          <Upload className="h-[18px] w-[18px]" />
          <span className="hidden sm:inline">Exportar</span>
        </button>
      </div>
    </header>
  );
}
