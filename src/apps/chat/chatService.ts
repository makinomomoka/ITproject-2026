import { Server as HttpServer } from 'http';
import crypto from 'crypto';
import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  chatModel,
  ChatMessageRow,
  DEFAULT_ROOM_ID,
} from './chatModel';

export interface ChatMessageDto {
  id: number;
  userName: string;
  comment: string;
  createdAt: string;
}

export function toChatMessageDto(row: ChatMessageRow): ChatMessageDto {
  return {
    id: row.id,
    userName: row.user_name,
    comment: row.comment,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
  };
}

// 入力バリデーション（クライアント・サーバー共通ルール）
export function validateChatInput(rawUserName: unknown, rawComment: unknown): {
  ok: true;
  userName: string;
  comment: string;
} | {
  ok: false;
  message: string;
} {
  if (typeof rawUserName !== 'string' || typeof rawComment !== 'string') {
    return { ok: false, message: 'ユーザー名とコメントは文字列で入力してください。' };
  }

  // 制御文字（改行・タブ等）を除去してから前後空白をトリム
  const userName = rawUserName.replace(/[\r\n\t\0]/g, '').trim();
  const comment = rawComment.trim();

  const userNameLen = [...userName].length;
  if (userNameLen < 1 || userNameLen > 20) {
    return {
      ok: false,
      message: 'ユーザー名は前後の空白を除いて1〜20文字で入力してください。',
    };
  }

  const commentLen = [...comment].length;
  if (commentLen < 1 || commentLen > 500) {
    return {
      ok: false,
      message: 'コメントは前後の空白を除いて1〜500文字で入力してください。',
    };
  }

  return { ok: true, userName, comment };
}

const INSTANCE_ID = process.env.INSTANCE_ID || `inst-${crypto.randomUUID().slice(0, 8)}`;
const SOCKET_ROOM_NAME = `room:${DEFAULT_ROOM_ID}`;

export function initChatSocket(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: { origin: false },
  });

  // REDIS_URL が設定されている場合のみ Redis Adapter を接続
  if (process.env.REDIS_URL) {
    void setupRedisAdapter(io, process.env.REDIS_URL);
  }

  io.on('connection', (socket: Socket) => {
    // 接続しただけではルームに入れない。10秒以内に入室完了しなければ切断
    const unjoinedTimer = setTimeout(() => {
      if (!socket.data.participantId) {
        socket.disconnect(true);
      }
    }, 10_000);

    // 1. ルーム参加（席確保）
    socket.on(
      'chat:join',
      async (
        payload: { token?: unknown },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        try {
          const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
          if (!token || token.length > 64) {
            ack?.({
              ok: false,
              code: 'INVALID_TOKEN',
              message: '無効なセッションです。ページを再読み込みしてください。',
            });
            return;
          }

          const { acquired, roomCount } = await chatModel.acquireSeat(
            token,
            DEFAULT_ROOM_ID,
            INSTANCE_ID
          );

          if (!acquired) {
            ack?.({
              ok: false,
              code: 'ROOM_FULL',
              message: '現在満席（定員5名）のため入室できません。',
            });
            return;
          }

          clearTimeout(unjoinedTimer);
          socket.data.participantId = token;
          await socket.join(SOCKET_ROOM_NAME);

          const rows = await chatModel.findLatestMessages(DEFAULT_ROOM_ID, 20);
          const messages = rows.map(toChatMessageDto);

          ack?.({
            ok: true,
            participantId: token,
            roomCount,
            messages,
          });

          io.to(SOCKET_ROOM_NAME).emit('chat:presence', { roomCount });
        } catch (err) {
          console.error('[chat:join error]', err);
          ack?.({
            ok: false,
            code: 'SERVER_ERROR',
            message: 'サーバー障害が発生しました。時間をおいて再度お試しください。',
          });
        }
      }
    );

    // 2. メッセージ投稿・保存・配信
    socket.on(
      'chat:send',
      async (
        payload: { userName?: unknown; comment?: unknown },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        try {
          const participantId = socket.data.participantId as string | undefined;
          if (!participantId) {
            ack?.({
              ok: false,
              code: 'NOT_JOINED',
              message: 'ルームに入室していないため送信できません。',
            });
            return;
          }

          // セッション有効性確認
          const isActive = await chatModel.isParticipantActive(
            participantId,
            DEFAULT_ROOM_ID
          );
          if (!isActive) {
            ack?.({
              ok: false,
              code: 'NOT_JOINED',
              message: '接続期限が切れました。ページを再読み込みしてください。',
            });
            return;
          }

          const validated = validateChatInput(payload?.userName, payload?.comment);
          if (!validated.ok) {
            ack?.({
              ok: false,
              code: 'VALIDATION_ERROR',
              message: validated.message,
            });
            return;
          }

          const savedRow = await chatModel.insertMessage(
            DEFAULT_ROOM_ID,
            validated.userName,
            validated.comment
          );
          const messageDto = toChatMessageDto(savedRow);

          // 同一ルーム（最大5名）へ配信
          io.to(SOCKET_ROOM_NAME).emit('chat:message', { message: messageDto });

          ack?.({ ok: true, message: messageDto });
        } catch (err) {
          console.error('[chat:send error]', err);
          ack?.({
            ok: false,
            code: 'DB_ERROR',
            message: 'メッセージの保存に失敗しました。時間をおいて再度お試しください。',
          });
        }
      }
    );

    // 3. ハートビート（生存確認）
    socket.on(
      'chat:heartbeat',
      async (ack?: (res: { ok: boolean }) => void) => {
        try {
          const participantId = socket.data.participantId as string | undefined;
          if (!participantId) {
            ack?.({ ok: false });
            return;
          }
          const ok = await chatModel.updateHeartbeat(participantId);
          ack?.({ ok });
        } catch (err) {
          console.error('[chat:heartbeat error]', err);
          ack?.({ ok: false });
        }
      }
    );

    // 4. 切断時の席解放
    socket.on('disconnect', async () => {
      clearTimeout(unjoinedTimer);
      const participantId = socket.data.participantId as string | undefined;
      if (!participantId) return;

      try {
        await chatModel.releaseSeat(participantId);
        const roomCount = await chatModel.cleanupAndCountActive(DEFAULT_ROOM_ID);
        io.to(SOCKET_ROOM_NAME).emit('chat:presence', { roomCount });
      } catch (err) {
        console.error('[chat:disconnect error]', err);
      }
    });
  });

  return io;
}

// オプション: REDIS_URL 指定時の Redis Adapter 初期化
async function setupRedisAdapter(io: SocketIOServer, redisUrl: string): Promise<void> {
  try {
    const [{ createAdapter }, { createClient }] = await Promise.all([
      import('@socket.io/redis-adapter'),
      import('redis'),
    ]);
    const pubClient = createClient({ url: redisUrl });
    const subClient = pubClient.duplicate();

    pubClient.on('error', (err) => console.error('[Redis pub error]', err));
    subClient.on('error', (err) => console.error('[Redis sub error]', err));

    await Promise.all([pubClient.connect(), subClient.connect()]);
    io.adapter(createAdapter(pubClient, subClient));
    console.log('[Chat] Socket.IO Redis Adapter enabled');
  } catch (err) {
    console.error('[Chat] Redis Adapter setup failed, falling back to DB sync:', err);
  }
}