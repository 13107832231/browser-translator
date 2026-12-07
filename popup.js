/**
 * popup.js — 弹窗交互逻辑
 */
'use strict';

const sourceLangEl = document.getElementById('sourceLang');
const targetLangEl = document.getElementById('targetLang');
const providerEl = document.getElementById('provider');
const modeEl = document.getElementById('mode');
const translateBtn = document.getElementById('translateBtn');
const restoreBtn = document.getElementById('restoreBtn');
const statusEl = document.getElementById('status');

init();

async function init() {
  // 读取并恢复语言配置
  const config = await chrome.runtime.sendMessage({ action: 'get-config' });
  if (config && config.sourceLang) sourceLangEl.value = config.sourceLang;
  if (config && config.targetLang) targetLangEl.value = config.targetLang;
  if (config && config.provider) providerEl.value = config.provider;
  if (config && config.mode) modeEl.value = config.mode;

  [sourceLangEl, targetLangEl, providerEl, modeEl].forEach((el) => {
    el.addEventListener('change', () => {
      chrome.runtime.sendMessage({
        action: 'save-config',
        sourceLang: sourceLangEl.value,
        targetLang: targetLangEl.value,
        provider: providerEl.value,
        mode: modeEl.value
      });
    });
  });

  translateBtn.addEventListener('click', onTranslate);
  restoreBtn.addEventListener('click', onRestore);
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('is-error', isError);
}

/**
 * 向当前标签页的内容脚本发消息，必要时先注入脚本
 */
async function sendToContent(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('没有找到当前标签页');

  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (err) {
    // 内容脚本未注入时，手动注入后再试
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id },
      files: ['content.css']
    });
    return await chrome.tabs.sendMessage(tab.id, message);
  }
}

async function onTranslate() {
  setStatus('正在翻译…');
  translateBtn.disabled = true;

  try {
    const response = await sendToContent({
      action: 'translate-page',
      sourceLang: sourceLangEl.value,
      targetLang: targetLangEl.value,
      provider: providerEl.value,
      mode: modeEl.value
    });

    if (response && response.ok) {
      setStatus(`✓ 已翻译 ${response.count} 段文本`);
    } else {
      setStatus(`翻译失败：${response ? response.error : '未知错误'}`, true);
    }
  } catch (err) {
    setStatus(`无法翻译此页面：${err.message}`, true);
  } finally {
    translateBtn.disabled = false;
  }
}

async function onRestore() {
  try {
    const response = await sendToContent({ action: 'restore-page' });
    if (response && response.ok) {
      setStatus(`✓ 已恢复 ${response.count} 段原文`);
    } else {
      setStatus('恢复失败', true);
    }
  } catch (err) {
    setStatus(`无法恢复：${err.message}`, true);
  }
}
