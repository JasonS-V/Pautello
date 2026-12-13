import { type Score, isPianoGrandStaff } from '../types/music';
import { resolveStaffInstrument, type InstrumentType } from './instruments';
import { loadSample } from './soundfontLoader';
import { createMasterGain, scheduleNote, type Voice } from './voices';

export { resolveStaffInstrument, type InstrumentType } from './instruments';

export interface StaffChannelState {
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  instrument?: InstrumentType;
}

interface StaffAudioNodes {
  gainNode: GainNode;
  pannerNode: StereoPannerNode | null;
}

export function createStaffNodes(ctx: BaseAudioContext, master: GainNode): StaffAudioNodes {
  const gainNode = ctx.createGain();
  const pannerNode = ctx.createStereoPanner?.() ?? null;
  gainNode.connect(pannerNode ?? master);
  pannerNode?.connect(master);
  return { gainNode, pannerNode };
}

export function updateStaffNodes(nodes: StaffAudioNodes, ch: StaffChannelState, anySolo: boolean) {
  const muted = ch.mute || (anySolo && !ch.solo);
  nodes.gainNode.gain.value = muted ? 0 : Math.max(0, Math.min(1, ch.volume));
  if (nodes.pannerNode) nodes.pannerNode.pan.value = Math.max(-1, Math.min(1, ch.pan));
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  public instrument: InstrumentType = 'piano';
  public volume = 0.7;
  private activeVoices = new Set<Voice>();
  private generation = 0;
  private staffChannels = new Map<number, StaffChannelState>();
  private staffNodes = new Map<number, StaffAudioNodes>();

  private init() {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = createMasterGain(this.ctx, this.volume);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  private refreshChannels() {
    const anySolo = Array.from(this.staffChannels.values()).some((ch) => ch.solo);
    for (const [index, nodes] of this.staffNodes) {
      updateStaffNodes(nodes, this.getStaffChannel(index), anySolo);
    }
  }

  public setStaffChannel(staffIndex: number, settings: Partial<StaffChannelState>) {
    this.staffChannels.set(staffIndex, { ...this.getStaffChannel(staffIndex), ...settings });
    this.refreshChannels();
  }

  public getStaffChannel(staffIndex: number): StaffChannelState {
    return this.staffChannels.get(staffIndex) ?? { volume: 1, pan: 0, mute: false, solo: false };
  }

  public getStaffChannels(): Record<number, StaffChannelState> {
    return Object.fromEntries(Array.from(this.staffChannels, ([idx, ch]) => [idx, { ...ch }]));
  }

  public resetStaffChannels() {
    this.staffChannels.clear();
    this.refreshChannels();
  }

  public setInstrument(inst: InstrumentType) {
    this.instrument = inst;
  }

  public setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain) this.masterGain.gain.value = this.volume;
  }

  public getCurrentTime(): number {
    this.init();
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  private staffInstrument(score: Score, staffIndex: number) {
    const staff = score.staves[staffIndex] ?? score.staves[0];
    return (
      this.staffChannels.get(staffIndex)?.instrument ??
      (staff
        ? resolveStaffInstrument(staff, isPianoGrandStaff(score), this.instrument)
        : this.instrument)
    );
  }

  public prepareNote(score: Score, staffIndex: number, midi: number, velocity: number) {
    this.init();
    if (this.ctx)
      void loadSample(this.ctx, this.staffInstrument(score, staffIndex), midi, velocity);
  }

  public playStaffMidi(
    score: Score,
    staffIndex: number,
    midi: number,
    seconds: number,
    velocity = 0.8,
    startTime?: number
  ) {
    this.playMidi(
      midi,
      seconds,
      velocity,
      startTime,
      this.staffInstrument(score, staffIndex),
      staffIndex
    );
  }

  public playMidi(
    midi: number,
    durationSeconds = 0.5,
    velocity = 0.8,
    startTime?: number,
    instrument: InstrumentType = this.instrument,
    staffIndex?: number
  ) {
    this.init();
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || velocity <= 0) return;
    let target = this.masterGain;
    if (staffIndex !== undefined) {
      let nodes = this.staffNodes.get(staffIndex);
      if (!nodes) {
        nodes = createStaffNodes(ctx, this.masterGain);
        this.staffNodes.set(staffIndex, nodes);
        this.refreshChannels();
      }
      target = nodes.gainNode;
      if (target.gain.value === 0) return;
      instrument = this.getStaffChannel(staffIndex).instrument ?? instrument;
    }

    // La primera pulsación también espera la grabación. Una pausa invalida las cargas pendientes.
    const generation = this.generation;
    void loadSample(ctx, instrument, midi, velocity).then((sample) => {
      if (generation !== this.generation) return;
      const start = Math.max(ctx.currentTime, startTime ?? 0);
      if (startTime !== undefined && start >= startTime + durationSeconds) return;
      const voice = scheduleNote(
        ctx,
        target,
        sample,
        instrument,
        midi,
        start,
        durationSeconds,
        velocity
      );
      this.activeVoices.add(voice);
      voice.source.onended = () => this.activeVoices.delete(voice);
    });
  }

  public playMetronomeTick(isDownbeat: boolean, startTime?: number) {
    this.init();
    if (!this.ctx || !this.masterGain) return;
    const now = Math.max(this.ctx.currentTime, startTime ?? 0);
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isDownbeat ? 1200 : 800, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.5, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
    const voice = { source: osc, stop: () => osc.stop() };
    this.activeVoices.add(voice);
    osc.onended = () => this.activeVoices.delete(voice);
  }

  public stopAll() {
    this.generation++;
    this.activeVoices.forEach((voice) => voice.stop());
    this.activeVoices.clear();
  }
}

export const audioEngine = new AudioEngine();
