import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { createChatLogEvent } from '../dist/chat-log.js';

test('chat audit metadata hashes UTF-8 content without retaining the raw message', () => {
  const message = 'sk-secret-token-不要记录🔐';
  const event = createChatLogEvent('MC_Tester', message);
  const serialized = JSON.stringify(event);

  assert.deepEqual(event, {
    event: 'minecraft.chat.received',
    username: 'MC_Tester',
    message_sha256: createHash('sha256').update(message, 'utf8').digest('hex'),
    message_length: Array.from(message).length,
  });
  assert.equal(Object.hasOwn(event, 'message'), false);
  assert.equal(serialized.includes(message), false);
  assert.equal(serialized.includes('secret-token'), false);
});
