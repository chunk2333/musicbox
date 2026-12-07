/**
 * 部署后冒烟测试：对已部署实例执行 设置密码 → 上传 → 前台浏览/播放 → 清理测试数据。
 * 用法：node deploy-smoke.mjs [baseUrl]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.e2e-shots', 'deploy');
const BASE = process.argv[2] ?? 'http://192.168.123.172:8330';
const FIXTURES = path.join(ROOT, 'server/test/fixtures');
const PASSWORD = process.env.MB_ADMIN_PW ?? 'MusicBox@2026';

fs.mkdirSync(SHOTS, { recursive: true });
const problems = [];
let shotNo = 0;

async function shot(page, name) {
  shotNo += 1;
  await page.screenshot({ path: path.join(SHOTS, `${String(shotNo).padStart(2, '0')}-${name}.png`) });
  console.log(`  📸 ${name}`);
}

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const page = await context.newPage();
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('favicon')) problems.push(`console: ${m.text().slice(0, 160)}`);
});

try {
  console.log(`▶ 冒烟目标: ${BASE}`);

  console.log('▶ 1. 首页（空曲库）');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  if (!(await page.getByText('曲库还是空的').isVisible().catch(() => false))) {
    problems.push('部署实例首页未显示空曲库提示（可能已有数据）');
  }
  await shot(page, 'home');

  console.log('▶ 2. 管理后台初始化');
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const needsSetup = await page.getByText('首次使用：请设置管理员密码').isVisible().catch(() => false);
  if (needsSetup) {
    await page.fill('#admin-password', PASSWORD);
    await page.fill('#admin-confirm', PASSWORD);
    await page.getByRole('button', { name: '设置密码并进入' }).click();
  } else {
    await page.fill('#admin-password', PASSWORD);
    await page.getByRole('button', { name: '登录' }).click();
  }
  await page.waitForSelector('.admin-shell, .login-error', { timeout: 10000 });
  if (await page.locator('.login-error').isVisible().catch(() => false)) {
    problems.push(`后台登录失败: ${await page.locator('.login-error').innerText()}`);
  } else {
    await page.waitForSelector('.stat-grid', { timeout: 10000 });
    await shot(page, 'dashboard');
  }

  console.log('▶ 3. 上传测试音频');
  await page.getByRole('link', { name: '上传' }).click();
  await page.waitForSelector('.dropzone', { timeout: 8000 });
  await page.locator('input[type="file"][multiple]').setInputFiles([
    path.join(FIXTURES, 'jay_fantei_01.mp3'),
    path.join(FIXTURES, 'jay_fantei_02.flac'),
  ]);
  await page.waitForFunction(
    () => {
      const h = [...document.querySelectorAll('h3')].find((x) => x.textContent?.includes('上传队列'));
      return h ? (h.textContent || '').includes('0 个等待/进行中') : false;
    },
    { timeout: 90000 },
  );
  const queueText = await page.locator('section:has(.upload-item)').innerText();
  console.log(`  队列: ${queueText.replace(/\n/g, ' | ').slice(0, 160)}`);
  if (!queueText.includes('已入库') || (queueText.match(/已入库/g) || []).length < 2) {
    problems.push('部署上传未成功入库 2 首');
  }
  await shot(page, 'upload');

  console.log('▶ 4. 前台浏览 + 播放');
  await page.goto(`${BASE}/albums`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot(page, 'albums');
  await page.locator('.cover-card').first().click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: '播放', exact: true }).first().click();
  await page.waitForTimeout(1500);
  const audioOk = await page.evaluate(() => {
    const a = document.querySelector('audio');
    return a ? { exists: true, rs: a.readyState, err: a.error?.code ?? null } : { exists: false };
  });
  console.log(`  audio: ${JSON.stringify(audioOk)}`);
  if (!audioOk.exists || audioOk.err) problems.push(`部署播放异常: ${JSON.stringify(audioOk)}`);
  await shot(page, 'playing');

  console.log('▶ 5. 全屏播放页（歌词）');
  await page.locator('.player-bar').getByRole('button', { name: '展开播放页', exact: true }).click();
  await page.waitForSelector('.full-player', { timeout: 5000 });
  await page.waitForTimeout(1200);
  const lyricCount = await page.locator('.fp-lyric-line').count();
  console.log(`  歌词行: ${lyricCount}`);
  await shot(page, 'full-player');
  await page.getByRole('button', { name: '收起播放页' }).click();
  await page.waitForTimeout(400);

  console.log('▶ 6. 清理测试数据（删除 2 首测试曲目）');
  const ids = await page.evaluate(async () => {
    const res = await fetch('/api/admin/tracks?limit=50', { credentials: 'same-origin' });
    const body = await res.json();
    return (body.items || []).map((t) => t.id);
  });
  for (const id of ids) {
    const r = await page.evaluate(async (trackId) => {
      const res = await fetch(`/api/admin/tracks/${trackId}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'x-musicbox-csrf': '1' },
      });
      return res.status;
    }, id);
    console.log(`  delete track ${id}: HTTP ${r}`);
  }
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const emptyAgain = await page.getByText('曲库还是空的').isVisible().catch(() => false);
  if (!emptyAgain) problems.push('清理后曲库未回到空状态');
  await shot(page, 'home-clean');

  console.log('\n========================================');
  console.log(`部署冒烟完成：${problems.length} 个问题`);
  problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  process.exitCode = problems.length ? 1 : 0;
} catch (err) {
  console.error('💥 冒烟异常:', err.message);
  await shot(page, 'crash').catch(() => undefined);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(`截图: ${SHOTS}`);
}