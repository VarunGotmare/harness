import {
  DEFAULT_CLAUDE_TEXT_GENERATION_MODEL,
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  type EnvironmentHeroLinesRequest,
  type EnvironmentHeroLinesResult,
  type EnvironmentSidekicksRequest,
  type EnvironmentSidekicksResult,
  ProviderInstanceId,
  type EnvironmentSpeechPostProcessingRequest,
  type EnvironmentVoiceVisualizerRequest,
  type EnvironmentVoiceVisualizerResult,
  type EnvironmentVoiceRouteRequest,
  type EnvironmentVoiceRouteResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { buildTranscriptionPostProcessingPrompt } from "../textGeneration/TranscriptionPostProcessing.ts";
import { applySpeechAliases } from "./customWords.ts";
import { SpeechOperationError } from "./SpeechService.ts";
import { buildHeroLinesPrompt, parseHeroLinesReply } from "./heroLines.ts";
import { buildSidekicksPrompt } from "./sidekicks.ts";
import { buildVoiceVisualizerPrompt, parseVoiceVisualizerReply } from "./visualizer.ts";
import { buildVoiceRoutePrompt, parseVoiceRouteReply } from "./voiceRoute.ts";

export class SpeechPostProcessing extends Context.Service<
  SpeechPostProcessing,
  {
    readonly process: (
      input: EnvironmentSpeechPostProcessingRequest,
    ) => Effect.Effect<{ readonly text: string }, SpeechOperationError>;
    readonly generateVisualizer: (
      input: EnvironmentVoiceVisualizerRequest,
    ) => Effect.Effect<EnvironmentVoiceVisualizerResult, SpeechOperationError>;
    readonly generateHeroLines: (
      input: EnvironmentHeroLinesRequest,
    ) => Effect.Effect<EnvironmentHeroLinesResult, SpeechOperationError>;
    readonly generateSidekicks: (
      input: EnvironmentSidekicksRequest,
    ) => Effect.Effect<EnvironmentSidekicksResult, SpeechOperationError>;
    readonly routeCommand: (
      input: EnvironmentVoiceRouteRequest,
    ) => Effect.Effect<EnvironmentVoiceRouteResult, SpeechOperationError>;
  }
>()("t3/speech/postProcessing/SpeechPostProcessing") {}

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  return SpeechPostProcessing.of({
    process: Effect.fn("SpeechPostProcessing.process")(
      function* (input) {
        if (input.transcript.trim().length === 0) return { text: input.transcript };
        const settings = yield* settingsService.getSettings;
        const providers = yield* providerRegistry.getProviders;
        const { mode, customInstructions } = input.options.speechPostProcessingPrompt;
        const instructions =
          (mode === "custom" ? customInstructions.trim() : "") ||
          DEFAULT_SPEECH_POST_PROCESSING_PROMPT;
        // Providers run in a working directory; cleanup must not read a checkout.
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-voice-cleanup-" });
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildTranscriptionPostProcessingPrompt(
            instructions,
            input.transcript,
            input.draft,
            input.options.speechCorrectionWord,
          ),
          modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
        });
        const text = generated.transcription.trim();
        return {
          text:
            text.length > 0
              ? applySpeechAliases(text, input.options.speechCustomWords)
              : input.transcript,
        };
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
    generateVisualizer: Effect.fn("SpeechPostProcessing.generateVisualizer")(
      function* (input) {
        const settings = yield* settingsService.getSettings;
        const providers = yield* providerRegistry.getProviders;
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-visualizer-" });
        // The cleanup operation is a plain text-in, text-out call, so it carries this prompt too.
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildVoiceVisualizerPrompt(input.description, input.previous),
          modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
        });
        return parseVoiceVisualizerReply(generated.transcription);
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
    generateHeroLines: Effect.fn("SpeechPostProcessing.generateHeroLines")(
      function* (input) {
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-hero-lines-" });
        // Haiku through the Claude CLI: cheap and fast. Text generation falls back to another
        // ready provider when Claude isn't signed in.
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildHeroLinesPrompt(input),
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: DEFAULT_CLAUDE_TEXT_GENERATION_MODEL,
          },
        });
        return { lines: parseHeroLinesReply(generated.transcription, input.avoid) };
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
    generateSidekicks: Effect.fn("SpeechPostProcessing.generateSidekicks")(
      function* (input) {
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-sidekicks-" });
        // Haiku, as for the hero lines: one cheap call per agent, saved to its roster.
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildSidekicksPrompt(input),
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: DEFAULT_CLAUDE_TEXT_GENERATION_MODEL,
          },
        });
        return { reply: generated.transcription.slice(0, 32_000) };
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
    routeCommand: Effect.fn("SpeechPostProcessing.routeCommand")(
      function* (input) {
        const settings = yield* settingsService.getSettings;
        const providers = yield* providerRegistry.getProviders;
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-voice-route-" });
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt: buildVoiceRoutePrompt(input),
          modelSelection: resolveSpeechPostProcessingModelSelection(settings, providers),
        });
        return parseVoiceRouteReply(generated.transcription, input);
      },
      Effect.scoped,
      Effect.mapError((cause) => new SpeechOperationError({ operation: "post-processing", cause })),
    ),
  });
});

export const layer = Layer.effect(SpeechPostProcessing, make);
