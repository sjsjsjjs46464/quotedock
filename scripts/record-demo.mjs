// 录 README 用的演示动图：无头 Edge 打开 test/showcase.html，用真实的鼠标、键盘事件走一遍流程，
// 同时用 DevTools 的录屏接口（Page.startScreencast）抓下每一帧。每段存成一个文件夹，再由 make-gif.py 合成 GIF。
// 零依赖（Node 22+）。用法：node scripts/record-demo.mjs [en|zh，默认 en] [浏览器路径]
// 英文版用 test/showcase-en.html、浏览器语言设成英文（插件界面跟着变英文），录到 dist/rec/en；中文版录到 dist/rec/zh。
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LANG = process.argv[2] === 'zh' ? 'zh' : 'en';
const outDir = process.env.QD_REC_OUT || join(root, 'dist', 'rec', LANG);
const browser = process.argv[3] || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const W = 1280, H = Number(process.env.QD_H) || 700, PORT = 9335;   // 商店截图要 1280×800：QD_H=800
const profile = mkdtempSync(join(process.env.QD_TMP || tmpdir(), 'qd-rec-'));
// 无头窗口的边框占 30×95，第一次在 textarea 里打字后 Edge 还会多出一条 34px 的提示栏：窗口开大一点，让网页区域正好是 W×H；关掉翻译等提示条，免得录到一半网页区域变小
const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--disable-infobars', `--lang=${LANG === 'zh' ? 'zh-CN' : 'en-US'}`,
  '--disable-features=Translate,TranslateUI,msEdgeTranslate,EdgeTranslate', `--window-size=${W + 30},${H + 95 + 34}`, 'about:blank'], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0;
const waiting = new Map();
let frames = null;     // 正在录的这一段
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

// ---------------------------------------------------------------- 鼠标：带缓动的移动，看起来像人在操作
let mx = W * 0.62, my = H * 0.5;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
async function moveTo(x, y, ms = 520, buttons = 0) {
  const n = Math.max(8, Math.round(ms / 16)), x0 = mx, y0 = my;
  for (let i = 1; i <= n; i++) {
    const k = ease(i / n);
    mx = x0 + (x - x0) * k; my = y0 + (y - y0) * k;
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my, buttons, button: buttons ? 'left' : 'none' });
    await sleep(16);
  }
}
async function press(type) {
  await cdp('Input.dispatchMouseEvent', { type, x: mx, y: my, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
}
async function click(x, y, ms) { await moveTo(x, y, ms); await sleep(120); await press('mousePressed'); await sleep(70); await press('mouseReleased'); }
/** 按住鼠标拖选一段文字 */
async function dragSelect(sel, needle) {
  const r = await evalJS(`(() => {
    const t = document.querySelector(${JSON.stringify(sel)}).firstChild, i = t.nodeValue.indexOf(${JSON.stringify(needle)});
    const at = (k) => { const g = document.createRange(); g.setStart(t, k); g.setEnd(t, k + 1); const b = g.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width }; };
    const a = at(i), z = at(i + ${needle.length} - 1);
    return { x0: a.x + 1, y0: a.y, x1: z.x + z.w - 1, y1: z.y };
  })()`);
  await moveTo(r.x0 - 2, r.y0, 600);
  await press('mousePressed');
  await moveTo(r.x1, r.y1, 700, 1);
  await press('mouseReleased');
}
async function type(text, gap = 85) {
  for (const ch of text) { await cdp('Input.insertText', { text: ch }); await sleep(gap + Math.random() * 40); }
}
async function key(k, mods = 0, code = k, keyCode = 0) {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode, text: k === 'Enter' ? '\r' : undefined });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode });
}
/** 每种语言的台词：要划的句子、要打的字、字幕 */
const S = LANG === 'zh' ? {
  page: 'showcase.html',
  q1: '背景虚化越明显', n1: '原理是什么？要多大光圈才够？',
  q2: '夜景建议配合三脚架使用低 ISO', n2: '没带三脚架怎么办？',
  q3: '避免顶光造成黑眼圈', pre3: '另外', post3: '这个具体怎么打光？',
  c1: '① 选中回答里的一句话，点「引用」', c2: '② 写下你对这句话的要求，回车保存', c3: '③ 可以连续引用好几段', c4: '点胶囊可以改要求',
  c5: '打字打到一半想引用：输入框里会留下〔引用N〕', c6: '点一下〔引用N〕，跳回原文并高亮',
  c7: '像平时一样回车发送，引用会自动整理好', c8: '对话里折叠成整洁的卡片，点「查看原文」能看到发给 AI 的全文',
  mark: (n) => `〔引用${n}〕`,
} : {
  page: 'showcase-en.html',
  q1: 'the stronger the background blur', n1: 'Why? How wide is wide enough?',
  q2: 'use a tripod with a low ISO', n2: "What if I don't have a tripod?",
  q3: 'avoid overhead light', pre3: ' Also, ', post3: ' — how should I set up the light?',
  c1: '① Select a sentence in the answer and click “Quote”', c2: '② Add a note about it, press Enter to save', c3: '③ Quote as many passages as you like', c4: 'Click a chip to edit its note',
  c5: 'Quote mid-sentence: a 〔Quote N〕 marker stays in the input', c6: 'Click 〔Quote N〕 to jump back to the source',
  c7: 'Press Enter to send as usual — quotes are tidied up for you', c8: 'Sent messages fold into tidy chips; “Show original” reveals the full text',
  mark: (n) => `〔Quote ${n}〕`,
};
const caption = (t) => evalJS(`window.__caption(${JSON.stringify(t)})`);

