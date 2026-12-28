// 本地（国内网络）一键同步并发布：
//   node scripts/publish.js
// 流程：同步两报 → 校验 → 若 data/latest 有变化：用临时 index 生成 data 分支孤儿单提交并 force-push（不切换分支、不影响工作区）→ gh workflow run 触发 Actions 构建部署
// 说明：河南商报（newpaper.dahe.cn）对海外 IP 返回 403，GitHub Actions 海外 Runner 无法抓取，
//       因此由本机（国内网络）负责抓取并推送 data 分支；Actions 负责构建与部署（并每天云端补抓可直连的郑州日报）。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const registry = JSON.parse(fs.readFileSync('papers.json', 'utf8'));
const repo = registry.site?.repo || 'asunnyboy861/daily-paper';

function log(msg) {
  console.log(`[publish ${new Date().toISOString()}] ${msg}`);
}

function snapshot(dir = 'data/latest') {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const key = p.replace(/\\/g, '/');
        let content = fs.readFileSync(p);
        // index.json 的 buildId/generatedAt 每次运行都会变化，不参与「数据是否有变化」判断
        if (key.endsWith('data/latest/index.json')) {
          try {
            const j = JSON.parse(content.toString('utf8'));
            content = Buffer.from(JSON.stringify(j.papers || []));
          } catch { /* 保留原始内容 */ }
        }
        out[key] = `${content.length}:${crypto.createHash('sha1').update(content).digest('hex')}`;
      }
    }
  };
  walk(dir);
  return out;
}

const hashSnap = (s) => crypto.createHash('sha1').update(JSON.stringify(s)).digest('hex');

function run(cmd, args, { check = false, ...opts } = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  const status = r.status ?? 1;
  if (check && status !== 0) throw new Error(`${cmd} ${args.join(' ')} 失败（exit ${status}）`);
  return status;
}

function capture(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} 失败: ${r.stderr || r.stdout}`);
  return (r.stdout || '').trim();
}

// 1) 同步（部分报纸 error 不阻断，保留 lastGood）
const before = snapshot();
const syncStatus = run(process.execPath, ['scripts/sync.js']);
if (syncStatus !== 0) log(`sync.js 退出码 ${syncStatus}（存在单报失败/待发布，已保留 lastGood，继续校验与发布）`);

// 2) 校验（不通过则不发布）
if (run(process.execPath, ['scripts/validate.js']) !== 0) {
  log('数据校验失败，终止发布');
  process.exit(1);
}

// 3) 与远端 data 分支比较（文件名 + 大小）：一致则跳过推送与部署
const after = snapshot();
function sameAsRemote(local) {
  try {
    spawnSync('git', ['fetch', 'origin', 'data', '--depth=1'], { stdio: 'ignore' });
    const out = spawnSync('git', ['ls-tree', '-r', '-l', 'origin/data'], { encoding: 'utf8' });
    if (out.status !== 0) return false;
    const remote = {};
    for (const line of (out.stdout || '').split('\n')) {
      const m = line.match(/^\S+\s+\S+\s+(\S+)\s+(\d+)\t(.+)$/);
      if (m) remote[m[3]] = String(m[2]);
    }
    const lk = Object.keys(local).sort();
    const rk = Object.keys(remote).sort();
    if (lk.length !== rk.length) return false;
    for (let i = 0; i < lk.length; i++) {
      if (lk[i] !== rk[i]) return false;
      if (local[lk[i]].split(':')[0] !== remote[rk[i]]) return false;
    }
    return true;
  } catch {
    return false;
  }
}
if (sameAsRemote(after)) {
  log('远端 data 分支已是最新（数据无变化），跳过推送与部署');
  process.exit(0);
}
if (hashSnap(before) === hashSnap(after)) log('本地数据未变化，但远端 data 分支落后，继续推送与部署');

// 4) 用临时 index 生成 data 分支孤儿单提交（不切换分支、不影响 main 工作区）
const tmpIndex = path.join('.git', 'dp-data-index');
const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
try {
  fs.rmSync(tmpIndex, { force: true });
  run('git', ['read-tree', '--empty'], { env, check: true });
  run('git', ['add', '-f', 'data'], { env, check: true });
  const tree = capture('git', ['write-tree'], { env });
  const msg = `data: latest issues ${new Date().toISOString()}`;
  const commit = capture('git', ['-c', 'user.name=DailyPaperBot', '-c', 'user.email=asunnyboy861@users.noreply.github.com', 'commit-tree', tree, '-m', msg], { env });
  log(`推送 data 分支（孤儿单提交 ${commit.slice(0, 8)}）...`);
  run('git', ['push', '--force', 'origin', `${commit}:refs/heads/data`], { check: true });
} finally {
  fs.rmSync(tmpIndex, { force: true });
}

// 5) 触发 GitHub Actions 构建与部署
const gh = spawnSync('gh', ['workflow', 'run', 'sync.yml', '--repo', repo], { encoding: 'utf8' });
if (gh.status === 0) log(`已触发部署：https://github.com/${repo}/actions`);
else log(`触发部署失败（可手动执行 gh workflow run sync.yml --repo ${repo}）：${(gh.stderr || gh.error?.message || '').trim()}`);
