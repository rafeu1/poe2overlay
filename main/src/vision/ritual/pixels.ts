export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Pixels {
  width: number;
  height: number;
  /** interleaved */
  channels: number;
  data: ArrayLike<number>;
}

/**
 * Every output pixel is an average of the area it covers, `rect` may have
 * fractional coordinates. Only first `outChannels` channels are kept.
 */
export function resample(
  src: Pixels,
  rect: Rect,
  outWidth: number,
  outHeight: number,
  outChannels: number,
): Float32Array {
  const out = new Float32Array(outWidth * outHeight * outChannels);
  const columns = spans(rect.x, rect.width, outWidth, src.width);
  const rows = spans(rect.y, rect.height, outHeight, src.height);
  const { data, channels, width } = src;

  let pos = 0;
  for (const row of rows) {
    for (const column of columns) {
      let total = 0;
      for (let i = 0; i < row.weights.length; ++i) {
        let idx = ((row.start + i) * width + column.start) * channels;
        for (const columnWeight of column.weights) {
          const weight = columnWeight * row.weights[i];
          total += weight;
          for (let c = 0; c < outChannels; ++c) {
            out[pos + c] += data[idx + c] * weight;
          }
          idx += channels;
        }
      }
      for (let c = 0; c < outChannels; ++c) {
        out[pos + c] /= total || 1;
      }
      pos += outChannels;
    }
  }
  return out;
}

function spans(offset: number, length: number, count: number, limit: number) {
  const step = length / count;
  return Array.from({ length: count }, (_, i) => {
    let from = offset + i * step;
    let to = from + step;
    if (step < 1) {
      // upscaling, blend two closest pixels
      const center = (from + to) / 2;
      from = center - 0.5;
      to = center + 0.5;
    }
    const start = clamp(Math.floor(from), 0, limit - 1);
    const end = clamp(Math.ceil(to), start + 1, limit);
    const weights: number[] = [];
    for (let p = start; p < end; ++p) {
      weights.push(Math.max(Math.min(p + 1, to) - Math.max(p, from), 1e-6));
    }
    return { start, weights };
  });
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Subtracts the mean and scales to a unit length, so that a dot product of two
 * results is their correlation (-1..1). Brightness and contrast don't matter,
 * which is why items greyed out by the game are still recognized.
 */
export function normalize(values: Float32Array, mask: Uint8Array) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; ++i) {
    if (!mask[i]) continue;
    sum += values[i];
    count += 1;
  }
  const mean = sum / count;
  let squares = 0;
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; ++i) {
    if (!mask[i]) continue;
    out[i] = values[i] - mean;
    squares += out[i] * out[i];
  }
  const norm = Math.sqrt(squares) || 1;
  for (let i = 0; i < out.length; ++i) out[i] /= norm;
  return out;
}

export function dot(a: Float32Array, b: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; ++i) sum += a[i] * b[i];
  return sum;
}

export function toGray(rgb: ArrayLike<number>): Float32Array {
  const out = new Float32Array(rgb.length / 3);
  for (let i = 0; i < out.length; ++i) {
    out[i] =
      0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
  }
  return out;
}
