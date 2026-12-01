import { Request, Response, NextFunction } from 'express';
import {
  findAllConversations,
  createConversation,
  findConversationById,
  findRecentTurnsForDisplay,
  findRecentTurnsForContext,
  saveTurnAndTouchConversation,
} from './aiV2Model';
import { generateContextualAnswer } from './aiV2Service';

// 公開停止スイッチチェック
export const checkV2Enabled = (req: Request, res: Response, next: NextFunction): void => {
  if (process.env.AI_V2_ENABLED === 'false') {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(503).json({
        success: false,
        error: '現在AI質問機能V2は公開を停止しています。',
      });
    } else {
      res.status(503).send('<h1>503 Service Unavailable</h1><p>現在AI質問機能V2は公開を停止しています。</p>');
    }
    return;
  }
  next();
};

// GET /ai/v2/ 画面レンダリング
export const renderAiV2Page = (_req: Request, res: Response): void => {
  res.render('ai/v2/index', { title: 'AI質問アプリ V2' });
};

// GET /api/ai/v2/conversations 会話一覧取得
export const getConversations = async (_req: Request, res: Response): Promise<void> => {
  try {
    const conversations = await findAllConversations();
    res.status(200).json({ success: true, conversations });
  } catch (error) {
    console.error('[AI V2 getConversations Error]:', error);
    res.status(500).json({ success: false, error: '会話一覧の取得に失敗しました。' });
  }
};

// POST /api/ai/v2/conversations 新規会話作成
export const postConversation = async (req: Request, res: Response): Promise<void> => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const conversation = await createConversation(title);
    res.status(201).json({ success: true, conversation });
  } catch (error) {
    console.error('[AI V2 postConversation Error]:', error);
    res.status(500).json({ success: false, error: '新しい会話の作成に失敗しました。' });
  }
};

// GET /api/ai/v2/conversations/:id 会話詳細と直近20往復取得
export const getConversationDetail = async (req: Request, res: Response): Promise<void> => {
  const conversationId = Number(req.params.id);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    res.status(400).json({ success: false, error: '会話IDの形式が不正です。' });
    return;
  }

  try {
    const conversation = await findConversationById(conversationId);
    if (!conversation) {
      res.status(404).json({ success: false, error: '指定された会話が見つかりません。' });
      return;
    }

    const turns = await findRecentTurnsForDisplay(conversationId, 20);
    res.status(200).json({ success: true, conversation, turns });
  } catch (error) {
    console.error('[AI V2 getConversationDetail Error]:', error);
    res.status(500).json({ success: false, error: '会話履歴の取得に失敗しました。' });
  }
};

// POST /api/ai/v2/conversations/:id/turns 質問送信と1往復保存
export const postConversationTurn = async (req: Request, res: Response): Promise<void> => {
  // 1. 入力と会話の存在確認
  const conversationId = Number(req.params.id);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    res.status(400).json({ success: false, error: '会話IDの形式が不正です。' });
    return;
  }

  const rawQuestion = req.body?.question;
  if (typeof rawQuestion !== 'string' || rawQuestion.trim().length === 0) {
    res.status(400).json({ success: false, error: '質問内容を入力してください。' });
    return;
  }
  const question = rawQuestion.trim();

  try {
    const conversation = await findConversationById(conversationId);
    if (!conversation) {
      res.status(404).json({ success: false, error: '指定された会話が見つかりません。' });
      return;
    }

    // 2. 同じ会話の履歴取得（過去4往復＋今回1質問＝計5往復）
    const pastTurns = await findRecentTurnsForContext(conversationId, 4);

    // 3 & 4. 組み立てて Gemini 呼び出し（失敗時はここで例外となりDB保存しない）
    const aiResponse = await generateContextualAnswer(pastTurns, question);

    // 5. 1往復の保存
    const savedTurn = await saveTurnAndTouchConversation(conversationId, question, aiResponse);

    // 6. 201 Created 返却
    res.status(201).json({ success: true, turn: savedTurn });
  } catch (error) {
    console.error('[AI V2 postConversationTurn Error]:', error);
    res.status(500).json({
      success: false,
      error: 'AIからの回答取得または保存中にエラーが発生しました。時間をおいて再度お試しください。',
    });
  }
};