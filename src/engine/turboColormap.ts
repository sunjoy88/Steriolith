/**
 * Google Turbo Colormap (Anton Mikhailov, 2019)
 * 6th-order polynomial approximation mapped to a 256-entry RGB lookup table.
 * Used for both the live Capture Studio Depth Heatmap overlay (0.3m - 2.0m)
 * and the 3D Model Inspector 16-bit depth visualization shader.
 */

const kRedVec4 = [0.13572138, 4.6153926, -42.66032258, 132.13108234];
const kGreenVec4 = [0.09140261, 2.19418839, 4.84296658, -14.18503333];
const kBlueVec4 = [0.1066733, 12.64194608, -60.58204836, 110.36276771];
const kRedVec2 = [-152.94239396, 59.28637943];
const kGreenVec2 = [4.27729857, 2.82956604];
const kBlueVec2 = [-89.90310912, 27.34824973];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function evalTurboRgb(t: number): [number, number, number] {
  const x = clamp01(t);
  const x2 = x * x;
  const x3 = x2 * x;
  const x4 = x2 * x2;
  const x5 = x4 * x;

  const r = clamp01(
    kRedVec4[0] +
      kRedVec4[1] * x +
      kRedVec4[2] * x2 +
      kRedVec4[3] * x3 +
      kRedVec2[0] * x4 +
      kRedVec2[1] * x5
  );
  const g = clamp01(
    kGreenVec4[0] +
      kGreenVec4[1] * x +
      kGreenVec4[2] * x2 +
      kGreenVec4[3] * x3 +
      kGreenVec2[0] * x4 +
      kGreenVec2[1] * x5
  );
  const b = clamp01(
    kBlueVec4[0] +
      kBlueVec4[1] * x +
      kBlueVec4[2] * x2 +
      kBlueVec4[3] * x3 +
      kBlueVec2[0] * x4 +
      kBlueVec2[1] * x5
  );

  return [r, g, b];
}

/** Precomputed 256 x 3 Uint8 LUT for zero-allocation real-time pixel shading */
export const TURBO_LUT_U8 = new Uint8Array(256 * 3);

for (let i = 0; i < 256; i++) {
  const [r, g, b] = evalTurboRgb(i / 255);
  TURBO_LUT_U8[i * 3] = Math.round(r * 255);
  TURBO_LUT_U8[i * 3 + 1] = Math.round(g * 255);
  TURBO_LUT_U8[i * 3 + 2] = Math.round(b * 255);
}

/** Maps a metric depth in meters [0.3m, 2.0m] to Turbo LUT index (near = warm red, far = cool blue) */
export function depthMetersToTurboIndex(depthM: number, minM = 0.3, maxM = 2.0): number {
  const norm = 1 - clamp01((depthM - minM) / Math.max(0.001, maxM - minM));
  return Math.round(norm * 255);
}
