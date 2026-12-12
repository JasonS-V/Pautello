/**
 * Direct Vector PDF Music Extractor (Layer 1.5).
 *
 * Extracts exact musical notation (staves, systems, barlines, clefs, key signatures,
 * time signatures, noteheads, chords, stems, beams, flags, dots, accidentals, rests,
 * ties, tuplets, navigation marks, rehearsal marks, and BPM/metronome markings)
 * directly from PDF vector operator lists (`constructPath` + `showText`) when the PDF
 * was digitally engraved (Finale, Sibelius, MuseScore, Dorico, LilyPond, etc.).
 *
 * Falls back cleanly (`returns null`) for scanned/raster PDFs or unsupported custom
 * vector encodings so the neural CRNN-CTC OMR pipeline handles them without disruption.
 */

import type {
  OmrClefIR,
  OmrDecodedLine,
  OmrDurationIR,
  OmrElementIR,
  OmrPitchIR,
  OmrScoreIR,
  OmrSourceSpan,
  OmrStaffMeta,
} from './omrDecode';
import { DIV_WHOLE, assembleIR } from './omrDecode';
import { parseTempoFromText, type OmrIndication } from './omrIndications';
import type { BeatUnit, PageTextLine } from './omrPageText';
import { deriveQuarterBpm } from './omrPageText';
import type { OmrMetadataHints } from './omrToScore';
import type { Box } from './omrGeometry';
import type { Step } from '../types/music';

export interface PdfOperatorListLike {
  fnArray: number[];
  argsArray: unknown[];
}

export interface PdfPageLike {
  getViewport(params: { scale: number }): {
    width: number;
    height: number;
    transform: number[];
  };
  getOperatorList(): Promise<PdfOperatorListLike>;
}

export interface PdfOpsTable {
  save: number;
  restore: number;
  transform: number;
  setLineWidth: number;
  beginText: number;
  endText: number;
  setFont: number;
  setCharSpacing: number;
  setWordSpacing: number;
  setHScale: number;
  setLeading: number;
  setTextMatrix: number;
  moveText: number;
  setLeadingMoveText: number;
  nextLine: number;
  showText: number;
  showSpacedText: number;
  constructPath: number;
  stroke: number;
  fill: number;
  eoFill: number;
  fillStroke: number;
  eoFillStroke: number;
}

interface RawGlyph {
  font: string;
  unicode: string;
  cc: number | undefined;
  w1000: number;
  x: number;
  y: number;
  width: number;
  size: number;
}

interface RawSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  paintOp: number;
  lw: number;
}

