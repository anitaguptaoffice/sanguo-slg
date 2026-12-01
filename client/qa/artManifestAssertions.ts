import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import type { ArtManifestV1 } from "../src/engine/artManifest";

export function expectArtPngPair(manifest: ArtManifestV1, root: string, id: string) {
  const matches = manifest.assets.filter(entry => entry.id === id);
  expect(matches, id).toHaveLength(1);
  const [entry] = matches;
  const variants = entry.variants ?? [];
  expect(variants.map(v => v.scale).sort(), id).toEqual([1, 2]);
  for (const { path, scale } of variants) {
    expect(path).toMatch(new RegExp(`^textures/${scale}x/.*\\.png$`));
    const png = readFileSync(join(root, path));
    expect(png.subarray(0, 8).toString("hex"), path).toBe("89504e470d0a1a0a");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], path)
      .toEqual([entry.display_size.w * scale, entry.display_size.h * scale]);
  }
  return entry;
}
