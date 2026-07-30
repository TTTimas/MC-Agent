import { createHash } from 'node:crypto';

export type ChatLogEvent = {
  event: 'minecraft.chat.received';
  username: string;
  message_sha256: string;
  message_length: number;
};

export function createChatLogEvent(username: string, message: string): ChatLogEvent {
  return {
    event: 'minecraft.chat.received',
    username,
    message_sha256: createHash('sha256').update(message, 'utf8').digest('hex'),
    message_length: Array.from(message).length,
  };
}
