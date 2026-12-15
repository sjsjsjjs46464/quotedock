// QuoteDock 端到端测试：用本机 Edge/Chrome 的无头模式 + DevTools 协议驱动 test/demo.html。
// 零依赖（Node 22+ 自带 WebSocket / fetch）。用法：node test/e2e.mjs [浏览器路径]
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const browser = process.argv[2] || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const outDir = process.env.QD_OUT || here;
const profile = mkdtempSync(join(process.env.QD_TMP || tmpdir(), 'qd-profile-'));
const PORT = 9333;
const MARK = '⟦QuoteDock⟧';

const proc = spawn(browser, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--disable-gpu', '--window-size=1400,900', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0;
const waiting = new Map();
function cdp(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => waiting.set(id, { res, rej, method }));
}
async function evalJS(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('页面异常: ' + JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function key(k, mods = 0, code = k, keyCode = 0) {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode, text: k === 'Enter' ? '\r' : undefined });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode });
}
async function click(x, y) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}
/** 穿透 closed shadow root 查询元素，返回中心坐标 */
async function shadowQuery(hostTag, selector) {
  const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true });
  const found = [];
  (function walk(n) {
    if (n.nodeName === hostTag.toUpperCase() && n.shadowRoots) found.push(n.shadowRoots[0].nodeId);
    (n.children || []).forEach(walk);
  })(root);
  const out = [];
  for (const sr of found) {
    const { nodeIds } = await cdp('DOM.querySelectorAll', { nodeId: sr, selector });
    for (const id of nodeIds) {
      try {
        const { model } = await cdp('DOM.getBoxModel', { nodeId: id });
        const q = model.content;
        out.push({ id, x: (q[0] + q[2]) / 2, y: (q[1] + q[5]) / 2 });
      } catch (_) { out.push({ id, hidden: true }); }
    }
  }
  return out;
}
async function shadowText(hostTag) {
  const { root } = await cdp('DOM.getDocument', { depth: -1, pierce: true });
  const texts = [];
  (function walk(n, inHost) {
    const isHost = n.nodeName === hostTag.toUpperCase();
    if (n.nodeType === 3 && inHost) texts.push(n.nodeValue);
    (n.children || []).forEach((c) => walk(c, inHost));
    (n.shadowRoots || []).forEach((c) => walk(c, inHost || isHost));
  })(root, false);
  return texts.join(' | ');
}
async function selectText(selector, needle) {
  return evalJS(`(() => {
    const p = document.querySelector(${JSON.stringify(selector)});
    const t = p.firstChild, i = t.nodeValue.indexOf(${JSON.stringify(needle)});
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const b = r.getBoundingClientRect(); return { x: b.right, y: b.bottom };
  })()`);
}

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${extra ? '  — ' + extra : ''}`);
  if (!cond) failures++;
};

const shot = (name) => cdp('Page.captureScreenshot', { format: 'png' }).then((s) => writeFileSync(join(outDir, `shot-${name}.png`), Buffer.from(s.data, 'base64')));
const count = () => evalJS('window.__quoteDockDebug.count()');
const state = () => evalJS('window.__quoteDockDebug.state()');
const inputText = () => evalJS(`(() => { const i = document.getElementById('input'); return i.value ?? i.innerText; })()`);

async function runMode(mode) {
  console.log(`\n===== 模式：${mode === 'ce' ? 'contenteditable（类 Gemini/ChatGPT）' : 'textarea'} =====`);
  const url = pathToFileURL(resolve(here, 'demo.html')).href + '?qdlang=zh&mode=' + mode;
  await cdp('Page.navigate', { url });
  await sleep(800);
  check('脚本已加载', await evalJS('!!window.__quoteDockDebug'));

  // 1) 先在输入框打半句话，再划词 + 点「引用」按钮 → 弹出小框 → 写要求 → 回车保存
  await evalJS(`document.getElementById('input').focus()`);
  await cdp('Input.insertText', { text: '这里说的' });
  await sleep(50);
  await selectText('#ai1 p:nth-child(1)', '背景虚化越明显');
  await key('Shift', 8, 'ShiftLeft', 16);          // 触发 keyup → 显示按钮
  await sleep(100);
  const [btn] = await shadowQuery('quotedock-ui', '.btn-quote');
  check('选中后出现「引用」按钮', btn && !btn.hidden);
  await shot(`${mode}-button`);
  await click(btn.x, btn.y);
  await sleep(350);
  check('点击后在选区旁弹出小框', (await state()).pop);
  check('弹出小框时还没加入引用栏', (await count()) === 0);
  await cdp('Input.insertText', { text: '这里的原理是什么？请结合焦距再详细解释一下，举两个人像拍摄的例子' });
  await shot(`${mode}-popover`);
  await key('Enter', 0, 'Enter', 13);
  await sleep(200);
  await shot(`${mode}-flying`);
  await sleep(500);
  check('回车保存 → 加入第 1 条引用', (await count()) === 1);
  check('保存后小框关闭', !(await state()).pop);
  check('主输入框没有被回车误发送', !(await evalJS('(window.__sent || []).length')));
  check('打到一半引用：光标处插入〔引用1〕占位', (await inputText()) === '这里说的〔引用1〕', await inputText());

  // 2) Alt+Q → 小框 → Esc 取消
  await selectText('#ai1 p:nth-child(2)', '手持拍摄一般不慢于');
  await key('q', 1, 'KeyQ', 81);
  await sleep(200);
  check('Alt+Q 弹出小框', (await state()).pop);
  check('保存过一次后，小框的「取消」按钮仍在', (await shadowQuery('quotedock-ui', '.b.quiet')).some((b) => !b.hidden));
  await key('Escape', 0, 'Escape', 27);
  await sleep(150);
  check('Esc 取消，不加入引用', (await count()) === 1 && !(await state()).pop);

  // 3) Alt+Q → 不写要求直接回车
  await selectText('#ai1 p:nth-child(3)', '夜景建议配合三脚架使用低 ISO');
  await key('q', 1, 'KeyQ', 81);
  await sleep(200);
  await key('Enter', 0, 'Enter', 13);
  await sleep(700);
  check('Alt+Q + 回车加入第 2 条引用', (await count()) === 2);
  const st = await state();
  check('宽窗口：引用栏在输入框右侧展开', st.wide && st.rail && !st.tab, JSON.stringify(st));
  check('第 2 条占位接在后面', (await inputText()) === '这里说的〔引用1〕〔引用2〕', await inputText());
  if (mode === 'ce') check('输入框里的占位显示为蓝色标签', await evalJS(`CSS.highlights.has('quotedock-mark') && CSS.highlights.get('quotedock-mark').size === 2`));
  if (mode === 'ce') {
    // 3a) 点输入框里的〔引用1〕：原文在屏幕上 → 不滚动，只闪一下
    const markPos = () => evalJS(`(() => {
      const i = document.getElementById('input'), t = [...i.childNodes].map(function f(n) { return n.nodeType === 3 ? [n] : [...n.childNodes].flatMap(f); }).flat()
        .find((n) => n.nodeValue.includes('〔引用1〕'));
      const k = t.nodeValue.indexOf('〔引用1〕'), r = document.createRange(); r.setStart(t, k + 1); r.setEnd(t, k + 3);
      const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    const y0 = await evalJS('scrollY');
    let mp = await markPos();
    await click(mp.x, mp.y);
    await sleep(250);
    check('点〔引用1〕：原文在屏幕上时不滚动、原文闪一下', (await evalJS('scrollY')) === y0 && await evalJS(`CSS.highlights.has('quotedock-flash')`));
    await sleep(2000);
    check('高亮过一会儿自动消失', !(await evalJS(`CSS.highlights.has('quotedock-flash')`)));
    // 3a') 把原文挤到屏幕外，再点 → 平滑滚过去后再闪
    await evalJS(`(() => { const d = document.createElement('div'); d.id = 'spacer'; d.style.height = '2400px'; document.getElementById('ai1').before(d); scrollTo(0, 0); })()`);
    await sleep(100);
    mp = await markPos();
    await click(mp.x, mp.y);
    await sleep(1100);
    const vis = await evalJS(`(() => { const r = document.querySelector('#ai1 p').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight - 100; })()`);
    check('点〔引用1〕：原文不在屏幕上时滚过去并闪一下', vis && await evalJS(`CSS.highlights.has('quotedock-flash')`), 'scrollY=' + await evalJS('scrollY'));
    await shot('ce-jump');
    await evalJS(`document.getElementById('spacer').remove(); scrollTo(0, 0)`);
    await sleep(1800);
  }
  check('回答里被引用的句子已高亮', await evalJS(`CSS.highlights.has('quotedock') && CSS.highlights.get('quotedock').size === 2`));
  const cards = await shadowQuery('quotedock-ui', '.card');
  check('右侧引用栏有 2 张卡片', cards.filter((c) => !c.hidden).length === 2);
  const inputBox = await evalJS(`(() => { const r = document.getElementById('box').getBoundingClientRect(); return { right: r.right }; })()`);
  check('卡片位于输入框右边', cards.every((c) => c.x > inputBox.right));

  // 3b) 平时是胶囊；点胶囊展开编辑，Esc 收起
  const pills = await shadowQuery('quotedock-ui', '.pill');
  const vp = await evalJS('innerWidth');
  check('平时显示为胶囊，贴在窗口右侧', pills.length === 2 && pills.every((p) => p && !p.hidden && p.x > vp - 260), JSON.stringify(pills.map((p) => p && Math.round(p.x))));
  await click(pills[1].x, pills[1].y);
  await sleep(300);
  check('点胶囊展开成卡片', (await state()).open > 0);
  await shot(`${mode}-rail-open`);
  await cdp('Input.insertText', { text: '有没有不用三脚架的办法' });
  await key('Escape', 0, 'Escape', 27);
  await sleep(200);
  const st2 = await state();
  check('在卡片里写的要求已保存，Esc 收回胶囊', st2.open === 0 && st2.notes[1] === '有没有不用三脚架的办法', JSON.stringify(st2));

  // 4) 插图位置标记：在「比如说」后面粘贴一张图
  await evalJS(`document.getElementById('input').focus()`);
  await cdp('Input.insertText', { text: '比如说' });
  await evalJS(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' }));
    document.getElementById('input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await sleep(200);
  await cdp('Input.insertText', { text: '这张图里，夜景人像怎么设置？' });
  const typed = await inputText();
  check('粘贴图片后在光标处插入〔图1〕', typed.includes('比如说〔图1〕这张图里'), typed);
  await shot(`${mode}-rail`);

  // 5) 发送（textarea 用回车，ce 用点击发送按钮）
  if (mode === 'ce') {
    const b = await evalJS(`(() => { const r = document.getElementById('send').getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 }; })()`);
    await click(b.x, b.y);
  } else {
    await key('Enter', 0, 'Enter', 13);
  }
  await sleep(1200);

  const sent = await evalJS('window.__sent || []');
  check('只发送了 1 条消息', sent.length === 1, `实际 ${sent.length}`);
  const msg = sent[0] || '';
  check('消息带引用标记', msg.includes(MARK));
  check('包含引用 1 原文', msg.includes('背景虚化越明显'));
  check('包含引用 2 原文', msg.includes('夜景建议配合三脚架使用低 ISO'));
  check('被取消的引用没有发出去', !msg.includes('手持拍摄一般不慢于'));
  check('包含要求', msg.includes('↳ 这里的原理是什么') && msg.includes('↳ 有没有不用三脚架的办法'));
  check('包含总问题和图位标记', msg.includes('【我的问题】') && msg.includes('比如说〔图1〕这张图里'));
  check('说明了〔图N〕的含义', msg.includes('〔图N〕表示'));
  check('正文保留〔引用N〕占位并说明含义', msg.includes('这里说的〔引用1〕〔引用2〕') && msg.includes('〔引用N〕表示'));
  check('引用顺序正确', msg.indexOf('背景虚化') < msg.indexOf('三脚架') && msg.indexOf('三脚架') < msg.indexOf('【我的问题】'));
  check('短引用附带上下文定位', msg.includes('（定位：'));
  check('发送后引用栏清空', (await count()) === 0 && !(await state()).rail);
  check('输入框已清空', (await inputText()).trim() === '');

  // 6) 对话记录折叠
  await sleep(600);
  const hidden = await evalJS(`(() => { const u = document.querySelector('[data-quotedock-folded]'); return !!u && [...u.querySelectorAll('p')].every(p => getComputedStyle(p).display === 'none') && !!u.querySelector('quotedock-fold'); })()`);
  check('原始长消息已隐藏，折叠视图在气泡内', hidden);
  const foldText = await shadowText('quotedock-fold');
  check('折叠视图显示引用', foldText.includes('背景虚化越明显'), foldText.slice(0, 160));
  check('长要求被截断为 …', /这里的原理是什么.*…/.test(foldText));
  check('折叠视图显示总问题', foldText.includes('夜景人像怎么设置'));
  check('折叠视图里占位显示为小标签', foldText.includes('“ 引用1') && foldText.includes('“ 引用2'));
  await shot(`${mode}-folded`);
  console.log('—— 发送给 AI 的原文 ——\n' + msg);

  // 7) Ctrl+回车：在小框里直接「引用并发送」
  await evalJS(`document.getElementById('input').focus()`);
  await cdp('Input.insertText', { text: '再解释一下这句' });
  await selectText('#ai1 p:nth-child(2)', '手持拍摄一般不慢于');
  await key('q', 1, 'KeyQ', 81);
  await sleep(200);
  await cdp('Input.insertText', { text: '为什么是 1/焦距？' });
  await key('Enter', 2, 'Enter', 13);              // modifiers 2 = Ctrl
  await sleep(1200);
  const sent2 = await evalJS('window.__sent || []');
  const m2 = sent2[1] || '';
  check('Ctrl+回车直接发送', sent2.length === 2 && m2.includes('手持拍摄一般不慢于') && m2.includes('↳ 为什么是 1/焦距？') && m2.includes('再解释一下这句〔引用1〕'), m2.slice(0, 80));

  // 7b) 删掉一条引用：输入框里的占位同步删掉，后面的编号顺延；清空 → 占位全部去掉
  await evalJS(`document.getElementById('input').focus()`);
  await cdp('Input.insertText', { text: '先看A' });
  await selectText('#ai1 p:nth-child(1)', '光圈决定进光量和景深');
  await key('q', 1, 'KeyQ', 81); await sleep(200); await key('Enter', 0, 'Enter', 13); await sleep(700);
  await cdp('Input.insertText', { text: '，再看B' });
  await selectText('#ai1 p:nth-child(2)', '手持拍摄一般不慢于');
  await key('q', 1, 'KeyQ', 81); await sleep(200); await key('Enter', 0, 'Enter', 13); await sleep(700);
  await cdp('Input.insertText', { text: '，最后看C' });
  await selectText('#ai1 p:nth-child(3)', '夜景建议配合三脚架使用低 ISO');
  await key('q', 1, 'KeyQ', 81); await sleep(200); await key('Enter', 0, 'Enter', 13); await sleep(700);
  check('三处占位位置正确', (await inputText()) === '先看A〔引用1〕，再看B〔引用2〕，最后看C〔引用3〕', await inputText());
  const xs = await shadowQuery('quotedock-ui', '.pill .x');
  await click(xs[0].x, xs[0].y);
  await sleep(500);
  check('删掉第 1 条：占位同步删除、后面编号顺延', (await count()) === 2 && (await inputText()) === '先看A，再看B〔引用1〕，最后看C〔引用2〕', await inputText());
  const [clr] = await shadowQuery('quotedock-ui', '.lnk:not(.fold):not(.pri)');
  await click(clr.x, clr.y);
  await sleep(300);
  check('清空：占位全部去掉，正文保留', (await count()) === 0 && (await inputText()) === '先看A，再看B，最后看C', await inputText());
  await evalJS(`(() => { const i = document.getElementById('input'); if (i.tagName === 'TEXTAREA') i.value = ''; else i.textContent = ''; })()`);

  // 8) 窄窗口：收成右边缘小标签，点开浮出
  if (mode === 'ce') {
    await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    await selectText('#ai1 p:nth-child(1)', '光圈决定进光量和景深');
    await key('q', 1, 'KeyQ', 81);
    await sleep(200);
    await key('Enter', 0, 'Enter', 13);
    await sleep(800);
    let s2 = await state();
    check('窄窗口：只显示右边缘小标签', !s2.wide && s2.tab && !s2.rail, JSON.stringify(s2));
    await shot(`${mode}-narrow-tab`);
    const [t] = await shadowQuery('quotedock-ui', '.tab');
    await click(t.x, t.y);
    await sleep(500);
    s2 = await state();
    check('点小标签后浮出引用栏', s2.rail && !s2.tab, JSON.stringify(s2));
    await shot(`${mode}-narrow-open`);
    await cdp('Emulation.clearDeviceMetricsOverride');
  }
}

/** 「给人看」模式（GitHub、论坛等）：不插占位、不拦截回车，点「写入」整理成 > 引用块 */
async function runHuman(mode) {
  console.log(`
===== 给人看的格式：${mode} =====`);
  const url = pathToFileURL(resolve(here, 'demo.html')).href + '?qdlang=zh&mode=' + mode + '&qdformat=human';
  await cdp('Page.navigate', { url });
  await sleep(800);
  check('给人看模式已生效', (await state()).human === true);
  await evalJS(`document.getElementById('input').focus()`);
  await cdp('Input.insertText', { text: '谢谢解释。' });
  await selectText('#ai1 p:nth-child(1)', '背景虚化越明显');
  await key('q', 1, 'KeyQ', 81);
  await sleep(200);
  await cdp('Input.insertText', { text: '那 f/1.8 呢？' });
  await key('Enter', 0, 'Enter', 13);
  await sleep(700);
  await selectText('#ai1 p:nth-child(3)', '夜景建议配合三脚架使用低 ISO');
  await key('q', 1, 'KeyQ', 81);
  await sleep(200);
  await key('Enter', 0, 'Enter', 13);
  await sleep(700);
  check('存了 2 条引用', (await count()) === 2);
  check('不在输入框里插〔引用N〕', (await inputText()).trim() === '谢谢解释。', await inputText());
  const [w] = await shadowQuery('quotedock-ui', '.lnk.pri');
  check('引用栏有「写入」按钮', w && !w.hidden);
  await click(w.x, w.y);
  await sleep(300);
  const v = await inputText();
  if (mode === 'textarea') {
    check('写入成 Markdown 引用块（原文在前，回复跟在引用后）',
      v === ['谢谢解释。', '', '> 背景虚化越明显', '', '那 f/1.8 呢？', '', '> 夜景建议配合三脚架使用低 ISO', '', ''].join('\n'), JSON.stringify(v));
  } else {
    check('写入成 Markdown 引用块', /谢谢解释。[\s\S]*> 背景虚化越明显[\s\S]*那 f\/1\.8 呢？[\s\S]*> 夜景建议配合三脚架使用低 ISO/.test(v), JSON.stringify(v));
  }
  check('写入后清空引用栏、没有替用户发送', (await count()) === 0 && !(await evalJS('(window.__sent || []).length')));
  check('没有 ⟦QuoteDock⟧ 标记', !v.includes(MARK));
  await shot(`human-${mode}`);
}

/** 英文界面（浏览器语言不是中文时）：按钮、占位、发给 AI 的格式都是英文，折叠照样能认 */
async function runEnglish() {
  console.log('\n===== 英文界面 =====');
  await cdp('Page.navigate', { url: pathToFileURL(resolve(here, 'demo.html')).href + '?qdlang=en&mode=ce' });
  await sleep(800);
  await evalJS(`document.getElementById('input').focus()`);
  await cdp('Input.insertText', { text: 'About ' });
  await selectText('#ai1 p:nth-child(1)', '背景虚化越明显');
  await key('Shift', 8, 'ShiftLeft', 16);
  await sleep(100);
  check('「引用」按钮是英文', (await shadowText('quotedock-ui')).includes('Quote'));
  await key('q', 1, 'KeyQ', 81);
  await sleep(200);
  await cdp('Input.insertText', { text: 'why?' });
  await key('Enter', 0, 'Enter', 13);
  await sleep(700);
  check('占位是〔Quote 1〕', (await inputText()) === 'About 〔Quote 1〕', await inputText());
  const b = await evalJS(`(() => { const r = document.getElementById('send').getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 }; })()`);
  await click(b.x, b.y);
  await sleep(1500);
  const msg = (await evalJS('window.__sent || []'))[0] || '';
  check('英文格式', msg.includes('[Quote 1]') && msg.includes('[My message]') && msg.includes('(Context: ') && msg.includes('↳ why?') && msg.includes('〔Quote N〕'), msg.slice(0, 120));
  const foldText = await shadowText('quotedock-fold');
  check('英文消息也能折叠', foldText.includes('背景虚化越明显') && foldText.includes('“ Quote 1') && foldText.includes('Show original'), foldText.slice(0, 160));
  console.log('—— 发送给 AI 的原文 ——\n' + msg);
}

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch (_) { /* 等浏览器启动 */ }
  }
  if (!target) throw new Error('浏览器启动失败');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) {
      const w = waiting.get(d.id); waiting.delete(d.id);
      d.error ? w.rej(new Error(w.method + ': ' + d.error.message)) : w.res(d.result);
    }
  };
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('DOM.enable');
  await runMode('textarea');
  await runMode('ce');
  await runHuman('textarea');
  await runHuman('ce');
  await runEnglish();
} catch (e) {
  console.error('测试异常：', e); failures++;
} finally {
  try { ws && ws.close(); } catch (_) { /* */ }
  proc.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch (_) { /* */ }
  console.log(`\n${failures ? `❌ ${failures} 项失败` : '✅ 全部通过'}`);
  process.exit(failures ? 1 : 0);
}
