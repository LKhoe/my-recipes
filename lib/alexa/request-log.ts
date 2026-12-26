// One log line per Alexa request, so a failure on the Echo can be told apart from the server's side:
// what came in, what went back and how long it took, plus Alexa's own reason when it ends a session
// with an error ("Um problema ocorreu com a resposta da skill"). No ids, tokens or what was said.
import type { RequestEnvelope, ResponseEnvelope } from "ask-sdk-model";
import { APL_INTERFACE } from "@/lib/alexa/apl";

/** Text from the request, safe for one log line. */
function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
}

function requestName(envelope: RequestEnvelope): string {
  const request = envelope.request as {
    type?: string;
    intent?: { name?: string };
    arguments?: unknown[];
    reason?: string;
    error?: { type?: string; message?: string };
  };
  const name = clean(request.type);
  if (request.intent) return `${name} ${clean(request.intent.name)}`;
  // A touch: the button only, not its value (a typed search, an ingredient).
  if (request.arguments) return `${name} ${clean(request.arguments[0])}`;
  if (request.reason) {
    const error = request.error ? ` ${clean(request.error.type)}: ${clean(request.error.message)}` : "";
    return `${name} ${clean(request.reason)}${error}`;
  }
  return name;
}

export function describeAlexaRequest(envelope: RequestEnvelope, answer: ResponseEnvelope, ms: number): string {
  const apl = envelope.context?.System?.device?.supportedInterfaces?.[APL_INTERFACE];
  const { response } = answer;
  const parts = [
    response?.outputSpeech ? "speech" : "no speech",
    ...(response?.directives ?? []).map((d) => clean(d.type)),
    `end=${response?.shouldEndSession ?? "unset"}`,
  ];
  return `${requestName(envelope)} (${apl ? `screen, APL ${clean(apl.runtime?.maxVersion)}` : "no screen"}) -> ${parts.join(", ")} in ${ms} ms`;
}

/** True when Alexa is reporting that it couldn't use the skill's previous answer. */
export function isAlexaError(envelope: RequestEnvelope): boolean {
  return envelope.request.type === "SessionEndedRequest" && Boolean(envelope.request.error);
}
