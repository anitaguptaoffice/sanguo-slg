import { canOfferFirstCitySubmit, formatFirstCityRejection } from "./firstCityServerSelectCommand";
import { validateFirstCityUuid } from "@/net/firstCityCanonical";
import type { FirstCityController } from "@/net/firstCityController";
import type { FirstCityKnowledge } from "@/net/firstCityKnowledge";
import type { FirstCityResponse } from "@/net/firstCityResponseCodec";
import { ensureFirstCitySession as ensureSession, type FirstCityProbeGateway } from "./firstCityServerSelectEntry";

export function canOfferFirstCityResult(knowledge: FirstCityKnowledge | null): boolean {
  return !!knowledge && !knowledge.unavailable;
}

export function suggestResultCommandId(knowledge: FirstCityKnowledge): string {
  const head = knowledge.head;
  if (head?.kind === "command") return head.record.intent.proposal.commandId;
  return knowledge.intents.at(-1)?.proposal.commandId ?? "";
}

export function formatFirstCityResultStatus(knowledge: FirstCityKnowledge): string {
  const observation = latestGetObservation(knowledge);
  if (observation?.kind === "notObserved") {
    return "当前账号在此服查不到这份申请，请核对申请凭据。";
  }
  if (observation?.kind === "command" && observation.command) {
    const state = observation.command.state.kind;
    if (state === "succeeded") return "首城已创建，可以登录进城。";
    if (state === "pending") return "建城申请正在处理中，请稍后继续查询。";
    const rejected = observation.command;
    if (rejected.state.kind === "rejected") {
      const head = knowledge.head;
      const current = head?.kind === "command" &&
        head.record.intent.proposal.commandId === rejected.intent.proposal.commandId;
      return formatFirstCityRejection(rejected.state.reason, current && canOfferFirstCitySubmit(knowledge));
    }
  }
  if (knowledge.unavailable) return "暂时无法读取建城进度，请重新查询。";
  return "尚未取得这份申请的建城结果。";
}

function latestGetObservation(knowledge: FirstCityKnowledge): FirstCityResponse | undefined {
  for (let index = knowledge.observations.length - 1; index >= 0; index--) {
    const value = knowledge.observations[index]!;
    if (value.kind !== "discovery") return value;
  }
  return undefined;
}

export async function runFirstCityGetResultCommand(
  gateway: FirstCityProbeGateway,
  controller: FirstCityController,
  knowledge: FirstCityKnowledge,
  commandIdInput: string,
  loginName: string,
  password: string,
  serverId: number,
  generation?: number,
): Promise<{ message: string; knowledge: FirstCityKnowledge }> {
  if (!canOfferFirstCityResult(knowledge)) throw new TypeError("Invalid first-city result");
  const commandId = validateFirstCityUuid(commandIdInput.trim());
  const request = { expectedScope: knowledge.scope, commandId };
  await ensureSession(gateway, loginName, password, serverId, generation);
  const next = await controller.getResult(request);
  return { message: formatFirstCityResultStatus(next), knowledge: next };
}
