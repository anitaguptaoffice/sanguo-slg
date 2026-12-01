import { MARCH_PHASE_ARRIVED, MARCH_PHASE_MARCHING, MARCH_PHASE_RETURNING } from "@/net/marchArrival";
import { marchEtaDeadline } from "@/net/militaryFormat";

export type WorldMapMarchDrawInput = {
  from_x: number;
  from_y: number;
  to_x: number;
  to_y: number;
  phase?: number;
  depart_at_ms?: number;
  arrive_at_ms?: number;
  return_finish_at_ms?: number;
  return_start_at_ms?: number;
  return_start_progress?: number;
};

export function marchInterpolatedTile(march: WorldMapMarchDrawInput, nowMs: number) {
  const returning = march.phase === MARCH_PHASE_RETURNING;
  const travelling = returning || march.phase === MARCH_PHASE_MARCHING;
  const startMs = returning ? march.return_start_at_ms : march.depart_at_ms;
  const endMs = marchEtaDeadline(march);
  const remainingSec = travelling && endMs && endMs > nowMs ? Math.ceil((endMs - nowMs) / 1000) : null;
  let progress = 0;
  if (travelling && endMs && endMs <= nowMs) {
    progress = 1;
  } else if (travelling && startMs && endMs && endMs > startMs) {
    progress = Math.max(0, Math.min(1, (nowMs - startMs) / (endMs - startMs)));
  }

  // The server keeps the original destination even when an army turns back short of it.
  const turnFraction = Math.max(0, Math.min(1, march.return_start_progress ?? 1));
  const dx = march.to_x - march.from_x;
  const dy = march.to_y - march.from_y;
  const fromX = returning ? march.from_x + dx * turnFraction : march.from_x;
  const fromY = returning ? march.from_y + dy * turnFraction : march.from_y;
  const toX = returning ? march.from_x : march.to_x;
  const toY = returning ? march.from_y : march.to_y;
  if (march.phase === MARCH_PHASE_ARRIVED) progress = 1;
  return {
    fromX, fromY, toX, toY,
    x: fromX + (toX - fromX) * progress,
    y: fromY + (toY - fromY) * progress,
    remainingSec,
  };
}

/** Refresh the viewport when the next army changes leg, or earlier to pick up recalls and speedups. */
export function nextMarchRefreshDelay(marches: WorldMapMarchDrawInput[], nowMs: number): number | null {
  let delay: number | null = null;
  for (const march of marches) {
    if (march.phase !== MARCH_PHASE_MARCHING && march.phase !== MARCH_PHASE_RETURNING) continue;
    const deadline = marchEtaDeadline(march);
    if (!deadline) continue;
    const untilTransition = Math.max(1000, Math.min(15000, deadline - nowMs));
    delay = Math.min(delay ?? untilTransition, untilTransition);
  }
  return delay;
}

export function worldMapMarchNeedsAnimation(marches: WorldMapMarchDrawInput[], nowMs: number): boolean {
  return marches.some(march =>
    (march.phase === MARCH_PHASE_MARCHING || march.phase === MARCH_PHASE_RETURNING) &&
    (marchEtaDeadline(march) ?? 0) > nowMs,
  );
}
