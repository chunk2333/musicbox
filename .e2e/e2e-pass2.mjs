/**
 * 第二轮 E2E：覆盖第一轮未点击的控件。
 * 封面上传（filechooser）、歌单排序/封面、导出/导入（download/filechooser）、
 * 进度/音量拖拽、顶栏前进后退、队列操作、建议采纳、改密码、扫描目录移除/放弃预览、
 * 专辑/歌手编辑、上传队列清理、PWA 注册。
 * 用法：node e2e-pass2.mjs [baseUrl]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, '.e2e-shots', 'pass2');
const BASE = process.argv[2] ?? 'http://127.0.0.1:8330';
const FIXTURES = path.join(ROOT, 'server/test/fixtures');
const PASSWORD = process.env.MB_ADMIN_PW ?? 'testpass123';

fs.mkdirSync(SHOTS, { recursive: true });
const problems = [];
let shotNo = 0;

async function shot(page, name) {
  shotNo += 1;
  await page.screenshot({ path: path.join(SHOTS, `${String(shotNo).padStart(2, '0')}-${name}.png`) });
  console.log(`  📸 ${name}`);
}

function click(...args) {
  // 兼容 click(page, locator, name) 与 click(locator, name) 两种调用
  const [locator, name, opts = {}] = args.length === 2 ? args : args.slice(1);
  return locator
    .first()
    .click({ timeout: opts.timeout ?? 8000 })
    .then(() => {
      console.log(`  ✓ ${name}`);
      return true;
    })
    .catch((err) => {
      problems.push(`死按钮/不可点: ${name} — ${err.message.split('\n')[0]}`);
      console.log(`  ✗ ${name}`);
      return false;
    });
}

/** 点击并捕获 filechooser，提供文件 */
async function clickWithFile(page, locator, filePath, name) {
  const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 8000 }), locator.first().click({ timeout: 8000 })]);
  if (!fc) {
    problems.push(`无文件选择框: ${name}`);
    return false;
  }
  await fc.setFiles(filePath);
  console.log(`  ✓ ${name}（filechooser）`);
  return true;
}

const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
const page = await context.newPage();
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('favicon')) problems.push(`console: ${m.text().slice(0, 160)}`);
});
page.on('response', (res) => {
  if (res.status() >= 500) problems.push(`HTTP ${res.status()}: ${res.request().method()} ${res.url()}`);
});

const toastText = async () => (await page.locator('.toast').first().innerText().catch(() => ''));

