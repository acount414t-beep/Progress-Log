export function hslToHex(h: number, s: number, l: number) {
  s /= 100; l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  return '#' + [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex: string): [number, number, number] {
  const v = String(hex || '').replace('#', '');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

// Dark, saturated colours with no light reds or greens so points stay readable on the map.
const HIGH_CONTRAST_PALETTE = [
  '#1C3FAA', '#E8590C', '#7B2CBF', '#0B7285', '#C2185B', '#212529',
  '#946F00', '#6F4518', '#0050D8', '#9C36B5', '#1864AB',
];
// Hue ranges (degrees) that skip reds (340–20) and yellow-greens/greens (60–160).
const HUE_BANDS: [number, number][] = [[20, 60], [160, 340]];

function whiteContrast(hex: string) {
  const ch = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
  return 1.05 / (lum + 0.05);
}

function bandHue(seed: number) {
  const span = HUE_BANDS.reduce((s, [a, b]) => s + (b - a), 0);
  let offset = (seed * 137.508) % span;
  for (const [a, b] of HUE_BANDS) {
    if (offset < b - a) return a + offset;
    offset -= b - a;
  }
  return HUE_BANDS[0][0];
}

/** A distinct, readable colour for each key, in key order. */
export function distinctPalette<K>(keys: K[]): Map<K, string> {
  const used = new Set<string>();
  const palette = new Map<K, string>();
  keys.forEach((key, index) => {
    let attempt = 0;
    let color = '';
    do {
      const seed = index + attempt * keys.length;
      if (seed < HIGH_CONTRAST_PALETTE.length) color = HIGH_CONTRAST_PALETTE[seed];
      else {
        const sat = 72 + (seed % 3) * 9;
        const hue = bandHue(seed);
        let light = 28 + (Math.floor(seed / 3) % 3) * 6;
        color = hslToHex(hue, sat, light);
        while (whiteContrast(color) < 3.5 && light > 14) {
          light -= 2;
          color = hslToHex(hue, sat, light);
        }
      }
      attempt++;
    } while (used.has(color) && attempt < 50);
    used.add(color);
    palette.set(key, color);
  });
  return palette;
}

export const RIG_COLORS = ['#1971C2', '#E8590C', '#2B8A3E', '#9C36B5', '#E6C200', '#0CA678', '#C2255C', '#5F3DC4'];
export const NO_RIG_COLOR = '#46483F';

export function rigColorAt(index: number) {
  if (index < 0) return NO_RIG_COLOR;
  return index < RIG_COLORS.length ? RIG_COLORS[index] : hslToHex((index * 67) % 360, 60, 45);
}
