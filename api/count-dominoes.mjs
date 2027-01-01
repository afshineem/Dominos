// Vercel Function: POST /api/count-dominoes
// Reuses the shared Gemini Vision pip-counting logic from ../gemini-domino.js.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { countDominoPips } = require('../gemini-domino.js');

export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return Response.json(
        { error: 'بدنه JSON نامعتبر است.', code: 'BAD_REQUEST' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const result = await countDominoPips({
      imageBase64: body.imageBase64,
      mimeType: body.mimeType
    });

    return Response.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' }
    });
  } catch (err) {
    const statusCode = Number.isInteger(err && err.statusCode)
      ? err.statusCode
      : (Number.isInteger(err && err.status) ? err.status : 500);

    let messageFa = 'خطا در تحلیل تصویر مهره‌های دومینه. دوباره تلاش کنید.';
    if (err && err.code === 'MISSING_API_KEY') {
      messageFa = 'کلید GEMINI_API_KEY روی سرور تنظیم نشده است.';
    } else if (err && err.code === 'MISSING_SDK') {
      messageFa = 'پکیج @google/genai نصب نشده است.';
    } else if (statusCode >= 400 && statusCode < 500 && err && err.message) {
      messageFa = err.message;
    }

    if (statusCode >= 500) {
      console.error('Gemini domino count error:', err && err.message ? err.message : err);
    }

    return Response.json(
      { error: messageFa, code: (err && err.code) || 'SCAN_ERROR' },
      { status: statusCode, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
