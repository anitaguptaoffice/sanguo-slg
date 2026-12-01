import type { FirstCityGatewayPort } from "@/net/firstCityController";
import { FirstCityController } from "@/net/firstCityController";
import type { FirstCityKnowledge } from "@/net/firstCityKnowledge";
import { firstCityUnknown } from "@/net/firstCityPacket";

export type FirstCityProbeGateway = FirstCityGatewayPort & Readonly<{
  login(loginName: string, password: string, serverId: number): Promise<unknown>;
  enterGameServer(serverId: number): Promise<unknown>;
  getSessionGeneration?(): number;
  getBoundServerId?(): number;
  getSessionId?(): string;
}>;

/** Local loopback ws only; rejects every wss and remote ws. Not a product default-on flag. */
export function permitsFirstCityV2Probe(url: string): boolean {
  try {
    const target = new URL(url);
    return target.protocol === "ws:" && !target.username && !target.password &&
      ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
  } catch { return false; }
}

export function supportsFirstCityPersisted(gateway: unknown): gateway is FirstCityProbeGateway {
  return !!gateway && typeof (gateway as FirstCityProbeGateway).requestPersistedFirstCity === "function" &&
    typeof (gateway as FirstCityProbeGateway).readFirstCityHistory === "function";
}

export function formatFirstCityProbeStatus(knowledge: FirstCityKnowledge): string {
  if (knowledge.unavailable) return "暂时无法读取建城进度，请重新查询。";
  const terminal = knowledge.records.find(record => record.state.kind === "succeeded");
  if (terminal) {
    return "首城已创建，正在进入主城。";
  }
  if (knowledge.head?.kind === "empty") {
    return "尚无建城申请，请填写城名和位置。";
  }
  if (knowledge.incomplete) return "建城进度尚未确认，请先查询结果。";
  if (knowledge.head?.kind === "command" && knowledge.records[0]?.state.kind === "pending") {
    return "你有一份待处理的建城申请，请点击继续建城。";
  }
  return "已读取建城进度。";
}

export async function ensureFirstCitySession(
  gateway: FirstCityProbeGateway,
  loginName: string,
  password: string,
  serverId: number,
  generation?: number,
): Promise<void> {
  if (!loginName || !password || !Number.isInteger(serverId) || serverId < 1) throw firstCityUnknown();
  const stamp = generation ?? gateway.getSessionGeneration?.();
  // Reuse an authenticated session for the same server. Logging in again would bump the
  // session generation the caller pinned, so the probe would reject its own work.
  const bound = gateway.getBoundServerId?.();
  const session = gateway.getSessionId?.();
  if (session && bound === serverId && gateway.getSessionGeneration?.() === stamp) return;
  await gateway.login(loginName, password, serverId);
  if (stamp !== undefined && gateway.getSessionGeneration?.() !== stamp) throw firstCityUnknown();
  await gateway.enterGameServer(serverId);
  if (stamp !== undefined && gateway.getSessionGeneration?.() !== stamp) throw firstCityUnknown();
}

/** Explicit discover only; never provisions v1 cities or navigates to main city. */
export async function runFirstCityDiscoverProbe(
  gateway: FirstCityProbeGateway,
  loginName: string,
  password: string,
  serverId: number,
  generation?: number,
): Promise<{ message: string; knowledge: FirstCityKnowledge; controller: FirstCityController }> {
  await ensureFirstCitySession(gateway, loginName, password, serverId, generation);
  const controller = new FirstCityController(gateway);
  const knowledge = await controller.discover();
  return { message: formatFirstCityProbeStatus(knowledge), knowledge, controller };
}
