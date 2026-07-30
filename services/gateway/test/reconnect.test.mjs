import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

const reconnectModule = await import('../dist/reconnect.js').catch(() => ({}));

function createController(options) {
  assert.equal(
    typeof reconnectModule.createReconnectController,
    'function',
    'gateway must expose a testable reconnect controller',
  );
  return reconnectModule.createReconnectController(options);
}

function reconnectHarness({ emitDuringDispose = false } = {}) {
  const connections = [];
  const readiness = [];
  const scheduled = [];
  const cancelled = [];
  const disposed = [];

  const controller = createController({
    connect: () => {
      const connection = new EventEmitter();
      connections.push(connection);
      return connection;
    },
    setReady: (ready) => readiness.push(ready),
    dispose: (connection, reason) => {
      disposed.push({ connection, reason });
      if (emitDuringDispose) {
        connection.emit('end');
        connection.emit('error', new Error('dispose closed the connection'));
      }
    },
    delayMs: 2_000,
    schedule: (callback, delayMs) => {
      const timer = {
        unrefCalled: false,
        unref() {
          this.unrefCalled = true;
        },
      };
      scheduled.push({ callback, delayMs, timer });
      return timer;
    },
    cancel: (timer) => cancelled.push(timer),
  });

  return { cancelled, connections, controller, disposed, readiness, scheduled };
}

test('gateway reconnects when error is emitted without a following end event', () => {
  const harness = reconnectHarness();
  harness.controller.start();

  assert.equal(harness.connections.length, 1);
  assert.doesNotThrow(() => harness.connections[0].emit('error', new Error('socket failed')));
  assert.equal(harness.scheduled.length, 1);
  assert.equal(harness.scheduled[0].delayMs, 2_000);
  assert.equal(harness.scheduled[0].timer.unrefCalled, true);

  const failedConnection = harness.connections[0];
  harness.scheduled[0].callback();
  assert.equal(harness.connections.length, 2);
  assert.deepEqual(
    harness.disposed,
    [{ connection: failedConnection, reason: 'reconnect' }],
    'the failed connection must be released before its replacement is created',
  );
});

test('gateway keeps an error listener and coalesces repeated error/end events', () => {
  const harness = reconnectHarness({ emitDuringDispose: true });
  harness.controller.start();
  const failedConnection = harness.connections[0];

  assert.equal(failedConnection.listenerCount('error'), 1);
  assert.doesNotThrow(() => failedConnection.emit('error', new Error('first failure')));
  assert.doesNotThrow(() => failedConnection.emit('error', new Error('second failure')));
  failedConnection.emit('end');
  assert.equal(failedConnection.listenerCount('error'), 1, 'error listener must remain installed');
  assert.equal(harness.scheduled.length, 1, 'one failed connection may create only one timer');

  harness.scheduled[0].callback();
  assert.equal(harness.connections.length, 2);
  assert.deepEqual(harness.disposed, [{ connection: failedConnection, reason: 'reconnect' }]);
  assert.equal(harness.scheduled.length, 1, 'dispose-triggered end/error events must not schedule again');
  failedConnection.emit('error', new Error('late stale error'));
  failedConnection.emit('end');
  assert.equal(harness.disposed.length, 1, 'repeated events must not dispose an old connection twice');
  assert.equal(harness.scheduled.length, 1, 'stale connections must not schedule a new retry');

  const currentConnection = harness.connections[1];
  currentConnection.emit('error', new Error('current failure'));
  currentConnection.emit('end');
  assert.equal(harness.scheduled.length, 2, 'the current failed connection gets one timer');
});

test('gateway stop releases the current connection once and ignores later events', () => {
  const harness = reconnectHarness({ emitDuringDispose: true });
  harness.controller.start();
  const currentConnection = harness.connections[0];

  harness.controller.stop();
  assert.deepEqual(harness.disposed, [{ connection: currentConnection, reason: 'shutdown' }]);
  assert.doesNotThrow(() => currentConnection.emit('error', new Error('late shutdown error')));
  currentConnection.emit('end');
  harness.controller.stop();

  assert.equal(harness.disposed.length, 1, 'stop and late events must not dispose twice');
  assert.equal(harness.scheduled.length, 0, 'stopped connections must never schedule reconnects');
});
