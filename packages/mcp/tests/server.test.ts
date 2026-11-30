import { afterEach, describe, expect, it } from 'vitest';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { RiskProfilerEngine } from '@zagvar/helm-core';
import type {
  DefinitionOverride,
  DefinitionQuestion,
  EvaluationResult,
  RiskProfileDefinitionInput,
} from '@zagvar/helm-types';
import { createHelmMcpServer } from '../src/index.js';

const DEFAULT_ANSWERS = {
  investmentHorizonYears: 10,
  riskAttitude: 'hold',
  investmentObjective: 'balanced_growth',
  annualIncome: 75000,
  dtiRatio: 20,
  liquidityMonths: 4,
  investmentExperience: 'intermediate',
};

const customDefinition = {
  schemaVersion: '1.0',
  id: 'customCapacityModel',
  name: 'Custom Capacity Model',
  version: '1.0.0',
  questions: [
    {
      id: 'riskCapacity',
      text: 'How much investment risk can you financially absorb?',
      type: 'number',
      min: 0,
      max: 10,
    },
  ],
  scoring: [
    {
      questionId: 'riskCapacity',
      rules: [
        { type: 'range', max: 5, score: 0 },
        { type: 'range', min: 5, score: 10 },
      ],
    },
  ],
  profiles: [
    { id: 'capitalCare', label: 'Capital Care', order: 0 },
    { id: 'longTermGrowth', label: 'Long-term Growth', order: 1 },
  ],
  scoreBands: [
    { profileId: 'capitalCare', minScore: 0 },
    { profileId: 'longTermGrowth', minScore: 50 },
  ],
  assetClasses: [
    { id: 'growthAssets', label: 'Growth Assets' },
    { id: 'defensiveAssets', label: 'Defensive Assets' },
  ],
  allocations: {
    capitalCare: { growthAssets: 20, defensiveAssets: 80 },
    longTermGrowth: { growthAssets: 80, defensiveAssets: 20 },
  },
} satisfies RiskProfileDefinitionInput;

type Connected = { client: Client; close: () => Promise<void> };
const open: Connected[] = [];

async function connect(
  definition?: RiskProfileDefinitionInput,
): Promise<Client> {
  const engine = new RiskProfilerEngine(definition ? { definition } : {});
  const server = createHelmMcpServer({ engine });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'helm-mcp-test', version: '1.0.0' });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  open.push({
    client,
    close: async () => {
      await client.close();
      await server.close();
      engine.dispose();
    },
  });
  return client;
}

interface JsonSchema {
  properties?: Record<string, JsonSchema>;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  description?: string;
}

interface Questionnaire {
  model: { id: string };
  questions: DefinitionQuestion[];
}

interface RiskModel {
  profiles: { minScore: number; allocation: Record<string, number> }[];
  scoringWeights: unknown[];
  overrides: DefinitionOverride[];
}

async function answersSchema(client: Client): Promise<JsonSchema> {
  const { tools } = await client.listTools();
  const evaluate = tools.find((tool) => tool.name === 'evaluate_risk_profile');
  const properties = evaluate?.inputSchema.properties as
    | Record<string, JsonSchema>
    | undefined;
  return properties?.answers ?? {};
}

function text(result: { content?: unknown }): string {
  const content = (result.content ?? []) as { type: string; text?: string }[];
  return content.map((block) => block.text ?? '').join('\n');
}

afterEach(async () => {
  for (const connection of open.splice(0)) await connection.close();
});

