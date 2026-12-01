import { Request, Response } from 'express';
import { generateAnswer } from './aiService';

export const renderAiPage = (req: Request, res: Response): void => {
  res.render('ai/index', {
    title: 'AI質問',
  });
};

export const askAi = async (req: Request, res: Response): Promise<void> => {
  try {
    const { question } = req.body ?? {};

    if (typeof question !== 'string' || question.trim().length === 0) {
      res.status(400).json({
        success: false,
        error: '質問内容を入力してください。',
      });
      return;
    }

    const answer = await generateAnswer(question.trim());

    res.status(200).json({
      success: true,
      answer,
    });
  } catch (error) {
    console.error('[AI Controller Error]:', error);
    res.status(500).json({
      success: false,
      error: 'AIからの回答取得中にエラーが発生しました。時間をおいて再度お試しください。',
    });
  }
};