/** 穿透 closed shadow root 找元素中心点 */
async function shadowPoint(hostTag, selector, nth = 0) {
  const { root: doc } = await cdp('DOM.getDocument', { depth: -1, pierce: true });
  const roots = [];
  (function walk(n) {
    if (n.nodeName === hostTag.toUpperCase() && n.shadowRoots) roots.push(n.shadowRoots[0].nodeId);
    (n.children || []).forEach(walk);
  })(doc);
  const hits = [];
  for (const sr of roots) {
    const { nodeIds } = await cdp('DOM.querySelectorAll', { nodeId: sr, selector });
    for (const id of nodeIds) {
      try { const q = (await cdp('DOM.getBoxModel', { nodeId: id })).model.content; hits.push({ x: (q[0] + q[2]) / 2, y: (q[1] + q[5]) / 2 }); } catch (_) { /* 不可见 */ }
    }
  }
  return hits[nth];
}
/** 等元素出现（最多 3 秒） */
async function waitPoint(hostTag, selector, nth = 0) {
  for (let i = 0; i < 30; i++) {
    const p = await shadowPoint(hostTag, selector, nth);
    if (p) return p;
    await sleep(100);
  }
  throw new Error('没等到 ' + selector);
}
/** 输入框里第 n 个〔引用N〕的位置 */
const markPoint = (n) => evalJS(`(() => {
  const w = document.createTreeWalker(document.getElementById('input'), NodeFilter.SHOW_TEXT), m = ${JSON.stringify(S.mark(n))};
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    const k = t.nodeValue.indexOf(m);
    if (k >= 0) { const r = document.createRange(); r.setStart(t, k + 1); r.setEnd(t, k + m.length - 1); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }
  }
})()`);

