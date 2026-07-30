import { createServer } from 'node:http';
import { createBot, type Bot } from 'mineflayer';
import { createChatLogEvent } from './chat-log.js';
import { health } from './health.js';
import { createReconnectController } from './reconnect.js';

const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const minecraftPort = Number.parseInt(process.env.MINECRAFT_PORT ?? '25565', 10);
const minecraftHost = process.env.MINECRAFT_HOST ?? 'paper';
const username = process.env.MINECRAFT_USERNAME ?? 'MC_Agent';
const version = process.env.MINECRAFT_VERSION ?? '1.21.4';

let minecraftReady = false;

const reconnectController = createReconnectController<Bot>({
  connect: () => {
    const bot = createBot({
      host: minecraftHost,
      port: minecraftPort,
      username,
      version,
      auth: 'offline',
    });
    bot.on('chat', (chatUsername, message) => {
      console.log(JSON.stringify(createChatLogEvent(chatUsername, message)));
    });
    return bot;
  },
  dispose: (connection, reason) => {
    connection.quit(reason);
  },
  setReady: (ready) => {
    minecraftReady = ready;
  },
});

const server = createServer((request, response) => {
  response.setHeader('content-type', 'application/json; charset=utf-8');
  if (request.url === '/healthz') {
    response.writeHead(200).end(JSON.stringify(health()));
    return;
  }
  if (request.url === '/readyz') {
    const status = minecraftReady ? 200 : 503;
    response.writeHead(status).end(JSON.stringify({
      service: 'gateway',
      status: minecraftReady ? 'ready' : 'not-ready',
      minecraft: minecraftReady ? 'connected' : 'disconnected',
    }));
    return;
  }
  response.writeHead(404).end(JSON.stringify({ error: 'not_found' }));
});

server.listen(port, '0.0.0.0', reconnectController.start);

function shutdown(): void {
  reconnectController.stop();
  server.close(() => process.exit(0));
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
