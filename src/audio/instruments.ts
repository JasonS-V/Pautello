import type { Staff } from '../types/music';

// El programa MIDI es de base cero. La nota de prueba queda en la tesitura habitual.
export const instruments = {
  piano: { name: 'Piano de cola', program: 0, demo: 60 },
  melody: { name: 'Flauta travesera', program: 73, demo: 72 },
  bass: { name: 'Contrabajo pizzicato', program: 32, demo: 36 },
  harmony: { name: 'Cuerdas orquestales', program: 48, demo: 60 },
  violin: { name: 'Violín solista', program: 40, demo: 69 },
  viola: { name: 'Violas', program: 41, demo: 60 },
  cello: { name: 'Violonchelos', program: 42, demo: 48 },
  harp: { name: 'Arpa', program: 46, demo: 60 },
  clarinet: { name: 'Clarinete', program: 71, demo: 62 },
  bassoon: { name: 'Fagot', program: 70, demo: 48 },
  sax: { name: 'Saxofón tenor', program: 66, demo: 58 },
  trumpet: { name: 'Trompeta', program: 56, demo: 60 },
  trombone: { name: 'Trombón', program: 57, demo: 48 },
  tuba: { name: 'Tuba', program: 58, demo: 36 },
  marimba: { name: 'Marimba', program: 12, demo: 60 },
};

export type InstrumentId = keyof typeof instruments;
export type InstrumentType = InstrumentId | 'flute' | 'strings';

export function instrumentId(instrument: InstrumentType): InstrumentId {
  if (instrument === 'flute') return 'melody';
  if (instrument === 'strings') return 'harmony';
  return instrument;
}

// Detectar primero los nombres concretos, por ejemplo, «saxofón bajo» o «fagot».
const staffNames: [InstrumentId, RegExp][] = [
  ['piano', /piano|pno|teclado|keyboard|mano (derecha|izquierda)/],
  ['marimba', /marimba/],
  ['harp', /\barpa|\bharp/],
  ['clarinet', /clarinet/],
  ['bassoon', /fagot|bassoon/],
  ['sax', /sax/],
  ['trumpet', /trompeta|trumpet/],
  ['trombone', /trombon/],
  ['tuba', /tuba/],
  ['melody', /flauta|flute/],
  ['cello', /cello|violonch?elo|chelo/],
  ['viola', /viola/],
  ['violin', /violin/],
  ['bass', /bajo|bass/],
  ['harmony', /armonia|harmony|cuerda|strings|acomp|synth|pad/],
  ['melody', /melodia|melody|voz|voice|vocal|canto/],
];

export function resolveStaffInstrument(
  staff: Staff,
  isGrandStaff = false,
  defaultInstrument: InstrumentType = 'melody'
): InstrumentType {
  if (isGrandStaff) return 'piano';
  const name = `${staff.name} ${staff.shortName ?? ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  const match = staffNames.find(([, pattern]) => pattern.test(name));
  if (match) return match[0];
  if (staff.clef === 'bass') return 'bass';
  if (staff.clef === 'alto') return 'harmony';
  return defaultInstrument;
}
