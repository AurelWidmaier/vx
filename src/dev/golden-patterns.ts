/** Muster der Golden-Szenen als 8-bit-RGBA – dieselben Ganzzahl-Formeln wie `examples/golden.rs`. */
export function goldenPattern(name: string, w: number, h: number): Uint8ClampedArray {
  const scale = (v: number, max: number) =>
    Math.floor((v * 255 + Math.floor((max - 1) / 2)) / (max - 1));
  const bars: [number, number, number][] = [
    [235, 235, 235],
    [235, 235, 16],
    [16, 235, 235],
    [16, 235, 16],
    [235, 16, 235],
    [235, 16, 16],
    [16, 16, 235],
    [16, 16, 16],
  ];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let px: [number, number, number];
      if (name === "ramp") {
        const v = scale(x, w);
        px = [v, v, v];
      } else if (name === "bars") {
        px = bars[Math.floor((x * 8) / w)];
      } else if (name === "checker") {
        px = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 1 ? [230, 40, 40] : [20, 90, 200];
      } else {
        px = [scale(x, w), scale(y, h), 128];
      }
      const o = (y * w + x) * 4;
      out[o] = px[0];
      out[o + 1] = px[1];
      out[o + 2] = px[2];
      out[o + 3] = 255;
    }
  }
  return out;
}
