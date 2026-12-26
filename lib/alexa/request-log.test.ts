import type { RequestEnvelope, ResponseEnvelope } from "ask-sdk-model";
import { describe, expect, it } from "vitest";
import { describeAlexaRequest, isAlexaError } from "@/lib/alexa/request-log";

const envelope = (request: object, screen = true) =>
  ({
    context: {
      System: {
        user: { userId: "secret-user" },
        device: {
          deviceId: "secret-device",
          supportedInterfaces: screen ? { "Alexa.Presentation.APL": { runtime: { maxVersion: "2024.3" } } } : {},
        },
      },
    },
    request,
  }) as unknown as RequestEnvelope;
const answer = (response: object) => ({ version: "1.0", response }) as ResponseEnvelope;

describe("describeAlexaRequest", () => {
  it("says what came in, what went back and how long it took, without ids", () => {
    const line = describeAlexaRequest(
      envelope({ type: "LaunchRequest" }),
      answer({ directives: [{ type: "Alexa.Presentation.APL.RenderDocument" }] }),
      42,
    );
    expect(line).toBe(
      "LaunchRequest (screen, APL 2024.3) -> no speech, Alexa.Presentation.APL.RenderDocument, end=unset in 42 ms",
    );
    expect(line).not.toContain("secret");
  });

  it("names the intent or the button, not what was said or typed", () => {
    const intent = envelope(
      { type: "IntentRequest", intent: { name: "StartRecipeIntent", slots: { recipeName: { value: "bolo" } } } },
      false,
    );
    expect(describeAlexaRequest(intent, answer({ outputSpeech: {}, shouldEndSession: false }), 5)).toBe(
      "IntentRequest StartRecipeIntent (no screen) -> speech, end=false in 5 ms",
    );
    const touch = envelope({ type: "Alexa.Presentation.APL.UserEvent", arguments: ["search", "bolo"] });
    expect(describeAlexaRequest(touch, answer({}), 5)).not.toContain("bolo");
  });

  it("keeps Alexa's reason for a session it ended with an error, on one line", () => {
    const ended = envelope({
      type: "SessionEndedRequest",
      reason: "ERROR",
      error: { type: "INVALID_RESPONSE", message: "bad\ndirective" },
    });
    expect(describeAlexaRequest(ended, answer({}), 1)).toContain("SessionEndedRequest ERROR INVALID_RESPONSE: bad directive");
    expect(isAlexaError(ended)).toBe(true);
    expect(isAlexaError(envelope({ type: "SessionEndedRequest", reason: "USER_INITIATED" }))).toBe(false);
    expect(isAlexaError(envelope({ type: "LaunchRequest" }))).toBe(false);
  });
});
