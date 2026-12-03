import { describe, expect, it } from "vitest";
import {
  formatQueueRemainingProgress,
  renderQueueRemainingProgressMarkup,
} from "@/net/queueRemainingProgress";

describe("formatQueueRemainingProgress", () => {
  it("computes progress from started_at and finish_at", () => {
    const now = 1_000_000;
    const started = now - 30_000;
    const finish = now + 30_000;
    const progress = formatQueueRemainingProgress(finish, now, started);
    expect(progress.remainingText).toBe("剩 0:30");
    expect(progress.overviewCountdown).toBe("最近 剩 0:30");
    expect(progress.progressPercent).toBe(50);
    const markup = renderQueueRemainingProgressMarkup(progress, finish, now);
    expect(markup).toContain("queue-row-eta-line");
    expect(markup).toContain("domestic-queue-eta-segment-label");
    expect(markup).toContain("queue-row-countdown");
    expect(markup).toContain("剩 0:30");
    expect(markup).toContain("&lt;1h");
    expect(markup).toContain("queue-row-progress");
    expect(markup).toContain("queue-row-progress-bar");
    expect(markup).toContain('role="progressbar"');
    expect(markup).toContain('aria-valuenow="50"');
    expect(markup).toContain("queue-row-progress-fill");
    expect(markup).toContain('style="width:50%"');
  });

  it("omits progress bar without started_at", () => {
    const now = 1_000_000;
    const finish = now + 60_000;
    const progress = formatQueueRemainingProgress(finish, now);
    expect(progress.remainingText).toBe("剩 1:00");
    expect(progress.progressPercent).toBeNull();
    const markup = renderQueueRemainingProgressMarkup(progress, finish, now);
    expect(markup).toContain("queue-row-eta-line");
    expect(markup).toContain("queue-row-countdown");
    expect(markup).not.toContain("queue-row-progress-bar");
  });
});
