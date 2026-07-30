export type ReconnectableConnection = {
  on(event: 'error', listener: (error: unknown) => void): unknown;
  once(event: 'spawn' | 'end', listener: () => void): unknown;
};

export type ReconnectTimer = {
  unref?: () => void;
};

export type ReconnectController = {
  start: () => void;
  stop: () => void;
};

export type DisposeReason = 'reconnect' | 'shutdown';

export type ReconnectOptions<Connection extends ReconnectableConnection> = {
  connect: () => Connection;
  dispose: (connection: Connection, reason: DisposeReason) => void;
  setReady: (ready: boolean) => void;
  delayMs?: number;
  schedule?: (callback: () => void, delayMs: number) => ReconnectTimer;
  cancel?: (timer: ReconnectTimer) => void;
};

export function createReconnectController<Connection extends ReconnectableConnection>(
  options: ReconnectOptions<Connection>,
): ReconnectController {
  const delayMs = options.delayMs ?? 2_000;
  const schedule = options.schedule ?? ((callback, delay) => setTimeout(callback, delay));
  const cancel = options.cancel ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));

  let current: Connection | undefined;
  let reconnectTimer: ReconnectTimer | undefined;
  let running = false;
  let currentFailed = false;
  const disposedConnections = new WeakSet<ReconnectableConnection>();

  const disposeConnection = (connection: Connection, reason: DisposeReason): void => {
    if (disposedConnections.has(connection)) return;

    disposedConnections.add(connection);
    if (current === connection) {
      current = undefined;
    }
    options.dispose(connection, reason);
  };

  const connect = (): void => {
    if (!running) return;

    options.setReady(false);
    currentFailed = false;
    const connection = options.connect();
    current = connection;

    connection.once('spawn', () => {
      if (running && current === connection && !currentFailed) {
        options.setReady(true);
      }
    });

    const scheduleReconnect = (): void => {
      if (!running || current !== connection) return;

      options.setReady(false);
      currentFailed = true;
      if (reconnectTimer) return;

      let scheduledTimer: ReconnectTimer;
      scheduledTimer = schedule(() => {
        if (reconnectTimer !== scheduledTimer) return;
        reconnectTimer = undefined;
        if (running && current === connection) {
          disposeConnection(connection, 'reconnect');
          connect();
        }
      }, delayMs);
      reconnectTimer = scheduledTimer;
      scheduledTimer.unref?.();
    };

    connection.on('error', scheduleReconnect);
    connection.once('end', scheduleReconnect);
  };

  return {
    start() {
      if (running) return;
      running = true;
      connect();
    },
    stop() {
      running = false;
      options.setReady(false);
      if (reconnectTimer) {
        cancel(reconnectTimer);
        reconnectTimer = undefined;
      }
      if (current) {
        disposeConnection(current, 'shutdown');
      }
    },
  };
}
