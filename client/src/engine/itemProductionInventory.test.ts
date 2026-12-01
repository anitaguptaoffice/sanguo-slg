// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ArtAssetMeta, ArtManifestV1 } from "./artManifest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../public/assets/art/v1");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")) as ArtManifestV1;
const catalog = JSON.parse(readFileSync(new URL("../../../spec/data/generated/catalog.json", import.meta.url), "utf8")) as {
  items: { item_cfg_id: number }[];
};
// The truce and campaign migrations also define player inventory items.
const expected = [...catalog.items.map((item) => item.item_cfg_id), 2050, 2060, 2061]
  .map((id) => `item.icon.${id}.v1`).sort();
function validate(items: ArtAssetMeta[]) {
  expect(items.map((a) => a.id).sort()).toEqual(expected);
  for (const a of items) {
    const id = a.id.split(".")[2];
    expect(a.kind).toBe("icon");
    expect(a.display_size).toEqual({ w: 64, h: 64 });
    expect(a.anchor).toEqual({ x: 32, y: 32 });
    expect(a.anchor_unit).toBe("pixels");
    expect(a.variants).toEqual([1, 2].map((scale) => ({ scale, path: `textures/${scale}x/items/${id}.png` })));
  }
}
const fixture = (): ArtAssetMeta[] => expected.map((id) => ({
  id, kind: "icon", display_size: { w: 64, h: 64 }, anchor: { x: 32, y: 32 }, anchor_unit: "pixels",
  variants: [1, 2].map((scale) => ({ scale: scale as 1 | 2, path: `textures/${scale}x/items/${id.split(".")[2]}.png` })),
}));
describe("original item production inventory", () => {
  it("ships both PNG scales for every configured inventory item", () => {
    const assets = manifest.assets;
    expect(new Set(assets.map((a) => a.id)).size).toBe(assets.length);
    const items = assets.filter((a) => a.id.startsWith("item.icon."));
    validate(items);
    for (const asset of items) {
      for (const variant of asset.variants ?? []) {
        const png = readFileSync(join(root, variant.path));
        expect(png.subarray(1, 4).toString()).toBe("PNG");
        expect(png.readUInt32BE(16)).toBe(64 * variant.scale);
        expect(png.readUInt32BE(20)).toBe(64 * variant.scale);
        expect(png[25]).toBe(6); // RGBA
      }
    }
  });
  it("accepts the exact independent item metadata contract", () => validate(fixture()));
  it.each(["missing", "extra", "duplicate", "kind", "size", "anchor", "path"])("rejects %s corruption", (mode) => {
    const assets = fixture();
    if (mode === "missing") assets.pop();
    if (mode === "extra") assets.push({ ...assets[0], id: "item.icon.9999.v1" });
    if (mode === "duplicate") assets[1] = assets[0];
    if (mode === "kind") assets[0].kind = "sprite";
    if (mode === "size") assets[0].display_size.w = 20;
    if (mode === "anchor") assets[0].anchor = { x: 0, y: 0 };
    if (mode === "path") assets[0].variants![0].path = "wrong.png";
    expect(() => validate(assets)).toThrow();
  });
});
