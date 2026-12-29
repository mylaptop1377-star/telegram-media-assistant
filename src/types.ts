export interface TelegramUser {
  id: number;
}

export interface TelegramChat {
  id: number;
}

export interface TelegramMessage {
  message_id: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  data?: string;
  message?: TelegramMessage;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface DatabaseResult {
  meta: { changes: number };
}

export interface DatabaseStatement {
  bind(...values: (string | number)[]): DatabaseStatement;
  run(): Promise<DatabaseResult>;
}

export interface Database {
  prepare(query: string): DatabaseStatement;
}

export interface UpdateQueue {
  send(body: TelegramUpdate): Promise<unknown>;
}

export interface WorkerEnvironment {
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
  YOUTUBE_API_KEY?: string;
  IG_ACCESS_TOKEN?: string;
  IG_USER_ID?: string;
  IG_GRAPH_API_VERSION?: string;
  MAX_WEBHOOK_BODY_BYTES?: string;
  DB: Database;
  UPDATE_QUEUE: UpdateQueue;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface QueueMessage<T> {
  body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatch<T> {
  messages: QueueMessage<T>[];
}

export interface ScheduledControllerLike {
  scheduledTime: number;
}
