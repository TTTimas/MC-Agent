import {
  Convert as CommandEnvelopeConvert,
  type CommandEnvelope,
} from '../generated/typescript/command-envelope.js';
import {
  Convert as ErrorResponseConvert,
  type ErrorResponse,
} from '../generated/typescript/error-response.js';
import {
  Convert as EventEnvelopeConvert,
  type EventEnvelope,
} from '../generated/typescript/event-envelope.js';
import {
  Convert as ObservationSnapshotConvert,
  type ObservationSnapshot,
} from '../generated/typescript/observation-snapshot.js';
import {
  Convert as TaskConvert,
  type Task,
} from '../generated/typescript/task.js';
import {
  Convert as TaskStepConvert,
  type TaskStep,
} from '../generated/typescript/task-step.js';
import {
  Convert as ToolExecutionConvert,
  type ToolExecution,
} from '../generated/typescript/tool-execution.js';
import {
  assertCanonicalValue,
  type CanonicalTypeName,
} from './validation.js';

function serializedRoundTrip<T>(
  typeName: CanonicalTypeName,
  serialized: string,
  deserialize: (json: string) => T,
  serialize: (value: T) => string,
): T {
  const parsed = JSON.parse(serialized) as unknown;
  assertCanonicalValue(typeName, parsed);
  const decodedAgain = deserialize(
    serialize(deserialize(JSON.stringify(parsed))),
  );
  return JSON.parse(serialize(decodedAgain)) as T;
}

function compareUtcTimestamps(left: string, right: string): number {
  const timestampPattern =
    /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/;
  const leftParts = timestampPattern.exec(left);
  const rightParts = timestampPattern.exec(right);
  if (leftParts === null || rightParts === null) {
    throw new TypeError('UTC timestamps must use canonical RFC 3339 syntax');
  }

  const leftSecond = `${leftParts[1]}T${leftParts[2]}`;
  const rightSecond = `${rightParts[1]}T${rightParts[2]}`;
  if (leftSecond !== rightSecond) {
    return leftSecond < rightSecond ? -1 : 1;
  }

  const leftFraction = leftParts[3] ?? '';
  const rightFraction = rightParts[3] ?? '';
  const precision = Math.max(leftFraction.length, rightFraction.length);
  const normalizedLeft = leftFraction.padEnd(precision, '0');
  const normalizedRight = rightFraction.padEnd(precision, '0');
  if (normalizedLeft === normalizedRight) {
    return 0;
  }
  return normalizedLeft < normalizedRight ? -1 : 1;
}

export function parseCommandEnvelope(serialized: string): CommandEnvelope {
  const value = serializedRoundTrip(
    'command-envelope',
    serialized,
    CommandEnvelopeConvert.toCommandEnvelope,
    CommandEnvelopeConvert.commandEnvelopeToJson,
  );
  if (compareUtcTimestamps(value.expires_at, value.issued_at) <= 0) {
    throw new RangeError('expires_at must be later than issued_at');
  }
  return value;
}

export const roundTrip = {
  'command-envelope': parseCommandEnvelope,
  'event-envelope': (serialized: string): EventEnvelope =>
    serializedRoundTrip(
      'event-envelope',
      serialized,
      EventEnvelopeConvert.toEventEnvelope,
      EventEnvelopeConvert.eventEnvelopeToJson,
    ),
  'observation-snapshot': (serialized: string) =>
    serializedRoundTrip<ObservationSnapshot>(
      'observation-snapshot',
      serialized,
      ObservationSnapshotConvert.toObservationSnapshot,
      ObservationSnapshotConvert.observationSnapshotToJson,
    ),
  task: (serialized: string): Task =>
    serializedRoundTrip(
      'task',
      serialized,
      TaskConvert.toTask,
      TaskConvert.taskToJson,
    ),
  'task-step': (serialized: string): TaskStep =>
    serializedRoundTrip(
      'task-step',
      serialized,
      TaskStepConvert.toTaskStep,
      TaskStepConvert.taskStepToJson,
    ),
  'tool-execution': (serialized: string): ToolExecution =>
    serializedRoundTrip(
      'tool-execution',
      serialized,
      ToolExecutionConvert.toToolExecution,
      ToolExecutionConvert.toolExecutionToJson,
    ),
  'error-response': (serialized: string): ErrorResponse =>
    serializedRoundTrip(
      'error-response',
      serialized,
      ErrorResponseConvert.toErrorResponse,
      ErrorResponseConvert.errorResponseToJson,
    ),
} as const;
