import zlib from "node:zlib";

/** Minimal decoder: 8-bit, non-interlaced. Returns RGBA. */
export function decodePng(file) {
  let pos = 8;
  let width, height, colorType, palette, transparency;
  const chunks = [];
  while (pos < file.length) {
    const length = file.readUInt32BE(pos);
    const type = file.toString("latin1", pos + 4, pos + 8);
    const body = file.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      colorType = body[9];
      if (body[8] !== 8 || body[12] !== 0) throw new Error("Unsupported PNG");
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") chunks.push(body);
    pos += 12 + length;
  }
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const stride = width * bpp;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; ++y) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; ++i) {
      const a = i >= bpp ? px[y * stride + i - bpp] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = y && i >= bpp ? px[(y - 1) * stride + i - bpp] : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const [pa, pb, pc] = [a, b, c].map((v) => Math.abs(p - v));
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + i] = raw[y * (stride + 1) + 1 + i] + predicted;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; ++i) {
    const s = i * bpp;
    let rgba;
    if (colorType === 6) rgba = px.subarray(s, s + 4);
    else if (colorType === 2) rgba = [px[s], px[s + 1], px[s + 2], 255];
    else if (colorType === 4) rgba = [px[s], px[s], px[s], px[s + 1]];
    else if (colorType === 0) rgba = [px[s], px[s], px[s], 255];
    else {
      const p = px[s];
      rgba = [...palette.subarray(p * 3, p * 3 + 3), transparency?.[p] ?? 255];
    }
    data.set(rgba, i * 4);
  }
  return { width, height, channels: 4, data };
}
