import assert from 'node:assert/strict';
import test from 'node:test';
import { health } from '../dist/health.js';

test('gateway health returns an executable ok response', () => {
  assert.deepEqual(health(), { service: 'gateway', status: 'ok' });
});
