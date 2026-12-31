import type { FocusTarget } from '@lifting-logbook/types';
import { focusAreaKey } from '@lifting-logbook/view-models/focus';

import type { Theme } from '../theme';

/**
 * `oklch(L C H)` as `#rrggbb`, or the color unchanged when it isn't one. The design tokens keep the
 * focus areas' colors in oklch, which React Native can't draw (`packages/design-tokens`), so the
 * phone converts them: OKLab to linear sRGB (Björn Ottosson, "A perceptual color space for image
 * processing", 2020, https://bottosson.github.io/posts/oklab/), then the sRGB transfer curve.
 */
export function oklchToHex(color: string): string {
  const match = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(color);
  if (!match) return color;
  const [l, c, h] = [Number(match[1]), Number(match[2]), (Number(match[3]) * Math.PI) / 180];
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return `#${linear
    .map((v) => {
      const clipped = Math.min(1, Math.max(0, v));
      const srgb = clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * clipped ** (1 / 2.4) - 0.055;
      return Math.round(srgb * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;
}

/** A focus block's dot color, as the web's `focusAreaColor`: every strength quality shares one (#2306). */
export function areaColor(theme: Theme, area: FocusTarget): string {
  return oklchToHex(theme[`colorArea${focusAreaKey(area)}`]);
}
