import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import {
  chatModel,
  DEFAULT_ROOM_ID,
  MAX_ROOM_PARTICIPANTS,
} from './chatModel';
import { toChatMessageDto, validateChatInput } from './chatService';

const INSTANCE_ID = process.env.VERCEL_REGION || process.env.INSTANCE_ID || 'serverless';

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
        usePollingFallback: true,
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
      usePollingFallback: true,
    });
  },

  // 入室・席確保 API: POST /api/chat/join
  async joinRoom(req: Request, res: Response): Promise<void> {
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : (req.header('X-Chat-Token')?.trim() ?? '');

    if (!token || token.length > 64) {
      throw new ChatHttpError(400, 'INVALID_TOKEN', '無効なセッションです。ページを再読み込みしてください。');
    }

    const { acquired, roomCount } = await chatModel.acquireSeat(
      token,
      DEFAULT_ROOM_ID,
      INSTANCE_ID
    );

    if (!acquired) {
      throw new ChatHttpError(403, 'ROOM_FULL', '現在満席（定員5名）のため入室できません。');
    }

    const rows = await chatModel.findLatestMessages(DEFAULT_ROOM_ID, 20);
    res.status(200).json({
      status: 'success',
      data: {
        participantId: token,
        roomCount,
        messages: rows.map(toChatMessageDto),
      },
    });
  },

  // 履歴再取得 API: GET /api/chat/messages
  async listMessages(req: Request, res: Response): Promise<void> {
    const token = req.header('X-Chat-Token')?.trim() ?? '';
    if (!token) {
      throw new ChatHttpError(403, 'FORBIDDEN', 'チャットルームへの参加資格がありません。');
    }

    const isActive = await chatModel.isParticipantActive(token, DEFAULT_ROOM_ID);
    if (!isActive) {
      throw new ChatHttpError(403, 'FORBIDDEN', '満席またはセッション期限切れのため閲覧できません。');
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

  // メッセージ投稿 API: POST /api/chat/messages
  async postMessage(req: Request, res: Response): Promise<void> {
    const token = req.header('X-Chat-Token')?.trim() ?? '';
    if (!token) {
      throw new ChatHttpError(403, 'NOT_JOINED', 'ルームに入室していないため送信できません。');
    }

    const isActive = await chatModel.isParticipantActive(token, DEFAULT_ROOM_ID);
    if (!isActive) {
      throw new ChatHttpError(403, 'NOT_JOINED', '接続期限が切れました。ページを再読み込みしてください。');
    }

    const validated = validateChatInput(req.body?.userName, req.body?.comment);
    if (!validated.ok) {
      throw new ChatHttpError(422, 'VALIDATION_ERROR', validated.message);
    }

    const savedRow = await chatModel.insertMessage(
      DEFAULT_ROOM_ID,
      validated.userName,
      validated.comment
    );

    res.status(201).json({
      status: 'success',
      data: {
        message: toChatMessageDto(savedRow),
      },
    });
  },

  // ハートビート API: POST /api/chat/heartbeat
  async heartbeat(req: Request, res: Response): Promise<void> {
    const token = req.header('X-Chat-Token')?.trim() ?? '';
    if (!token) {
      throw new ChatHttpError(403, 'FORBIDDEN', '無効なセッションです。');
    }

    const ok = await chatModel.updateHeartbeat(token);
    if (!ok) {
      throw new ChatHttpError(403, 'SESSION_EXPIRED', 'セッション期限が切れました。');
    }

    res.status(200).json({ status: 'success', data: { ok: true } });
  },

  // 退室 API: POST /api/chat/leave（タブを閉じた時に sendBeacon で呼ばれる）
  async leaveRoom(req: Request, res: Response): Promise<void> {
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : (req.header('X-Chat-Token')?.trim() ?? '');

    if (token) {
      await chatModel.releaseSeat(token);
    }
    res.status(204).send();
  },
};

// チャット専用エラーハンドラー
export function chatErrorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const isChatPath = req.path === '/chat' || req.path.startsWith('/api/chat');
  if (!isChatPath) {
    next(err);
    return;
  }

  if (err instanceof ChatHttpError) {
    console.warn(`[Chat HTTP ${err.status}] ${err.code}: ${err.message}`);
    res.status(err.status).json({
      status: 'error',
      code: err.code,
      message: err.message,
      details: [],
    });
    return;
  }

  console.error('[Chat HTTP Error]', err);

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
    res.status(status).json({ status: 'error', code, message, details: [] });
    return;
  }

  res.status(status).send(message);
}