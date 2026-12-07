/**
 * 服务器本地 CLI（设计文档 §9.2：密码重置不走任何在线找回）。
 *
 * 用法：
 *   node /srv/musicbox/app/dist/cli.js password <新密码> [--home /srv/musicbox]
 *   node /srv/musicbox/app/dist/cli.js status [--home /srv/musicbox]
 *
 * 需在服务器上以运行账户（或 root）执行；执行前建议停止服务或确认无并发写入。
 */
import fs from 'node:fs';
import path from 'node:path';
import { openDb, getSetting, setSetting } from './db.js';
import { hashPassword, verifyPassword, passwordIssue } from './auth/password.js';

function parseArgs(argv: string[]): { command: string; home: string; rest: string[] } {
  const args = [...argv];
  const command = args.shift() ?? 'help';
  let home = process.env.MUSICBOX_HOME ?? '/srv/musicbox';
  const rest: string[] = [];
  while (args.length) {
    const a = args.shift()!;
    if (a === '--home') {
      home = args.shift() ?? home;
    } else {
      rest.push(a);
    }
  }
  return { command, home, rest };
}

function main(): void {
  const { command, home, rest } = parseArgs(process.argv.slice(2));

  if (command === 'help' || command === '--help' || command === '-h') {
    console.log(`MusicBox CLI

用法：
  node cli.js password <新密码> [--home 目录]   重置管理员密码（本地执行，无需在线找回）
  node cli.js status [--home 目录]              查看服务状态（是否已设置密码等）

示例：
  node /srv/musicbox/app/dist/cli.js password "我的新密码"
`);
    return;
  }

  const dbPath = path.join(home, 'data', 'musicbox.db');
  if (!fs.existsSync(dbPath)) {
    console.error(`数据库不存在：${dbPath}（请确认 --home 路径，服务可能尚未初始化）`);
    process.exit(1);
  }
  const db = openDb(dbPath);

  if (command === 'password') {
    const newPassword = rest[0];
    if (!newPassword) {
      console.error('用法：node cli.js password <新密码>');
      process.exit(1);
    }
    const issue = passwordIssue(newPassword);
    if (issue) {
      console.error(`密码不合规：${issue}`);
      process.exit(1);
    }
    setSetting(db, 'password_hash', hashPassword(newPassword));
    // 清除锁定状态，确保立即可登录
    setSetting(db, 'lockout', JSON.stringify({ fails: 0, until: 0 }));
    console.log('✅ 管理员密码已重置，锁定状态已清除。请使用新密码登录。');
  } else if (command === 'status') {
    const hasPassword = getSetting(db, 'password_hash') !== null;
    const trackCount = (db.prepare('SELECT COUNT(*) AS c FROM tracks').get() as { c: number }).c;
    console.log(`数据库：${dbPath}`);
    console.log(`管理员密码：${hasPassword ? '已设置' : '未设置（首次访问 /admin 引导设置）'}`);
    console.log(`曲目数：${trackCount}`);
  } else {
    console.error(`未知命令：${command}（使用 help 查看用法）`);
    process.exit(1);
  }

  db.close();
}

main();