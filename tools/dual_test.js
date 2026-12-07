/**
 * 双语渲染与恢复逻辑测试（Node 环境，轻量 DOM 模拟）
 * 运行：node tools/dual_test.js
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');

function createElement(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    className: '',
    title: '',
    textContent: '',
    children: [],
    parentNode: null,
    appendChild(child) {
      this.children.push(child);
      child.parentNode = this;
    },
    replaceWith(newNode) {
      const parent = this.parentNode;
      if (!parent) throw new Error('节点没有父元素，无法替换');
      const idx = parent.children.indexOf(this);
      parent.children[idx] = newNode;
      newNode.parentNode = parent;
      this.parentNode = null;
    }
  };
}

function createTextNode(value) {
  return {
    nodeValue: value,
    parentNode: null,
    replaceWith(newNode) {
      const parent = this.parentNode;
      if (!parent) throw new Error('文本节点没有父元素，无法替换');
      const idx = parent.children.indexOf(this);
      parent.children[idx] = newNode;
      newNode.parentNode = parent;
      this.parentNode = null;
    }
  };
}

const classNames = new Set();
global.document = {
  createElement,
  documentElement: {
    classList: {
      add(...names) { names.forEach((n) => classNames.add(n)); },
      remove(...names) { names.forEach((n) => classNames.delete(n)); }
    }
  },
  body: { appendChild() {} },
  getElementById() { return null; }
};
global.window = { getComputedStyle: () => ({ display: '', visibility: '' }) };
global.chrome = {
  runtime: {
    onMessage: { addListener() {} },
    sendMessage() {}
  }
};

const code = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
vm.runInThisContext(code + '\nglobalThis.__ctx = { applyBilingual, restorePage, originalTexts };');

const { applyBilingual, restorePage, originalTexts } = globalThis.__ctx;

function makeItem(text) {
  const parent = createElement('div');
  const node = createTextNode(text);
  node.parentNode = parent;
  parent.children.push(node);
  return {
    parent,
    node,
    item: { node, raw: text, leading: '', trailing: '', clean: text }
  };
}

// 1. 双语包裹结构
const a = makeItem('Hello world');
applyBilingual(a.item, '你好世界');
if (a.parent.children.length !== 1) throw new Error('包裹后子元素数量异常');
const wrapper = a.parent.children[0];
if (wrapper.className !== 'bt-wrapper') throw new Error('包裹元素类名错误');
if (wrapper.children.length !== 2) throw new Error('包裹元素应含译文与原文两个子节点');
if (wrapper.children[0].textContent !== '你好世界') throw new Error('译文内容错误');
if (wrapper.children[1].textContent !== 'Hello world') throw new Error('原文内容错误');
if (wrapper.children[1].className !== 'bt-original') throw new Error('原文类名错误');
if (originalTexts.size !== 1) throw new Error('原文记录未保存');
console.log('双语包裹结构: OK');

// 2. 恢复后应换回原始文本节点
const restored = restorePage({ silent: true });
if (restored !== 1) throw new Error('恢复数量错误');
if (a.parent.children[0] !== a.node) throw new Error('恢复后未换回原节点');
if (a.node.nodeValue !== 'Hello world') throw new Error('恢复后原文内容错误');
if (originalTexts.size !== 0) throw new Error('恢复后记录未清空');
if (classNames.size !== 0) throw new Error('恢复后页面类名未清理');
console.log('双语恢复原文: OK');

// 3. 单语模式恢复
const b = makeItem('Good morning');
originalTexts.set(b.node, { raw: 'Good morning', wrapper: null });
b.node.nodeValue = '早上好';
restorePage({ silent: true });
if (b.node.nodeValue !== 'Good morning') throw new Error('单语模式恢复失败');
console.log('单语模式恢复: OK');

// 4. 重复翻译前静默恢复应能重复使用同一节点
const c = makeItem('See you');
applyBilingual(c.item, '再见');
restorePage({ silent: true });
applyBilingual(c.item, '回头见');
if (c.parent.children[0].children[0].textContent !== '回头见') throw new Error('二次翻译失败');
restorePage({ silent: true });
if (c.parent.children[0] !== c.node) throw new Error('二次恢复失败');
console.log('重复翻译不叠加: OK');

console.log('\n✅ 双语渲染所有测试通过');
