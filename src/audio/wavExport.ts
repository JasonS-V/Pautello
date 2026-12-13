import { Score, isPianoGrandStaff } from '../types/music';
import { createStaffNodes, updateStaffNodes, type StaffChannelState } from './synth';
import { resolveStaffInstrument, type InstrumentType } from './instruments';
import { loadSample } from './soundfontLoader';
import { createMasterGain, scheduleNote } from './voices';
import {
  buildPlaybackPlan,
  collectPerformedNotes,
  articulationFactor,
  noteVelocity,
} from './playbackPlan';

/**
 * Encodes audio channel data (Float32Array) to a 16-bit PCM RIFF WAVE Uint8Array
 */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = channels.length;
  const numSamples = channels[0]?.length || 0;
  const bytesPerSample = 2; // 16-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF chunk descriptor
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');

  // fmt sub-chunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample

  // data sub-chunk
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  // Write 16-bit PCM samples interleaved
  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    for (let channel = 0; channel < numChannels; channel++) {
      let sample = channels[channel][i];
      // Clamp between -1.0 and 1.0
      sample = Math.max(-1, Math.min(1, sample));
      // Convert to 16-bit signed integer
      const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(offset, intSample, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Calculates total duration in seconds for a score given its tempo and meter
 */
export function calculateScoreDuration(score: Score): number {
  return buildPlaybackPlan(score).durationSeconds;
}

/**
 * Renders an entire Score into a downloadable WAV Blob using OfflineAudioContext
 */
export async function renderScoreToWav(
  score: Score,
  instrument: InstrumentType = 'piano',
  volume: number = 0.8,
  signal?: AbortSignal,
  channels: Record<number, StaffChannelState> = {}
): Promise<Blob> {
  if (signal?.aborted) throw new DOMException('Exportación cancelada', 'AbortError');
  const sampleRate = 44100;
  const plan = buildPlaybackPlan(score);
  if (plan.diagnostics.length) throw new Error(plan.diagnostics.join('; '));
  const notes = collectPerformedNotes(score, plan);
  const soundEnd = notes.reduce((latest, note) => {
    const factor = articulationFactor(note.item);
    return Math.max(
      latest,
      note.startSeconds + (note.endSeconds - note.startSeconds) * factor + 0.5
    );
  }, 0);
  const totalDuration = Math.max(1.0, plan.durationSeconds + 0.2, soundEnd + 0.05);
  const totalSamples = Math.ceil(totalDuration * sampleRate);
  // Offline float channels and the encoded stereo PCM buffer coexist during export.
  if (totalSamples * (2 * 4 + 2 * 2) > 256 * 1024 * 1024) {
    throw new Error('El WAV excede el presupuesto de memoria de 256 MiB');
  }

  // Check if OfflineAudioContext is available in current environment
  const OfflineCtxClass =
    typeof window !== 'undefined'
      ? window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : null;

  if (!OfflineCtxClass) {
    throw new Error('La exportación WAV requiere OfflineAudioContext');
  }

  if (signal?.aborted) throw new DOMException('Exportación cancelada', 'AbortError');
  const offlineCtx = new OfflineCtxClass(2, totalSamples, sampleRate);

  const masterGain = createMasterGain(offlineCtx, volume);
  const isGrand = isPianoGrandStaff(score);
  const anySolo = Object.values(channels).some((channel) => channel.solo);
  const tracks = score.staves.map((staff, index) => {
    const ch = channels[index] ?? { volume: 1, pan: 0, mute: false, solo: false };
    const nodes = createStaffNodes(offlineCtx, masterGain);
    updateStaffNodes(nodes, ch, anySolo);
    return {
      output: nodes.gainNode,
      instrument: ch.instrument ?? resolveStaffInstrument(staff, isGrand, instrument),
    };
  });

  for (const note of notes) {
    if (signal?.aborted) throw new DOMException('Exportación cancelada', 'AbortError');
    const track = tracks[note.staffIndex];
    if (track.output.gain.value === 0) continue;
    const velocity = noteVelocity(note.item);
    const sample = await loadSample(offlineCtx, track.instrument, note.pitch, velocity);
    if (signal?.aborted) throw new DOMException('Exportación cancelada', 'AbortError');
    scheduleNote(
      offlineCtx,
      track.output,
      sample,
      track.instrument,
      note.pitch,
      note.startSeconds + 0.05,
      (note.endSeconds - note.startSeconds) * articulationFactor(note.item),
      velocity
    );
  }

  // Render the audio graph to an AudioBuffer
  const renderedBuffer = await offlineCtx.startRendering();
  if (signal?.aborted) throw new DOMException('Exportación cancelada', 'AbortError');

  // Extract left and right channels
  const left = renderedBuffer.getChannelData(0);
  const right = renderedBuffer.numberOfChannels > 1 ? renderedBuffer.getChannelData(1) : left;

  const wavData = encodeWav([left, right], sampleRate);
  return new Blob([wavData.buffer as ArrayBuffer], { type: 'audio/wav' });
}

/**
 * Triggers a direct browser file download for a Blob
 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
