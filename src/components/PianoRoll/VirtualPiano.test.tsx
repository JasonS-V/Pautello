import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VirtualPiano } from './VirtualPiano';

function renderPiano() {
  const props = {
    onNoteClick: vi.fn(),
    onShiftOctave: vi.fn(),
    onZoom: vi.fn(),
    onToggleCollapse: vi.fn(),
    namingConvention: 'latin' as const,
    zoom: 100,
    pianoBaseOctave: 4,
  };
  render(<VirtualPiano {...props} />);
  return props;
}

describe('Piano del editor', () => {
  it('muestra tres octavas con etiquetas discretas y resalta la tecla tocada', () => {
    const { onNoteClick } = renderPiano();
    const keys = screen.getByRole('group', { name: 'Teclado de piano interactivo' });
    expect(keys.querySelectorAll('.piano-white')).toHaveLength(21);
    expect(keys.querySelectorAll('.piano-black')).toHaveLength(15);
    expect(keys.textContent).toBe('C3C4C5');
    const mi = screen.getByRole('button', { name: /^Tecla Mi4/ });
    fireEvent.click(mi);
    expect(mi).toHaveTextContent('Mi4');
    expect(mi).toHaveAttribute('aria-pressed', 'true');
    expect(onNoteClick).toHaveBeenCalledWith({ step: 'E', octave: 4, accidental: null });
  });

  it('permite recorrer semitonos y controlar el zoom y la octava', () => {
    const { onNoteClick, onZoom, onShiftOctave, onToggleCollapse } = renderPiano();
    const do4 = screen.getByRole('button', { name: /^Tecla Do4/ });
    fireEvent.keyDown(do4, { key: 'ArrowRight' });
    const sharp = screen.getByRole('button', { name: /^Tecla Do♯4/ });
    expect(sharp).toHaveFocus();
    fireEvent.keyDown(sharp, { key: 'Enter' });
    expect(onNoteClick).toHaveBeenCalledWith({ step: 'C', octave: 4, accidental: '#' });
    fireEvent.click(screen.getByTitle('Subir octava (X)'));
    expect(onShiftOctave).toHaveBeenCalledWith(1);
    fireEvent.change(screen.getByLabelText('Zoom de la partitura'), { target: { value: '120' } });
    expect(onZoom).toHaveBeenCalledWith(120);
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar piano' }));
    expect(onToggleCollapse).toHaveBeenCalledOnce();
  });
});
