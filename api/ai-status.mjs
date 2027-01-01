// Vercel Function: GET /api/ai-status
// Reports whether GEMINI_API_KEY is configured and which Gemini model is active.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isGeminiConfigured, DEFAULT_MODEL } = require('../gemini-domino.js');

export async function GET() {
  return Response.json(
    {
      enabled: isGeminiConfigured(),
      model: DEFAULT_MODEL
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    }
  );
}
