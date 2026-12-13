import { instrumentId, type InstrumentType } from './instruments';

// Vite empaqueta las rutas, no los datos de audio. Funcionan también desde app.asar.
const files = import.meta.glob<string>('./samples/*/*.ogg', {
  query: '?url',
  import: 'default',
  eager: true,
});

interface Recording {
  key: number;
  url: string;
}

const banks = new Map<string, Recording[]>();
for (const [path, url] of Object.entries(files)) {
  const [, , bank, file] = path.split('/');
  if (!banks.has(bank)) banks.set(bank, []);
  banks.get(bank)!.push({ key: parseInt(file, 10), url });
}

function sampleBank(instrument: InstrumentType, midi: number, velocity: number) {
  const id = instrumentId(instrument);
  if (id === 'piano') {
    if (velocity < 0.65) return 'piano-soft';
    if (velocity >= 0.9) return 'piano-loud';
  }
  if (id === 'melody') return 'flute';
  if (id === 'harmony') return midi < 52 ? 'cello' : midi < 64 ? 'viola' : 'strings';
  return id;
}

export function closestRecording(instrument: InstrumentType, midi: number, velocity: number) {
  const recordings = banks.get(sampleBank(instrument, midi, velocity));
  if (!recordings) return null;
  return recordings.reduce((best, sample) =>
    Math.abs(sample.key - midi) < Math.abs(best.key - midi) ? sample : best
  );
}

export interface Sample {
  buffer: AudioBuffer;
  playbackRate: number;
}

// Los mismos buffers se pueden conectar tanto al reproductor como al contexto de exportación.
const cache = new Map<string, AudioBuffer>();
const pending = new Map<string, Promise<AudioBuffer | null>>();
const maxBytes = 64 * 1024 * 1024;
let cachedBytes = 0;

function bufferBytes(buffer: AudioBuffer) {
  return buffer.numberOfChannels * buffer.length * Float32Array.BYTES_PER_ELEMENT;
}

async function decode(ctx: BaseAudioContext, url: string) {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
    cache.set(url, buffer);
    cachedBytes += bufferBytes(buffer);
    for (const [key, oldest] of cache) {
      if (cachedBytes <= maxBytes) break;
      cachedBytes -= bufferBytes(oldest);
      cache.delete(key);
    }
    return buffer;
  } catch {
    // Una muestra dañada o no disponible deja paso al sintetizador.
    return null;
  }
}

export async function loadSample(
  ctx: BaseAudioContext,
  instrument: InstrumentType,
  midi: number,
  velocity: number
): Promise<Sample | null> {
  const recording = closestRecording(instrument, midi, velocity);
  if (!recording) return null;
  const { url, key } = recording;
  let buffer = cache.get(url);
  if (buffer) {
    cache.delete(url);
    cache.set(url, buffer);
  } else {
    let request = pending.get(url);
    if (!request) {
      request = decode(ctx, url).finally(() => pending.delete(url));
      pending.set(url, request);
    }
    const decoded = await request;
    if (!decoded) return null;
    buffer = decoded;
  }
  return { buffer, playbackRate: 2 ** ((midi - key) / 12) };
}
