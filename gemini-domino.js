// Gemini API (Interactions API via @google/genai) — Domino Pip Counter
// Uses gemini-helium with high-resolution vision and structured JSON output
// to detect each remaining face-up domino tile and sum its pips accurately.

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-helium';
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB decoded image cap
const MAX_TILES = 40;
const MAX_HALF_PIPS = 12;

let cachedClient = null;
let cachedApiKey = null;

function getApiKey() {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

function isGeminiConfigured() {
  return getApiKey().length > 0;
}

async function getGenAIClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.code = 'MISSING_API_KEY';
    err.statusCode = 503;
    throw err;
  }

  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }

  let genaiModule;
  try {
    genaiModule = await import('@google/genai');
  } catch (importErr) {
    const err = new Error('Package @google/genai is not installed. Run "npm install".');
    err.code = 'MISSING_SDK';
    err.statusCode = 503;
    throw err;
  }

  const { GoogleGenAI } = genaiModule;
  cachedClient = new GoogleGenAI({ apiKey });
  cachedApiKey = apiKey;
  return cachedClient;
}

const DOMINO_COUNT_SCHEMA = {
  type: 'object',
  properties: {
    tiles: {
      type: 'array',
      description: 'Every distinct face-up domino tile clearly visible in the photo.',
      items: {
        type: 'object',
        properties: {
          sideA: {
            type: 'integer',
            description: 'Pip count on the first half of the domino tile (0 for blank, up to 12).'
          },
          sideB: {
            type: 'integer',
            description: 'Pip count on the second half of the domino tile (0 for blank, up to 12).'
          }
        },
        required: ['sideA', 'sideB']
      }
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Overall confidence in the detected tiles and pip counts.'
    },
    noteFa: {
      type: 'string',
      description: 'One brief, helpful note in natural Persian (Farsi) about the scan (e.g., clarity, shadows, or if no tiles were found).'
    }
  },
  required: ['tiles', 'confidence', 'noteFa']
};

const SYSTEM_INSTRUCTION = [
  'You are a precision domino pip counter for a Persian domino scorekeeper app.',
  'Inspect the image carefully and identify every distinct face-up domino tile.',
  'For each face-up tile, count the exact dots (pips) on both halves (sideA and sideB, each an integer from 0 to 12; blank half is 0).',
  'Rules:',
  '- Never double-count the same tile.',
  '- Ignore face-down tiles, hands, table patterns, glare spots, and background objects.',
  '- Count carefully even if tiles are rotated or angled.',
  '- If no face-up domino tiles are visible, return an empty tiles array, confidence "low", and explain briefly in Persian in noteFa.',
  '- Keep noteFa concise (at most 1 short sentence in natural Persian).'
].join('\n');

function sanitizeBase64Payload(rawBase64, mimeType) {
  if (typeof mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(mimeType)) {
    const err = new Error('فرمت تصویر پشتیبانی نمی‌شود (فقط JPEG، PNG یا WebP).');
    err.statusCode = 400;
    throw err;
  }

  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    const err = new Error('تصویری برای تحلیل ارسال نشده است.');
    err.statusCode = 400;
    throw err;
  }

  const cleaned = rawBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    const err = new Error('داده تصویر نامعتبر است.');
    err.statusCode = 400;
    throw err;
  }

  const decodedBytes = Buffer.byteLength(cleaned, 'base64');
  if (decodedBytes === 0 || decodedBytes > MAX_IMAGE_BYTES) {
    const err = new Error('حجم تصویر بیش از حد مجاز (۴ مگابایت) است.');
    err.statusCode = 413;
    throw err;
  }

  return cleaned;
}

function normalizeScanResult(parsed) {
  const rawTiles = Array.isArray(parsed && parsed.tiles) ? parsed.tiles : [];
  const tiles = [];

  for (const item of rawTiles.slice(0, MAX_TILES)) {
    if (!item || typeof item !== 'object') continue;
    const sideA = Number(item.sideA);
    const sideB = Number(item.sideB);
    if (
      !Number.isInteger(sideA) ||
      !Number.isInteger(sideB) ||
      sideA < 0 ||
      sideA > MAX_HALF_PIPS ||
      sideB < 0 ||
      sideB > MAX_HALF_PIPS
    ) {
      continue;
    }
    tiles.push({ sideA, sideB, sum: sideA + sideB });
  }

  // Deterministic total calculation in code so arithmetic is always exact
  const totalPips = tiles.reduce((acc, tile) => acc + tile.sum, 0);
  const rawConfidence = typeof (parsed && parsed.confidence) === 'string' ? parsed.confidence : 'medium';
  const confidence = ['high', 'medium', 'low'].includes(rawConfidence) ? rawConfidence : 'medium';
  const noteFa = typeof (parsed && parsed.noteFa) === 'string'
    ? parsed.noteFa.trim().slice(0, 220)
    : '';

  return {
    tiles,
    tileCount: tiles.length,
    totalPips,
    confidence,
    noteFa,
    model: DEFAULT_MODEL
  };
}

async function countDominoPips({ imageBase64, mimeType }) {
  const cleanBase64 = sanitizeBase64Payload(imageBase64, mimeType);
  const ai = await getGenAIClient();

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    store: false,
    system_instruction: SYSTEM_INSTRUCTION,
    input: [
      {
        type: 'text',
        text: 'Count every visible face-up domino tile and its two half pip values in this photo.'
      },
      {
        type: 'image',
        data: cleanBase64,
        mime_type: mimeType,
        resolution: 'high'
      }
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: DOMINO_COUNT_SCHEMA
    }
  });

  const outputText = interaction && interaction.output_text;
  if (!outputText || typeof outputText !== 'string') {
    const err = new Error('پاسخ معتبری از سرویس هوش مصنوعی دریافت نشد.');
    err.statusCode = 502;
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(outputText);
  } catch (parseErr) {
    const err = new Error('خطا در پردازش خروجی ساختاریافته هوش مصنوعی.');
    err.statusCode = 502;
    throw err;
  }

  return normalizeScanResult(parsed);
}

module.exports = {
  countDominoPips,
  isGeminiConfigured,
  DEFAULT_MODEL,
  MAX_IMAGE_BYTES
};
