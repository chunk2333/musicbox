/**
 * 移动端控件回归：全屏播放页控件不溢出屏幕、走带控件成组、音量隐藏（系统音量）。
 * 用法：PLAYWRIGHT_BROWSERS_PATH=../.pw-browsers node mobile-controls.mjs [baseUrl]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.e2e-shots', 'mobile');
const BASE = process.argv[2] ?? 'http://127.0.0.1:8330';

fs.mkdirSync(SHOTS, { recursive: true });
const problems = [];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();

page.on('console', (m) => {
  if (m.type() === 'error') problems.push(`console.error: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('response', (r) => {
  if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`);
});

console.log('→ 首页');
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.screenshot({ path: path.join(SHOTS, 'home.png') });

console.log('→ 歌曲页');
await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
await page.waitForSelector('.track-row', { timeout: 8000 });

console.log('→ 播放第一首');
await page.locator('.track-row').first().locator('.t-title').click();
await page.waitForTimeout(900);

console.log('→ 打开全屏播放页');
await page.locator('[aria-label="展开播放页"]').first().click();
await page.waitForSelector('.transport-group', { timeout: 8000 });
await page.screenshot({ path: path.join(SHOTS, 'entering-mid.png') });
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(SHOTS, 'fullplayer.png') });

const metrics = await page.evaluate(() => {
  const vw = window.innerWidth;
  const group = document.querySelector('.transport-group')?.getBoundingClientRect();
  const row = document.querySelector('.fp-controls .pb-controls')?.getBoundingClientRect();
  const vol = document.querySelector('.fp-controls .volume-control');
  return {
    vw,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    group: group && { left: group.left, right: group.right },
    row: row && { left: row.left, right: row.right },
    volumeVisible: !!vol && getComputedStyle(vol).display !== 'none',
  };
});
console.log('  metrics:', JSON.stringify(metrics));

if (metrics.scrollWidth > metrics.vw) problems.push(`页面横向溢出: scrollWidth ${metrics.scrollWidth} > ${metrics.vw}`);
if (metrics.group && (metrics.group.left < 0 || metrics.group.right > metrics.vw))
  problems.push(`走带组超出视口: ${JSON.stringify(metrics.group)}`);
if (metrics.row && (metrics.row.left < 0 || metrics.row.right > metrics.vw))
  problems.push(`控件行超出视口: ${JSON.stringify(metrics.row)}`);
if (metrics.volumeVisible) problems.push('移动端音量滑条仍可见（应隐藏）');

const anim = await page.evaluate(() => getComputedStyle(document.querySelector('.full-player')).animationName);
if (!anim.includes('fp-enter')) problems.push(`进入过渡动画缺失: ${anim}`);

console.log('→ 组内按钮可用性：暂停→播放、下一首');
const pauseBtn = page.locator('.transport-group [aria-label="暂停"]');
await pauseBtn.click();
await page.waitForTimeout(300);
const playBtn = page.locator('.transport-group [aria-label="播放"]');
if ((await playBtn.count()) === 0) problems.push('点击暂停后未出现播放按钮（按钮失效）');
else await playBtn.click();

const idxBefore = await page.evaluate(() => window.__mb_probe ?? null);
await page.locator('.transport-group [aria-label="下一首"]').click();
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(SHOTS, 'after-next.png') });
void idxBefore;

console.log('→ 收起过渡：leaving 类 + 延迟离开路由');
await page.locator('[aria-label="收起播放页"]').click();
await page.waitForTimeout(60);
const leaving = await page.evaluate(() => !!document.querySelector('.full-player.leaving'));
if (!leaving) problems.push('收起时未加 leaving 类（退出动画缺失）');
await page.waitForTimeout(500);
if (page.url().endsWith('/player')) problems.push('收起动画后仍停留在 /player');

// 桌面宽度对照截图
console.log('→ 桌面视口对照');
const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const dpage = await desk.newPage();
dpage.on('pageerror', (e) => problems.push(`desktop pageerror: ${e.message}`));
await dpage.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
await dpage.waitForSelector('.track-row', { timeout: 8000 });
await dpage.locator('.track-row').first().locator('.t-title').click();
await dpage.waitForTimeout(700);
await dpage.locator('[aria-label="展开播放页"]').first().click();
await dpage.waitForSelector('.transport-group');
await dpage.waitForTimeout(400);
await dpage.screenshot({ path: path.join(SHOTS, 'desktop-fullplayer.png') });

await browser.close();

if (problems.length) {
  console.error('❌ 发现问题:');
  for (const p of problems) console.error('  -', p);
  process.exit(1);
}
console.log('✅ 移动端/桌面端控件检查通过');