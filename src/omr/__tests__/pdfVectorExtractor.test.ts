import { describe, expect, it } from 'vitest';
import {
  classifyMusicGlyph,
  decodeMaestroTempoString,
  extractVectorMusicFromPdfDocument,
  extractVectorMusicFromPdfPage,
  type PdfOperatorListLike,
  type PdfOpsTable,
  type PdfPageLike,
} from '../pdfVectorExtractor';
import { convertOmrIrToScore } from '../omrToScore';

const OPS: PdfOpsTable = {
  save: 10,
  restore: 11,
  transform: 12,
  setLineWidth: 2,
  beginText: 31,
  endText: 32,
  setFont: 37,
  setCharSpacing: 33,
  setWordSpacing: 34,
  setHScale: 35,
  setLeading: 36,
  setTextMatrix: 42,
  moveText: 40,
  setLeadingMoveText: 41,
  nextLine: 43,
  showText: 44,
  showSpacedText: 45,
  constructPath: 91,
  stroke: 20,
  fill: 22,
  eoFill: 23,
  fillStroke: 24,
  eoFillStroke: 25,
};

function buildOpBuilder() {
  const fnArray: number[] = [];
  const argsArray: unknown[] = [];
  const push = (fn: number, args: unknown[]) => {
    fnArray.push(fn);
    argsArray.push(args);
  };
  return {
    push,
    line(x1: number, y1: number, x2: number, y2: number, lw = 0.6) {
      push(OPS.setLineWidth, [lw]);
      push(OPS.constructPath, [OPS.stroke, [new Float32Array([0, x1, y1, 1, x2, y2])]]);
    },
    rectFill(x1: number, y1: number, x2: number, y2: number) {
      push(OPS.constructPath, [
        OPS.fill,
        [new Float32Array([0, x1, y1, 1, x2, y1, 1, x2, y2, 1, x1, y2, 4])],
      ]);
    },
    curve(x1: number, y1: number, cx: number, cy: number, x2: number, y2: number) {
      push(OPS.constructPath, [
        OPS.fill,
        [
          new Float32Array([
            0,
            x1,
            y1,
            2,
            cx,
            cy,
            cx,
            cy,
            x2,
            y2,
            2,
            cx,
            cy - 1.2,
            cx,
            cy - 1.2,
            x1,
            y1,
            4,
          ]),
        ],
      ]);
    },
    glyph(
      font: string,
      size: number,
      x: number,
      y: number,
      unicode: string,
      width = 319,
      originalCharCode?: number
    ) {
      push(OPS.beginText, []);
      push(OPS.setFont, [font, size]);
      push(OPS.setTextMatrix, [new Float32Array([1, 0, 0, 1, x, y])]);
      push(OPS.showText, [
        [
          {
            unicode,
            width,
            originalCharCode: originalCharCode ?? unicode.charCodeAt(0),
          },
        ],
      ]);
      push(OPS.endText, []);
    },
    text(font: string, size: number, x: number, y: number, str: string, charWidth = 450) {
      push(OPS.beginText, []);
      push(OPS.setFont, [font, size]);
      push(OPS.setTextMatrix, [new Float32Array([1, 0, 0, 1, x, y])]);
      push(OPS.showText, [
        [...str].map((ch) => ({
          unicode: ch,
          width: charWidth,
          originalCharCode: ch.charCodeAt(0),
        })),
      ]);
      push(OPS.endText, []);
    },
    toPage(width = 612, height = 792): PdfPageLike {
      const opList: PdfOperatorListLike = { fnArray, argsArray };
      return {
        getViewport: () => ({ width, height, transform: [1, 0, 0, -1, 0, height] }),
        getOperatorList: async () => opList,
      };
    },
  };
}

