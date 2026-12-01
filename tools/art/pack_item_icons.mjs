// node tools/art/pack_item_icons.mjs <directory of transparent ID.png masters> <item ID> [...]
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const requireClient = createRequire(new URL("../../client/package.json", import.meta.url));
const { chromium } = requireClient("playwright");
const artDir = fileURLToPath(new URL("../../client/public/assets/art/v1/", import.meta.url));
const [masterDir, ...ids] = process.argv.slice(2);
if (!masterDir || !ids.length || ids.some(id => !/^\d+$/.test(id))) {
  throw new Error("Provide a master PNG directory followed by the item IDs to package.");
}
const manifest = JSON.parse(readFileSync(join(artDir, "manifest.json"), "utf8"));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  for (const id of ids) {
    const asset = manifest.assets.find(entry => entry.id === `item.icon.${id}.v1`);
    if (asset?.kind !== "icon") throw new Error(`Missing item icon in production manifest: ${id}`);
    const png = readFileSync(join(masterDir, id + ".png")).toString("base64");
    const packed = await page.evaluate(async ({ png, variants }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      if (Math.min(image.width, image.height) < 128) throw new Error("Master is smaller than the 2x texture");
      const master = document.createElement("canvas");
      master.width = image.width;
      master.height = image.height;
      const source = master.getContext("2d");
      source.drawImage(image, 0, 0);
      const pixels = source.getImageData(0, 0, image.width, image.height).data;
      let left = image.width, top = image.height, right = -1, bottom = -1, clear = 0;
      for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
          const alpha = pixels[(y * image.width + x) * 4 + 3];
          if (!alpha) clear++;
          if (alpha < 12) continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      if (!clear || right < left) throw new Error("Master requires a visible object on a transparent background");
      const w = right - left + 1, h = bottom - top + 1;
      return variants.map(({ scale }) => {
        const size = 64 * scale;
        const ratio = 56 * scale / Math.max(w, h);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        const dw = Math.round(w * ratio), dh = Math.round(h * ratio);
        ctx.drawImage(master, left, top, w, h, Math.floor((size - dw) / 2), Math.floor((size - dh) / 2), dw, dh);
        return canvas.toDataURL("image/png").split(",")[1];
      });
    }, { png, variants: asset.variants });
    asset.variants.forEach((variant, i) => {
      writeFileSync(join(artDir, variant.path), Buffer.from(packed[i], "base64"));
    });
  }
} finally {
  await browser.close();
}
