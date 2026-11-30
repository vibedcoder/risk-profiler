import * as z from 'zod';
import type {
  AnswerValue,
  DefinitionQuestion,
  RiskProfileDefinition,
} from '@zagvar/helm-types';

/**
 * Builds the schema for one answer from its question.
 *
 * The description carries the question text, allowed values with their
 * labels, units and ranges, so a model can map a client's plain-language
 * answer to the exact value the engine expects.
 */
export function answerSchemaFor(question: DefinitionQuestion): z.ZodType {
  const notes = [question.text];
  if (question.hint !== undefined) notes.push(question.hint);

  if (question.type === 'boolean') {
    return z.boolean().describe(notes.join(' '));
  }

  if (question.type === 'select') {
    const options = question.options ?? [];
    const values = options.map((option) => option.value);
    notes.push(
      `Allowed values: ${options
        .map((option) => `${JSON.stringify(option.value)} (${option.label})`)
        .join(', ')}.`,
    );
    const [first, ...rest] = values;
    if (first === undefined) return z.never().describe(notes.join(' '));
    return z
      .literal([first, ...rest] as [AnswerValue, ...AnswerValue[]])
      .describe(notes.join(' '));
  }

  let schema = z.number();
  if (question.min !== undefined) schema = schema.min(question.min);
  if (question.max !== undefined) schema = schema.max(question.max);
  if (question.unit !== undefined) notes.push(`Unit: ${question.unit}.`);
  if (question.min !== undefined || question.max !== undefined) {
    notes.push(
      `Range: ${question.min ?? 'no minimum'} to ${question.max ?? 'no maximum'}.`,
    );
  }
  return schema.describe(notes.join(' '));
}

/** Input schema of the evaluate_risk_profile tool. */
export type EvaluationToolInputSchema = z.ZodObject<{
  applicantId: z.ZodOptional<z.ZodString>;
  answers: z.ZodObject<Record<string, z.ZodType>>;
}>;

/**
 * Input schema for evaluate_risk_profile, generated from the active
 * definition so custom models get accurate tool schemas automatically.
 */
export function evaluationInputSchemaFor(
  definition: RiskProfileDefinition,
): EvaluationToolInputSchema {
  const answers: Record<string, z.ZodType> = {};
  for (const question of definition.questions) {
    const schema = answerSchemaFor(question);
    answers[question.id] = question.required ? schema : schema.optional();
  }

  return z.object({
    applicantId: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Optional reference echoed back for audit logs. Do not put names or other personal details here.',
      ),
    answers: z
      .object(answers)
      .describe('One answer per question returned by get_questionnaire.'),
  });
}