// ---------------------------------------------------------------- 录制
// 整个过程只开一次录屏（中途重开会让画面尺寸变），每段开头记个名字，帧按时间归到当前这一段
let casting = false;
async function startRec(name) {
  if (!casting) {
    await cdp('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: W, maxHeight: H + 200 });
    casting = true;
    await sleep(300);
  }
  frames = { name, list: [] };
}
async function stopRec() {
  await sleep(200);
  const end = Date.now() / 1000;
  const dir = join(outDir, frames.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const meta = frames.list.map((f, i) => {
    writeFileSync(join(dir, `${String(i).padStart(4, '0')}.png`), Buffer.from(f.data, 'base64'));
    return { file: `${String(i).padStart(4, '0')}.png`, t: f.t };
  });
  writeFileSync(join(dir, 'frames.json'), JSON.stringify({ end, frames: meta }));
  console.log(`录好 ${frames.name}：${meta.length} 帧，${(end - meta[0].t).toFixed(1)} 秒`);
  frames = null;
}
async function openPage() {
  await cdp('Page.navigate', { url: pathToFileURL(join(root, 'test', S.page)).href + '?qdlang=' + LANG });
  await sleep(900);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
}

async function sceneQuote() {
  await openPage();
  await startRec('1-quote');
  await caption(S.c1);
  await sleep(500);
  await dragSelect('#p1', S.q1);
  await sleep(450);
  const b = await waitPoint('quotedock-ui', '.btn-quote');
  await click(b.x - 10, b.y, 450);
  await sleep(450);
  await caption(S.c2);
  await sleep(300);
  await type(S.n1);
  await sleep(400);
  await key('Enter', 0, 'Enter', 13);
  await sleep(1300);
  await caption(S.c3);
  await sleep(400);
  await dragSelect('#p2', S.q2);
  await sleep(400);
  const b2 = await waitPoint('quotedock-ui', '.btn-quote');
  await click(b2.x - 10, b2.y, 450);
  await sleep(500);
  await type(S.n2);
  await sleep(300);
  await key('Enter', 0, 'Enter', 13);
  await sleep(1300);
  await caption(S.c4);
  const p = await waitPoint('quotedock-ui', '.pill', 0);
  await click(p.x, p.y, 700);
  await sleep(1500);
  await key('Escape', 0, 'Escape', 27);
  await sleep(900);
  await caption('');
  await sleep(500);
  await stopRec();
}

/** 点输入框末尾的空白处，光标落到最后 */
async function clickInputEnd(ms = 700) {
  const p = await evalJS(`(() => { const b = document.getElementById('input').getBoundingClientRect(); return { x: b.right - 60, y: b.top + b.height / 2 }; })()`);
  await click(p.x, p.y, ms);
}

async function sceneMark() {
  // 接着上一段的状态：引用栏里已有 2 条，输入框里有〔引用1〕〔引用2〕
  await startRec('2-inline');
  await caption(S.c5);
  await clickInputEnd();
  await sleep(200);
  await type(S.pre3);
  await sleep(200);
  await dragSelect('#p3', S.q3);
  await sleep(400);
  const b = await waitPoint('quotedock-ui', '.btn-quote');
  await click(b.x - 10, b.y, 450);
  await sleep(350);
  await key('Enter', 0, 'Enter', 13);
  await sleep(1300);
  await type(S.post3);
  await sleep(900);
  await caption(S.c6);
  await evalJS(`scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })`);
  await sleep(1000);
  const m = await markPoint(1);
  await click(m.x, m.y, 800);
  await sleep(2800);
  await caption('');
  await sleep(400);
  await stopRec();
}

async function sceneSend() {
  await startRec('3-send');
  await caption(S.c7);
  await clickInputEnd(600);
  await sleep(600);
  await key('Enter', 0, 'Enter', 13);
  await sleep(1800);
  await caption(S.c8);
  await sleep(1200);
  const r = await waitPoint('quotedock-fold', '.raw').catch(() => null);
  if (r) {
    await click(r.x, r.y, 800);
    await sleep(2200);
    await click(r.x, r.y, 300);
    await sleep(900);
  }
  await caption('');
  await sleep(500);
  await stopRec();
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
    if (d.method === 'Page.screencastFrame') {
      if (frames) frames.list.push({ data: d.params.data, t: d.params.metadata.timestamp });
      cdp('Page.screencastFrameAck', { sessionId: d.params.sessionId });
      return;
    }
    if (d.id && waiting.has(d.id)) {
      const w = waiting.get(d.id); waiting.delete(d.id);
      d.error ? w.rej(new Error(w.method + ': ' + d.error.message)) : w.res(d.result);
    }
  };
  await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('DOM.enable');
  // 热身：Edge 启动几秒后会弹一条约 34px 的提示栏，网页区域随之变矮。等它出来（最多 15 秒）再开始录，整段画面尺寸才一致
  await openPage();
  const h0 = await evalJS('innerHeight');
  const t0 = Date.now();
  while (Date.now() - t0 < 15000 && (await evalJS('innerHeight')) === h0) await sleep(250);
  console.log(`提示栏${(await evalJS('innerHeight')) === h0 ? '没出现' : `在 ${((Date.now() - t0) / 1000).toFixed(1)} 秒时出现`}，网页区域`, await evalJS('[innerWidth, innerHeight].join("×")'));
  const vp = await evalJS('[innerWidth, innerHeight]');
  if (vp[0] !== W || vp[1] !== H) console.log('注意：网页区域是', vp.join('×'), '，不是', `${W}×${H}`);
  await sceneQuote();
  await sceneMark();
  await sceneSend();
  await cdp('Page.stopScreencast');
} catch (e) {
  console.error('录制出错：', e);
  process.exitCode = 1;
} finally {
  try { ws && ws.close(); } catch (_) { /* */ }
  proc.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch (_) { /* */ }
}
