// Creates the file that is used to recognize items in the Ritual window.
//
//   node overlay/build-icons.mjs [cache folder]
//
// The release workflow runs it on every build, so items that were added by an
// official release are recognized too.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { decodePng } from "./png.mjs";

const root = path.join(import.meta.dirname, "..");
const cacheDir = process.argv[2];
const ICON_CELL = 47;

// recognizer and this script must resize images in the same way
const { build } = createRequire(path.join(root, "main/package.json"))("esbuild");
const bundle = await build({
  stdin: {
    contents: 'export * from "./icon-bank"; export * from "./pixels";',
    resolveDir: path.join(root, "main/src/vision/ritual"),
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { CELL, CELL_BACKGROUND, encodeIconBank, resample } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`
);

const items = (
  await fs.readFile(
    path.join(root, "renderer/public/data/en/items.ndjson"),
    "utf8",
  )
)
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter(
    ({ refName, namespace, icon }) =>
      refName &&
      namespace !== "GEM" &&
      icon?.startsWith("https://web.poecdn.com/"),
  );

const byIcon = new Map();
for (const { icon, namespace, refName, w = 1, h = 1 } of items) {
  let entry = byIcon.get(icon);
  if (!entry) byIcon.set(icon, (entry = { w, h, names: [] }));
  if (!entry.names.some((n) => n.ns === namespace && n.refName === refName)) {
    entry.names.push({ ns: namespace, refName });
  }
}

const icons = [];
const queue = Array.from(byIcon.entries());
let failed = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (let next; (next = queue.shift()); ) {
      const [url, { w, h, names }] = next;
      const png = await download(url);
      if (!png) {
        failed += 1;
        console.warn("not available:", url);
        continue;
      }
      const image = decodePng(png);
      for (const size of possibleSizes(image, w, h)) {
        icons.push({ url, ...size, names, rgb: draw(image, size) });
      }
    }
  }),
);
if (failed > byIcon.size * 0.02) {
  throw new Error(`${failed} of ${byIcon.size} icons are not available`);
}

icons.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : a.w * a.h - b.w * b.h));
const file = path.join(root, "renderer/public/data/ritual-icons.bin");
await fs.writeFile(file, encodeIconBank(icons));
console.log(`${icons.length} icons, ${(await fs.stat(file)).size} bytes`);

/** Size in the data is not always the size of the picture */
function possibleSizes({ width, height }, w, h) {
  const sizes = [{ w, h }];
  const scale = width % 64 === 0 && height % 64 === 0 ? 64 : ICON_CELL;
  const own = { w: Math.round(width / scale), h: Math.round(height / scale) };
  const isSmall = own.w >= 1 && own.h >= 1 && own.w <= 2 && own.h <= 4;
  if (isSmall && (own.w !== w || own.h !== h)) sizes.push(own);
  return sizes;
}

function draw(image, { w, h }) {
  const width = w * CELL;
  const height = h * CELL;
  // keep proportions, the game draws an icon in the center
  const scale = Math.min(width / image.width, height / image.height);
  const drawn = {
    width: Math.round(image.width * scale),
    height: Math.round(image.height * scale),
  };
  const left = Math.floor((width - drawn.width) / 2);
  const top = Math.floor((height - drawn.height) / 2);

  const premultiplied = new Float32Array(image.data.length);
  for (let i = 0; i < premultiplied.length; i += 4) {
    const alpha = image.data[i + 3] / 255;
    for (let c = 0; c < 3; ++c) {
      premultiplied[i + c] =
        image.data[i + c] * alpha + CELL_BACKGROUND[c] * (1 - alpha);
    }
  }
  const rgb = resample(
    { ...image, data: premultiplied },
    { x: 0, y: 0, width: image.width, height: image.height },
    drawn.width,
    drawn.height,
    3,
  );
  const out = new Uint8Array(width * height * 3);
  for (let i = 0; i < out.length; ++i) out[i] = CELL_BACKGROUND[i % 3];
  for (let y = 0; y < drawn.height; ++y) {
    const row = rgb.subarray(y * drawn.width * 3, (y + 1) * drawn.width * 3);
    out.set(row.map(Math.round), ((top + y) * width + left) * 3);
  }
  return out;
}

async function download(url) {
  const cached =
    cacheDir &&
    path.join(
      cacheDir,
      crypto.createHash("md5").update(url).digest("hex") + ".png",
    );
  if (cached) {
    const file = await fs.readFile(cached).catch(() => null);
    if (file) return file;
  }
  for (let attempt = 0; attempt < 3; ++attempt) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (response.status === 404) return null;
      if (response.ok) {
        const file = Buffer.from(await response.arrayBuffer());
        if (cached) await fs.writeFile(cached, file);
        return file;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  return null;
}
