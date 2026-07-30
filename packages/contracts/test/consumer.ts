import {
  parseCommandEnvelope,
  roundTrip,
  type CommandEnvelope,
  type Task,
} from '@mc-agent/contracts';

export const task: Task = roundTrip.task('{}');
export const parse = (serialized: string): CommandEnvelope =>
  parseCommandEnvelope(serialized);
