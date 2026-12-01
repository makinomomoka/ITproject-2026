import { GoogleGenAI } from '@google/genai';

const MODEL_NAME = 'gemini-3.5-flash-lite';

export const generateAnswer = async (question: string): Promise<string> => {
  const apiKey = process.env.AI_API_KEY;
  if (!apiKey) {
    throw new Error('AI_API_KEY is not configured in environment variables.');
  }

  const ai = new GoogleGenAI({ apiKey });

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: question,
  });

  const answerText = response.text;
  if (!answerText) {
    throw new Error('Empty response received from Gemini API.');
  }

  return answerText;
};