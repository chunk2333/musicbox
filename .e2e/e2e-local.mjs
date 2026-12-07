/**
 * MusicBox 本地 E2E 测试：Playwright headless Chromium。
 * 覆盖：前台所有页面 + 后台所有页面 + 播放 + 上传/扫描/歌单/设置。
 * 每步截图到 .e2e-shots/，监控 console error / pageerror / 失败请求。
 * 用法：node e2e-local.mjs [baseUrl]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.e2e-shots');
const BASE = process.argv[2] ?? 'http://127.0.0.1:8330';
const FIXTURES = path.join(ROOT, 'server/test/fixtures');

fs.mkdirSync(SHOTS, { recursive: true });

let shotNo = 0;
const problems = [];
const stepLog = [];

function log(step) {
  stepLog.push(step);
  console.log(`\n▶ ${step}`);
}

async function shot(page, name) {
  shotNo += 1;
  const file = path.join(SHOTS, `${String(shotNo).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  console.log(`  📸 ${path.relative(ROOT, file)}`);
  return file;
}

function watch(page, label) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // 过滤已知噪音：favicon 404、媒体播放策略
      if (text.includes('favicon') || text.includes('ERR_ABORTED')) return;
      problems.push(`[${label}] console.error: ${text}`);
      console.log(`  ⚠️ console.error: ${text.slice(0, 200)}`);
    }
  });
  page.on('pageerror', (err) => {
    problems.push(`[${label}] pageerror: ${err.message}`);
    console.log(`  ⚠️ pageerror: ${err.message.slice(0, 300)}`);
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    if (url.includes('musicbrainz') || url.includes('coverart')) return; // 离线环境正常
    problems.push(`[${label}] requestfailed: ${req.method()} ${url} (${req.failure()?.errorText})`);
    console.log(`  ⚠️ requestfailed: ${req.method()} ${url.slice(0, 120)}`);
  });
  // HTTP 非 2xx 响应监控（定位 500 等）
  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 500) {
      problems.push(`[${label}] HTTP ${status}: ${res.request().method()} ${url}`);
      console.log(`  ⚠️ HTTP ${status}: ${res.request().method()} ${url}`);
    } else if (status >= 400) {
      // 预期内的 4xx：封面/歌词 404（无封面曲目）、416 Range
      const expected =
        (status === 404 && (url.includes('/api/public/cover/') || url.includes('/api/public/lyrics/'))) ||
        status === 416;
      if (!expected) {
        console.log(`  ℹ️ HTTP ${status}: ${res.request().method()} ${url.slice(0, 140)}`);
      }
    }
  });
}

async function clickSafe(page, locator, name) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout: 5000 });
    await locator.first().click();
    console.log(`  ✓ click: ${name}`);
    return true;
  } catch (err) {
    problems.push(`死按钮/不可点: ${name} — ${err.message.split('\n')[0]}`);
    console.log(`  ✗ click FAILED: ${name}`);
    return false;
  }
}

const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: 'zh-CN',
});
const page = await context.newPage();
watch(page, 'desktop');

try {
  // =========================================================================
  log('0. 首页加载（空曲库状态）');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await shot(page, 'home-empty');
  const emptyVisible = await page.getByText('曲库还是空的').isVisible().catch(() => false);
  if (!emptyVisible) {
    console.log('  ℹ️ 曲库非空（重复运行），跳过空状态检查');
  }

  // =========================================================================
  log('1. 管理后台：初始化设置密码');
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await shot(page, 'admin-setup');
  const setupVisible = await page.getByText('首次使用：请设置管理员密码').isVisible().catch(() => false);
  if (!setupVisible) {
    // 可能已设置过（重复运行）→ 尝试登录
    const loginVisible = await page.getByText('管理员登录').isVisible().catch(() => false);
    if (loginVisible) {
      await page.fill('#admin-password', 'testpass123');
      await clickSafe(page, page.getByRole('button', { name: '登录' }), '登录');
      await page.waitForURL('**/admin', { timeout: 8000 });
      await page.waitForSelector('.admin-shell', { timeout: 8000 });
    } else {
      problems.push('后台未显示设置/登录页');
    }
  } else {
    await page.fill('#admin-password', 'testpass123');
    await page.fill('#admin-confirm', 'testpass123');
    await clickSafe(page, page.getByRole('button', { name: '设置密码并进入' }), '设置密码');
    await page.waitForSelector('.admin-shell', { timeout: 10000 });
  }
  await page.waitForSelector('.stat-grid', { timeout: 10000 });
  await shot(page, 'admin-dashboard');

  // =========================================================================
  log('2. 上传页：上传测试音频');
  await clickSafe(page, page.getByRole('link', { name: '上传' }), '侧边栏-上传');
  await page.waitForSelector('.dropzone', { timeout: 8000 });
  await shot(page, 'admin-upload');
  // 通过隐藏 input 上传
  const fileInput = page.locator('input[type="file"][multiple]');
  await fileInput.setInputFiles([
    path.join(FIXTURES, 'jay_fantei_01.mp3'),
    path.join(FIXTURES, 'jay_fantei_02.flac'),
    path.join(FIXTURES, 'jay_fantei_03.mp3'),
    path.join(FIXTURES, 'notag_track.mp3'),
    path.join(FIXTURES, 'notes.txt'), // 应被拒收
  ]);
  // 等待队列处理完成（顺序上传 5 个文件）
  await page.waitForFunction(
    () => {
      const headers = [...document.querySelectorAll('h3')];
      const q = headers.find((h) => h.textContent?.includes('上传队列'));
      return q ? (q.textContent || '').includes('0 个等待/进行中') : false;
    },
    { timeout: 90000 },
  );
  await page.waitForTimeout(500);
  await shot(page, 'admin-upload-done');
  const uploadText = await page.locator('section:has(.upload-item)').innerText().catch(() => '');
  if (!uploadText.includes('已入库') && !uploadText.includes('曲库已存在')) {
    problems.push('上传结果未显示入库/已存在状态');
  }
  console.log(`  上传队列文本摘要: ${uploadText.replace(/\n/g, ' | ').slice(0, 220)}`);

  // =========================================================================
  log('3. 扫描导入页：配置目录 → 预览 → 入库');
  await clickSafe(page, page.getByRole('link', { name: '扫描导入' }), '侧边栏-扫描导入');
  await page.waitForSelector('.dropzone, .card', { timeout: 8000 });
  // 准备扫描目录：用 ffmpeg 生成一个曲库中不存在的新文件（不同频率 → 不同哈希）
  const scanDir = path.join(ROOT, '.dev/scan-source');
  fs.rmSync(scanDir, { recursive: true, force: true });
  fs.mkdirSync(scanDir, { recursive: true });
  const scanTrack = path.join(scanDir, '扫描测试曲.mp3');
  const randFreq = 500 + Math.floor(Math.random() * 400); // 每次运行内容不同 → 哈希必新
  execSync(
    `ffmpeg -y -loglevel error -f lavfi -i "sine=frequency=${randFreq}:duration=3" ` +
      `-metadata title="扫描测试曲" -metadata artist="扫描歌手" -metadata album="扫描专辑" ` +
      `-c:a libmp3lame -b:a 128k "${scanTrack}"`,
    { stdio: 'pipe' },
  );
  fs.copyFileSync(path.join(FIXTURES, 'cover.jpg'), path.join(scanDir, 'cover.jpg'));
  await page.fill('input[aria-label="新扫描目录路径"]', scanDir);
  await clickSafe(page, page.getByRole('button', { name: '添加' }), '添加扫描目录');
  await page.waitForTimeout(800);
  await clickSafe(page, page.getByRole('button', { name: /开始扫描/ }), '开始扫描');
  await page.waitForSelector('.scan-summary', { timeout: 20000 });
  await shot(page, 'admin-scan-preview');
  const summaryText = await page.locator('.scan-summary').innerText();
  console.log(`  扫描摘要: ${summaryText.replace(/\n/g, ' ')}`);
  if (!summaryText.includes('将新增 1')) {
    problems.push(`扫描预览应显示"将新增 1"，实际: ${summaryText.replace(/\n/g, ' ')}`);
  }
  // 全选新增 → 入库
  const checkboxes = page.locator('tbody input[type="checkbox"]');
  const cbCount = await checkboxes.count();
  if (cbCount > 0) {
    for (let i = 0; i < cbCount; i++) await checkboxes.nth(i).check();
    await clickSafe(page, page.getByRole('button', { name: /确认入库/ }), '确认入库');
    const importToast = page.locator('.toast', { hasText: '导入完成' });
    await importToast.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined);
    const importText = await importToast.first().innerText().catch(() => '');
    console.log(`  入库提示: ${importText}`);
    if (!importText.includes('成功 1')) problems.push(`扫描入库结果异常: ${importText}`);
    await shot(page, 'admin-scan-imported');
  } else {
    problems.push('扫描预览没有可入库的新文件');
  }

  // =========================================================================
  log('4. 仪表盘：统计 + 一致性检查');
  await clickSafe(page, page.getByRole('link', { name: '仪表盘' }), '侧边栏-仪表盘');
  await page.waitForSelector('.stat-grid', { timeout: 8000 });
  await shot(page, 'admin-dashboard-filled');
  const statText = await page.locator('.stat-grid').innerText();
  console.log(`  统计: ${statText.replace(/\n/g, ' | ').slice(0, 200)}`);
  await clickSafe(page, page.getByRole('button', { name: /一致性检查/ }), '一致性检查');
  await page.waitForTimeout(2500);
  await shot(page, 'admin-consistency');

  // =========================================================================
  log('5. 曲库管理：歌曲/专辑/歌手/待完善/建议 各 Tab');
  await clickSafe(page, page.getByRole('link', { name: '曲库管理' }), '侧边栏-曲库管理');
  await page.waitForSelector('.tabs', { timeout: 8000 });
  await shot(page, 'admin-library-tracks');
  const rowCount = await page.locator('tbody tr').count();
  console.log(`  歌曲表行数: ${rowCount}`);
  if (rowCount === 0) problems.push('曲库管理-歌曲表为空（上传应有数据）');

  // 编辑曲目模态框
  await clickSafe(page, page.locator('tbody tr').first().getByRole('button', { name: /编辑/ }), '编辑曲目');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await shot(page, 'admin-edit-track');
  await page.fill('#et-title', '简单爱（测试编辑）');
  await clickSafe(page, page.getByRole('button', { name: '保存' }), '保存编辑');
  await page.waitForTimeout(1500);
  const editedVisible = await page.getByText('简单爱（测试编辑）').first().isVisible().catch(() => false);
  if (!editedVisible) problems.push('曲目编辑保存后未生效');
  // 改回（通过编辑按钮重新打开，而不是点标题文本——点标题会触发播放）
  await clickSafe(
    page,
    page.getByRole('button', { name: /编辑 简单爱（测试编辑）/ }),
    '再次打开编辑',
  );
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('#et-title', '简单爱');
  await clickSafe(page, page.getByRole('button', { name: '保存' }), '保存编辑2');
  await page.waitForTimeout(1200);

  // 歌词模态框
  await clickSafe(page, page.locator('tbody tr').first().getByRole('button', { name: /歌词/ }), '歌词按钮');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await shot(page, 'admin-lyrics');
  await clickSafe(page, page.getByRole('button', { name: '取消' }), '取消歌词');

  // 专辑 Tab
  await clickSafe(page, page.getByRole('tab', { name: '专辑' }), 'Tab-专辑');
  await page.waitForTimeout(1200);
  await shot(page, 'admin-library-albums');
  // 歌手 Tab
  await clickSafe(page, page.getByRole('tab', { name: '歌手' }), 'Tab-歌手');
  await page.waitForTimeout(1200);
  await shot(page, 'admin-library-artists');
  // 待完善 Tab
  await clickSafe(page, page.getByRole('tab', { name: '待完善' }), 'Tab-待完善');
  await page.waitForTimeout(1200);
  await shot(page, 'admin-library-pending');
  // 建议 Tab
  await clickSafe(page, page.getByRole('tab', { name: '元数据建议' }), 'Tab-元数据建议');
  await page.waitForTimeout(1200);
  await shot(page, 'admin-library-suggestions');
  await clickSafe(page, page.getByRole('button', { name: /生成建议/ }), '生成建议按钮');
  await page.waitForTimeout(2000);

  // =========================================================================
  log('6. 共享歌单管理：创建/管理曲目/排序/编辑/删除');
  await clickSafe(page, page.getByRole('link', { name: '共享歌单' }), '侧边栏-共享歌单');
  await page.waitForSelector('.data-table, .empty-state', { timeout: 8000 });
  await clickSafe(page, page.getByRole('button', { name: /新建歌单/ }), '新建歌单');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('#pl-title', 'E2E测试歌单');
  await page.fill('#pl-desc', '自动化测试创建');
  await clickSafe(page, page.getByRole('button', { name: '创建' }), '创建歌单');
  await page.waitForTimeout(1500);
  await shot(page, 'admin-playlists');
  // 管理曲目
  await clickSafe(page, page.locator('tbody tr').first().getByRole('button', { name: /管理曲目/ }), '管理曲目');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('input[aria-label="搜索曲目"]', '简单');
  await page.waitForTimeout(900);
  await clickSafe(page, page.getByRole('button', { name: '添加' }), '搜索添加曲目');
  await shot(page, 'admin-playlist-manage');
  await clickSafe(page, page.getByRole('button', { name: /保存歌单/ }), '保存歌单');
  await page.waitForTimeout(1500);
  // 编辑
  await clickSafe(page, page.locator('tbody tr').first().getByRole('button', { name: /^编辑/ }), '编辑歌单');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('#epl-title', 'E2E测试歌单2');
  await clickSafe(page, page.getByRole('button', { name: '保存' }), '保存歌单编辑');
  await page.waitForTimeout(1200);
  // 删除（二次确认）
  await clickSafe(page, page.locator('tbody tr').first().getByRole('button', { name: /删除/ }), '删除歌单');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await shot(page, 'admin-playlist-delete-confirm');
  await clickSafe(page, page.getByRole('button', { name: /确认删除/ }), '确认删除歌单');
  await page.waitForTimeout(1200);

  // =========================================================================
  log('7. 系统设置页：开关与数值');
  await clickSafe(page, page.getByRole('link', { name: '系统设置' }), '侧边栏-系统设置');
  await page.waitForSelector('.settings-section', { timeout: 8000 });
  await shot(page, 'admin-settings');
  // 切换"错误自动下一首"再切回（开关 input 视觉隐藏，点 label 触发）
  const autoNextSwitch = page.locator('label.switch', {
    has: page.locator('input[aria-label="错误自动下一首"]'),
  });
  await autoNextSwitch.click();
  await page.waitForTimeout(800);
  await autoNextSwitch.click();
  await page.waitForTimeout(800);
  // 数值设置：并发流 4 → 5 → 4
  const streamInput = page.locator('input[aria-label="并发流上限"]');
  await streamInput.fill('5');
  await streamInput.press('Enter');
  await page.waitForTimeout(900);
  await streamInput.fill('4');
  await streamInput.press('Enter');
  await page.waitForTimeout(900);
  await shot(page, 'admin-settings-after');

  // =========================================================================
  log('8. 前台：首页/专辑/歌手/歌曲/搜索');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await shot(page, 'front-home');
  const homeHasContent = await page.locator('.section').count();
  console.log(`  首页 section 数: ${homeHasContent}`);

  await page.goto(`${BASE}/albums`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot(page, 'front-albums');

  await page.goto(`${BASE}/artists`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot(page, 'front-artists');

  await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot(page, 'front-tracks');
  // 点击排序
  await clickSafe(page, page.getByText('标题').first(), '排序-标题');
  await page.waitForTimeout(600);

  // 搜索
  await page.goto(`${BASE}/search`, { waitUntil: 'networkidle' });
  await page.fill('input[aria-label="搜索输入"]', '简单');
  await page.waitForTimeout(1200);
  await shot(page, 'front-search');
  const searchResults = await page.locator('.track-row').count();
  console.log(`  搜索结果行数: ${searchResults}`);
  if (searchResults === 0) problems.push('搜索"简单"无结果');

  // =========================================================================
  log('9. 前台：专辑详情 + 播放 + 播放底栏 + 队列');
  await page.goto(`${BASE}/albums`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await clickSafe(page, page.locator('.cover-card').first(), '进入专辑详情');
  await page.waitForTimeout(1000);
  await shot(page, 'front-album-detail');
  // 播放全部
  await clickSafe(page, page.getByRole('button', { name: '播放', exact: true }), '专辑-播放');
  await page.waitForTimeout(1500);
  const playerBarVisible = await page.locator('.player-bar').isVisible();
  if (!playerBarVisible) problems.push('播放后播放底栏未显示');
  await shot(page, 'front-player-bar');
  // 播放状态：audio 元素
  const audioState = await page.evaluate(() => {
    const a = document.querySelector('audio');
    if (!a) return { exists: false };
    return {
      exists: true,
      src: (a.currentSrc || a.src || '').slice(-40),
      paused: a.paused,
      readyState: a.readyState,
      duration: a.duration,
      error: a.error ? a.error.code : null,
    };
  });
  console.log(`  audio 状态: ${JSON.stringify(audioState)}`);
  if (!audioState.exists) problems.push('播放后无 audio 元素');
  else if (audioState.error) problems.push(`audio 错误 code=${audioState.error}`);

  // 音频事件诊断 + 播放进展轮询
  await page.evaluate(() => {
    window.__audioEvents = [];
    const a = document.querySelector('audio');
    if (a) {
      for (const ev of ['ended', 'error', 'pause', 'play', 'stalled']) {
        a.addEventListener(ev, () => window.__audioEvents.push(`${ev}@${a.currentTime.toFixed(2)}`));
      }
    }
  });
  let sawProgress = false;
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(500);
    const st = await page.evaluate(() => {
      const a = document.querySelector('audio');
      return a
        ? { t: +a.currentTime.toFixed(2), paused: a.paused, rs: a.readyState, err: a.error?.code ?? null }
        : null;
    });
    console.log(`  audio@${((i + 1) * 0.5).toFixed(1)}s: ${JSON.stringify(st)}`);
    if (st && st.t > 0.3) sawProgress = true;
  }
  const audioEvents = await page.evaluate(() => window.__audioEvents || []);
  console.log(`  audio events: ${audioEvents.join(', ') || '(none)'}`);
  if (!sawProgress) problems.push('播放 4 秒后 currentTime 仍为 0（音频未实际播放）');

  // 队列抽屉
  const pb0 = page.locator('.player-bar');
  await clickSafe(page, pb0.getByRole('button', { name: '播放队列', exact: true }), '打开队列');
  await page.waitForSelector('.queue-drawer', { timeout: 5000 });
  await page.waitForTimeout(400); // 等待入场动画结束，截图才代表稳定状态
  await shot(page, 'front-queue');
  const queueItems = await page.locator('.queue-item').count();
  console.log(`  队列项数: ${queueItems}`);
  if (queueItems === 0) problems.push('队列为空（应包含播放列表）');
  // 播放控制按钮限定在播放底栏内（避免与曲目行"下一首播放"按钮子串误匹配）
  const pb = page.locator('.player-bar');
  // 队列打开时播放控制仍可操作（backdrop 不遮挡播放底栏）
  await clickSafe(page, pb.getByRole('button', { name: '下一首', exact: true }), '队列打开时-下一首');
  await page.waitForTimeout(500);
  await clickSafe(page, page.getByRole('button', { name: '关闭队列', exact: true }), '关闭队列');
  await page.waitForTimeout(400);

  // 下一首/上一首
  await clickSafe(page, pb.getByRole('button', { name: '下一首', exact: true }), '下一首');
  await page.waitForTimeout(800);
  await clickSafe(page, pb.getByRole('button', { name: '上一首', exact: true }), '上一首');
  await page.waitForTimeout(500);
  // 随机/循环
  await clickSafe(page, pb.getByRole('button', { name: '随机播放', exact: true }), '随机播放切换');
  await clickSafe(page, pb.getByRole('button', { name: '循环模式', exact: true }), '循环切换');
  await clickSafe(page, pb.getByRole('button', { name: '循环模式', exact: true }), '循环切换2');
  await clickSafe(page, pb.getByRole('button', { name: '循环模式', exact: true }), '循环切换3');
  // 暂停/播放
  await clickSafe(page, pb.getByRole('button', { name: '暂停', exact: true }), '暂停');
  await clickSafe(page, pb.getByRole('button', { name: '播放', exact: true }), '播放');

  // =========================================================================
  log('10. 前台：全屏播放页（歌词）');
  // 先播放有内嵌歌词的曲目（简单爱），验证歌词滚动
  await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await clickSafe(page, page.getByText('简单爱').first(), '播放简单爱（有歌词）');
  await page.waitForTimeout(1200);
  await clickSafe(page, page.locator('.player-bar').getByRole('button', { name: '展开播放页', exact: true }), '展开播放页');
  await page.waitForSelector('.full-player', { timeout: 5000 });
  await page.waitForTimeout(1500);
  await shot(page, 'front-full-player');
  const lyricLines = await page.locator('.fp-lyric-line').count();
  console.log(`  歌词行数: ${lyricLines}`);
  if (lyricLines === 0) problems.push('有歌词的曲目在全屏播放页未显示歌词行');
  // 点击歌词行跳转
  if (lyricLines > 1) {
    await clickSafe(page, page.locator('.fp-lyric-line').nth(1), '点击歌词行');
  }
  await clickSafe(page, page.getByRole('button', { name: '收起播放页' }), '收起播放页');
  await page.waitForTimeout(600);

  // =========================================================================
  log('11. 前台：添加到歌单（本地）+ 歌单页 + 歌单详情');
  await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  // 第一行的"添加到歌单"
  await clickSafe(page, page.locator('.track-row').first().getByRole('button', { name: /添加到歌单/ }), '添加到歌单');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await shot(page, 'front-add-to-playlist');
  await page.fill('input[placeholder="新建歌单名称…"]', 'E2E本地歌单');
  await clickSafe(page, page.getByRole('button', { name: /创建并添加/ }), '创建并添加');
  await page.waitForTimeout(1000);

  await page.goto(`${BASE}/playlists`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await shot(page, 'front-playlists');
  // 进入本地歌单
  await clickSafe(page, page.getByText('E2E本地歌单').first(), '进入本地歌单');
  await page.waitForTimeout(1000);
  await shot(page, 'front-local-playlist');
  // 重命名
  await clickSafe(page, page.getByRole('button', { name: /重命名/ }), '重命名歌单');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('#rename-input', 'E2E本地歌单-改');
  await clickSafe(page, page.getByRole('button', { name: '保存' }), '保存重命名');
  await page.waitForTimeout(1000);
  const renamedVisible = await page.getByText('E2E本地歌单-改').first().isVisible().catch(() => false);
  if (!renamedVisible) problems.push('歌单重命名未生效');
  // 播放歌单
  await clickSafe(page, page.getByRole('button', { name: '播放', exact: true }), '歌单播放');
  await page.waitForTimeout(1000);
  // 删除（二次确认）
  await clickSafe(page, page.getByRole('button', { name: /删除/ }), '删除歌单按钮');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await shot(page, 'front-playlist-delete');
  await clickSafe(page, page.getByRole('button', { name: '确认删除' }), '确认删除歌单');
  await page.waitForTimeout(1000);

  // =========================================================================
  log('12. 前台：歌手详情 + 主题切换 + 顶栏搜索');
  await page.goto(`${BASE}/artists`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await clickSafe(page, page.locator('.cover-card').first(), '进入歌手详情');
  await page.waitForTimeout(1000);
  await shot(page, 'front-artist-detail');
  // 主题切换（侧边栏底部）
  await clickSafe(page, page.getByRole('button', { name: '切换主题' }), '切换浅色主题');
  await page.waitForTimeout(600);
  await shot(page, 'front-light-theme');
  const themeAttr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  if (themeAttr !== 'light') problems.push(`主题切换失败: data-theme=${themeAttr}`);
  await clickSafe(page, page.getByRole('button', { name: '切换主题' }), '切回深色');
  // 顶栏搜索
  await page.fill('.topbar-search input', '范特西');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await shot(page, 'front-topbar-search');
  if (!page.url().includes('/search')) problems.push('顶栏搜索未跳转');

  // =========================================================================
  log('13. 移动端视口（390x844）：底部导航 + 紧凑播放栏');
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    isMobile: true,
    hasTouch: true,
  });
  const mpage = await mobileCtx.newPage();
  watch(mpage, 'mobile');
  await mpage.goto(BASE, { waitUntil: 'networkidle' });
  await mpage.waitForTimeout(800);
  await shot(mpage, 'mobile-home');
  const bottomNavVisible = await mpage.locator('.bottom-nav').isVisible();
  if (!bottomNavVisible) problems.push('移动端底部导航未显示');
  const sidebarHidden = await mpage.locator('.sidebar').isHidden();
  if (!sidebarHidden) problems.push('移动端侧边栏未隐藏');
  // 底部导航点击
  await clickSafe(mpage, mpage.locator('.bottom-nav >> text=音乐库'), '移动端-音乐库');
  await mpage.waitForTimeout(800);
  await shot(mpage, 'mobile-albums');
  await clickSafe(mpage, mpage.locator('.bottom-nav >> text=搜索'), '移动端-搜索');
  await mpage.waitForTimeout(800);
  await shot(mpage, 'mobile-search');
  // 播放并检查紧凑播放栏
  await mpage.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await mpage.waitForTimeout(800);
  await clickSafe(mpage, mpage.locator('.track-row').first(), '移动端播放第一首');
  await mpage.waitForTimeout(1200);
  const mobilePlayerBar = await mpage.locator('.player-bar').isVisible();
  if (!mobilePlayerBar) problems.push('移动端播放底栏未显示');
  await shot(mpage, 'mobile-playing');
  await mobileCtx.close();

  // =========================================================================
  log('14. 布局检查：关键元素无重叠/溢出');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const layoutIssues = await page.evaluate(() => {
    const issues = [];
    // 横向溢出
    if (document.documentElement.scrollWidth > window.innerWidth + 2) {
      issues.push(`页面横向溢出: scrollWidth=${document.documentElement.scrollWidth} > innerWidth=${window.innerWidth}`);
    }
    // 播放底栏与内容不重叠（底栏应在视口内）
    const bar = document.querySelector('.player-bar');
    if (bar) {
      const r = bar.getBoundingClientRect();
      if (r.bottom > window.innerHeight + 2 || r.top < 0) {
        issues.push(`播放底栏超出视口: top=${r.top} bottom=${r.bottom}`);
      }
    }
    // 侧边栏导航可见性
    const sidebar = document.querySelector('.sidebar');
    if (sidebar) {
      const r = sidebar.getBoundingClientRect();
      if (r.width < 100) issues.push(`侧边栏宽度过窄: ${r.width}`);
    }
    return issues;
  });
  layoutIssues.forEach((i) => problems.push(`布局: ${i}`));
  console.log(layoutIssues.length === 0 ? '  ✓ 布局检查通过' : `  ✗ ${layoutIssues.length} 个布局问题`);

  console.log('\n========================================');
  console.log(`E2E 完成：${stepLog.length} 步，${problems.length} 个问题`);
  if (problems.length > 0) {
    console.log('\n问题列表:');
    problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  }
  process.exitCode = problems.length > 0 ? 1 : 0;
} catch (err) {
  console.error('\n💥 E2E 异常中断:', err);
  await shot(page, 'crash').catch(() => undefined);
  problems.push(`异常: ${err.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  fs.writeFileSync(
    path.join(SHOTS, 'problems.txt'),
    problems.length ? problems.join('\n') : '无问题',
  );
  console.log(`\n截图目录: ${SHOTS}`);
}