try {
  console.log(`▶ pass2 目标: ${BASE}`);

  // PWA：SW 已注册
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const swReg = await page.evaluate(() => navigator.serviceWorker?.getRegistration?.().then((r) => !!r));
  console.log(`  Service Worker 注册: ${swReg}`);
  if (!swReg) problems.push('PWA Service Worker 未注册');

  // 登录后台
  await page.goto(`${BASE}/admin`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  if (await page.getByText('管理员登录').isVisible().catch(() => false)) {
    await page.fill('#admin-password', PASSWORD);
    await click(page, page.getByRole('button', { name: '登录' }), '登录');
    await page.waitForSelector('.admin-shell', { timeout: 8000 });
  }

  // ── 1. 上传队列：清除已完成 / 刷新历史 ─────────────────────────────
  console.log('▶ 1. 上传页：上传 + 清除已完成 + 刷新历史');
  await click(page, page.getByRole('link', { name: '上传' }), '侧边栏-上传');
  await page.waitForSelector('.dropzone', { timeout: 8000 });
  await page.locator('input[type="file"][multiple]').setInputFiles(path.join(FIXTURES, 'jay_fantei_03.mp3'));
  await page.waitForFunction(
    () => {
      const h = [...document.querySelectorAll('h3')].find((x) => x.textContent?.includes('上传队列'));
      return h ? (h.textContent || '').includes('0 个等待/进行中') : false;
    },
    { timeout: 60000 },
  );
  await click(page, page.getByRole('button', { name: '清除已完成' }), '清除已完成');
  await page.waitForTimeout(400);
  if (await page.locator('.upload-item').count()) problems.push('清除已完成后队列项仍在');
  await click(page, page.getByRole('button', { name: '刷新历史' }), '刷新历史');
  await page.waitForTimeout(600);

  // ── 2. 曲目封面上传（filechooser）─────────────────────────────────
  console.log('▶ 2. 曲库：曲目封面上传');
  await click(page, page.getByRole('link', { name: '曲库管理' }), '侧边栏-曲库管理');
  await page.waitForSelector('.tabs', { timeout: 8000 });
  const noCoverRow = page.locator('tbody tr', { hasText: 'notag_track' }).first();
  await noCoverRow.waitFor({ state: 'visible', timeout: 8000 }); // 等表格数据加载，避免竞态
  const hadNoCoverChip = await noCoverRow.getByText('无封面').isVisible().catch(() => false);
  console.log(`  notag_track 原有无封面标记: ${hadNoCoverChip}`);
  await clickWithFile(page, noCoverRow.getByRole('button', { name: /上传封面/ }), path.join(FIXTURES, 'cover.jpg'), '曲目封面上传');
  await page.waitForTimeout(1500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const stillNoCover = await page
    .locator('tbody tr', { hasText: 'notag_track' })
    .first()
    .getByText('无封面')
    .isVisible()
    .catch(() => false);
  if (hadNoCoverChip && stillNoCover) problems.push('封面上传后仍显示"无封面"');
  await shot(page, 'cover-uploaded');

  // ── 3. 曲目编辑：碟号 ─────────────────────────────────────────────
  console.log('▶ 3. 曲目编辑：修改碟号');
  await click(page, page.locator('tbody tr').first().getByRole('button', { name: /编辑/ }), '编辑曲目');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('#et-dn', '2');
  await click(page, page.getByRole('button', { name: '保存' }), '保存碟号');
  await page.waitForTimeout(1200);

  // ── 4. 专辑编辑 / 歌手编辑 ────────────────────────────────────────
  console.log('▶ 4. 专辑编辑 + 歌手编辑');
  await click(page, page.getByRole('tab', { name: '专辑' }), 'Tab-专辑');
  await page.waitForTimeout(1000);
  await click(page, page.locator('tbody tr').first().getByRole('button', { name: /编辑/ }), '编辑专辑');
  await page.waitForSelector('.modal', { timeout: 5000 });
  const yearInput = page.locator('#ea-year');
  const oldYear = await yearInput.inputValue();
  await yearInput.fill(String(Number(oldYear || 2001) + 1));
  await click(page, page.getByRole('button', { name: '保存' }), '保存专辑年份');
  await page.waitForTimeout(1200);
  // 改回
  await click(page, page.locator('tbody tr').first().getByRole('button', { name: /编辑/ }), '再编辑专辑');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await yearInput.fill(oldYear);
  await click(page, page.getByRole('button', { name: '保存' }), '改回年份');
  await page.waitForTimeout(1000);

  await click(page, page.getByRole('tab', { name: '歌手' }), 'Tab-歌手');
  await page.waitForTimeout(1000);
  await click(page, page.locator('tbody tr').first().getByRole('button', { name: /编辑/ }), '编辑歌手');
  await page.waitForSelector('.modal', { timeout: 5000 });
  const nameInput = page.locator('#ear-name');
  const oldName = await nameInput.inputValue();
  await nameInput.fill(`${oldName}·改`);
  await click(page, page.getByRole('button', { name: '保存' }), '保存歌手名');
  await page.waitForTimeout(1200);
  await click(page, page.locator('tbody tr').first().getByRole('button', { name: /编辑/ }), '再编辑歌手');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await nameInput.fill(oldName);
  await click(page, page.getByRole('button', { name: '保存' }), '改回歌手名');
  await page.waitForTimeout(1000);

  // ── 5. 共享歌单：排序 / 封面 ──────────────────────────────────────
  console.log('▶ 5. 共享歌单：创建两个 + 排序 + 封面');
  await click(page, page.getByRole('link', { name: '共享歌单' }), '侧边栏-共享歌单');
  await page.waitForSelector('.data-table, .empty-state', { timeout: 8000 });
  for (const t of ['P2排序甲', 'P2排序乙']) {
    await click(page, page.getByRole('button', { name: /新建歌单/ }), `新建歌单 ${t}`);
    await page.waitForSelector('.modal', { timeout: 5000 });
    await page.fill('#pl-title', t);
    await click(page, page.getByRole('button', { name: '创建' }), `创建 ${t}`);
    await page.waitForTimeout(1000);
  }
  const titlesBefore = await page.locator('tbody tr td:nth-child(2)').allInnerTexts();
  console.log(`  排序前: ${titlesBefore.slice(0, 3).join(', ')}`);
  // 第一行下移
  await click(page, page.locator('tbody tr').first().getByRole('button', { name: '下移' }), '第一行下移');
  await page.waitForTimeout(1200);
  const titlesAfter = await page.locator('tbody tr td:nth-child(2)').allInnerTexts();
  console.log(`  排序后: ${titlesAfter.slice(0, 3).join(', ')}`);
  if (titlesBefore[0] === titlesAfter[0]) problems.push('歌单下移未生效');
  // 封面上传
  await clickWithFile(
    page,
    page.locator('tbody tr').first().getByRole('button', { name: /上传封面/ }),
    path.join(FIXTURES, 'cover.jpg'),
    '歌单封面上传',
  );
  await page.waitForTimeout(1500);
  const coverOk = await page.evaluate(async () => {
    const res = await fetch('/api/public/playlists', { credentials: 'same-origin' });
    const body = await res.json();
    return (body.items || []).some((p) => p.hasCover);
  });
  if (!coverOk) problems.push('歌单封面上传后 hasCover 仍为 false');
  // 清理两个测试歌单
  for (let i = 0; i < 2; i++) {
    const row = page.locator('tbody tr', { hasText: /P2排序/ }).first();
    if (!(await row.count())) break;
    await click(row, row.getByRole('button', { name: /删除/ }), '删除测试歌单');
    await page.waitForSelector('.modal', { timeout: 5000 });
    await click(page, page.getByRole('button', { name: /确认删除/ }), '确认删除');
    await page.waitForTimeout(1000);
  }
  await shot(page, 'playlists-admin');

  // ── 6. 元数据建议：生成 + 采纳/忽略 ───────────────────────────────
  console.log('▶ 6. 元数据建议');
  await click(page, page.getByRole('link', { name: '曲库管理' }), '侧边栏-曲库管理');
  await page.waitForSelector('.tabs', { timeout: 8000 });
  await click(page, page.getByRole('tab', { name: '元数据建议' }), 'Tab-建议');
  await page.waitForTimeout(800);
  await click(page, page.getByRole('button', { name: /生成建议/ }), '生成建议');
  // 轮询等待建议出现（MB 在线时）
  let suggestionRows = 0;
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(2000);
    suggestionRows = await page.locator('.suggestion-row').count();
    if (suggestionRows > 0) break;
  }
  console.log(`  建议行数: ${suggestionRows}`);
  if (suggestionRows > 0) {
    await shot(page, 'suggestions');
    const firstRow = page.locator('.suggestion-row').first();
    const fieldText = await firstRow.locator('.s-field').innerText();
    if (fieldText.includes('封面')) {
      await click(firstRow, firstRow.getByRole('button', { name: /采纳/ }), '采纳封面建议');
    } else {
      await click(firstRow, firstRow.getByRole('button', { name: /采纳/ }), '采纳建议');
    }
    await page.waitForTimeout(1500);
    const t2 = await toastText();
    console.log(`  采纳提示: ${t2}`);
    // 再忽略一条（若还有）
    if ((await page.locator('.suggestion-row').count()) > 0) {
      const r2 = page.locator('.suggestion-row').first();
      await click(r2, r2.getByRole('button', { name: /忽略/ }), '忽略建议');
      await page.waitForTimeout(1000);
    }
  } else {
    console.log('  ℹ️ MusicBrainz 不可达或无待完善曲目，跳过采纳/忽略（单元已覆盖）');
  }

  // ── 7. 系统设置：修改密码再改回 ───────────────────────────────────
  console.log('▶ 7. 系统设置：修改密码');
  await click(page, page.getByRole('link', { name: '系统设置' }), '侧边栏-系统设置');
  await page.waitForSelector('.settings-section', { timeout: 8000 });
  await page.fill('#sp-cur', PASSWORD);
  await page.fill('#sp-new', 'Temp@2026pass');
  await page.fill('#sp-confirm', 'Temp@2026pass');
  await click(page, page.getByRole('button', { name: '修改密码' }), '修改密码');
  await page.waitForTimeout(1500);
  let t = await toastText();
  console.log(`  提示: ${t}`);
  if (!t.includes('已修改')) problems.push('修改密码未成功');
  // 改回（会话可能仍有效）
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  if (await page.getByText('管理员登录').isVisible().catch(() => false)) {
    await page.fill('#admin-password', 'Temp@2026pass');
    await click(page, page.getByRole('button', { name: '登录' }), '用新密码登录');
    await page.waitForSelector('.admin-shell', { timeout: 8000 });
    await click(page, page.getByRole('link', { name: '系统设置' }), '侧边栏-系统设置2');
    await page.waitForSelector('.settings-section', { timeout: 8000 });
  }
  await page.fill('#sp-cur', 'Temp@2026pass');
  await page.fill('#sp-new', PASSWORD);
  await page.fill('#sp-confirm', PASSWORD);
  await click(page, page.getByRole('button', { name: '修改密码' }), '改回密码');
  await page.waitForTimeout(1500);
  t = await toastText();
  console.log(`  改回提示: ${t}`);
  if (!t.includes('已修改')) problems.push('密码改回未成功');

  // ── 8. 扫描页：放弃预览 / 移除目录 ────────────────────────────────
  console.log('▶ 8. 扫描页：放弃预览 + 移除/重加目录');
  await click(page, page.getByRole('link', { name: '扫描导入' }), '侧边栏-扫描导入');
  await page.waitForSelector('.card', { timeout: 8000 });
  const dirChips = await page.locator('.dir-chip').count();
  if (dirChips === 0) {
    // 配置一个扫描目录
    await page.fill('input[aria-label="新扫描目录路径"]', path.join(ROOT, '.dev/scan-source'));
    await click(page, page.getByRole('button', { name: '添加' }), '添加扫描目录');
    await page.waitForTimeout(800);
  }
  await click(page, page.getByRole('button', { name: /开始扫描/ }), '开始扫描');
  await page.waitForSelector('.scan-summary', { timeout: 20000 });
  await click(page, page.getByRole('button', { name: '放弃预览' }), '放弃预览');
  await page.waitForTimeout(600);
  if (await page.locator('.scan-summary').count()) problems.push('放弃预览后摘要仍在');
  // 移除目录再重加
  await click(page, page.locator('.dir-chip button').first(), '移除扫描目录');
  await page.waitForTimeout(1000);
  const chipsAfterRemove = await page.locator('.dir-chip').count();
  console.log(`  移除后目录数: ${chipsAfterRemove}`);
  if (chipsAfterRemove !== dirChips - 1 && dirChips > 1) problems.push('移除扫描目录未生效');
  await page.fill('input[aria-label="新扫描目录路径"]', path.join(ROOT, '.dev/scan-source'));
  await click(page, page.getByRole('button', { name: '添加' }), '重加扫描目录');
  await page.waitForTimeout(800);

  // ── 9. 前台：顶栏前进后退 / 链接 / 滑块 / 队列操作 ────────────────
  console.log('▶ 9. 前台：导航 + 滑块 + 队列');
  await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  // 行内歌手链接
  await click(page, page.locator('.track-row').first().locator('.t-artist'), '行内歌手链接');
  await page.waitForTimeout(800);
  if (!page.url().includes('/artists/')) problems.push('行内歌手链接未跳转');
  await click(page, page.locator('.topbar').getByRole('button', { name: '后退' }), '顶栏后退');
  await page.waitForTimeout(600);
  if (!page.url().includes('/tracks')) problems.push('顶栏后退未回到歌曲页');
  await click(page, page.locator('.topbar').getByRole('button', { name: '前进' }), '顶栏前进');
  await page.waitForTimeout(600);
  if (!page.url().includes('/artists/')) problems.push('顶栏前进未回到歌手页');

  // 播放 + 进度拖拽 + 音量
  await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await click(page, page.locator('.track-row').first(), '播放第一首');
  await page.waitForTimeout(1200);
  const pb = page.locator('.player-bar');
  const seekBox = await pb.locator('.seek-slider').boundingBox();
  if (seekBox) {
    await page.mouse.move(seekBox.x + seekBox.width * 0.2, seekBox.y + seekBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(seekBox.x + seekBox.width * 0.6, seekBox.y + seekBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    const ct = await page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1);
    console.log(`  拖拽进度后 currentTime=${ct.toFixed(2)}`);
    if (ct < 0.5) problems.push(`进度拖拽未生效 (currentTime=${ct})`);
  } else problems.push('进度条不可见');
  const volBox = await pb.locator('.volume-slider').boundingBox();
  if (volBox) {
    await page.mouse.click(volBox.x + volBox.width * 0.3, volBox.y + volBox.height / 2);
    await page.waitForTimeout(300);
    const vol = await page.evaluate(() => document.querySelector('audio')?.volume ?? -1);
    console.log(`  音量点击后 volume=${vol.toFixed(2)}`);
    if (vol <= 0) problems.push('音量拖拽未生效');
  } else problems.push('音量条不可见');
  await click(page, pb.getByRole('button', { name: '静音' }), '静音');
  await page.waitForTimeout(300);
  await click(page, pb.getByRole('button', { name: '取消静音' }), '取消静音');

  // 队列：点选 + 移除 + 上移
  await click(page, pb.getByRole('button', { name: '播放队列', exact: true }), '打开队列');
  await page.waitForSelector('.queue-drawer');
  await page.waitForTimeout(400);
  const qCountBefore = await page.locator('.queue-item').count();
  const items = page.locator('.queue-item');
  if (qCountBefore > 1) {
    await click(items.nth(1), '队列第二项（切换播放）');
    await page.waitForTimeout(600);
    await items.nth(2).hover();
    await click(items.nth(2).getByRole('button', { name: /上移/ }), '队列上移');
    await page.waitForTimeout(400);
    await items.nth(1).hover();
    await click(items.nth(1).getByRole('button', { name: '从队列移除' }), '队列移除');
    await page.waitForTimeout(400);
    const qCountAfter = await page.locator('.queue-item').count();
    if (qCountAfter !== qCountBefore - 1) problems.push('队列移除未生效');
  } else {
    console.log('  ℹ️ 队列不足 2 项，跳过队列操作');
  }
  await click(page, page.getByRole('button', { name: '关闭队列', exact: true }), '关闭队列');
  await shot(page, 'after-controls');

  // ── 10. 本地歌单：导出 / 导入 ─────────────────────────────────────
  console.log('▶ 10. 本地歌单：导出 + 导入');
  await page.goto(`${BASE}/tracks`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await click(page, page.locator('.track-row').first().getByRole('button', { name: /添加到歌单/ }), '添加到歌单');
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.fill('input[placeholder="新建歌单名称…"]', 'P2导出源');
  await click(page, page.getByRole('button', { name: /创建并添加/ }), '创建并添加');
  await page.waitForTimeout(800);
  await page.goto(`${BASE}/playlists`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await click(page, page.getByText('P2导出源').first(), '进入本地歌单');
  await page.waitForTimeout(800);
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    click(page, page.getByRole('button', { name: /导出/ }), '导出'),
  ]);
  if (dl) {
    const exportPath = path.join(ROOT, '.dev/export-test.json');
    await dl.saveAs(exportPath);
    console.log(`  ✓ 导出文件: ${path.basename(exportPath)} (${fs.statSync(exportPath).size} bytes)`);
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('musicbox.local.v1') || '{}')?.state?.playlists?.length ?? 0);
    await clickWithFile(page, page.getByRole('button', { name: /导入/ }), exportPath, '导入');
    const importToast = page.locator('.toast', { hasText: '已导入' });
    await importToast.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => undefined);
    t = await importToast.first().innerText().catch(() => '');
    console.log(`  导入提示: ${t}`);
    if (!t.includes('已导入')) problems.push('导入未成功');
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('musicbox.local.v1') || '{}')?.state?.playlists?.length ?? 0);
    if (after !== before + 1) problems.push(`导入后歌单数未 +1 (${before}→${after})`);
    fs.rmSync(exportPath, { force: true });
    // 清理：删除两个本地歌单
    for (let i = 0; i < 2; i++) {
      await page.goto(`${BASE}/playlists`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);
      const row = page.locator('.cover-card', { hasText: /P2导出源/ }).first();
      if (!(await row.count())) break;
      await click(row, '进入歌单删除');
      await page.waitForTimeout(600);
      await click(page, page.getByRole('button', { name: /删除/ }), '删除按钮');
      await page.waitForSelector('.modal', { timeout: 5000 });
      await click(page, page.getByRole('button', { name: '确认删除' }), '确认删除');
      await page.waitForTimeout(800);
    }
  } else {
    problems.push('导出未触发下载');
  }

  // ── 11. 歌曲页：清除搜索链接 ──────────────────────────────────────
  console.log('▶ 11. 歌曲页清除搜索');
  await page.goto(`${BASE}/tracks?q=简单`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  await click(page, page.getByRole('button', { name: '清除搜索' }), '清除搜索');
  await page.waitForTimeout(600);
  if (page.url().includes('q=')) problems.push('清除搜索后 URL 仍带 q 参数');

  console.log('\n========================================');
  console.log(`pass2 完成：${problems.length} 个问题`);
  problems.forEach((p, i) => console.log(`  ${i + 1}. ${p}`));
  process.exitCode = problems.length ? 1 : 0;
} catch (err) {
  console.error('💥 pass2 异常:', err);
  await shot(page, 'crash').catch(() => undefined);
  problems.push(`异常: ${err.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(`截图: ${SHOTS}`);
}