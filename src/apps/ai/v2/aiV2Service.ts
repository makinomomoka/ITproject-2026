import { GoogleGenAI, Content } from '@google/genai';
import { Turn } from './aiV2Model';

const MODEL_NAME = 'gemini-3.5-flash-lite';

export const generateContextualAnswer = async (
  pastTurns: Turn[],
  currentQuestion: string
): Promise<string> => {
  const apiKey = process.env.AI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('AI_API_KEY is not configured in environment variables.');
  }

  const ai = new GoogleGenAI({ apiKey });

  // 過去の履歴を user / model の交互配列に変換
  const contents: Content[] = [];
  for (const turn of pastTurns) {
    contents.push({
      role: 'user',
      parts: [{ text: turn.user_message }],
    });
    contents.push({
      role: 'model',
      parts: [{ text: turn.ai_response }],
    });
  }

  // 今回の質問を最後の user として追加（過去4往復＋今回1質問＝最大5往復）
  contents.push({
    role: 'user',
    parts: [{ text: currentQuestion }],
  });

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents,
  });

  const answerText = response.text;
  if (!answerText) {
    throw new Error('Empty response received from Gemini API.');
  }

  return answerText;
};