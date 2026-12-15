import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import {
  chatModel,
  DEFAULT_ROOM_ID,
  MAX_ROOM_PARTICIPANTS,
} from './chatModel';
import { toChatMessageDto } from './chatService';

export class ChatHttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
    this.name = 'ChatHttpError';
  }
}

export const chatController = {
  // 画面表示: GET /chat
  async renderPage(_req: Request, res: Response): Promise<void> {
    const activeCount = await chatModel.cleanupAndCountActive(DEFAULT_ROOM_ID);

    if (activeCount >= MAX_ROOM_PARTICIPANTS) {
      res.status(200).render('chat/index', {
        isFull: true,
        messages: [],
        participantToken: null,
        roomCount: activeCount,
        maxParticipants: MAX_ROOM_PARTICIPANTS,
        usePollingFallback: !process.env.REDIS_URL,
      });
      return;
    }

    const participantToken = crypto.randomUUID();
    const rows = await chatModel.findLatestMessages(DEFAULT_ROOM_ID, 20);
    const messages = rows.map(toChatMessageDto);

    res.status(200).render('chat/index', {
      isFull: false,
      messages,
      participantToken,
      roomCount: activeCount,
      maxParticipants: MAX_ROOM_PARTICIPANTS,
      usePollingFallback: !process.env.REDIS_URL,
    });
  },

  // 履歴再取得 API: GET /api/chat/messages（参加資格検証必須）
  async listMessages(req: Request, res: Response): Promise<void> {
    const token = req.header('X-Chat-Token')?.trim() ?? '';
    if (!token) {
      throw new ChatHttpError(
        403,
        'FORBIDDEN',
        'チャットルームへの参加資格がありません。'
      );
    }

    const isActive = await chatModel.isParticipantActive(token, DEFAULT_ROOM_ID);
    if (!isActive) {
      throw new ChatHttpError(
        403,
        'FORBIDDEN',
        '満席またはセッション期限切れのため閲覧できません。'
      );
    }

    const [rows, roomCount] = await Promise.all([
      chatModel.findLatestMessages(DEFAULT_ROOM_ID, 20),
      chatModel.cleanupAndCountActive(DEFAULT_ROOM_ID),
    ]);

    res.status(200).json({
      status: 'success',
      data: {
        messages: rows.map(toChatMessageDto),
        roomCount,
      },
    });
  },
};

// チャット専用エラーハンドラー（対象外エラーは next(err) で既存ハンドラーへ）
export function chatErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const isChatPath =
    req.path === '/chat' || req.path.startsWith('/api/chat');
  if (!isChatPath) {
    next(err);
    return;
  }

  console.error('[Chat HTTP Error]', err);

if (err instanceof ChatHttpError) {
    // 403 などの想定内エラーは警告ログのみにし、スタックトレースは出さない
    console.warn(`[Chat HTTP \${err.status}] ${err.code}:${err.message}`);
    res.status(err.status).json({
      status: 'error',
      code: err.code,
      message: err.message,
      details: [],
    });
    return;
  }

  // 想定外のシステムエラー・DB障害のみ console.error で詳細を出す
  console.error('[Chat HTTP Error]', err);  // DB接続エラー等（秘密情報は絶対に出さない）
  const isDbError =
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code?: unknown }).code === 'string';

  const status = isDbError ? 503 : 500;
  const code = isDbError ? 'DB_UNAVAILABLE' : 'INTERNAL_ERROR';
  const message = isDbError
    ? '現在データベース障害によりチャットを利用できません。'
    : 'サーバー内部エラーが発生しました。';

  if (req.path.startsWith('/api/chat')) {
    res.status(status).json({
      status: 'error',
      code,
      message,
      details: [],
    });
    return;
  }

  res.status(status).send(message);
}