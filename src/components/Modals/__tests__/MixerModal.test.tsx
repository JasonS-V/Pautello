import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { audioEngine } from '../../../audio/synth';
import { TEMPLATES } from '../../../constants/templates';
import { MixerModal } from '../MixerModal';

afterEach(() => audioEngine.resetStaffChannels());

it('permite probar un instrumento por pista, usarlo al tocar y volver a la selección automática', () => {
  const play = vi.spyOn(audioEngine, 'playMidi').mockImplementation(() => {});
  const score = TEMPLATES[0].score;
  render(
    <MixerModal
      isOpen
      score={score}
      onClose={vi.fn()}
      instrument="piano"
      onSetInstrument={vi.fn()}
      volume={0.7}
      onSetVolume={vi.fn()}
      tempo={score.tempo}
      onSetTempo={vi.fn()}
      metronomeEnabled={false}
      onToggleMetronome={vi.fn()}
    />
  );
  const select = screen.getByRole('combobox', { name: 'Instrumento de Melodía' });
  expect(select).toHaveDisplayValue('Auto · Flauta travesera');
  fireEvent.change(select, { target: { value: 'violin' } });
  expect(play.mock.lastCall?.[4]).toBe('violin');
  expect(screen.getByRole('button', { name: 'Probar violín solista' })).toBeVisible();
  audioEngine.playStaffMidi(score, 0, 72, 1);
  expect(play).toHaveBeenLastCalledWith(72, 1, 0.8, undefined, 'violin', 0);
  fireEvent.change(select, { target: { value: '' } });
  audioEngine.playStaffMidi(score, 0, 72, 1);
  expect(play).toHaveBeenLastCalledWith(72, 1, 0.8, undefined, 'melody', 0);
});