describe('helm MCP server', () => {
  it('lists three read-only tools', async () => {
    const client = await connect();
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'describe_risk_model',
      'evaluate_risk_profile',
      'get_questionnaire',
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.outputSchema).toBeDefined();
    }
  });

  it('builds the evaluate input schema from the definition', async () => {
    const client = await connect();
    const properties = (await answersSchema(client)).properties ?? {};

    expect(Object.keys(properties).sort()).toEqual(
      Object.keys(DEFAULT_ANSWERS).sort(),
    );
    expect(properties.riskAttitude?.enum).toEqual([
      'buy_more',
      'hold',
      'sell_some',
      'sell_all',
    ]);
    expect(properties.dtiRatio?.minimum).toBe(0);
    expect(properties.dtiRatio?.maximum).toBe(100);
    expect(properties.dtiRatio?.description).toContain('Unit: %.');
  });

  it('returns the questionnaire', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'get_questionnaire',
      arguments: {},
    });
    const output = result.structuredContent as unknown as Questionnaire;

    expect(result.isError).toBeFalsy();
    expect(output.model.id).toBe('helmDefaultRiskProfiler');
    expect(output.questions).toHaveLength(7);
  });

  it('evaluates answers into a profile and allocation', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'evaluate_risk_profile',
      arguments: { applicantId: 'APP-001', answers: DEFAULT_ANSWERS },
    });
    const output = result.structuredContent as unknown as EvaluationResult;

    expect(result.isError).toBeFalsy();
    expect(output.applicantId).toBe('APP-001');
    expect(output.profile.id).toBe('moderatelyAggressive');
    expect(output.normalizedScore).toBe(67.86);
    expect(output.allocation).toEqual({
      equities: 70,
      fixedIncome: 20,
      cash: 5,
      alternatives: 5,
    });
    expect(output.definition.graphChecksum).toMatch(/^sha256:/);
    expect(text(result)).toContain('Profile: Moderately Aggressive');
    expect(text(result)).toContain('not financial advice');
  });

  it('explains when an override sets the profile', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'evaluate_risk_profile',
      arguments: { answers: { ...DEFAULT_ANSWERS, dtiRatio: 60 } },
    });
    const output = result.structuredContent as unknown as EvaluationResult;

    expect(output.overrideApplied).toBe(true);
    expect(output.overrideId).toBe('dtiConservativeOverride');
    expect(output.profile.id).toBe('conservative');
    expect(text(result)).toContain('set by override "dtiConservativeOverride"');
  });

  it('rejects an answer outside the allowed values', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'evaluate_risk_profile',
      arguments: { answers: { ...DEFAULT_ANSWERS, riskAttitude: 'panic' } },
    });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('riskAttitude');
  });

  it('rejects a number outside the question range', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'evaluate_risk_profile',
      arguments: { answers: { ...DEFAULT_ANSWERS, dtiRatio: 140 } },
    });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('dtiRatio');
  });

  it('rejects missing required answers', async () => {
    const client = await connect();
    const partial: Record<string, unknown> = { ...DEFAULT_ANSWERS };
    delete partial.riskAttitude;
    const result = await client.callTool({
      name: 'evaluate_risk_profile',
      arguments: { answers: partial },
    });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('riskAttitude');
  });

  it('describes the model with profiles in order', async () => {
    const client = await connect();
    const result = await client.callTool({
      name: 'describe_risk_model',
      arguments: {},
    });
    const output = result.structuredContent as unknown as RiskModel;

    expect(output.profiles).toHaveLength(5);
    expect(output.profiles[0].minScore).toBe(0);
    expect(output.scoringWeights).toHaveLength(7);
    expect(output.overrides[0].id).toBe('dtiConservativeOverride');
    for (const profile of output.profiles) {
      const total = Object.values(profile.allocation).reduce(
        (sum, percent) => sum + percent,
        0,
      );
      expect(total).toBe(100);
    }
  });

  it('offers an interview prompt in the requested language', async () => {
    const client = await connect();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toEqual([
      'risk_profile_interview',
    ]);

    const prompt = await client.getPrompt({
      name: 'risk_profile_interview',
      arguments: { language: 'Mongolian' },
    });
    const message = prompt.messages[0]?.content as { text: string };
    expect(message.text).toContain('Conduct the interview in Mongolian.');
    expect(message.text).toContain('get_questionnaire');
  });

  it('follows a custom definition', async () => {
    const client = await connect(customDefinition);
    const properties = (await answersSchema(client)).properties ?? {};
    expect(Object.keys(properties)).toEqual(['riskCapacity']);

    const result = await client.callTool({
      name: 'evaluate_risk_profile',
      arguments: { answers: { riskCapacity: 8 } },
    });
    const output = result.structuredContent as unknown as EvaluationResult;
    expect(output.profile.id).toBe('longTermGrowth');
    expect(text(result)).toContain('Growth Assets 80%');
  });
});
