import { midiToFrequency } from '../constants/pitches';
import { instrumentId, type InstrumentType } from './instruments';
import type { Sample } from './soundfontLoader';

// Un limitador suave deja espacio para los acordes y para varias pistas a la vez.
export function createMasterGain(ctx: BaseAudioContext, volume: number) {
  const master = ctx.createGain();
  master.gain.value = Math.max(0, Math.min(1, volume));
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.knee.value = 6;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.16;
  master.connect(limiter);
  limiter.connect(ctx.destination);
  return master;
}

export interface Voice {
  source: AudioScheduledSourceNode;
  stop: () => void;
}

export function scheduleNote(
  ctx: BaseAudioContext,
  destination: AudioNode,
  sample: Sample | null,
  instrument: InstrumentType,
  midi: number,
  start: number,
  seconds: number,
  velocity: number
): Voice {
  const id = instrumentId(instrument);
  const plucked = id === 'piano' || id === 'harp' || id === 'bass' || id === 'marimba';
  const bowed = id === 'harmony' || id === 'cello' || id === 'violin' || id === 'viola';
  const duration = Math.max(0.035, seconds);
  const level = Math.max(0.01, Math.min(1, velocity));
  const release = id === 'piano' ? 0.45 : id === 'harp' ? 0.5 : bowed ? 0.32 : 0.16;
  const end = start + duration;
  const gain = ctx.createGain();
  gain.connect(destination);

  let source: AudioScheduledSourceNode;
  if (sample) {
    const recording = ctx.createBufferSource();
    recording.buffer = sample.buffer;
    recording.playbackRate.value = sample.playbackRate;
    if (!plucked) {
      // El final se funde con la parte sostenida de la grabación sin repetir el ataque.
      recording.loop = true;
      recording.loopStart = 0.85;
      recording.loopEnd = 2.8;
    }
    source = recording;
  } else {
    // Respaldo para formatos no admitidos o un recurso dañado.
    const osc = ctx.createOscillator();
    osc.frequency.value = midiToFrequency(midi);
    osc.type = bowed ? 'sawtooth' : plucked ? 'triangle' : 'sine';
    source = osc;
  }

  // Una interpretación suave tiene menos armónicos agudos.
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = Math.min(ctx.sampleRate / 2, 2300 + 17500 * level ** 2);
  tone.Q.value = -3;
  source.connect(tone);
  tone.connect(gain);
  const attack = sample ? 0.002 : plucked ? 0.006 : 0.024;
  const peak = sample ? level : level * 0.22;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  if (!sample && plucked) {
    gain.gain.exponentialRampToValueAtTime(peak * 0.03, end);
  } else {
    gain.gain.setValueAtTime(peak, end);
  }
  gain.gain.setTargetAtTime(0, end, release / 6);
  source.start(start);
  source.stop(end + release);

  return {
    source,
    stop() {
      const now = ctx.currentTime;
      if (now <= start) {
        source.stop(now);
        return;
      }
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, 0.005);
      source.stop(now + 0.03);
    },
  };
}