describe('pdfVectorExtractor', () => {
  it('decodes Maestro MacRoman Option+digit tempo strings accurately', () => {
    expect(decodeMaestroTempoString('»¡™™')).toBe('=122');
    expect(decodeMaestroTempoString('»ªº')).toBe('=90');
    expect(decodeMaestroTempoString('»§º')).toBe('=60');
    expect(decodeMaestroTempoString('»¡º∞')).toBe('=105');
    expect(decodeMaestroTempoString('»•¶£¢')).toBe('=8734');
  });

  it('classifies SMuFL, Maestro, and shifted-ToUnicode music glyphs', () => {
    // SMuFL
    expect(classifyMusicGlyph('\uE050', undefined, 700, true)).toEqual({
      kind: 'clef',
      sign: 'G',
      line: 2,
    });
    expect(classifyMusicGlyph('\uE062', undefined, 700, true)).toEqual({
      kind: 'clef',
      sign: 'F',
      line: 4,
    });
    expect(classifyMusicGlyph('\uE0A4', undefined, 320, true)).toEqual({
      kind: 'notehead',
      head: 'filled',
    });
    expect(classifyMusicGlyph('\uE0A3', undefined, 320, true)).toEqual({
      kind: 'notehead',
      head: 'half',
    });
    expect(classifyMusicGlyph('\uE262', undefined, 240, true)).toEqual({
      kind: 'accidental',
      acc: '#',
      alter: 1,
    });
    expect(classifyMusicGlyph('\uECA5', undefined, 320, true)).toEqual({
      kind: 'metronome-note',
      unit: 'q',
    });

    // Maestro legacy
    expect(classifyMusicGlyph('\u0153', 156, 319, true)).toEqual({
      kind: 'notehead',
      head: 'filled',
    });
    expect(classifyMusicGlyph('\u02D9', 250, 328, true)).toEqual({
      kind: 'notehead',
      head: 'half',
    });
    expect(classifyMusicGlyph('?', 63, 723, true)).toEqual({ kind: 'clef', sign: 'F', line: 4 });
    expect(classifyMusicGlyph('\u2211', 135, 319, true)).toEqual({ kind: 'rest', base: '1' });

    // Shifted-ToUnicode (e.g. iLovePDF converter shifting Unicode by -1 while keeping cc and Maestro width)
    expect(classifyMusicGlyph('%', 38, 709, true)).toEqual({ kind: 'clef', sign: 'G', line: 2 });
    expect(classifyMusicGlyph('\u2200', 35, 236, true)).toEqual({
      kind: 'accidental',
      acc: '#',
      alter: 1,
    });
    expect(classifyMusicGlyph('\u2212', 46, 155, true)).toEqual({ kind: 'dot' });
    expect(classifyMusicGlyph('\u03D6', 119, 421, true)).toEqual({
      kind: 'notehead',
      head: 'whole',
    });
  });

  it('extracts exact bass-clef pitches, 4 sharps, 3/4 meter, dotted halfs, whole-measure rest, printed natural, and Maestro BPM', async () => {
    const b = buildOpBuilder();
    const sp = 5;
    const bottomY = 640; // G2
    // 5 staff lines: 640 (G2), 645 (B2), 650 (D3), 655 (F3), 660 (A3)
    for (let l = 0; l < 5; l++) {
      b.line(60, bottomY + l * sp, 550, bottomY + l * sp);
    }
    // Maestro tempo mark above staff: q »¡™™ (= 122)
    b.glyph('f_music', 14, 90, 682, 'q', 331, 113);
    b.text('f_music', 24, 95, 682, '»¡™™', 260);

    // Clef F4, 4 sharps (E major), 3/4 time signature
    b.glyph('f_music', 20, 70, 655, '?', 723, 63);
    b.glyph('f_music', 20, 90, 655, '#', 236, 35);
    b.glyph('f_music', 20, 96, 647.5, '#', 236, 35);
    b.glyph('f_music', 20, 102, 657.5, '#', 236, 35);
    b.glyph('f_music', 20, 108, 650, '#', 236, 35);
    b.glyph('f_music', 20, 122, 655, '3', 376, 51);
    b.glyph('f_music', 20, 122, 645, '4', 415, 52);

    // Measure 1: whole-measure rest ∑ (becomes dotted half rest in 3/4)
    b.glyph('f_music', 20, 165, 650, '\u2211', 319, 135);
    b.line(210, bottomY, 210, bottomY + 4 * sp);

    // Measure 2: E3 dotted half (y = 652.5 = 5 half-spaces above G2)
    b.glyph('f_music', 20, 235, 652.5, '\u02D9', 328, 250);
    b.line(235, 635, 235, 652.5); // stem down
    b.glyph('f_music', 20, 244, 652.5, '.', 155, 46);
    b.line(290, bottomY, 290, bottomY + 4 * sp);

    // Measure 3: B2 quarter, C3 quarter, G3n (printed natural) quarter
    b.glyph('f_music', 20, 310, 645, '\u0153', 319, 156); // B2
    b.line(316, 645, 316, 663);
    b.glyph('f_music', 20, 350, 647.5, '\u0153', 319, 156); // C3
    b.line(356, 647.5, 356, 665);
    b.glyph('f_music', 20, 392, 657.5, 'n', 198, 110); // natural accidental
    b.glyph('f_music', 20, 400, 657.5, '\u0153', 319, 156); // G3n
    b.line(400, 640, 400, 657.5);
    b.line(445, bottomY, 445, bottomY + 4 * sp, 1.8); // final barline

    const result = await extractVectorMusicFromPdfDocument(async () => b.toPage(), [1], OPS, {
      title: 'Test QDRT',
    });
    expect(result).not.toBeNull();
    const conv = convertOmrIrToScore(result!.ir, result!.hints);
    const score = conv.score;

    expect(score.staves[0].clef).toBe('bass');
    expect(score.keySignature).toBe('E');
    expect(score.timeSignature).toEqual({ beats: 3, beatType: 4 });
    expect(score.tempo).toBe(122);
    expect(score.metronomeMark).toEqual({ beatUnit: 'q', dots: 0, perMinute: 122 });
    expect(score.staves[0].measures).toHaveLength(3);

    // Measure 1: dotted half rest
    expect(score.staves[0].measures[0].items).toEqual([
      expect.objectContaining({ type: 'rest', duration: 'h', isDotted: true }),
    ]);
    // Measure 2: E3 dotted half
    expect(score.staves[0].measures[1].items).toEqual([
      expect.objectContaining({
        type: 'note',
        pitch: { step: 'E', octave: 3, accidental: null },
        duration: 'h',
        isDotted: true,
      }),
    ]);
    // Measure 3: B2, C3, G3n quarters
    expect(
      score.staves[0].measures[2].items.map((it) => ({
        step: it.pitch?.step,
        octave: it.pitch?.octave,
        acc: it.pitch?.accidental,
        dur: it.duration,
      }))
    ).toEqual([
      { step: 'B', octave: 2, acc: null, dur: 'q' },
      { step: 'C', octave: 3, acc: null, dur: 'q' },
      { step: 'G', octave: 3, acc: 'n', dur: 'q' },
    ]);
  });

  it('extracts beamed 8ths, chords, high-note downward stems without false barlines, triplets, and ties', async () => {
    const b = buildOpBuilder();
    const sp = 5;
    const bottomY = 640; // E4 in treble clef
    for (let l = 0; l < 5; l++) {
      b.line(50, bottomY + l * sp, 560, bottomY + l * sp);
    }
    b.glyph('f_music', 20, 62, 645, '&', 709, 38); // G2 treble clef
    b.glyph('f_music', 20, 88, 650, 'c', 422, 99); // Common time 4/4

    // Measure 1: two beamed 8ths (F5 with stem reaching exact bottomY — must NOT become a barline!) + chord (C5+E5) half note
    // F5 is at y = bottomY + 4*sp = 660; stem from 660 down to 640 (same vertical range as a barline!)
    b.glyph('f_music', 20, 120, 660, '\u0153', 319, 156); // F5
    b.line(120, 640, 120, 660); // attached to notehead left edge!
    b.glyph('f_music', 20, 145, 655, '\u0153', 319, 156); // D5
    b.line(145, 640, 145, 655);
    b.rectFill(119.5, 639.5, 145.5, 642); // single beam -> 8th notes

    // Half note chord C5 (652.5) + E5 (657.5) sharing stem
    b.glyph('f_music', 20, 185, 652.5, '\u02D9', 328, 250);
    b.glyph('f_music', 20, 185, 657.5, '\u02D9', 328, 250);
    b.line(185, 636, 185, 657.5);

    // Quarter note G4 (645) tied across barline
    b.glyph('f_music', 20, 235, 645, '\u0153', 319, 156);
    b.line(241.5, 645, 241.5, 662);
    b.line(265, bottomY, 265, bottomY + 4 * sp); // barline between m1 and m2
    b.curve(238, 643, 263, 639, 288, 643); // tie curve G4 -> G4

    // Measure 2: G4 quarter (tie target) + quarter-note triplet (A4, B4, C5) + G4 quarter
    b.glyph('f_music', 20, 285, 645, '\u0153', 319, 156);
    b.line(291.5, 645, 291.5, 662);
    b.glyph('f_music', 20, 330, 647.5, '\u0153', 319, 156); // A4
    b.line(336.5, 647.5, 336.5, 665);
    b.glyph('f_music', 20, 355, 650, '\u0153', 319, 156); // B4
    b.line(355, 633, 355, 650);
    b.glyph('f_music', 20, 380, 652.5, '\u0153', 319, 156); // C5
    b.line(380, 635, 380, 652.5);
    b.text('f_text', 9, 354, 672, '3', 500); // triplet numeral centered over A4-B4-C5
    b.glyph('f_music', 20, 425, 645, '\u0153', 319, 156); // G4
    b.line(431.5, 645, 431.5, 662);
    b.line(470, bottomY, 470, bottomY + 4 * sp);

    const result = await extractVectorMusicFromPdfDocument(async () => b.toPage(), [1], OPS);
    expect(result).not.toBeNull();
    const conv = convertOmrIrToScore(result!.ir, result!.hints);
    const measures = conv.score.staves[0].measures;

    expect(measures).toHaveLength(2);
    // Measure 1: F5:8, D5:8, [C5,E5]:h, G4:q (tied)
    expect(measures[0].items.map((it) => it.duration)).toEqual(['8', '8', 'h', 'q']);
    expect(measures[0].items[0].pitch).toEqual({ step: 'F', octave: 5, accidental: null });
    expect(measures[0].items[2].pitches).toEqual([
      { step: 'C', octave: 5, accidental: null },
      { step: 'E', octave: 5, accidental: null },
    ]);
    expect(measures[0].items[3].isTied).toBe(true);

    // Measure 2: G4:q, A4:q(3), B4:q(3), C5:q(3), G4:q
    expect(measures[1].items[1].tuplet).toEqual({ actual: 3, normal: 2 });
    expect(measures[1].items[2].tuplet).toEqual({ actual: 3, normal: 2 });
    expect(measures[1].items[3].tuplet).toEqual({ actual: 3, normal: 2 });
  });

  it('returns null cleanly for scanned/image-only PDF pages without vector staves', async () => {
    const b = buildOpBuilder();
    // Image-only page with no vector staves or music glyphs
    b.text('f_text', 18, 200, 740, 'Scanned Score Title');
    const res = await extractVectorMusicFromPdfPage(b.toPage(), 1, OPS);
    expect(res).toBeNull();
  });
});