interface RawPoly {
  paintOp: number;
  pts: Array<[number, number]>;
  hasCurve: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface VectorStaff {
  index: number;
  system: number;
  voice: number;
  lineYs: number[]; // bottom (line 1) to top (line 5) in PDF coords (y increases upward)
  bottomY: number;
  topY: number;
  spacing: number;
  leftX: number;
  rightX: number;
}

interface VectorBarline {
  x: number;
  rightX: number;
  thickness: number;
  type: 'regular' | 'double' | 'final' | 'repeat-start' | 'repeat-end' | 'repeat-both';
}

interface VectorStem {
  x: number;
  yBottom: number;
  yTop: number;
  len: number;
}

interface VectorBeam {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
}

interface VectorCurve {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  minY: number;
  maxY: number;
}

type MusicGlyphKind =
  | { kind: 'clef'; sign: 'G' | 'F' | 'C'; line: number }
  | { kind: 'notehead'; head: 'filled' | 'half' | 'whole' }
  | { kind: 'rest'; base: '1' | '2' | '4' | '8' | '16' | '32' }
  | { kind: 'accidental'; acc: '#' | '-' | 'n' | '##' | '--'; alter: number }
  | { kind: 'dot' }
  | { kind: 'flag'; beams: 1 | 2 | 3 }
  | { kind: 'time-digit'; digit: number }
  | { kind: 'time-common' }
  | { kind: 'time-cut' }
  | { kind: 'segno' }
  | { kind: 'coda' }
  | { kind: 'fermata' }
  | { kind: 'metronome-note'; unit: BeatUnit };

export interface VectorPageExtraction {
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  lines: OmrDecodedLine[];
  indications: OmrIndication[];
  textLines: PageTextLine[];
  stavesCount: number;
  systemsCount: number;
  notesCount: number;
  restsCount: number;
  hints: Partial<OmrMetadataHints>;
  metronomeMark?: { beatUnit: BeatUnit; dots: number; perMinute: number; quarterBpm: number };
}

export interface VectorPdfResult {
  ir: OmrScoreIR;
  hints: OmrMetadataHints;
  indications: OmrIndication[];
  textLines: PageTextLine[];
  pagesProcessed: number;
  stavesDetected: number;
  systemsDetected: number;
  notesDetected: number;
}

const STEPS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/** MakeMusic Maestro MacRoman Option+digit tempo numerals and equals sign. */
export const MAESTRO_TEMPO_CHAR_MAP: Readonly<Record<string, string>> = {
  '\u00BB': '=', // » (Option+Shift+\)
  '\u00BA': '0', // º (Option+0)
  '\u00A1': '1', // ¡ (Option+1)
  '\u2122': '2', // ™ (Option+2)
  '\u00A3': '3', // £ (Option+3)
  '\u00A2': '4', // ¢ (Option+4)
  '\u221E': '5', // ∞ (Option+5)
  '\u00A7': '6', // § (Option+6)
  '\u00B6': '7', // ¶ (Option+7)
  '\u2022': '8', // • (Option+8)
  '\u00AA': '9', // ª (Option+9)
};

export function decodeMaestroTempoString(raw: string): string {
  let out = '';
  for (const ch of raw) {
    out += MAESTRO_TEMPO_CHAR_MAP[ch] ?? ch;
  }
  return out;
}

function mulMatrix(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function applyPoint(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function pdfToTopDownBox(
  pdfX: number,
  pdfYBottom: number,
  pdfW: number,
  pdfH: number,
  pageHeight: number,
  scale = 1
): Box {
  const topY = (pageHeight - (pdfYBottom + pdfH)) * scale;
  return [
    Math.round(pdfX * scale * 10) / 10,
    Math.round(Math.max(0, topY) * 10) / 10,
    Math.round(Math.max(1, pdfW * scale) * 10) / 10,
    Math.round(Math.max(1, pdfH * scale) * 10) / 10,
  ];
}

function makeDuration(base: string, dots = 0): OmrDurationIR {
  const d = base === '0' ? DIV_WHOLE * 2 : Math.floor(DIV_WHOLE / parseInt(base, 10));
  let total = d;
  let add = d;
  for (let i = 0; i < dots; i++) {
    add = Math.floor(add / 2);
    total += add;
  }
  return { divisions: total, base, dots };
}

/**
 * Classifies a single glyph from a music font (SMuFL, Maestro, Petrucci, Sonata, Opus).
 * Supports standard Unicode codepoints, PDF originalCharCode fallback, AND Maestro
 * advance-width disambiguation for PDFs whose ToUnicode CMap was shifted by converters.
 */
export function classifyMusicGlyph(
  unicode: string,
  cc: number | undefined,
  w1000: number,
  isMusicFont: boolean
): MusicGlyphKind | null {
  if (!unicode && cc === undefined) return null;
  const cp = unicode ? (unicode.codePointAt(0) ?? -1) : -1;

  // 1. SMuFL Unicode range (U+E000 - U+EFFF): Bravura, Leland (MuseScore 4), Finale Maestro SMuFL, Dorico
  if (cp >= 0xe000 && cp <= 0xefff) {
    if (cp === 0xe050 || cp === 0xe052 || cp === 0xe053)
      return { kind: 'clef', sign: 'G', line: 2 };
    if (cp === 0xe062 || cp === 0xe064) return { kind: 'clef', sign: 'F', line: 4 };
    if (cp === 0xe05c) return { kind: 'clef', sign: 'C', line: 3 };
    if (cp === 0xe0a4) return { kind: 'notehead', head: 'filled' };
    if (cp === 0xe0a3) return { kind: 'notehead', head: 'half' };
    if (cp === 0xe0a2) return { kind: 'notehead', head: 'whole' };
    if (cp === 0xe4e3) return { kind: 'rest', base: '1' };
    if (cp === 0xe4e4) return { kind: 'rest', base: '2' };
    if (cp === 0xe4e5) return { kind: 'rest', base: '4' };
    if (cp === 0xe4e6) return { kind: 'rest', base: '8' };
    if (cp === 0xe4e7) return { kind: 'rest', base: '16' };
    if (cp === 0xe4e8) return { kind: 'rest', base: '32' };
    if (cp === 0xe262) return { kind: 'accidental', acc: '#', alter: 1 };
    if (cp === 0xe260) return { kind: 'accidental', acc: '-', alter: -1 };
    if (cp === 0xe261) return { kind: 'accidental', acc: 'n', alter: 0 };
    if (cp === 0xe263) return { kind: 'accidental', acc: '##', alter: 2 };
    if (cp === 0xe264) return { kind: 'accidental', acc: '--', alter: -2 };
    if (cp === 0xe1e7 || cp === 0xecb7) return { kind: 'dot' };
    if (cp === 0xe240 || cp === 0xe241) return { kind: 'flag', beams: 1 };
    if (cp === 0xe242 || cp === 0xe243) return { kind: 'flag', beams: 2 };
    if (cp === 0xe244 || cp === 0xe245) return { kind: 'flag', beams: 3 };
    if (cp >= 0xe080 && cp <= 0xe089) return { kind: 'time-digit', digit: cp - 0xe080 };
    if (cp === 0xe08a) return { kind: 'time-common' };
    if (cp === 0xe08b) return { kind: 'time-cut' };
    if (cp === 0xe047) return { kind: 'segno' };
    if (cp === 0xe048) return { kind: 'coda' };
    if (cp === 0xe4c0 || cp === 0xe4c1) return { kind: 'fermata' };
    if (cp === 0xeca2 || cp === 0xe1d2) return { kind: 'metronome-note', unit: 'w' };
    if (cp === 0xeca3 || cp === 0xeca4 || cp === 0xe1d3 || cp === 0xe1d4)
      return { kind: 'metronome-note', unit: 'h' };
    if (cp === 0xeca5 || cp === 0xeca6 || cp === 0xe1d5 || cp === 0xe1d6)
      return { kind: 'metronome-note', unit: 'q' };
    if (cp === 0xeca7 || cp === 0xeca8 || cp === 0xe1d7 || cp === 0xe1d8)
      return { kind: 'metronome-note', unit: '8' };
    if (cp === 0xeca9 || cp === 0xecaa || cp === 0xe1d9 || cp === 0xe1da)
      return { kind: 'metronome-note', unit: '16' };
  }

  // 2. Standard Unicode Musical Symbols (U+1D100 - U+1D1FF) and Misc Symbols
  if (cp === 0x1d11e) return { kind: 'clef', sign: 'G', line: 2 };
  if (cp === 0x1d122) return { kind: 'clef', sign: 'F', line: 4 };
  if (cp === 0x1d121) return { kind: 'clef', sign: 'C', line: 3 };
  if (cp === 0x1d158) return { kind: 'notehead', head: 'filled' };
  if (cp === 0x1d157) return { kind: 'notehead', head: 'half' };
  if (cp === 0x1d15d) return { kind: 'metronome-note', unit: 'w' };
  if (cp === 0x1d15e) return { kind: 'metronome-note', unit: 'h' };
  if (cp === 0x1d15f || cp === 0x2669) return { kind: 'metronome-note', unit: 'q' };
  if (cp === 0x1d160 || cp === 0x266a) return { kind: 'metronome-note', unit: '8' };
  if (cp === 0x1d161) return { kind: 'metronome-note', unit: '16' };
  if (cp === 0x1d10b) return { kind: 'segno' };
  if (cp === 0x1d10c) return { kind: 'coda' };
  if (cp === 0x1d110 || cp === 0x1d111) return { kind: 'fermata' };

  if (!isMusicFont) return null;

  // 3. Maestro / Petrucci / Engraver / Jazz / Sonata legacy encoding
  // Check both Unicode char AND shifted-ToUnicode fallback via originalCharCode + width!
  const near = (target: number, tol = 12) => Math.abs(w1000 - target) <= tol;

  // Filled notehead: œ (U+0153), PUA U+F0CF, Opus Ï (U+00CF)
  if (unicode === '\u0153' || unicode === '\uF0CF' || (unicode === '\u00CF' && w1000 > 260)) {
    return { kind: 'notehead', head: 'filled' };
  }
  // Half notehead: ˙ (U+02D9), PUA U+F0FA, Opus ú (U+00FA)
  if (unicode === '\u02D9' || unicode === '\uF0FA' || unicode === '\u00FA') {
    return { kind: 'notehead', head: 'half' };
  }
  // Whole notehead: 'w' or shifted-ToUnicode cc=119 with Maestro width ~421 (e.g. ϖ U+03D6)
  if (unicode === 'w' || (cc === 119 && near(421))) {
    return { kind: 'notehead', head: 'whole' };
  }

  // Clefs
  // Treble: '&' or shifted-ToUnicode cc=38 with Maestro width ~709 (e.g. '%' with w=709 in iLovePDF!)
  if (unicode === '&' || (cc === 38 && near(709, 25))) {
    return { kind: 'clef', sign: 'G', line: 2 };
  }
  // Bass: '?' or cc=63 with width ~723
  if (unicode === '?' || (cc === 63 && near(723, 25))) {
    return { kind: 'clef', sign: 'F', line: 4 };
  }
  // C-clef: 'B' in Maestro (w ~ 630..750)
  if (unicode === 'B' && w1000 >= 550 && w1000 <= 800) {
    return { kind: 'clef', sign: 'C', line: 3 };
  }

  // Rests
  if (unicode === '\u2211' || unicode === '\uF0B7') return { kind: 'rest', base: '1' }; // ∑ whole rest
  if (unicode === '\u00D3' || unicode === '\uF0EE') return { kind: 'rest', base: '2' }; // Ó half rest
  if (unicode === '\u0152' || unicode === '\uF0CE') return { kind: 'rest', base: '4' }; // Œ quarter rest
  if (unicode === '\u2030' || unicode === '\uF0E4') return { kind: 'rest', base: '8' }; // ‰ eighth rest
  if (unicode === '\u2248' || unicode === '\uF0C5') return { kind: 'rest', base: '16' }; // ≈ 16th rest
  if (unicode === '\u00AE' || unicode === '\uF0A8') return { kind: 'rest', base: '32' }; // ® 32nd rest

  // Accidentals
  // Sharp: '#' or shifted cc=35 with width ~236 (e.g. ∀ in iLovePDF)
  if (unicode === '#' || unicode === '\u266F' || (cc === 35 && near(236))) {
    return { kind: 'accidental', acc: '#', alter: 1 };
  }
  // Flat: 'b' or shifted cc=98 with width ~209
  if (unicode === 'b' || unicode === '\u266D' || (cc === 98 && near(209))) {
    return { kind: 'accidental', acc: '-', alter: -1 };
  }
  // Natural: 'n' or shifted cc=110 with width ~198
  if (unicode === 'n' || unicode === '\u266E' || (cc === 110 && near(198))) {
    return { kind: 'accidental', acc: 'n', alter: 0 };
  }
  // Double sharp: ‹ (U+2039) or Ü (U+00DC)
  if (unicode === '\u2039' || unicode === '\u00DC') {
    return { kind: 'accidental', acc: '##', alter: 2 };
  }
  // Double flat: º (U+00BA) only when in staff note size (w~380) or ∫ (U+222B)
  if (unicode === '\u222B' || unicode === '\uF0BA') {
    return { kind: 'accidental', acc: '--', alter: -2 };
  }

  // Augmentation dot: '.' or shifted cc=46 with width ~155 (e.g. − U+2212 in iLovePDF!)
  if (unicode === '.' || (cc === 46 && near(155))) {
    return { kind: 'dot' };
  }

  // Flags (Maestro: j=8th up, J=8th down, k/r=16th up, K/R=16th down)
  if (unicode === 'j' || unicode === 'J' || ((cc === 106 || cc === 74) && near(330))) {
    return { kind: 'flag', beams: 1 };
  }
  if (
    unicode === 'k' ||
    unicode === 'K' ||
    unicode === 'r' ||
    unicode === 'R' ||
    ((cc === 107 || cc === 75 || cc === 114 || cc === 82) && near(328, 25))
  ) {
    return { kind: 'flag', beams: 2 };
  }

  // Time signatures
  // Check shifted-ToUnicode digits first when cc is in ASCII '0'..'9' (48..57) AND width matches Maestro time digits (340..440)
  if (
    cc !== undefined &&
    cc >= 48 &&
    cc <= 57 &&
    unicode !== String.fromCharCode(cc) &&
    w1000 >= 330 &&
    w1000 <= 450
  ) {
    return { kind: 'time-digit', digit: cc - 48 };
  }
  if (/^[0-9]$/.test(unicode)) {
    return { kind: 'time-digit', digit: Number(unicode) };
  }
  if (unicode === 'c' || (cc === 99 && near(422))) return { kind: 'time-common' };
  if (unicode === 'C' || unicode === '\u00A2') return { kind: 'time-cut' };

  // Navigation & fermata
  // Segno: '%' (when NOT treble clef cc=38 w=709!)
  if (unicode === '%' && !near(709, 25)) return { kind: 'segno' };
  // Coda:  (U+F0DE), Þ (U+00DE), or cc=171/222 w~482
  if (
    unicode === '\uF0DE' ||
    unicode === '\u00DE' ||
    ((cc === 171 || cc === 222) && near(482, 25))
  ) {
    return { kind: 'coda' };
  }
  // Fermata: U (upright) or u (inverted) in Maestro
  if (unicode === 'U' || unicode === 'u') return { kind: 'fermata' };

  // Metronome notes in Maestro (used in tempo markings like q = 120)
  if (unicode === 'q') return { kind: 'metronome-note', unit: 'q' };
  if (unicode === 'h') return { kind: 'metronome-note', unit: 'h' };
  if (unicode === 'e') return { kind: 'metronome-note', unit: '8' };
  if (unicode === 'x') return { kind: 'metronome-note', unit: '16' };

  return null;
}

/** Identifies which PDF font IDs are music symbol fonts based on glyph statistics. */
function detectMusicFonts(glyphs: RawGlyph[]): Set<string> {
  const stats = new Map<string, { total: number; musicHits: number }>();
  for (const g of glyphs) {
    if (!g.unicode || g.unicode === ' ') continue;
    let st = stats.get(g.font);
    if (!st) {
      st = { total: 0, musicHits: 0 };
      stats.set(g.font, st);
    }
    st.total++;
    const cp = g.unicode.codePointAt(0) ?? -1;
    const isSmufl = cp >= 0xe000 && cp <= 0xefff;
    const isMaestroSignature =
      g.unicode === '\u0153' || // œ notehead
      g.unicode === '\u02D9' || // ˙ half notehead
      g.unicode === '\u2211' || // ∑ whole rest
      g.unicode === '\u0152' || // Œ quarter rest
      g.unicode === '\u00D3' || // Ó half rest
      g.unicode === '\u2030' || // ‰ 8th rest
      g.unicode === '\u2248' || // ≈ 16th rest
      g.unicode === '\uF0DE' || //  coda
      g.unicode === '\uF0CF' ||
      g.unicode === '\uF0FA' ||
      (g.cc === 38 && Math.abs(g.w1000 - 709) <= 20) || // treble clef
      (g.cc === 63 && Math.abs(g.w1000 - 723) <= 20) || // bass clef
      (g.cc === 35 && Math.abs(g.w1000 - 236) <= 10) || // sharp
      (g.cc === 119 && Math.abs(g.w1000 - 421) <= 10); // whole notehead
    if (isSmufl || isMaestroSignature) st.musicHits++;
  }
  const musicFonts = new Set<string>();
  for (const [font, st] of stats.entries()) {
    if (st.musicHits >= 1 && (st.musicHits >= 3 || st.musicHits / Math.max(1, st.total) >= 0.25)) {
      musicFonts.add(font);
    }
  }
  return musicFonts;
}

/** Extracts raw glyphs, line segments, and polygons from a PDF page operator list. */
function parseOperatorList(
  opList: PdfOperatorListLike,
  ops: PdfOpsTable
): { glyphs: RawGlyph[]; segments: RawSegment[]; polys: RawPoly[] } {
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: Array<{ ctm: number[]; lw: number }> = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let fontSize = 12;
  let curFont = '';
  let charSpacing = 0;
  let wordSpacing = 0;
  let hScale = 1;
  let leading = 0;
  let lineWidth = 1;

  const glyphs: RawGlyph[] = [];
  const segments: RawSegment[] = [];
  const polys: RawPoly[] = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown[];

    if (fn === ops.save) {
      stack.push({ ctm: [...ctm], lw: lineWidth });
    } else if (fn === ops.restore) {
      const prev = stack.pop();
      if (prev) {
        ctm = prev.ctm;
        lineWidth = prev.lw;
      }
    } else if (fn === ops.transform) {
      const m =
        args.length === 1 && ArrayLike6(args[0])
          ? Array.from(args[0] as ArrayLike<number>)
          : (args as number[]);
      if (m.length === 6) ctm = mulMatrix(ctm, m);
    } else if (fn === ops.setLineWidth) {
      lineWidth = Number(args[0]) || 1;
    } else if (fn === ops.beginText) {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (fn === ops.setFont) {
      curFont = String(args[0] ?? '');
      fontSize = Number(args[1]) || 12;
    } else if (fn === ops.setCharSpacing) {
      charSpacing = Number(args[0]) || 0;
    } else if (fn === ops.setWordSpacing) {
      wordSpacing = Number(args[0]) || 0;
    } else if (fn === ops.setHScale) {
      hScale = (Number(args[0]) || 100) / 100;
    } else if (fn === ops.setLeading) {
      leading = Number(args[0]) || 0;
    } else if (fn === ops.setTextMatrix) {
      const m =
        args.length === 1 && ArrayLike6(args[0])
          ? Array.from(args[0] as ArrayLike<number>)
          : (args as number[]);
      if (m.length === 6) {
        tm = [...m];
        tlm = [...m];
      }
    } else if (fn === ops.moveText) {
      tlm = mulMatrix(tlm, [1, 0, 0, 1, Number(args[0]) || 0, Number(args[1]) || 0]);
      tm = [...tlm];
    } else if (fn === ops.setLeadingMoveText) {
      const tx = Number(args[0]) || 0;
      const ty = Number(args[1]) || 0;
      leading = -ty;
      tlm = mulMatrix(tlm, [1, 0, 0, 1, tx, ty]);
      tm = [...tlm];
    } else if (fn === ops.nextLine) {
      tlm = mulMatrix(tlm, [1, 0, 0, 1, 0, -leading]);
      tm = [...tlm];
    } else if (fn === ops.showText || fn === ops.showSpacedText) {
      const items = args[0] as Array<
        number | { unicode?: string; originalCharCode?: number; width?: number }
      >;
      if (!Array.isArray(items)) continue;
      for (const entry of items) {
        if (typeof entry === 'number') {
          const tx = (-entry / 1000) * fontSize * hScale;
          tm = mulMatrix(tm, [1, 0, 0, 1, tx, 0]);
        } else if (entry && typeof entry === 'object') {
          const m = mulMatrix(ctm, tm);
          const absSize = Math.hypot(m[0], m[1]) * Math.abs(fontSize);
          const w1000 = Number(entry.width) || 0;
          const absW = (w1000 / 1000) * absSize * hScale;
          const unicode = typeof entry.unicode === 'string' ? entry.unicode : '';
          glyphs.push({
            font: curFont,
            unicode,
            cc: typeof entry.originalCharCode === 'number' ? entry.originalCharCode : undefined,
            w1000,
            x: m[4],
            y: m[5],
            width: absW,
            size: absSize,
          });
          let tx = (w1000 / 1000) * fontSize + charSpacing;
          if (unicode === ' ') tx += wordSpacing;
          tm = mulMatrix(tm, [1, 0, 0, 1, tx * hScale, 0]);
        }
      }
    } else if (fn === ops.constructPath) {
      const paintOp = Number(args[0]);
      const dataArg = args[1] as unknown[];
      const coords =
        Array.isArray(dataArg) && dataArg[0] instanceof Float32Array
          ? dataArg[0]
          : dataArg instanceof Float32Array
            ? dataArg
            : null;
      if (!coords) continue;

      const scaleW = Math.hypot(ctm[0], ctm[1]);
      const effLW = Math.max(0.1, lineWidth * scaleW);
      let k = 0;
      let cx = 0;
      let cy = 0;
      let sx = 0;
      let sy = 0;
      let pts: Array<[number, number]> = [];
      let hasCurve = false;

      const flushPoly = () => {
        if (pts.length >= 3) {
          let minX = Infinity,
            maxX = -Infinity,
            minY = Infinity,
            maxY = -Infinity;
          for (const [px, py] of pts) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
          polys.push({ paintOp, pts, hasCurve, minX, maxX, minY, maxY });
        }
        pts = [];
        hasCurve = false;
      };

      while (k < coords.length) {
        const subOp = coords[k++];
        if (subOp === 0) {
          // moveTo
          flushPoly();
          [cx, cy] = applyPoint(ctm, coords[k], coords[k + 1]);
          sx = cx;
          sy = cy;
          k += 2;
          pts = [[cx, cy]];
        } else if (subOp === 1) {
          // lineTo
          const [nx, ny] = applyPoint(ctm, coords[k], coords[k + 1]);
          k += 2;
          segments.push({ x1: cx, y1: cy, x2: nx, y2: ny, paintOp, lw: effLW });
          pts.push([nx, ny]);
          cx = nx;
          cy = ny;
        } else if (subOp === 2) {
          // curveTo
          const [c1x, c1y] = applyPoint(ctm, coords[k], coords[k + 1]);
          const [c2x, c2y] = applyPoint(ctm, coords[k + 2], coords[k + 3]);
          const [nx, ny] = applyPoint(ctm, coords[k + 4], coords[k + 5]);
          k += 6;
          hasCurve = true;
          pts.push([c1x, c1y], [c2x, c2y], [nx, ny]);
          cx = nx;
          cy = ny;
        } else if (subOp === 3) {
          // quadraticCurveTo
          const [c1x, c1y] = applyPoint(ctm, coords[k], coords[k + 1]);
          const [nx, ny] = applyPoint(ctm, coords[k + 2], coords[k + 3]);
          k += 4;
          hasCurve = true;
          pts.push([c1x, c1y], [nx, ny]);
          cx = nx;
          cy = ny;
        } else if (subOp === 4) {
          // closePath
          if (Math.hypot(cx - sx, cy - sy) > 0.1) {
            segments.push({ x1: cx, y1: cy, x2: sx, y2: sy, paintOp, lw: effLW });
          }
          cx = sx;
          cy = sy;
          flushPoly();
        } else {
          break;
        }
      }
      flushPoly();
    }
  }

  return { glyphs, segments, polys };
}

function ArrayLike6(val: unknown): boolean {
  return (
    val !== null &&
    typeof val === 'object' &&
    'length' in val &&
    (val as { length: number }).length === 6
  );
}

/** Detects 5-line vector staves from horizontal line segments and thin filled rectangles. */
function detectVectorStaves(
  segments: RawSegment[],
  polys: RawPoly[],
  pageWidth: number
): VectorStaff[] {
  interface HBand {
    ySum: number;
    yCount: number;
    yMin: number;
    yMax: number;
    x1: number;
    x2: number;
  }

  const minLen = pageWidth * 0.14;
  const rawHLines: Array<{ y: number; x1: number; x2: number }> = [];

  for (const s of segments) {
    const dy = Math.abs(s.y2 - s.y1);
    const dx = Math.abs(s.x2 - s.x1);
    if (dy <= 0.7 && dx >= minLen) {
      rawHLines.push({
        y: (s.y1 + s.y2) / 2,
        x1: Math.min(s.x1, s.x2),
        x2: Math.max(s.x1, s.x2),
      });
    }
  }
  for (const p of polys) {
    if (p.hasCurve) continue;
    const w = p.maxX - p.minX;
    const h = p.maxY - p.minY;
    if (w >= minLen && h > 0 && h <= 1.8) {
      rawHLines.push({ y: (p.minY + p.maxY) / 2, x1: p.minX, x2: p.maxX });
    }
  }

  if (rawHLines.length < 5) return [];

  // Sort by Y descending (top of page to bottom in PDF coords) and cluster parallel strokes (within 1.0 pt)
  rawHLines.sort((a, b) => b.y - a.y);
  const bands: HBand[] = [];
  for (const line of rawHLines) {
    const prev = bands[bands.length - 1];
    if (
      prev &&
      Math.abs(prev.ySum / prev.yCount - line.y) <= 1.0 &&
      Math.min(prev.x2, line.x2) - Math.max(prev.x1, line.x1) > minLen * 0.5
    ) {
      prev.ySum += line.y;
      prev.yCount++;
      prev.yMin = Math.min(prev.yMin, line.y);
      prev.yMax = Math.max(prev.yMax, line.y);
      prev.x1 = Math.min(prev.x1, line.x1);
      prev.x2 = Math.max(prev.x2, line.x2);
    } else {
      bands.push({
        ySum: line.y,
        yCount: 1,
        yMin: line.y,
        yMax: line.y,
        x1: line.x1,
        x2: line.x2,
      });
    }
  }

  const lines = bands
    .filter((b) => b.yMax - b.yMin <= 1.8) // exclude thick decorative boxes
    .map((b) => ({ y: b.ySum / b.yCount, x1: b.x1, x2: b.x2 }))
    .sort((a, b) => b.y - a.y); // top to bottom

  // Group into 5-line staves
  const staves: VectorStaff[] = [];
  let i = 0;
  while (i + 4 < lines.length) {
    const group = lines.slice(i, i + 5);
    const gaps = [0, 1, 2, 3].map((k) => group[k].y - group[k + 1].y);
    const minGap = Math.min(...gaps);
    const maxGap = Math.max(...gaps);
    const meanGap = gaps.reduce((a, b) => a + b, 0) / 4;
    const overlapLeft = Math.max(...group.map((g) => g.x1));
    const overlapRight = Math.min(...group.map((g) => g.x2));

    if (
      minGap >= 2.2 &&
      maxGap <= 20 &&
      maxGap - minGap <= meanGap * 0.22 &&
      overlapRight - overlapLeft >= minLen
    ) {
      // Store lineYs bottom-to-top (line 1 = lowest Y, line 5 = highest Y in PDF coords)
      const lineYs = group.map((g) => g.y).reverse();
      staves.push({
        index: staves.length,
        system: staves.length,
        voice: 0,
        lineYs,
        bottomY: lineYs[0],
        topY: lineYs[4],
        spacing: meanGap,
        leftX: overlapLeft,
        rightX: overlapRight,
      });
      i += 5;
    } else {
      i += 1;
    }
  }

  if (staves.length <= 1) return staves;

  // Group staves into multi-staff systems if connected by a vertical barline spanning the gap
  const vSegs = segments.filter((s) => Math.abs(s.x2 - s.x1) <= 1.2 && Math.abs(s.y2 - s.y1) >= 8);
  let sysIdx = 0;
  let voiceIdx = 0;
  staves[0].system = 0;
  staves[0].voice = 0;
  for (let s = 1; s < staves.length; s++) {
    const prev = staves[s - 1];
    const curr = staves[s];
    const gap = prev.bottomY - curr.topY;
    const sp = (prev.spacing + curr.spacing) / 2;
    const minLeft = Math.max(prev.leftX, curr.leftX) - sp * 1.5;
    const maxLeft = Math.max(prev.leftX, curr.leftX) + sp * 2.5;
    const hasConnector =
      gap > 0 &&
      gap <= sp * 14 &&
      vSegs.some((seg) => {
        const vx = (seg.x1 + seg.x2) / 2;
        const vyMin = Math.min(seg.y1, seg.y2);
        const vyMax = Math.max(seg.y1, seg.y2);
        return (
          vx >= minLeft &&
          vx <= maxLeft &&
          vyMax >= prev.bottomY - sp * 0.5 &&
          vyMin <= curr.topY + sp * 0.5
        );
      });
    if (hasConnector) {
      voiceIdx++;
      curr.system = sysIdx;
      curr.voice = voiceIdx;
    } else {
      sysIdx++;
      voiceIdx = 0;
      curr.system = sysIdx;
      curr.voice = 0;
    }
  }

  return staves;
}

/** Extracts clustered vertical lines (stems & barlines), beams, and ties for a single staff. */
function extractStaffVectorPrimitives(
  staff: VectorStaff,
  segments: RawSegment[],
  polys: RawPoly[],
  ops: PdfOpsTable,
  noteheadBounds: Array<{ x: number; rightX: number; y: number }> = []
): {
  barlines: VectorBarline[];
  stems: VectorStem[];
  beams: VectorBeam[];
  curves: VectorCurve[];
} {
  const sp = staff.spacing;
  const bandMinY = staff.bottomY - sp * 5.5;
  const bandMaxY = staff.topY + sp * 5.5;

  // 1. Collect vertical strokes inside this staff's vertical band
  const rawVerts: Array<{ x: number; y1: number; y2: number; lw: number }> = [];
  for (const s of segments) {
    const dx = Math.abs(s.x2 - s.x1);
    const dy = Math.abs(s.y2 - s.y1);
    if (dx > 0.9 || dy < sp * 1.4) continue;
    const x = (s.x1 + s.x2) / 2;
    const y1 = Math.min(s.y1, s.y2);
    const y2 = Math.max(s.y1, s.y2);
    if (x < staff.leftX - sp * 2 || x > staff.rightX + sp * 2) continue;
    if (y2 < bandMinY || y1 > bandMaxY) continue;
    rawVerts.push({ x, y1, y2, lw: s.lw });
  }
  for (const p of polys) {
    if (p.hasCurve) continue;
    const w = p.maxX - p.minX;
    const h = p.maxY - p.minY;
    if (w > 0 && w <= sp * 1.1 && h >= sp * 1.4) {
      if (p.maxX < staff.leftX - sp * 2 || p.minX > staff.rightX + sp * 2) continue;
      if (p.maxY < bandMinY || p.minY > bandMaxY) continue;
      rawVerts.push({ x: (p.minX + p.maxX) / 2, y1: p.minY, y2: p.maxY, lw: w });
    }
  }

  // Cluster parallel vertical strokes within 0.8 pt horizontally & overlapping vertically
  rawVerts.sort((a, b) => a.x - b.x || a.y1 - b.y1);
  interface VCluster {
    xMin: number;
    xMax: number;
    y1: number;
    y2: number;
    maxLw: number;
    count: number;
  }
  const vClusters: VCluster[] = [];
  for (const v of rawVerts) {
    const prev = vClusters[vClusters.length - 1];
    if (
      prev &&
      v.x - prev.xMax <= 0.85 &&
      Math.min(prev.y2, v.y2) - Math.max(prev.y1, v.y1) >= sp * 1.0
    ) {
      prev.xMax = Math.max(prev.xMax, v.x);
      prev.y1 = Math.min(prev.y1, v.y1);
      prev.y2 = Math.max(prev.y2, v.y2);
      prev.maxLw = Math.max(prev.maxLw, v.lw);
      prev.count++;
    } else {
      vClusters.push({ xMin: v.x, xMax: v.x, y1: v.y1, y2: v.y2, maxLw: v.lw, count: 1 });
    }
  }

  // Separate barlines (exact span from bottomY to topY) from note stems
  const rawBars: Array<{ x: number; xMin: number; xMax: number; thickness: number }> = [];
  const stems: VectorStem[] = [];

  for (const c of vClusters) {
    const cx = (c.xMin + c.xMax) / 2;
    const thickness = Math.max(c.xMax - c.xMin, c.maxLw);
    const coversStaff =
      c.y1 <= staff.bottomY + sp * 0.35 &&
      c.y2 >= staff.topY - sp * 0.35 &&
      c.y1 >= staff.bottomY - sp * 0.65 &&
      c.y2 <= staff.topY + sp * 0.65;
    // Also accept multi-staff shared barlines (extending below bottomY or above topY to adjacent staff)
    const isSharedBarline =
      c.y1 <= staff.bottomY + sp * 0.35 &&
      c.y2 >= staff.topY - sp * 0.35 &&
      c.y2 - c.y1 >= sp * 6.5;

    const attachedToNotehead = noteheadBounds.some(
      (nh) =>
        (Math.abs(cx - nh.x) <= sp * 0.42 || Math.abs(cx - nh.rightX) <= sp * 0.42) &&
        nh.y >= c.y1 - sp * 0.65 &&
        nh.y <= c.y2 + sp * 0.65
    );

    if ((coversStaff && !attachedToNotehead) || isSharedBarline) {
      // Ignore the leftmost initial staff border line
      if (cx <= staff.leftX + sp * 0.6) continue;
      rawBars.push({ x: cx, xMin: c.xMin, xMax: c.xMax, thickness });
    } else {
      stems.push({ x: cx, yBottom: c.y1, yTop: c.y2, len: c.y2 - c.y1 });
    }
  }

  // Merge double / final / repeat barline pairs (within 1.3 * sp of each other)
  rawBars.sort((a, b) => a.x - b.x);
  const barlines: VectorBarline[] = [];
  for (let i = 0; i < rawBars.length; i++) {
    const a = rawBars[i];
    const b = rawBars[i + 1];
    if (b && b.x - a.x <= sp * 1.45) {
      const aThick = a.thickness >= sp * 0.32;
      const bThick = b.thickness >= sp * 0.32;
      let type: VectorBarline['type'] = 'double';
      if (bThick && !aThick) type = 'final';
      else if (aThick && !bThick) type = 'repeat-start';
      barlines.push({
        x: a.x,
        rightX: b.x,
        thickness: Math.max(a.thickness, b.thickness),
        type,
      });
      i++; // consumed pair
    } else {
      barlines.push({
        x: a.x,
        rightX: a.x,
        thickness: a.thickness,
        type: a.thickness >= sp * 0.38 ? 'final' : 'regular',
      });
    }
  }

  // 2. Extract beams (either filled 4-vertex beam polygons OR clusters of closely spaced diagonal/horizontal strokes)
  const beams: VectorBeam[] = [];
  for (const p of polys) {
    if (p.hasCurve || p.paintOp === ops.stroke) continue;
    const w = p.maxX - p.minX;
    const h = p.maxY - p.minY;
    if (w < sp * 0.9 || w > (staff.rightX - staff.leftX) * 0.6) continue;
    if (h < sp * 0.28 || h > sp * 4.5) continue;
    if (p.maxY < bandMinY || p.minY > bandMaxY) continue;
    if (p.maxX < staff.leftX || p.minX > staff.rightX + sp) continue;
    // Compute left-edge and right-edge midpoint Y to measure true beam thickness (even if sloped)
    const leftPts = p.pts.filter((pt) => pt[0] <= p.minX + 0.8);
    const rightPts = p.pts.filter((pt) => pt[0] >= p.maxX - 0.8);
    if (!leftPts.length || !rightPts.length) continue;
    const leftH = Math.max(...leftPts.map((pt) => pt[1])) - Math.min(...leftPts.map((pt) => pt[1]));
    const rightH =
      Math.max(...rightPts.map((pt) => pt[1])) - Math.min(...rightPts.map((pt) => pt[1]));
    const beamThick = (leftH + rightH) / 2;
    if (beamThick >= sp * 0.28 && beamThick <= sp * 0.9) {
      const y1 =
        (Math.max(...leftPts.map((pt) => pt[1])) + Math.min(...leftPts.map((pt) => pt[1]))) / 2;
      const y2 =
        (Math.max(...rightPts.map((pt) => pt[1])) + Math.min(...rightPts.map((pt) => pt[1]))) / 2;
      beams.push({ x1: p.minX, y1, x2: p.maxX, y2, thickness: beamThick });
    }
  }

  // Also detect GDI multi-stroke beams (clusters of >= 4 parallel non-staff strokes spaced <= 0.5 pt apart)
  const candBeamSegs: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const s of segments) {
    const x1 = s.x1 <= s.x2 ? s.x1 : s.x2;
    const y1 = s.x1 <= s.x2 ? s.y1 : s.y2;
    const x2 = s.x1 <= s.x2 ? s.x2 : s.x1;
    const y2 = s.x1 <= s.x2 ? s.y2 : s.y1;
    const dx = x2 - x1;
    const dy = Math.abs(y2 - y1);
    if (dx < sp * 0.9 || dx > (staff.rightX - staff.leftX) * 0.5 || dy / dx > 0.65) continue;
    const midY = (y1 + y2) / 2;
    if (midY < bandMinY || midY > bandMaxY) continue;
    if (x2 < staff.leftX || x1 > staff.rightX + sp) continue;
    // Exclude ledger lines or staff lines (single/thin strokes aligned with staff lineYs)
    if (dy < 0.3 && staff.lineYs.some((ly) => Math.abs(midY - ly) < 0.9) && dx > sp * 15) continue;
    candBeamSegs.push({ x1, y1, x2, y2 });
  }
  candBeamSegs.sort((a, b) => a.x1 - b.x1 || a.y1 - b.y1);
  const usedSeg = new Uint8Array(candBeamSegs.length);
  for (let i = 0; i < candBeamSegs.length; i++) {
    if (usedSeg[i]) continue;
    const seed = candBeamSegs[i];
    const group = [seed];
    usedSeg[i] = 1;
    for (let j = i + 1; j < candBeamSegs.length; j++) {
      if (usedSeg[j]) continue;
      const other = candBeamSegs[j];
      if (other.x1 - seed.x1 > sp * 0.5) break;
      if (
        Math.abs(other.x2 - seed.x2) <= sp * 0.6 &&
        Math.abs(other.y1 - group[group.length - 1].y1) <= 0.6 &&
        Math.abs(other.y2 - group[group.length - 1].y2) <= 0.6
      ) {
        group.push(other);
        usedSeg[j] = 1;
      }
    }
    if (group.length >= 4) {
      const y1Min = Math.min(...group.map((g) => g.y1));
      const y1Max = Math.max(...group.map((g) => g.y1));
      const y2Min = Math.min(...group.map((g) => g.y2));
      const y2Max = Math.max(...group.map((g) => g.y2));
      const thick = (y1Max - y1Min + (y2Max - y2Min)) / 2;
      if (thick >= sp * 0.25 && thick <= sp * 0.95) {
        beams.push({
          x1: Math.min(...group.map((g) => g.x1)),
          y1: (y1Min + y1Max) / 2,
          x2: Math.max(...group.map((g) => g.x2)),
          y2: (y2Min + y2Max) / 2,
          thickness: thick,
        });
      }
    }
  }

  // 3. Extract curved paths (ties & slurs) inside this staff band
  const curves: VectorCurve[] = [];
  for (const p of polys) {
    if (!p.hasCurve) continue;
    const w = p.maxX - p.minX;
    const h = p.maxY - p.minY;
    if (w < sp * 1.2 || w > sp * 35 || h > sp * 6) continue;
    if (p.maxY < bandMinY || p.minY > bandMaxY) continue;
    if (p.maxX < staff.leftX - sp || p.minX > staff.rightX + sp) continue;
    const sortedX = [...p.pts].sort((a, b) => a[0] - b[0]);
    const leftPt = sortedX[0];
    const rightPt = sortedX[sortedX.length - 1];
    curves.push({
      x1: leftPt[0],
      y1: leftPt[1],
      x2: rightPt[0],
      y2: rightPt[1],
      minY: p.minY,
      maxY: p.maxY,
    });
  }

  return { barlines, stems, beams, curves };
}

function diatonicToPitch(
  stepsAboveBottom: number,
  clef: OmrClefIR
): { step: Step; octave: number } {
  // Bottom line (line 1) diatonic index (octave * 7 + stepIndex):
  // G2 -> E4 = 4*7 + 2 = 30
  // F4 -> G2 = 2*7 + 4 = 18
  // C3 -> F3 = 3*7 + 3 = 24
  // C4 -> D3 = 3*7 + 1 = 22
  const baseDiatonic =
    clef.sign === 'F'
      ? clef.line === 3
        ? 20
        : 18
      : clef.sign === 'C'
        ? clef.line === 4
          ? 22
          : 24
        : 30;

  const diatonic = baseDiatonic + stepsAboveBottom;
  const octave = Math.floor(diatonic / 7);
  const stepIdx = ((diatonic % 7) + 7) % 7;
  return { step: STEPS[stepIdx], octave };
}

/** Counts how many distinct beam bands touch a vertical stem. */
function countBeamsOnStem(stem: VectorStem, beams: VectorBeam[], sp: number): number {
  const hitYs: number[] = [];
  for (const b of beams) {
    if (stem.x < b.x1 - sp * 0.45 || stem.x > b.x2 + sp * 0.45) continue;
    const t = b.x2 > b.x1 ? Math.max(0, Math.min(1, (stem.x - b.x1) / (b.x2 - b.x1))) : 0.5;
    const beamYAtStem = b.y1 + t * (b.y2 - b.y1);
    if (beamYAtStem >= stem.yBottom - sp * 0.8 && beamYAtStem <= stem.yTop + sp * 0.8) {
      if (!hitYs.some((y) => Math.abs(y - beamYAtStem) < sp * 0.45)) {
        hitYs.push(beamYAtStem);
      }
    }
  }
  return Math.min(3, hitYs.length);
}

/** Merges raw non-music text glyphs on the same horizontal baseline into PageTextLines. */
function buildTextLinesFromGlyphs(
  glyphs: RawGlyph[],
  musicFonts: Set<string>,
  pageNumber: number,
  pageHeight: number
): PageTextLine[] {
  const textGlyphs = glyphs.filter((g) => !musicFonts.has(g.font) && g.unicode.length > 0);
  if (!textGlyphs.length) return [];

  // Sort top-to-bottom (PDF y descending), then left-to-right
  const sorted = [...textGlyphs].sort((a, b) => b.y - a.y || a.x - b.x);
  interface RowCluster {
    y: number;
    size: number;
    glyphs: RawGlyph[];
  }
  const rows: RowCluster[] = [];
  for (const g of sorted) {
    const tol = Math.max(2.5, g.size * 0.42);
    const match = rows.find(
      (r) => Math.abs(r.y - g.y) <= tol && Math.abs(r.size - g.size) <= Math.max(3, r.size * 0.4)
    );
    if (match) {
      match.glyphs.push(g);
    } else {
      rows.push({ y: g.y, size: g.size, glyphs: [g] });
    }
  }

  const lines: PageTextLine[] = [];
  for (const row of rows) {
    row.glyphs.sort((a, b) => a.x - b.x);
    // Split row into separate horizontal segments when gap > 2.2 * fontSize (e.g., left instrument vs centered title vs right composer)
    const segments: RawGlyph[][] = [];
    let cur: RawGlyph[] = [];
    for (const g of row.glyphs) {
      const prev = cur[cur.length - 1];
      if (prev && g.x - (prev.x + prev.width) > Math.max(12, row.size * 2.2)) {
        if (cur.length) segments.push(cur);
        cur = [g];
      } else {
        cur.push(g);
      }
    }
    if (cur.length) segments.push(cur);

    for (const seg of segments) {
      // Assemble words inside segment
      const words: Array<{ text: string; minX: number; maxX: number; minY: number; maxY: number }> =
        [];
      let wText = '';
      let wMinX = Infinity,
        wMaxX = -Infinity,
        wMinY = Infinity,
        wMaxY = -Infinity;
      const flushWord = () => {
        const trimmed = wText.trim();
        if (trimmed) {
          words.push({ text: trimmed, minX: wMinX, maxX: wMaxX, minY: wMinY, maxY: wMaxY });
        }
        wText = '';
        wMinX = Infinity;
        wMaxX = -Infinity;
        wMinY = Infinity;
        wMaxY = -Infinity;
      };
      for (let i = 0; i < seg.length; i++) {
        const g = seg[i];
        const prev = seg[i - 1];
        if (g.unicode === ' ') {
          flushWord();
          continue;
        }
        if (
          prev &&
          prev.unicode !== ' ' &&
          g.x - (prev.x + prev.width) > Math.max(1.8, row.size * 0.18)
        ) {
          flushWord();
        }
        wText += g.unicode;
        wMinX = Math.min(wMinX, g.x);
        wMaxX = Math.max(wMaxX, g.x + Math.max(g.width, g.size * 0.25));
        wMinY = Math.min(wMinY, g.y - g.size * 0.2);
        wMaxY = Math.max(wMaxY, g.y + g.size * 0.85);
      }
      flushWord();
      if (!words.length) continue;

      const text = words.map((w) => w.text).join(' ');
      const minX = Math.min(...words.map((w) => w.minX));
      const maxX = Math.max(...words.map((w) => w.maxX));
      const minY = Math.min(...words.map((w) => w.minY));
      const maxY = Math.max(...words.map((w) => w.maxY));
      lines.push({
        id: `pdfvec-${pageNumber}-${lines.length}`,
        page: pageNumber,
        text,
        bbox: pdfToTopDownBox(minX, minY, maxX - minX, maxY - minY, pageHeight),
        confidence: 100,
        source: 'pdf',
        words: words.map((w) => ({
          text: w.text,
          confidence: 100,
          bbox: pdfToTopDownBox(w.minX, w.minY, w.maxX - w.minX, w.maxY - w.minY, pageHeight),
        })),
      });
    }
  }
  return lines;
}

/** Extracts Maestro / SMuFL / plain-text metronome tempo markings directly from vector glyphs. */
function detectVectorMetronomeMarks(
  glyphs: RawGlyph[],
  musicFonts: Set<string>,
  staves: VectorStaff[],
  pageHeight: number
): Array<{
  beatUnit: BeatUnit;
  dots: number;
  perMinute: number;
  quarterBpm: number;
  text: string;
  x: number;
  y: number;
  bbox: Box;
  system: number;
}> {
  const marks: Array<{
    beatUnit: BeatUnit;
    dots: number;
    perMinute: number;
    quarterBpm: number;
    text: string;
    x: number;
    y: number;
    bbox: Box;
    system: number;
  }> = [];

  const nearestSystem = (y: number) => {
    let best = 0;
    let bestDist = Infinity;
    for (const s of staves) {
      const dist = Math.abs(s.topY - y);
      if (dist < bestDist) {
        bestDist = dist;
        best = s.system;
      }
    }
    return best;
  };

  // 1. Look for metronome note glyphs (Maestro q/h/e/x or SMuFL U+ECA2..U+ECAA / U+E1D2..U+E1DF or Unicode ♩♪𝅗𝅥)
  // that lie ABOVE a staff (outside the 5 staff lines) and have "= <BPM>" immediately to their right!
  for (const g of glyphs) {
    const isMusic = musicFonts.has(g.font);
    const cls = classifyMusicGlyph(g.unicode, g.cc, g.w1000, isMusic);
    if (!cls || cls.kind !== 'metronome-note') continue;
    // Must not sit inside a staff's note area (usually above topY + 0.5*sp)
    const insideStaff = staves.some(
      (s) => g.y >= s.bottomY - s.spacing && g.y <= s.topY + s.spacing * 0.4
    );
    if (insideStaff) continue;

    // Collect nearby glyphs to the right on the same horizontal baseline
    const neighbors = glyphs
      .filter(
        (other) =>
          other !== g &&
          other.x >= g.x - 1.5 &&
          other.x <= g.x + Math.max(85, g.size * 6.5) &&
          Math.abs(other.y - g.y) <= Math.max(4.5, g.size * 0.45)
      )
      .sort((a, b) => a.x - b.x);

    const rawRight = neighbors
      .map((n) => (musicFonts.has(n.font) ? decodeMaestroTempoString(n.unicode) : n.unicode))
      .join('');
    // Check optional dot right after notehead (Maestro 'k' or '.' or SMuFL U+ECB7)
    const dotMatch = /^\s*([.k\uECB7])?\s*=\s*(\d{2,3})(?!\d)/.exec(rawRight);
    if (dotMatch) {
      const dots = dotMatch[1] ? 1 : 0;
      const perMinute = Number(dotMatch[2]);
      if (perMinute >= 20 && perMinute <= 360) {
        const quarterBpm = deriveQuarterBpm(cls.unit, dots, perMinute);
        if (quarterBpm) {
          const maxX = Math.max(g.x + g.width, ...neighbors.slice(0, 6).map((n) => n.x + n.width));
          marks.push({
            beatUnit: cls.unit,
            dots,
            perMinute,
            quarterBpm,
            text: `${cls.unit}${dots ? '.' : ''} = ${perMinute}`,
            x: g.x,
            y: g.y,
            bbox: pdfToTopDownBox(g.x, g.y - g.size * 0.2, maxX - g.x, g.size * 1.2, pageHeight),
            system: nearestSystem(g.y),
          });
        }
      }
    }
  }

  return marks;
}

/**
 * Attempts direct vector extraction on a single PDF page.
 * Returns null if the page has no vector staves or insufficient music font glyphs.
 */
export async function extractVectorMusicFromPdfPage(
  page: PdfPageLike,
  pageNumber: number,
  ops: PdfOpsTable,
  inheritedClefs: Map<number, OmrClefIR> = new Map(),
  inheritedKeyFifths: number | null = null,
  inheritedTime: { num: number; den: number } | null = null
): Promise<VectorPageExtraction | null> {
  const viewport = page.getViewport({ scale: 1.0 });
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;
  const opList = await page.getOperatorList();
  const { glyphs, segments, polys } = parseOperatorList(opList, ops);

  if (glyphs.length < 5 || segments.length + polys.length < 5) return null;

  const staves = detectVectorStaves(segments, polys, pageWidth);
  if (!staves.length) return null;

  const musicFonts = detectMusicFonts(glyphs);
  if (!musicFonts.size) return null;

  const textLines = buildTextLinesFromGlyphs(glyphs, musicFonts, pageNumber, pageHeight);
  const vectorTempos = detectVectorMetronomeMarks(glyphs, musicFonts, staves, pageHeight);

  // Also scan merged non-music text lines for explicit BPM / metronome text (e.g., "120 BPM", "♩ = 90", "blanca = 60")
  for (const tl of textLines) {
    const parsed = parseTempoFromText(tl.text, false);
    if (!parsed || !parsed.beatUnit || !parsed.quarterBpm) continue;
    const pdfY = pageHeight - (tl.bbox[1] + tl.bbox[3] / 2);
    const alreadyMatched = vectorTempos.some(
      (vt) => Math.abs(vt.x - tl.bbox[0]) < 45 && Math.abs(vt.y - pdfY) < 20
    );
    if (alreadyMatched) continue;
    const nearest = [...staves].sort(
      (a, b) => Math.abs(a.topY - pdfY) - Math.abs(b.topY - pdfY)
    )[0];
    vectorTempos.push({
      beatUnit: parsed.beatUnit,
      dots: parsed.dots,
      perMinute: parsed.perMinute,
      quarterBpm: parsed.quarterBpm,
      text: tl.text,
      x: tl.bbox[0],
      y: pdfY,
      bbox: tl.bbox,
      system: nearest?.system ?? 0,
    });
  }

  const decodedLines: OmrDecodedLine[] = [];
  const indications: OmrIndication[] = [];
  let totalNotes = 0;
  let totalRests = 0;
  let runningKeyFifths = inheritedKeyFifths;
  let runningTime = inheritedTime;
  const activeClefByVoice = new Map<number, OmrClefIR>(inheritedClefs);

  for (const staff of staves) {
    const sp = staff.spacing;
    const bandMinY = staff.bottomY - sp * 5.2;
    const bandMaxY = staff.topY + sp * 5.2;
    const staffBbox = pdfToTopDownBox(
      staff.leftX,
      staff.bottomY - sp * 2,
      staff.rightX - staff.leftX,
      staff.topY - staff.bottomY + sp * 4,
      pageHeight
    );

    // Collect music glyphs belonging to this staff FIRST so notehead positions disambiguate stems vs barlines
    const staffGlyphs: Array<{ g: RawGlyph; cls: MusicGlyphKind }> = [];
    for (const g of glyphs) {
      const isMusic = musicFonts.has(g.font);
      if (!isMusic) continue;
      // Exclude small metronome/header glyphs far above the staff
      if (g.size < sp * 2.2 || g.size > sp * 9.5) continue;
      if (g.x < staff.leftX - sp * 2 || g.x > staff.rightX + sp * 2) continue;
      if (g.y < bandMinY || g.y > bandMaxY) continue;
      // Assign glyph to its closest staff vertically so adjacent staves in a grand staff don't steal glyphs
      const distHere = Math.abs(g.y - (staff.bottomY + staff.topY) / 2);
      const closerOther = staves.some(
        (other) =>
          other !== staff && Math.abs(g.y - (other.bottomY + other.topY) / 2) < distHere - sp * 0.2
      );
      if (closerOther) continue;

      const cls = classifyMusicGlyph(g.unicode, g.cc, g.w1000, true);
      if (!cls || cls.kind === 'metronome-note') continue;
      staffGlyphs.push({ g, cls });
    }

    const noteheadBounds = staffGlyphs
      .filter((item) => item.cls.kind === 'notehead')
      .map((item) => ({
        x: item.g.x,
        rightX: item.g.x + Math.max(item.g.width, sp * 1.15),
        y: item.g.y,
      }));

    const { barlines, stems, beams, curves } = extractStaffVectorPrimitives(
      staff,
      segments,
      polys,
      ops,
      noteheadBounds
    );

    // Refine repeat barlines using pairs of dots (:) in the middle two spaces of the staff
    const repeatDotPairs = new Set<number>();
    const dotGlyphs = staffGlyphs.filter((item) => item.cls.kind === 'dot');
    for (let i = 0; i < dotGlyphs.length; i++) {
      const a = dotGlyphs[i];
      for (let j = i + 1; j < dotGlyphs.length; j++) {
        const b = dotGlyphs[j];
        if (
          Math.abs(a.g.x - b.g.x) <= sp * 0.45 &&
          Math.abs(Math.abs(a.g.y - b.g.y) - sp) <= sp * 0.45
        ) {
          const midY = (a.g.y + b.g.y) / 2;
          if (Math.abs(midY - staff.lineYs[2]) <= sp * 0.65) {
            // Check proximity to a barline (or start of staff)
            const nearBar = barlines.find(
              (bar) =>
                Math.abs(bar.x - a.g.x) <= sp * 2.5 || Math.abs(bar.rightX - a.g.x) <= sp * 2.5
            );
            if (nearBar) {
              repeatDotPairs.add(i);
              repeatDotPairs.add(j);
              if (a.g.x < nearBar.x) {
                nearBar.type = nearBar.type === 'repeat-start' ? 'repeat-both' : 'repeat-end';
              } else {
                nearBar.type = nearBar.type === 'repeat-end' ? 'repeat-both' : 'repeat-start';
              }
            }
          }
        }
      }
    }

    // Filter out repeat dots from augmentation dots
    const musicItems = staffGlyphs.filter((item) => {
      if (item.cls.kind !== 'dot') return true;
      const idx = dotGlyphs.indexOf(item);
      return !repeatDotPairs.has(idx);
    });

    // Determine initial clef of this staff
    const clefGlyphs = musicItems
      .filter((item) => item.cls.kind === 'clef')
      .sort((a, b) => a.g.x - b.g.x);
    let currentClef: OmrClefIR = activeClefByVoice.get(staff.voice) ?? {
      sign: 'G',
      line: 2,
      octaveChange: 0,
    };
    const leadingClef = clefGlyphs.find((c) => c.g.x <= staff.leftX + sp * 10);
    if (leadingClef && leadingClef.cls.kind === 'clef') {
      let line = leadingClef.cls.line;
      if (leadingClef.cls.sign === 'C') {
        const rel = Math.round((leadingClef.g.y - staff.bottomY) / sp) + 1;
        line = Math.max(1, Math.min(5, rel));
      }
      currentClef = { sign: leadingClef.cls.sign, line, octaveChange: 0 };
      activeClefByVoice.set(staff.voice, currentClef);
    }

    // Separate noteheads, rests, accidentals, dots, flags, time signatures, navigation, fermatas
    const noteGlyphs = musicItems
      .filter((item) => item.cls.kind === 'notehead')
      .sort((a, b) => a.g.x - b.g.x);
    const restGlyphs = musicItems
      .filter((item) => item.cls.kind === 'rest')
      .sort((a, b) => a.g.x - b.g.x);
    const accGlyphs = musicItems
      .filter((item) => item.cls.kind === 'accidental')
      .sort((a, b) => a.g.x - b.g.x);
    const augDots = musicItems.filter((item) => item.cls.kind === 'dot');
    const flagGlyphs = musicItems.filter((item) => item.cls.kind === 'flag');
    const timeGlyphs = musicItems
      .filter(
        (item) =>
          item.cls.kind === 'time-digit' ||
          item.cls.kind === 'time-common' ||
          item.cls.kind === 'time-cut'
      )
      .sort((a, b) => a.g.x - b.g.x);

    // Navigation & fermata marks on this staff
    for (const item of musicItems) {
      if (item.cls.kind === 'segno' || item.cls.kind === 'coda') {
        const bbox = pdfToTopDownBox(item.g.x, item.g.y - sp, sp * 2, sp * 2.5, pageHeight);
        indications.push({
          id: `pdfvec-nav-${pageNumber}-${staff.system}-${staff.voice}-${indications.length}`,
          kind: 'navigation',
          navigation: item.cls.kind,
          status: 'recognized',
          confidence: 1,
          src: { page: pageNumber, system: staff.system, staff: staff.voice, bbox },
          anchor: { system: staff.system, measureNumber: null, x: item.g.x },
        });
      }
    }

    // First musical event X (notehead or rest) defines the boundary of the leading header (clef + key + time)
    const firstEventX = Math.min(
      noteGlyphs[0]?.g.x ?? Infinity,
      restGlyphs[0]?.g.x ?? Infinity,
      barlines[0]?.x ?? Infinity
    );
    const firstTimeX = timeGlyphs.find((t) => t.g.x < firstEventX)?.g.x ?? firstEventX;

    // Leading key signature: consecutive sharps or flats between leading clef and time sig / first event
    const keyStartX = leadingClef ? leadingClef.g.x + sp * 0.8 : staff.leftX;
    const keyEndX = Math.min(firstTimeX + sp * 0.3, firstEventX - sp * 1.1);
    const leadingKeyAccs = accGlyphs.filter(
      (a) =>
        a.g.x >= keyStartX &&
        a.g.x <= keyEndX &&
        a.cls.kind === 'accidental' &&
        (a.cls.acc === '#' || a.cls.acc === '-')
    );
    let staffKeyFifths: number | undefined = undefined;
    if (leadingKeyAccs.length > 0 && leadingKeyAccs.length <= 7) {
      const allSharp = leadingKeyAccs.every(
        (a) => a.cls.kind === 'accidental' && a.cls.acc === '#'
      );
      const allFlat = leadingKeyAccs.every((a) => a.cls.kind === 'accidental' && a.cls.acc === '-');
      if (allSharp) staffKeyFifths = leadingKeyAccs.length;
      else if (allFlat) staffKeyFifths = -leadingKeyAccs.length;
    } else if (leadingClef && runningKeyFifths === null) {
      staffKeyFifths = 0;
    }
    if (staffKeyFifths !== undefined && runningKeyFifths === null) {
      runningKeyFifths = staffKeyFifths;
    }
    const keyAccSet = new Set(leadingKeyAccs);

    // Parse time signatures (initial and mid-staff)
    const parsedTimes: Array<{ x: number; num: number; den: number; common?: boolean }> = [];
    const usedTimeIdx = new Set<number>();
    for (let i = 0; i < timeGlyphs.length; i++) {
      if (usedTimeIdx.has(i)) continue;
      const t = timeGlyphs[i];
      if (t.cls.kind === 'time-common') {
        parsedTimes.push({ x: t.g.x, num: 4, den: 4, common: true });
        usedTimeIdx.add(i);
      } else if (t.cls.kind === 'time-cut') {
        parsedTimes.push({ x: t.g.x, num: 2, den: 2 });
        usedTimeIdx.add(i);
      } else if (t.cls.kind === 'time-digit') {
        // Pair vertically stacked digits within 2.5*sp horizontally (handles 2-digit numerators like 12/8)
        const cluster = [i];
        for (let j = i + 1; j < timeGlyphs.length; j++) {
          if (usedTimeIdx.has(j)) continue;
          const o = timeGlyphs[j];
          if (o.cls.kind === 'time-digit' && Math.abs(o.g.x - t.g.x) <= sp * 2.2) {
            cluster.push(j);
          }
        }
        const midY = staff.lineYs[2];
        const topDigits = cluster
          .map((idx) => timeGlyphs[idx])
          .filter((d) => d.g.y >= midY - sp * 0.2)
          .sort((a, b) => a.g.x - b.g.x);
        const botDigits = cluster
          .map((idx) => timeGlyphs[idx])
          .filter((d) => d.g.y < midY - sp * 0.2)
          .sort((a, b) => a.g.x - b.g.x);
        if (topDigits.length && botDigits.length) {
          const num = Number(
            topDigits.map((d) => (d.cls.kind === 'time-digit' ? d.cls.digit : 0)).join('')
          );
          const den = Number(
            botDigits.map((d) => (d.cls.kind === 'time-digit' ? d.cls.digit : 0)).join('')
          );
          if (num >= 1 && num <= 16 && [2, 4, 8, 16].includes(den)) {
            parsedTimes.push({ x: t.g.x, num, den });
            for (const idx of cluster) usedTimeIdx.add(idx);
          }
        }
      }
    }
    const leadingTime = parsedTimes.find((t) => t.x <= firstEventX + sp);
    if (leadingTime && !runningTime) {
      runningTime = { num: leadingTime.num, den: leadingTime.den };
    }

    // Group simultaneous noteheads into chord clusters (within 0.9*sp in X, or sharing a stem for 2nd intervals)
    interface NoteCluster {
      x: number;
      minX: number;
      maxX: number;
      head: 'filled' | 'half' | 'whole';
      notes: Array<{
        g: RawGlyph;
        step: Step;
        octave: number;
        accidental?: '#' | '-' | 'n' | '##' | '--';
        alter: number;
      }>;
      stem?: VectorStem;
      base: string;
      dots: number;
      fermata: boolean;
      tieStart: boolean;
    }

    // Match each notehead to its closest stem (if filled or half)
    const noteStemMap = new Map<RawGlyph, VectorStem>();
    for (const item of noteGlyphs) {
      if (item.cls.kind !== 'notehead' || item.cls.head === 'whole') continue;
      const g = item.g;
      let bestStem: VectorStem | undefined;
      let bestScore = Infinity;
      for (const stem of stems) {
        // Stem attaches to left edge (stem down) or right edge (stem up) of notehead
        const dxLeft = Math.abs(stem.x - g.x);
        const dxRight = Math.abs(stem.x - (g.x + Math.max(g.width, sp * 1.1)));
        const dx = Math.min(dxLeft, dxRight);
        if (dx > sp * 0.65) continue;
        // Stem must reach the notehead vertically
        if (g.y < stem.yBottom - sp * 0.7 || g.y > stem.yTop + sp * 0.7) continue;
        if (dx < bestScore) {
          bestScore = dx;
          bestStem = stem;
        }
      }
      if (bestStem) noteStemMap.set(g, bestStem);
    }

    // Group noteheads sharing the same stem OR within 0.85*sp X with the same head type
    const clusters: NoteCluster[] = [];
    const usedAccs = new Set<RawGlyph>();
    for (const item of noteGlyphs) {
      if (item.cls.kind !== 'notehead') continue;
      const g = item.g;
      const stem = noteStemMap.get(g);
      const stepsAbove = Math.round((g.y - staff.bottomY) / (sp / 2));
      const { step, octave } = diatonicToPitch(stepsAbove, currentClef);

      // Find printed accidental immediately to the left of this notehead
      let accidental: '#' | '-' | 'n' | '##' | '--' | undefined;
      let alter = 0;
      let bestAcc: {
        g: RawGlyph;
        acc: '#' | '-' | 'n' | '##' | '--';
        alter: number;
        dist: number;
      } | null = null;
      for (const a of accGlyphs) {
        if (keyAccSet.has(a) || usedAccs.has(a.g) || a.cls.kind !== 'accidental') continue;
        const dx = g.x - a.g.x;
        const dy = Math.abs(g.y - a.g.y);
        if (dx >= sp * 0.35 && dx <= sp * 3.8 && dy <= sp * 0.85) {
          // Ensure no barline separates accidental from notehead
          if (barlines.some((b) => b.x > a.g.x && b.x < g.x)) continue;
          const dist = dx + dy * 2;
          if (!bestAcc || dist < bestAcc.dist) {
            bestAcc = { g: a.g, acc: a.cls.acc, alter: a.cls.alter, dist };
          }
        }
      }
      if (bestAcc) {
        accidental = bestAcc.acc;
        alter = bestAcc.alter;
        usedAccs.add(bestAcc.g);
      }

      const noteHead = item.cls.head;
      const existing = clusters.find(
        (c) =>
          c.head === noteHead && ((stem && c.stem === stem) || Math.abs(c.x - g.x) <= sp * 0.75)
      );
      if (existing) {
        existing.notes.push({ g, step, octave, accidental, alter });
        existing.minX = Math.min(existing.minX, g.x);
        existing.maxX = Math.max(existing.maxX, g.x + Math.max(g.width, sp));
      } else {
        clusters.push({
          x: g.x,
          minX: g.x,
          maxX: g.x + Math.max(g.width, sp),
          head: noteHead,
          notes: [{ g, step, octave, accidental, alter }],
          stem,
          base: noteHead === 'whole' ? '1' : noteHead === 'half' ? '2' : '4',
          dots: 0,
          fermata: false,
          tieStart: false,
        });
      }
    }

    // Resolve durations (beams, flags, dots) for every note cluster
    const usedDots = new Set<RawGlyph>();
    for (const c of clusters) {
      if (c.head === 'filled') {
        let beamLevel = 0;
        if (c.stem) {
          beamLevel = countBeamsOnStem(c.stem, beams, sp);
          if (beamLevel === 0) {
            // Check flags near either end of this stem
            for (const f of flagGlyphs) {
              if (f.cls.kind !== 'flag') continue;
              const dx = Math.abs(f.g.x - c.stem.x);
              const nearTip =
                Math.abs(f.g.y - c.stem.yTop) <= sp * 2.2 ||
                Math.abs(f.g.y - c.stem.yBottom) <= sp * 2.2;
              if (dx <= sp * 1.4 && nearTip) {
                beamLevel = Math.max(beamLevel, f.cls.beams);
              }
            }
          }
        }
        c.base = beamLevel >= 3 ? '32' : beamLevel === 2 ? '16' : beamLevel === 1 ? '8' : '4';
      }

      // Match augmentation dots right of the notehead cluster
      for (const d of augDots) {
        if (usedDots.has(d.g)) continue;
        const dx = d.g.x - c.maxX;
        if (dx < -sp * 0.2 || dx > sp * 2.4) continue;
        const nearNoteY = c.notes.some((n) => Math.abs(d.g.y - n.g.y) <= sp * 0.95);
        if (nearNoteY && !barlines.some((b) => b.x > c.x && b.x < d.g.x)) {
          c.dots = Math.min(1, c.dots + 1);
          usedDots.add(d.g);
        }
      }

      // Check fermata directly above/below cluster
      c.fermata = musicItems.some(
        (m) => m.cls.kind === 'fermata' && Math.abs(m.g.x - c.x) <= sp * 1.6
      );
    }

    // Detect ties connecting consecutive same-pitch notes via vector curves
    clusters.sort((a, b) => a.x - b.x);
    for (let i = 0; i + 1 < clusters.length; i++) {
      const curr = clusters[i];
      const next = clusters[i + 1];
      const samePitch =
        curr.notes.length === next.notes.length &&
        curr.notes.every((cn) =>
          next.notes.some((nn) => nn.step === cn.step && nn.octave === cn.octave)
        );
      if (!samePitch) continue;
      const hasTieCurve = curves.some(
        (cv) =>
          Math.abs(cv.x1 - (curr.x + sp * 0.5)) <= sp * 2.2 &&
          Math.abs(cv.x2 - (next.x + sp * 0.3)) <= sp * 2.2 &&
          curr.notes.some((n) => Math.abs((cv.y1 + cv.y2) / 2 - n.g.y) <= sp * 2.2)
      );
      if (hasTieCurve) curr.tieStart = true;
    }

    // Detect triplet numerals ('3') in non-music text centered above/below 3 equal-duration notes
    const tripletMarks = glyphs.filter(
      (g) =>
        !musicFonts.has(g.font) &&
        g.unicode === '3' &&
        g.size >= sp * 1.1 &&
        g.size <= sp * 2.6 &&
        g.x >= staff.leftX &&
        g.x <= staff.rightX &&
        g.y >= staff.bottomY - sp * 4.5 &&
        g.y <= staff.topY + sp * 4.5
    );
    const TRIPLET_BASE_MAP: Readonly<Record<string, string>> = {
      '2': '3',
      '4': '6',
      '8': '12',
      '16': '24',
    };
    const tripletApplied = new Set<NoteCluster>();
    for (const tm of tripletMarks) {
      for (let i = 0; i + 2 < clusters.length; i++) {
        const a = clusters[i];
        const b = clusters[i + 1];
        const c = clusters[i + 2];
        if (tripletApplied.has(a) || tripletApplied.has(b) || tripletApplied.has(c)) continue;
        if (a.base !== b.base || b.base !== c.base || !(a.base in TRIPLET_BASE_MAP)) continue;
        if (barlines.some((bar) => bar.x > a.x && bar.x < c.x)) continue;
        const span = c.x - a.x;
        if (span <= 0 || span > sp * 18) continue;
        const midX = (a.x + c.x) / 2;
        if (
          Math.abs(tm.x - midX) <= Math.max(sp * 1.8, span * 0.28) &&
          Math.abs(b.x - midX) <= span * 0.35
        ) {
          const tBase = TRIPLET_BASE_MAP[a.base];
          a.base = tBase;
          b.base = tBase;
          c.base = tBase;
          tripletApplied.add(a);
          tripletApplied.add(b);
          tripletApplied.add(c);
          break;
        }
      }
    }

    // Build rests with optional augmentation dots
    interface RestEvent {
      x: number;
      base: '1' | '2' | '4' | '8' | '16' | '32';
      dots: number;
      fermata: boolean;
      g: RawGlyph;
    }
    const restEvents: RestEvent[] = restGlyphs.map((item) => {
      const base = item.cls.kind === 'rest' ? item.cls.base : '4';
      let dots = 0;
      for (const d of augDots) {
        if (usedDots.has(d.g)) continue;
        const dx = d.g.x - (item.g.x + Math.max(item.g.width, sp * 0.8));
        if (dx >= -sp * 0.2 && dx <= sp * 2.2 && Math.abs(d.g.y - item.g.y) <= sp * 1.3) {
          dots = 1;
          usedDots.add(d.g);
          break;
        }
      }
      const fermata = musicItems.some(
        (m) => m.cls.kind === 'fermata' && Math.abs(m.g.x - item.g.x) <= sp * 1.6
      );
      return { x: item.g.x, base, dots, fermata, g: item.g };
    });

    // Assemble ordered OmrElementIR stream for this staff (attributes, notes, rests, barlines)
    interface PositionedEl {
      x: number;
      order: number;
      el: OmrElementIR;
    }
    const positioned: PositionedEl[] = [];

    const makeSpan = (x: number, w: number): OmrSourceSpan => ({
      page: pageNumber,
      system: staff.system,
      staff: staff.voice,
      bbox: pdfToTopDownBox(
        x,
        staff.bottomY - sp * 1.5,
        Math.max(w, sp * 1.2),
        staff.topY - staff.bottomY + sp * 3,
        pageHeight
      ),
    });

    // Leading attributes
    positioned.push({
      x: leadingClef?.g.x ?? staff.leftX,
      order: 0,
      el: {
        kind: 'attribute',
        confidence: 1,
        clef: currentClef,
        src: makeSpan(leadingClef?.g.x ?? staff.leftX, sp * 2),
      },
    });
    if (staffKeyFifths !== undefined) {
      positioned.push({
        x: leadingKeyAccs[0]?.g.x ?? (leadingClef?.g.x ?? staff.leftX) + sp * 2,
        order: 1,
        el: {
          kind: 'attribute',
          confidence: 1,
          keyFifths: staffKeyFifths,
          src: makeSpan(keyStartX, Math.max(sp, keyEndX - keyStartX)),
        },
      });
    }
    for (const pt of parsedTimes) {
      positioned.push({
        x: pt.x,
        order: 2,
        el: {
          kind: 'attribute',
          confidence: 1,
          time: { num: pt.num, den: pt.den },
          src: makeSpan(pt.x, sp * 2),
        },
      });
    }

    // Barlines
    for (const bar of barlines) {
      positioned.push({
        x: bar.x,
        order: 10,
        el: {
          kind: 'barline',
          type: bar.type,
          confidence: 1,
          src: makeSpan(bar.x - 1, Math.max(2, bar.rightX - bar.x + 2)),
        },
      });
    }

    // Notes
    for (const c of clusters) {
      const pitches: OmrPitchIR[] = c.notes
        .sort(
          (a, b) => a.octave * 7 + STEPS.indexOf(a.step) - (b.octave * 7 + STEPS.indexOf(b.step))
        )
        .map((n) => ({
          step: n.step,
          alter: n.alter,
          octave: n.octave,
          rawToken: n.accidental,
        }));
      totalNotes++;
      positioned.push({
        x: c.x,
        order: 5,
        el: {
          kind: 'note',
          duration: makeDuration(c.base, c.dots),
          confidence: 1,
          pitch: pitches[0],
          pitches,
          tie: c.tieStart ? 'start' : null,
          tieCount: c.tieStart ? pitches.length : 0,
          fermata: c.fermata || undefined,
          src: makeSpan(c.minX, c.maxX - c.minX),
        },
      });
    }

    // Rests (handle whole-measure rest '1' inside non-4/4 time signatures such as 3/4 -> '2.')
    const activeTime = leadingTime ?? runningTime;
    for (const r of restEvents) {
      let base: string = r.base;
      let dots = r.dots;
      if (base === '1' && dots === 0 && activeTime) {
        // Check if this whole rest is the sole event in its measure
        const leftBarX =
          barlines.filter((b) => b.x < r.x).sort((a, b) => b.x - a.x)[0]?.x ?? staff.leftX;
        const rightBarX =
          barlines.filter((b) => b.x > r.x).sort((a, b) => a.x - b.x)[0]?.x ?? staff.rightX;
        const otherInMeasure =
          clusters.some((c) => c.x > leftBarX && c.x < rightBarX) ||
          restEvents.some((o) => o !== r && o.x > leftBarX && o.x < rightBarX);
        if (!otherInMeasure) {
          const capQuarters = (activeTime.num * 4) / activeTime.den;
          if (Math.abs(capQuarters - 3) < 0.01) {
            base = '2';
            dots = 1;
          } else if (Math.abs(capQuarters - 2) < 0.01) {
            base = '2';
            dots = 0;
          } else if (Math.abs(capQuarters - 1.5) < 0.01) {
            base = '4';
            dots = 1;
          }
        }
      }
      totalRests++;
      positioned.push({
        x: r.x,
        order: 5,
        el: {
          kind: 'rest',
          duration: makeDuration(base, dots),
          confidence: 1,
          fermata: r.fermata || undefined,
          src: makeSpan(r.x, Math.max(r.g.width, sp)),
        },
      });
    }

    positioned.sort((a, b) => a.x - b.x || a.order - b.order);

    const staffMeta: OmrStaffMeta = {
      page: pageNumber,
      system: staff.system,
      staffIndex: staff.voice,
      bbox: staffBbox,
      lineSpacingPx: sp,
      normSpacing: 10,
      partIndex: staff.voice,
    };

    decodedLines.push({
      staff: staffMeta,
      elements: positioned.map((p) => p.el),
    });
  }

  // Require real musical content to accept vector extraction (otherwise fall back to neural OMR)
  if (totalNotes + totalRests === 0) return null;

  // Attach vector tempo indications
  for (const tm of vectorTempos) {
    indications.push({
      id: `pdfvec-tempo-${pageNumber}-${indications.length}`,
      kind: 'tempo',
      status: 'recognized',
      confidence: 1,
      text: tm.text,
      src: { page: pageNumber, system: tm.system, staff: 0, bbox: tm.bbox },
      anchor: {
        system: tm.system,
        measureNumber: tm.system === 0 ? 1 : null,
        x: tm.x,
        at: 'start',
      },
      tempo: {
        beatUnit: tm.beatUnit,
        dots: tm.dots,
        perMinute: tm.perMinute,
        quarterBpm: tm.quarterBpm,
      },
    });
  }

  // Also add text-based navigation indications (D.S. al Coda, To Coda, D.C., Fine)
  for (const tl of textLines) {
    let nav: OmrIndication['navigation'] | undefined;
    if (/\bD\.?\s*S\.?\s*al\s*Coda\b/i.test(tl.text)) nav = 'dalSegnoAlCoda';
    else if (/\bD\.?\s*C\.?\b/i.test(tl.text)) nav = 'daCapo';
    else if (/\b(?:to|a|al)\s+coda\b/i.test(tl.text)) nav = 'toCoda';
    else if (/\bFine\b/i.test(tl.text)) nav = 'fine';
    if (nav) {
      const pdfY = pageHeight - (tl.bbox[1] + tl.bbox[3] / 2);
      const nearest = [...staves].sort(
        (a, b) =>
          Math.abs((a.bottomY + a.topY) / 2 - pdfY) - Math.abs((b.bottomY + b.topY) / 2 - pdfY)
      )[0];
      indications.push({
        id: `pdfvec-textnav-${pageNumber}-${indications.length}`,
        kind: 'navigation',
        navigation: nav,
        status: 'recognized',
        confidence: 1,
        text: tl.text,
        src: {
          page: pageNumber,
          system: nearest?.system ?? 0,
          staff: nearest?.voice ?? 0,
          bbox: tl.bbox,
        },
        anchor: {
          system: nearest?.system ?? 0,
          measureNumber: null,
          x:
            nav === 'dalSegnoAlCoda' || nav === 'daCapo' || nav === 'fine'
              ? tl.bbox[0] + tl.bbox[2]
              : tl.bbox[0] + tl.bbox[2] / 2,
          at: nav === 'dalSegnoAlCoda' || nav === 'daCapo' ? 'end' : 'start',
        },
      });
    }
  }

  // Link Segno / To Coda / D.S. al Coda / Coda when unique
  const codas = indications
    .filter((i) => i.navigation === 'coda')
    .sort((a, b) => a.src.system - b.src.system || a.src.bbox[0] - b.src.bbox[0]);
  const dsList = indications.filter((i) => i.navigation === 'dalSegnoAlCoda');
  const segnos = indications.filter((i) => i.navigation === 'segno');
  if (codas.length === 2 && dsList.length === 1 && segnos.length === 1) {
    codas[0].navigation = 'toCoda';
    dsList[0].targetId = segnos[0].id;
    dsList[0].codaExitId = codas[0].id;
    codas[0].targetId = codas[1].id;
  }

  // Extract primary tempo hint from vector metronome mark
  const firstTempo = vectorTempos[0];
  const hints: Partial<OmrMetadataHints> = {};
  if (firstTempo) {
    hints.tempo = firstTempo.quarterBpm;
    hints.metronomeMark = {
      beatUnit: firstTempo.beatUnit,
      dots: firstTempo.dots,
      perMinute: firstTempo.perMinute,
    };
  }

  return {
    pageNumber,
    pageWidth,
    pageHeight,
    lines: decodedLines,
    indications,
    textLines,
    stavesCount: staves.length,
    systemsCount: new Set(staves.map((s) => s.system)).size,
    notesCount: totalNotes,
    restsCount: totalRests,
    hints,
    metronomeMark: firstTempo
      ? {
          beatUnit: firstTempo.beatUnit,
          dots: firstTempo.dots,
          perMinute: firstTempo.perMinute,
          quarterBpm: firstTempo.quarterBpm,
        }
      : undefined,
  };
}

/**
 * Combines vector extractions across selected PDF pages into a unified OmrScoreIR + hints.
 * Returns null if any selected page failed vector extraction cleanly (so the caller can
 * fall back to raster + neural OMR for scanned/hybrid documents).
 */
export async function extractVectorMusicFromPdfDocument(
  getPage: (pageNumber: number) => Promise<PdfPageLike>,
  selectedPages: number[],
  ops: PdfOpsTable,
  baseHints: OmrMetadataHints = {}
): Promise<VectorPdfResult | null> {
  const allLines: OmrDecodedLine[] = [];
  const allIndications: OmrIndication[] = [];
  const allTextLines: PageTextLine[] = [];
  let stavesDetected = 0;
  let systemsDetected = 0;
  let notesDetected = 0;
  const inheritedClefs = new Map<number, OmrClefIR>();
  let inheritedKeyFifths: number | null = null;
  let inheritedTime: { num: number; den: number } | null = null;
  const mergedHints: OmrMetadataHints = { ...baseHints };
  let extractedPages = 0;

  for (const pageNumber of selectedPages) {
    const page = await getPage(pageNumber);
    const pageRes = await extractVectorMusicFromPdfPage(
      page,
      pageNumber,
      ops,
      inheritedClefs,
      inheritedKeyFifths,
      inheritedTime
    );
    if (!pageRes) continue;
    extractedPages++;
    allLines.push(...pageRes.lines);
    allIndications.push(...pageRes.indications);
    allTextLines.push(...pageRes.textLines);
    stavesDetected += pageRes.stavesCount;
    systemsDetected += pageRes.systemsCount;
    notesDetected += pageRes.notesCount;

    // Carry forward clef, key, time to subsequent pages
    for (const ln of pageRes.lines) {
      for (const el of ln.elements) {
        if (el.kind === 'attribute') {
          if (el.clef) inheritedClefs.set(ln.staff.staffIndex, el.clef);
          if (el.keyFifths !== undefined && inheritedKeyFifths === null)
            inheritedKeyFifths = el.keyFifths;
          if (el.time && !inheritedTime) inheritedTime = el.time;
        }
      }
    }
    if (!mergedHints.tempo && pageRes.hints.tempo) {
      mergedHints.tempo = pageRes.hints.tempo;
    }
    if (!mergedHints.metronomeMark && pageRes.hints.metronomeMark) {
      mergedHints.metronomeMark = pageRes.hints.metronomeMark;
    }
  }

  // Require majority of pages to extract cleanly as vector music and at least 1 note
  if (extractedPages === 0 || notesDetected === 0) return null;
  if (selectedPages.length > 1 && extractedPages < Math.ceil(selectedPages.length * 0.5)) {
    return null;
  }

  const ir = assembleIR(allLines);
  // Assign exact measure numbers to vector indications by matching X against assembled IR measures
  for (const ind of allIndications) {
    if (!ind.anchor) continue;
    const part = ir.parts[ind.src.staff] ?? ir.parts[0];
    if (!part) continue;
    const candidates = part.measures
      .map((m, idx) => {
        if (m.page !== ind.src.page || m.system !== ind.anchor!.system) return null;
        const xs = [
          ...m.events.map((e) => e.src?.bbox[0]).filter((v): v is number => v !== undefined),
          ...(m.barline?.src ? [m.barline.src.bbox[0]] : []),
        ];
        if (!xs.length) return null;
        const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
        return { idx, dist: Math.abs(midX - ind.anchor!.x) };
      })
      .filter((c): c is { idx: number; dist: number } => c !== null)
      .sort((a, b) => a.dist - b.dist);
    if (candidates[0]) {
      ind.anchor.measureNumber = candidates[0].idx + 1;
    }
  }
  ir.indications = allIndications;

  return {
    ir,
    hints: mergedHints,
    indications: allIndications,
    textLines: allTextLines,
    pagesProcessed: extractedPages,
    stavesDetected,
    systemsDetected,
    notesDetected,
  };
}
