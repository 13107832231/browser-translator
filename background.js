/**
 * background.js — Service Worker
 * 负责调用翻译接口、处理右键划词翻译、保存语言配置
 */
'use strict';

const API_MYMEMORY = 'https://api.mymemory.translated.net/get';
const API_GOOGLE = 'https://translate.googleapis.com/translate_a/single';

// MyMemory 单次请求上限约 500 字符，留些余量；Google 可更长
const MAX_CHUNK_LEN = { mymemory: 450, google: 1500 };

// 安装时创建右键菜单
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'translate-selection',
    title: '翻译选中文字',
    contexts: ['selection']
  });
});

// 右键划词翻译
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'translate-selection' || !tab || !info.selectionText) return;

  const cfg = await chrome.storage.sync.get({ provider: 'mymemory' });

  try {
    const translated = await translateOne(info.selectionText, 'auto', 'zh-CN', cfg.provider);
    await chrome.tabs.sendMessage(tab.id, {
      action: 'show-toast',
      text: translated,
      original: info.selectionText
    });
  } catch (err) {
    await chrome.tabs.sendMessage(tab.id, {
      action: 'show-toast',
      text: `翻译失败：${err.message}`,
      isError: true
    }).catch(() => {});
  }
});

// 监听消息（来自 content.js 或 popup.js）
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case 'translate':
      batchTranslate(
        message.texts,
        message.sourceLang,
        message.targetLang,
        message.provider || 'mymemory'
      )
        .then((texts) => sendResponse({ ok: true, texts }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true; // 异步响应，保持通道

    case 'get-config':
      chrome.storage.sync.get(
        { sourceLang: 'en', targetLang: 'zh-CN', provider: 'mymemory', mode: 'translation' },
        (cfg) => sendResponse(cfg)
      );
      return true;

    case 'save-config':
      chrome.storage.sync.set(
        {
          sourceLang: message.sourceLang,
          targetLang: message.targetLang,
          provider: message.provider,
          mode: message.mode
        },
        () => sendResponse({ ok: true })
      );
      return true;

    default:
      return false;
  }
});

/**
 * 粗略判断源语言（MyMemory 不支持 auto）
 */
function guessSourceLang(text) {
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh-CN';
  return 'en';
}

/**
 * MyMemory 翻译（国内可直连，免费额度每日有限）
 */
async function translateWithMyMemory(text, sourceLang, targetLang) {
  const from = sourceLang === 'auto' ? guessSourceLang(text) : sourceLang;
  const url = new URL(API_MYMEMORY);
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${from}|${targetLang}`);

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`翻译服务返回 HTTP ${response.status}`);
  }

  const data = await response.json();
  if (data.quotaFinished) {
    throw new Error('今日免费翻译额度已用完，请明天再试或切换翻译服务');
  }
  if (Number(data.responseStatus) !== 200) {
    throw new Error(data.responseDetails || '翻译服务返回异常');
  }

  return data.responseData.translatedText;
}

/**
 * Google 翻译（质量好，但国内通常需要代理）
 */
async function translateWithGoogle(text, sourceLang, targetLang) {
  const url = new URL(API_GOOGLE);
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', sourceLang || 'auto');
  url.searchParams.set('tl', targetLang || 'zh-CN');
  url.searchParams.set('dt', 't');
  url.searchParams.set('q', text);

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`翻译服务返回 HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('翻译服务返回格式异常');
  }

  return data[0].map((segment) => segment[0] || '').join('');
}

/**
 * 统一翻译入口
 */
async function translateOne(text, sourceLang, targetLang, provider) {
  if (!text || !text.trim()) return text;

  if (provider === 'google') {
    return translateWithGoogle(text, sourceLang, targetLang);
  }
  return translateWithMyMemory(text, sourceLang, targetLang);
}

/**
 * 按长度切分索引，避免 URL 过长；返回二维索引数组
 */
function chunkIndices(texts, maxLen) {
  const chunks = [];
  let current = [];
  let length = 0;

  for (let i = 0; i < texts.length; i++) {
    const added = texts[i].length + 1;
    if (current.length && length + added > maxLen) {
      chunks.push(current);
      current = [];
      length = 0;
    }
    current.push(i);
    length += added;
  }

  if (current.length) chunks.push(current);
  return chunks;
}

/**
 * 额度耗尽、长度超限等错误不再重试，直接抛给用户
 */
function isFatalError(err) {
  const msg = String(err && err.message ? err.message : err);
  return /额度|QUOTA|LENGTH LIMIT|HTTP 4\d\d|INVALID/i.test(msg);
}

/**
 * 把超长文本按句末标点切成多段，避免单次请求超限
 */
function splitLongText(text, maxLen) {
  if (text.length <= maxLen) return [text];

  const pieces = [];
  let rest = text;

  while (rest.length > maxLen) {
    let cut = -1;
    const from = Math.floor(maxLen * 0.6);
    for (let i = from; i < maxLen && i < rest.length; i++) {
      if (/[.!?。！？;；]/.test(rest[i])) cut = i + 1;
    }
    if (cut <= 0) cut = maxLen;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }

  if (rest) pieces.push(rest);
  return pieces;
}

/**
 * 批量翻译：长文本切分 + 批量请求 + 失败回退逐条，最后按原文拼接
 */
async function batchTranslate(texts, sourceLang, targetLang, provider) {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const maxLen = MAX_CHUNK_LEN[provider] || MAX_CHUNK_LEN.mymemory;

  // units: 可独立请求的最小片段，owner 指向它在 texts 中的原文下标
  const units = [];
  texts.forEach((text, owner) => {
    splitLongText(text, maxLen).forEach((piece) => {
      units.push({ text: piece, owner });
    });
  });

  const unitTexts = units.map((u) => u.text);
  const unitResults = new Array(units.length).fill(null);

  for (const indices of chunkIndices(unitTexts, maxLen)) {
    const chunk = indices.map((i) => unitTexts[i]);
    let translatedParts = null;

    try {
      const translated = await translateOne(chunk.join('\n'), sourceLang, targetLang, provider);
      const parts = translated.split('\n');
      if (parts.length === chunk.length) {
        translatedParts = parts;
      }
    } catch (err) {
      if (isFatalError(err)) throw err;
    }

    if (translatedParts) {
      indices.forEach((unitIndex, i) => {
        unitResults[unitIndex] = translatedParts[i];
      });
    } else {
      // 逐条翻译，限制并发
      let cursor = 0;
      let fatalError = null;

      const worker = async () => {
        while (cursor < indices.length) {
          const unitIndex = indices[cursor++];
          try {
            unitResults[unitIndex] = await translateOne(unitTexts[unitIndex], sourceLang, targetLang, provider);
          } catch (err) {
            if (isFatalError(err)) {
              fatalError = fatalError || err;
              return;
            }
            unitResults[unitIndex] = unitTexts[unitIndex];
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(4, indices.length) }, worker));
      if (fatalError) throw fatalError;
    }
  }

  // 按 owner 拼回，片段之间按需补空格
  const results = new Array(texts.length).fill('');
  units.forEach((unit, i) => {
    const translated = unitResults[i] === null ? unit.text : unitResults[i];
    const prev = results[unit.owner];
    const needSpace = prev && !/[.!?。！？;；\s]$/.test(prev);
    results[unit.owner] += (needSpace ? ' ' : '') + translated;
  });

  return results;
}
