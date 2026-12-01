import { describe, expect, it, vi } from "vitest";
import { drawBuiltSlotPlaque, drawUnbuiltSlotFoundation } from "@/engine/mainCitySlotPlaque";

function canvas() {
  const fillText = vi.fn();
  const ctx = {
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), beginPath: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(), fillText,
    measureText: (text: string) => ({ width: text.length * 15 }),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fillText };
}

describe("main city plot markers", () => {
  it("names a vacant site once and distinguishes selection from construction", () => {
    const { ctx, fillText } = canvas();
    drawUnbuiltSlotFoundation(ctx, 10, 20, 200, 160, "客栈");
    drawUnbuiltSlotFoundation(ctx, 10, 20, 200, 160, "客栈", true);
    drawUnbuiltSlotFoundation(ctx, 10, 20, 200, 160, "客栈", true, true);
    expect(fillText.mock.calls.map(([name]) => name)).toEqual(["客栈", "客栈用地", "客栈 · 营建中"]);
  });

  it("labels a built site with its real level", () => {
    const { ctx, fillText } = canvas();
    drawBuiltSlotPlaque(ctx, 800, 320, "官府", 4);
    drawBuiltSlotPlaque(ctx, 800, 320, "官府", 4, false, true);
    expect(fillText.mock.calls.map(([name]) => name)).toEqual(["官府", "4级", "官府", "4级 · 升级中"]);
  });
});
