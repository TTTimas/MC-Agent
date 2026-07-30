import {
  Ajv2020,
  type AnySchema,
  type ValidateFunction,
} from 'ajv/dist/2020.js';
import * as addFormatsModule from 'ajv-formats';

import commandEnvelopeSchema from '../schemas/v1/command-envelope.schema.json' with {
  type: 'json',
};
import commonSchema from '../schemas/v1/common.schema.json' with { type: 'json' };
import errorResponseSchema from '../schemas/v1/error-response.schema.json' with {
  type: 'json',
};
import eventEnvelopeSchema from '../schemas/v1/event-envelope.schema.json' with {
  type: 'json',
};
import observationSnapshotSchema from '../schemas/v1/observation-snapshot.schema.json' with {
  type: 'json',
};
import taskStepSchema from '../schemas/v1/task-step.schema.json' with {
  type: 'json',
};
import taskSchema from '../schemas/v1/task.schema.json' with { type: 'json' };
import toolExecutionSchema from '../schemas/v1/tool-execution.schema.json' with {
  type: 'json',
};

export const CANONICAL_TYPE_NAMES = [
  'command-envelope',
  'event-envelope',
  'observation-snapshot',
  'task',
  'task-step',
  'tool-execution',
  'error-response',
] as const;

export type CanonicalTypeName = (typeof CANONICAL_TYPE_NAMES)[number];

const SCHEMAS = [
  commonSchema,
  commandEnvelopeSchema,
  eventEnvelopeSchema,
  observationSnapshotSchema,
  taskSchema,
  taskStepSchema,
  toolExecutionSchema,
  errorResponseSchema,
] as const;

const ajv = new Ajv2020({ allErrors: true, strict: true });
const addFormats = addFormatsModule.default.default as unknown as (
  instance: Ajv2020,
) => Ajv2020;
addFormats(ajv);

for (const schema of SCHEMAS) {
  ajv.addSchema(schema as AnySchema);
}

const validators = new Map<CanonicalTypeName, ValidateFunction>();
for (const typeName of CANONICAL_TYPE_NAMES) {
  const schemaId = `https://mc-agent.local/schemas/v1/${typeName}.schema.json`;
  const validator = ajv.getSchema(schemaId);
  if (validator === undefined) {
    throw new Error(`Canonical schema was not compiled: ${schemaId}`);
  }
  validators.set(typeName, validator);
}

export function assertCanonicalValue(
  typeName: CanonicalTypeName,
  value: unknown,
): void {
  const validator = validators.get(typeName);
  if (validator === undefined) {
    throw new Error(`Unsupported canonical type: ${typeName}`);
  }
  if (!validator(value)) {
    const details = (validator.errors ?? [])
      .map(
        (error) =>
          `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`,
      )
      .join('; ');
    throw new TypeError(`Invalid value for ${typeName}: ${details}`);
  }
}
