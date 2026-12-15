import fs from 'node:fs';
import { onRequest } from 'firebase-functions/v2/https';

const bundledHandlerUrl = new URL('./_chatHandler.js', import.meta.url);
const handlerSpecifier = fs.existsSync(bundledHandlerUrl)
  ? './_chatHandler.js'
  : '../api/chat.js';

let cachedChatHandler = null;

async function getChatHandler() {
  if (!cachedChatHandler) {
    const mod = await import(handlerSpecifier);
    cachedChatHandler = mod.default;
  }
  return cachedChatHandler;
}

export const mirvoApi = onRequest(
  {
    region: 'europe-west1',
    timeoutSeconds: 300,
    memory: '512MiB',
    cors: true,
    invoker: 'public',
    secrets: ['GEMINI_API_KEYS'],
  },
  async (req, res) => {
    const rawPath = String(req.originalUrl || req.path || req.url || '');
    const currentUrl = String(req.url || rawPath || '/api/chat');

    if (/\/api\/lesson\/prepare\b/i.test(rawPath) && !/[?&]mode=lesson_prepare\b/i.test(currentUrl)) {
      req.url = `${currentUrl}${currentUrl.includes('?') ? '&' : '?'}mode=lesson_prepare`;
    } else if (/\/api\/live-token\b/i.test(rawPath) && !/[?&]mode=live_token\b/i.test(currentUrl)) {
      req.url = `${currentUrl}${currentUrl.includes('?') ? '&' : '?'}mode=live_token`;
    }

    const handler = await getChatHandler();
    await handler(req, res);
  }
);
