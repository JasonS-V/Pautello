import { describe, expect, it, vi } from 'vitest';
import { instruments, resolveStaffInstrument, type InstrumentId } from './instruments';
import { closestRecording, loadSample } from './soundfontLoader';
import { noteVelocity } from './playbackPlan';

function decoder() {
  const buffer = { length: 2048, numberOfChannels: 2 } as AudioBuffer;
  const decodeAudioData = vi.fn().mockResolvedValue(buffer);
  return { ctx: { decodeAudioData } as unknown as BaseAudioContext, buffer, decodeAudioData };
}

describe('Banco de instrumentos local', () => {
  it('incluye grabaciones para cada timbre del mezclador y ambos nombres antiguos', () => {
    for (const id of Object.keys(instruments) as InstrumentId[]) {
      const sample = closestRecording(id, instruments[id].demo, 0.8);
      expect(sample?.url).toMatch(/\.ogg$/);
      expect(Math.abs(sample!.key - instruments[id].demo)).toBeLessThanOrEqual(3);
    }
    expect(closestRecording('flute', 70, 0.8)).toEqual(closestRecording('melody', 70, 0.8));
    expect(closestRecording('strings', 50, 0.8)).toEqual(closestRecording('cello', 50, 0.8));
    expect(closestRecording('harmony', 60, 0.8)).toEqual(closestRecording('viola', 60, 0.8));
    expect(closestRecording('harmony', 72, 0.8)?.url).toContain('/strings/');
  });

  it('cambia la grabación del piano según el matiz y el acento', () => {
    const item = { id: 'n1', type: 'note', duration: 'q', dynamic: 'mf' } as const;
    const url = (velocity: number) => closestRecording('piano', 60, velocity)?.url;
    expect(url(noteVelocity({ ...item, dynamic: 'p' }))).toContain('/piano-soft/');
    expect(url(noteVelocity(item))).toContain('/piano/');
    expect(url(noteVelocity({ ...item, articulation: 'accent' }))).toContain('/piano-loud/');
  });

  it('carga solo audio local sin red, comparte la decodificación y afina las teclas cercanas', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new ArrayBuffer(2)));
    const { ctx, buffer, decodeAudioData } = decoder();
    const [c, sharp] = await Promise.all([
      loadSample(ctx, 'piano', 60, 0.8),
      loadSample(ctx, 'piano', 61, 0.8),
    ]);
    expect(c).toEqual({ buffer, playbackRate: 1 });
    expect(sharp?.playbackRate).toBeCloseTo(2 ** (1 / 12));
    expect((await loadSample(ctx, 'piano', 60, 0.8))?.buffer).toBe(buffer);
    expect(fetch).toHaveBeenCalledTimes(1);
    const asset = new URL(String(fetch.mock.calls[0][0]), document.baseURI);
    expect(asset.origin).toBe(location.origin);
    expect(asset.pathname).toMatch(/\/piano\/60\.ogg$/);
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
  });

  it('permite reintentar si falta una muestra o falla la decodificación', async () => {
    const { ctx, decodeAudioData, buffer } = decoder();
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async () => new Response(new ArrayBuffer(2)));
    decodeAudioData.mockRejectedValueOnce(new Error('audio dañado'));
    expect(await loadSample(ctx, 'harp', 67, 0.8)).toBeNull();
    expect(await loadSample(ctx, 'harp', 67, 0.8)).toBeNull();
    expect((await loadSample(ctx, 'harp', 67, 0.8))?.buffer).toBe(buffer);
  });

  it.each([
    ['Clarinete en Si♭', 'clarinet'],
    ['Violín I', 'violin'],
    ['Violonchelo', 'cello'],
    ['Saxofón tenor', 'sax'],
    ['Trombón', 'trombone'],
    ['Trompeta', 'trumpet'],
    ['Fagot', 'bassoon'],
    ['Tuba', 'tuba'],
    ['Marimba', 'marimba'],
    ['Arpa', 'harp'],
  ])('asigna %s a su propia grabación', (name, id) => {
    expect(resolveStaffInstrument({ id: 's', name, clef: 'treble', measures: [] })).toBe(id);
  });
});
