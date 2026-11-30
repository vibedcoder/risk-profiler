import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import type { RiskProfilerEngine } from '@zagvar/helm-core';
import {
  DefinitionAssetClassSchema,
  DefinitionOverrideSchema,
  DefinitionQuestionSchema,
  EvaluationResultSchema,
} from '@zagvar/helm-types';
import type { EvaluationResult, RiskProfileDefinition } from '@zagvar/helm-types';
import { evaluationInputSchemaFor } from './schema.js';

const packageJson = createRequire(import.meta.url)('../package.json') as {
  version: string;
};

/** Version of @zagvar/helm-mcp, reported to clients during initialisation. */
export const PACKAGE_VERSION: string = packageJson.version;

export interface HelmMcpServerOptions {
  /** Engine that evaluates requests. The caller owns and disposes it. */
  readonly engine: RiskProfilerEngine;
}

const NOT_ADVICE =
  'Helm returns a rules-based risk profile, not financial advice.';

const INSTRUCTIONS = [
  'Helm scores investment risk with a fixed, versioned rules model, so the same answers always give the same profile.',
  'Call get_questionnaire first, ask the client each question in plain language, and only then call evaluate_risk_profile.',
  'Never guess or fill in an answer the client has not given; ask instead.',
  'Use describe_risk_model to explain why a profile or allocation came out the way it did.',
  `${NOT_ADVICE} Say so when you present results.`,
].join(' ');

const ModelReferenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  currency: z.string().optional(),
});

const QuestionnaireOutputSchema = z.object({
  model: ModelReferenceSchema,
  questions: z.array(DefinitionQuestionSchema),
});

const RiskModelOutputSchema = z.object({
  model: ModelReferenceSchema,
  profiles: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      description: z.string().optional(),
      minScore: z.number(),
      allocation: z.record(z.string(), z.number()),
    }),
  ),
  assetClasses: z.array(DefinitionAssetClassSchema),
  scoringWeights: z.array(
    z.object({ questionId: z.string(), weight: z.number() }),
  ),
  overrides: z.array(DefinitionOverrideSchema),
});

/**
 * Creates an MCP server that exposes a Helm engine as tools and a prompt.
 *
 * Tool schemas are generated from the engine's definition, so a custom
 * definition changes the questionnaire and input schema automatically.
 */
export function createHelmMcpServer(options: HelmMcpServerOptions): McpServer {
  const { engine } = options;
  const definition = engine.definition;
  const model = modelReference(definition);

  const server = new McpServer(
    { name: 'helm', version: PACKAGE_VERSION },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'get_questionnaire',
    {
      title: 'Get risk questionnaire',
      description:
        'Returns the questions needed to build an investment risk profile: each question\'s text, answer type, allowed values or numeric range, and unit. Call this before evaluate_risk_profile and ask the client these questions.',
      outputSchema: QuestionnaireOutputSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    () => {
      const output = { model, questions: definition.questions };
      return {
        content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
      };
    },
  );

  server.registerTool(
    'evaluate_risk_profile',
    {
      title: 'Evaluate risk profile',
      description: `Scores the client's answers with the Helm rules model and returns the risk profile, normalised score (0-100), per-question scores, any override that applied, the recommended asset allocation in percent, and the model version and graph checksum for audit. Results are deterministic. ${NOT_ADVICE}`,
      inputSchema: evaluationInputSchemaFor(definition),
      outputSchema: EvaluationResultSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        const result = await engine.evaluate(input);
        return {
          content: [
            { type: 'text', text: summarise(result, definition) },
            { type: 'text', text: JSON.stringify(result, null, 2) },
          ],
          structuredContent: result,
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: describeError(error) }],
        };
      }
    },
  );

  server.registerTool(
    'describe_risk_model',
    {
      title: 'Describe risk model',
      description:
        'Explains the active rules model: each profile with its minimum score and asset allocation, the weight of each question, and the overrides that can force a profile. Use it to explain a result to the client.',
      outputSchema: RiskModelOutputSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    () => {
      const output = describeModel(definition);
      return {
        content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
      };
    },
  );

  server.registerPrompt(
    'risk_profile_interview',
    {
      title: 'Risk profile interview',
      description:
        'Guides the assistant through interviewing a client with the Helm questionnaire and presenting the result.',
      argsSchema: z.object({
        language: z
          .string()
          .optional()
          .describe('Language to interview the client in, for example "English" or "Mongolian".'),
      }),
    },
    ({ language }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: interviewPrompt(language),
          },
        },
      ],
    }),
  );

  return server;
}

function modelReference(
  definition: RiskProfileDefinition,
): z.infer<typeof ModelReferenceSchema> {
  return {
    id: definition.id,
    name: definition.name,
    version: definition.version,
    ...(definition.currency !== undefined && { currency: definition.currency }),
  };
}

function describeModel(
  definition: RiskProfileDefinition,
): z.infer<typeof RiskModelOutputSchema> {
  const minScores = new Map(
    definition.scoreBands.map((band) => [band.profileId, band.minScore]),
  );
  const profiles = [...definition.profiles]
    .sort((a, b) => a.order - b.order)
    .map((profile) => ({
      id: profile.id,
      label: profile.label,
      ...(profile.description !== undefined && {
        description: profile.description,
      }),
      minScore: minScores.get(profile.id) ?? 0,
      allocation: definition.allocations[profile.id] ?? {},
    }));

  return {
    model: modelReference(definition),
    profiles,
    assetClasses: definition.assetClasses,
    scoringWeights: definition.scoring.map((factor) => ({
      questionId: factor.questionId,
      weight: factor.weight,
    })),
    overrides: definition.overrides,
  };
}

function summarise(
  result: EvaluationResult,
  definition: RiskProfileDefinition,
): string {
  const labels = new Map(
    definition.assetClasses.map((assetClass) => [assetClass.id, assetClass.label]),
  );
  const allocation = Object.entries(result.allocation)
    .map(([id, percent]) => `${labels.get(id) ?? id} ${percent}%`)
    .join(', ');
  const override = result.overrideApplied
    ? ` The profile was set by override "${result.overrideId ?? 'unknown'}", not by the score.`
    : '';

  return [
    `Profile: ${result.profile.label} (normalised score ${result.normalizedScore}/100).${override}`,
    `Allocation: ${allocation}.`,
    `Model: ${result.definition.id} v${result.definition.version}, graph ${result.definition.graphChecksum}.`,
    NOT_ADVICE,
  ].join('\n');
}

function describeError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return `The answers did not match the questionnaire:\n${z.prettifyError(error)}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function interviewPrompt(language: string | undefined): string {
  return [
    'You are helping a client complete an investment risk profile with Helm.',
    language !== undefined && language.trim() !== ''
      ? `Conduct the interview in ${language}.`
      : '',
    '1. Call get_questionnaire to fetch the questions.',
    '2. Ask the questions one at a time in plain language. Offer the allowed options for multiple-choice questions, and check numeric answers against the range and unit.',
    '3. Never guess an answer. If the client is unsure, explain the question and ask again.',
    '4. Read all the answers back and ask the client to confirm them.',
    '5. Call evaluate_risk_profile with the confirmed answers.',
    '6. Present the profile, the score and the asset allocation. If an override applied, explain which answer triggered it; call describe_risk_model if you need the rules.',
    `7. End by noting that this is a rules-based profile, not financial advice.`,
  ]
    .filter((line) => line !== '')
    .join('\n');
}
