import { describe, expect, it } from 'vitest';
import {
  classDisplayName,
  classFromLabel,
  colorForClass,
  hexToRgba,
  strokeAndFillForClass,
  textColorForClass,
} from './colorByClass';

describe('classFromLabel', () => {
  it('decodes the 1000*class+instance convention', () => {
    expect(classFromLabel('1011')).toBe(1);
    expect(classFromLabel('2001')).toBe(2);
    expect(classFromLabel('9999')).toBe(9);
  });

  it('returns null for a non-numeric or empty label', () => {
    expect(classFromLabel('')).toBeNull();
    expect(classFromLabel('   ')).toBeNull();
    expect(classFromLabel('not-a-number')).toBeNull();
  });

  it('treats a small raw value as class 0, not "no class"', () => {
    // 1..999 decodes to class 0 under the convention -- callers that don't
    // want that (e.g. mask import) guard against it themselves, this
    // function just decodes faithfully
    expect(classFromLabel('7')).toBe(0);
  });
});

describe('classDisplayName', () => {
  it('names every documented class', () => {
    expect(classDisplayName(1)).toBe('cell');
    expect(classDisplayName(0)).toBe('background');
  });

  it('falls back to a generic label for an unknown class id', () => {
    expect(classDisplayName(999)).toBe('class 999');
  });
});

describe('colorForClass', () => {
  it('is a stable, deterministic hex color per class', () => {
    const color = colorForClass(1);
    expect(color).toMatch(/^#[0-9a-f]{6}$/);
    expect(colorForClass(1)).toBe(color);
  });

  it('gives every class its own color (no accidental collisions)', () => {
    const colors = new Set([0, 1, 2, 3, 4, 5, 6, 10, 11, 12].map(colorForClass));
    expect(colors.size).toBe(10);
  });

  it('falls back to a fixed gray for an out-of-range class id', () => {
    expect(colorForClass(999)).toBe(colorForClass(1000));
  });
});

describe('hexToRgba', () => {
  it('converts a hex color and alpha into an rgba() string', () => {
    expect(hexToRgba('#ff0000', 0.5)).toBe('rgba(255,0,0,0.5)');
  });
});

describe('strokeAndFillForClass', () => {
  it('derives a translucent fill from the same stroke color', () => {
    const { stroke, fill } = strokeAndFillForClass(1, 0.2);
    expect(fill).toBe(hexToRgba(stroke, 0.2));
  });
});

describe('textColorForClass', () => {
  it('picks a readable text color against a light background', () => {
    expect(textColorForClass(0)).toBe('#000'); // background class is white
  });

  it('picks a readable text color against a dark background', () => {
    expect(textColorForClass(1)).toBe('#fff'); // cell class is deep red
  });
});
