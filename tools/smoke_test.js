/**
 * 后台逻辑冒烟测试（Node 环境，无需浏览器）
 * 运行：node tools/smoke_test.js
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

// 模拟 Chrome API
global.chrome = {
  runtime: {
    onInstalled: { addListener() {} },
    onMessage: { addListener() {} },
    sendMessage() {}
  },
  contextMenus: { create() {}, onClicked: { addListener() {} } },
  storage: { sync: { get: (k, cb) => cb(k), set: (k, cb) => cb && cb() } },
  tabs: { sendMessage() {} }
};

// 模拟 MyMemory 接口：每行前面加 [译]
global.fetch = async (url) => {
  const q = new URL(url).searchParams.get('q') || '';
  const translated = q.split('\n').map((line) => `[译]${line}`).join('\n');
  return {
    ok: true,
    json: async () => ({
      responseStatus: 200,
      quotaFinished: false,
      responseData: { translatedText: translated }
    })
  };
};

const code = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
vm.runInThisContext(code + '\nglobalThis.__api = { batchTranslate, splitLongText };');

async function main() {
  const { batchTranslate, splitLongText } = globalThis.__api;

  // 1. 重复文本不应串位
  const dup = await batchTranslate(['hello', 'hello', 'world'], 'en', 'zh-CN', 'mymemory');
  console.log('重复文本:', JSON.stringify(dup));
  if (dup.join('|') !== '[译]hello|[译]hello|[译]world') throw new Error('重复文本映射错误');

  // 2. 超长文本切分后能拼回
  const long = 'This is a test sentence. '.repeat(60);
  const pieces = splitLongText(long, 450);
  const result = await batchTranslate([long], 'en', 'zh-CN', 'mymemory');
  console.log(`长文本: ${long.length} 字符 → ${pieces.length} 段 → 译文 ${result[0].length} 字符`);
  if (result[0].length < long.length) throw new Error('长文本拼接丢失内容');

  // 3. 致命错误（额度/长度超限）应直接抛出
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      responseStatus: 403,
      responseDetails: 'QUERY LENGTH LIMIT EXCEEDED'
    })
  });
  try {
    await batchTranslate(['hello'], 'en', 'zh-CN', 'mymemory');
    throw new Error('致命错误未按预期抛出');
  } catch (err) {
    if (!/LENGTH LIMIT/.test(err.message)) throw err;
    console.log('致命错误正确抛出:', err.message);
  }

  console.log('\n✅ 所有冒烟测试通过');
}

main().catch((err) => {
  console.error('❌ 测试失败:', err);
  process.exit(1);
});
