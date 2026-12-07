/**
 * content.js — 内容脚本
 * 负责遍历页面文本节点、调用后台翻译、替换文本并支持恢复原文
 * 显示模式：translation（仅译文）/ bilingual-inline（双语行内）/ bilingual-block（双语换行）
 */
'use strict';

// 不翻译的标签
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA',
  'INPUT', 'SELECT', 'OPTION', 'BUTTON', 'SVG', 'CANVAS',
  'IFRAME', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO'
]);

// 原文记录：Text 节点 -> { raw, wrapper }
// wrapper 为 null 表示单语模式（直接改 nodeValue），否则为双语包裹元素
const originalTexts = new Map();

let isTranslating = false;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case 'translate-page':
      translatePage(message.sourceLang, message.targetLang, message.provider, message.mode)
        .then((count) => sendResponse({ ok: true, count }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case 'restore-page': {
      const count = restorePage();
      sendResponse({ ok: true, count });
      return false;
    }

    case 'show-toast':
      showToast(message.text, message.isError, message.original);
      sendResponse({ ok: true });
      return false;

    default:
      return false;
  }
});

/**
 * 判断文本节点是否应该跳过
 */
function shouldSkip(node) {
  const parent = node.parentElement;
  if (!parent) return true;

  if (SKIP_TAGS.has(parent.tagName)) return true;

  // 跳过插件自己插入的内容，以及标记为不翻译的元素
  if (parent.closest('.notranslate, [translate="no"], [data-no-translate], .bt-wrapper, #__translator_toast__')) {
    return true;
  }

  if (parent.isContentEditable) return true;

  const style = window.getComputedStyle(parent);
  if (style.display === 'none' || style.visibility === 'hidden') return true;

  const text = node.nodeValue.trim();
  if (text.length < 2) return true;
  if (!/[a-zA-Z]/.test(text)) return true;

  return false;
}

/**
 * 收集页面中可翻译的文本节点
 */
function collectTextNodes() {
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        return shouldSkip(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    }
  );

  const nodes = [];
  while (walker.nextNode()) {
    nodes.push(walker.currentNode);
  }
  return nodes;
}

/**
 * 双语渲染：用包裹元素同时显示译文与灰色小字原文
 */
function applyBilingual(item, translated) {
  const wrapper = document.createElement('span');
  wrapper.className = 'bt-wrapper';
  wrapper.title = item.clean;

  const target = document.createElement('span');
  target.className = 'bt-translation';
  target.textContent = item.leading + translated + item.trailing;

  const source = document.createElement('span');
  source.className = 'bt-original';
  source.textContent = item.clean;

  wrapper.appendChild(target);
  wrapper.appendChild(source);

  originalTexts.set(item.node, { raw: item.raw, wrapper });
  item.node.replaceWith(wrapper);
}

/**
 * 翻译整个页面
 */
async function translatePage(sourceLang, targetLang, provider, mode) {
  if (isTranslating) {
    showToast('正在翻译中，请稍候…');
    return 0;
  }

  // 先恢复上一次结果，避免重复翻译或切换模式时叠加
  restorePage({ silent: true });

  const nodes = collectTextNodes();
  if (nodes.length === 0) {
    showToast('没有找到可翻译的文本');
    return 0;
  }

  isTranslating = true;
  showToast(`正在翻译 ${nodes.length} 段文本…`);

  try {
    // 提取规范化文本用于翻译，同时记录首尾空白
    const meta = nodes.map((node) => {
      const raw = node.nodeValue;
      const leading = (raw.match(/^\s*/) || [''])[0];
      const trailing = (raw.match(/\s*$/) || [''])[0];
      const clean = raw.trim().replace(/\s+/g, ' ');
      return { node, raw, leading, trailing, clean };
    });

    const response = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          action: 'translate',
          texts: meta.map((m) => m.clean),
          sourceLang,
          targetLang,
          provider: provider || 'mymemory'
        },
        (res) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(res);
        }
      );
    });

    if (!response || !response.ok) {
      throw new Error(response ? response.error : '翻译请求无响应');
    }

    const bilingual = mode === 'bilingual-inline' || mode === 'bilingual-block';

    meta.forEach((item, i) => {
      const translated = response.texts[i];
      if (typeof translated !== 'string' || !translated) return;

      if (bilingual) {
        applyBilingual(item, translated);
      } else {
        originalTexts.set(item.node, { raw: item.raw, wrapper: null });
        item.node.nodeValue = item.leading + translated + item.trailing;
      }
    });

    const root = document.documentElement;
    root.classList.add('page-translated');
    root.classList.remove('bt-bilingual-inline', 'bt-bilingual-block');
    if (bilingual) root.classList.add(mode);

    showToast(`翻译完成，共处理 ${meta.length} 段文本`);
    return meta.length;
  } catch (err) {
    showToast(`翻译失败：${err.message}`, true);
    throw err;
  } finally {
    isTranslating = false;
  }
}

/**
 * 恢复原文（silent 模式不弹提示，供翻译前内部调用）
 */
function restorePage(options = {}) {
  const silent = options.silent === true;
  let count = 0;

  for (const [node, record] of originalTexts.entries()) {
    if (!record) continue;
    const { raw, wrapper } = record;

    if (wrapper) {
      if (wrapper.parentNode) {
        wrapper.replaceWith(node);
        count++;
      }
    } else if (node && node.nodeValue !== raw) {
      node.nodeValue = raw;
      count++;
    }
  }

  originalTexts.clear();
  document.documentElement.classList.remove(
    'page-translated', 'bt-bilingual-inline', 'bt-bilingual-block'
  );

  if (!silent) showToast(`已恢复 ${count} 段原文`);
  return count;
}

/**
 * 页面右下角提示条
 */
function showToast(text, isError = false, original) {
  let toast = document.getElementById('__translator_toast__');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = '__translator_toast__';
    document.body.appendChild(toast);
  }

  toast.textContent = original ? `${original}\n↓\n${text}` : text;
  toast.classList.toggle('is-error', !!isError);
  toast.classList.add('is-visible');

  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.classList.remove('is-visible');
  }, original ? 6000 : 3000);
}
