// 每日同步主流程：
//   node scripts/sync.js [--paper zzrb] [--date 2026-12-28] [--force] [--dry-run]
// 环境变量：FORCE=true（仅字符串 'true' 为真）、ONLY_PAPER=<id>；CLI 参数优先
// 规则：仅保留最新一期；当日已 ok 则跳过；非出版日 → holiday；入口无刊 → pending（≥12:00 仅在数据过期 >14 天时升级 error，节假日休刊不告警）；
//       抓取/校验异常 ≥12:00 → error；失败保留 lastGood；图片与 issue.json 先写临时目录，校验通过后原子替换

import fs from 'node:fs/promises';
import path from 'node:path';
import { adapters } from '../adapters/index.js';
import { http, registerResolveIp } from './lib/http.js';
import { todayCST, weekdayOf, weekdayNum, nowHM, buildId, addDays, cstDateOf } from './lib/date.js';
import { processIssue } from './lib/image.js';
import {
  LATEST, readIssue, readIndex, writeIndex, prepareTmp, commitTmp, discardTmp, exists,
} from './lib/store.js';
import { validateIssue } from './validate.js';
import { sha256, canonicalJSON } from './lib/text.js';
import { loadHolidays } from './lib/holidays.js';

function parseArgs(argv) {
  const out = { dryRun: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--force') out.force = true;
    else if (a === '--paper') out.paper = argv[++i];
    else if (a === '--date') out.date = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const force = args.force || process.env.FORCE === 'true';
const onlyPaper = args.paper || process.env.ONLY_PAPER || '';
const dryRun = Boolean(args.dryRun);
const date = args.date || process.env.SYNC_DATE || todayCST();
const cloudMode = process.env.CLOUD_MODE === 'true'; // GitHub Actions 海外 Runner 模式：只抓 cloudFetch=true 的报纸
const cnProxy = process.env.CN_PROXY === 'true';      // 开启腾讯云 SCF 国内出口代理：被海外拦截的报纸也能云端抓取
const registry = JSON.parse(await fs.readFile('papers.json', 'utf8'));
// 注册「域名 → 真实 IP」映射（如 zzrb.zynews.cn 对海外 DNS 返回 127.0.0.1，需强制解析到国内真实 IP）
registerResolveIp(Object.fromEntries(
  registry.papers
    .filter((p) => p.resolveIp && p.config?.baseUrl)
    .map((p) => [new URL(p.config.baseUrl).hostname, p.resolveIp]),
));
const prevIndex = (await readIndex()) || { schemaVersion: 1, papers: [] };
const prevById = new Map((prevIndex.papers || []).map((p) => [p.id, p]));
// 中国法定节假日表：优先联网读取 holiday-cn（按年自动更新），失败回退固定公历节假日；仅用于「无当日刊」时标注今日休刊
const holidayInfo = await loadHolidays(date).catch(() => ({ map: {}, source: 'error', remote: false }));
console.log(`[holidays] ${date} ${holidayInfo.map[date] ? `法定节假日：${holidayInfo.map[date]}` : '非节假日'}（来源：${holidayInfo.source}，全年 ${Object.keys(holidayInfo.map).length} 天）`);

async function hasCover(paperId) {
  return exists(path.join(LATEST, paperId, 'cover.webp'));
}

async function indexEntry(paper, issue, status, message, syncedAtOverride) {
  const cover = issue && (await hasCover(paper.id)) ? `data/latest/${paper.id}/cover.webp` : null;
  return {
    id: paper.id,
    name: paper.name,
    region: paper.region,
    accent: paper.accent,
    date: issue?.date || null,
    weekday: issue?.date ? weekdayOf(issue.date) : null,
    status,
    message: message || '',
    cover,
    issue: issue ? `data/latest/${paper.id}/issue.json` : null,
    pageCount: issue?.pageCount || 0,
    articleCount: issue?.articleCount || 0,
    // syncedAt 表示「最近一次同步校验时间」：当日已同步/内容未变化的跳过分支也会刷新为本次运行时间
    syncedAt: syncedAtOverride || issue?.fetchedAt || null,
    source: paper.homepage,
    sourceIssue: issue?.issueUrl || null,
  };
}

function placeholderEntry(paper) {
  return {
    id: paper.id, name: paper.name, region: paper.region, accent: paper.accent,
    date: null, weekday: null, status: 'pending', message: '尚未同步', cover: null, issue: null,
    pageCount: 0, articleCount: 0, syncedAt: null, source: paper.homepage, sourceIssue: null,
  };
}

// 官网无当日刊（404 / 重定向旧期 / 日期标记不符 / 空壳页）时的统一处理：
// 法定节假日休刊、临时休刊、延迟出刊都归为 pending/holiday（不触发失败告警）；
// 仅当已有内容过期超过 14 天（或从未成功过）仍无新刊时才升级 error，避免官网改版/适配器失效被长期静默
function missingIssueState(paper, existing, date) {
  const late = nowHM() >= '12:00';
  const tolerate = paper.config?.tolerateMissing === true;
  const holidayName = holidayInfo.map[date] || '';
  const ageDays = existing?.date
    ? Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${existing.date}T00:00:00Z`)) / 86400000)
    : 999;
  const stale = ageDays > 14;
  // 国家法定节假日且官网无当日刊：直接标注「今日休刊（节日名）」，不再显示待发布提示
  if (holidayName && !stale) {
    return { st: 'holiday', msg: `今日${holidayName}休刊 · 为您展示最新一期 ${existing?.date || '—'}` };
  }
  const st = (late && !tolerate && stale) ? 'error' : 'pending';
  const msg = st === 'error'
    ? '同步失败，展示上一期；我们正在重试'
    : (late
      ? `官网今日暂未出刊（可能节假日休刊），先看最新一期 ${existing?.date || '—'}`
      : `今日尚未发布，先看上一期 ${existing?.date || '—'}`);
  return { st, msg };
}

// 适配器在「版面页可达但无任何版面/文章」（节假日官网空壳页或尚未发布当日版）时抛出的错，按未出刊处理
const NO_ISSUE_RE = /未发现任何版面|版面或文章为空|index 页缺少 node_ 链接/;

function finalize(issue) {
  const final = { schemaVersion: 1, ...issue, status: 'ok', fetchedAt: new Date().toISOString() };
  final.pageCount = final.pages.length;
  final.articleCount = final.articles.length;
  const forHash = { ...final };
  delete forHash.fetchedAt;
  delete forHash.contentHash;
  final.contentHash = `sha256:${sha256(canonicalJSON(forHash))}`;
  return final;
}

const indexPapers = [];
const report = [];
let hadError = false;

for (const paper of registry.papers.filter((p) => p.enabled)) {
  // --paper 模式：其他报纸沿用上一次的 index 条目
  if (onlyPaper && paper.id !== onlyPaper) {
    const prev = prevById.get(paper.id);
    if (prev) { indexPapers.push(prev); continue; }
    const existing = await readIssue(paper.id);
    indexPapers.push(existing ? await indexEntry(paper, existing, 'ok', '') : placeholderEntry(paper));
    continue;
  }

  const log = (msg) => console.log(`[${paper.id}] ${msg}`);
  const existing = await readIssue(paper.id);
  // 候选目标日期：默认仅今天；部分报纸（如国际商报，提前出版次日日期）可用 dateOffsets 依次尝试（如 [1,0]）
  const offsets = Array.isArray(paper.config?.dateOffsets) ? paper.config.dateOffsets : [0];
  const candidateDates = offsets.map((o) => addDays(date, o));

  // 云端模式（GitHub Actions 海外 Runner）：只抓取 cloudFetch=true 的报纸；
  // 其余报纸（如河南商报，海外 IP 被 WAF 403）沿用 data 分支中的最新一期，并按今天重算展示状态
  if (cloudMode && !paper.cloudFetch && !cnProxy) {
    const prev = prevById.get(paper.id);
    if (!existing) {
      indexPapers.push(prev || placeholderEntry(paper));
      report.push({ id: paper.id, status: 'preserved:none' });
      continue;
    }
    let st = 'ok';
    let msg = '';
    // 注意：部分报纸会提前出版次日日期（如国际商报 dateOffsets [1,0]），issue.date >= 今天即视为最新，不应标 pending
    if (existing.date !== date && existing.date < date) {
      if (!paper.publishDays.includes(weekdayNum(date))) {
        st = 'holiday';
        msg = `今日休刊（${weekdayOf(date)}）· 为您展示最新一期 ${existing.date}`;
      } else {
        st = 'pending';
        msg = `今日尚未更新，先看最新一期 ${existing.date}`;
      }
    }
    log(`preserved（云端不抓取）：${existing.date} → 状态 ${st}`);
    indexPapers.push(await indexEntry(paper, existing, st, msg));
    report.push({ id: paper.id, status: `preserved:${st}` });
    continue;
  }

  // 幂等：今天已按候选日期同步成功 → 跳过
  if (!force && existing?.status === 'ok' && candidateDates.includes(existing.date)) {
    const fetchedToday = cstDateOf(existing.fetchedAt) === date;
    if (offsets.length === 1 || fetchedToday) {
      log(`skip：${existing.date} 已同步`);
      indexPapers.push(await indexEntry(paper, existing, 'ok', '', new Date().toISOString()));
      report.push({ id: paper.id, status: 'skip' });
      continue;
    }
  }

  // 休刊日：候选日期都不是出版日 → 不请求源站，保留最新一期
  const anyPublishDay = candidateDates.some((d) => paper.publishDays.includes(weekdayNum(d)));
  if (!force && !anyPublishDay) {
    const msg = `今日休刊（${weekdayOf(date)}）· 为您展示最新一期 ${existing?.date || '—'}`;
    log(`holiday：${msg}`);
    indexPapers.push(await indexEntry(paper, existing, 'holiday', msg));
    report.push({ id: paper.id, status: 'holiday' });
    continue;
  }

  const adapter = adapters[paper.adapter];
  if (!adapter) {
    console.error(`[${paper.id}] 未知适配器: ${paper.adapter}`);
    hadError = true;
    indexPapers.push(await indexEntry(paper, existing, 'error', '同步失败，展示上一期；我们正在重试'));
    report.push({ id: paper.id, status: 'error', error: 'unknown adapter' });
    continue;
  }

  try {
    const t0 = Date.now();
    let issue = null;
    let usedDate = date;
    for (const d of candidateDates) {
      const r = await adapter.fetchIssue(paper, d, { http, log: console });
      if (r) { issue = r; usedDate = d; break; }
    }

    if (!issue) {
      const { st, msg } = missingIssueState(paper, existing, date);
      if (st === 'error') hadError = true;
      log(`${st}：${msg}`);
      indexPapers.push(await indexEntry(paper, existing, st, msg));
      report.push({ id: paper.id, status: st });
      continue;
    }

    if (issue.date !== usedDate) throw new Error(`日期不一致: issue.date=${issue.date} != ${usedDate}`);

    if (dryRun) {
      log(`dry-run：${issue.pages.length} 版 / ${issue.articles.length} 篇`);
      for (const p of issue.pages) {
        const img = p.imageSource ? 'official-full' : (p.pdfUrl ? 'pdf-render' : 'none');
        log(`  版面 ${p.pageNo} ${p.name} | pdf=${p.pdfUrl ? 'Y' : 'N'} | img=${img} | 文章 ${p.articleIds.length}`);
      }
      log(`  首篇：${issue.articles[0]?.title}`);
      indexPapers.push(existing ? await indexEntry(paper, existing, 'ok', '') : placeholderEntry(paper));
      report.push({ id: paper.id, status: 'dry-run', pages: issue.pages.length, articles: issue.articles.length });
      continue;
    }

    const tmp = await prepareTmp(paper.id);
    try {
      const img = await processIssue(paper, issue, tmp);
      const final = finalize(issue);
      const errs = validateIssue(paper, final, tmp);
      if (errs.length) throw new Error(`校验失败: ${errs.join('; ')}`);
      if (existing?.contentHash === final.contentHash) {
        await discardTmp(paper.id);
        log(`skip：内容未变化（${final.date}）`);
        indexPapers.push(await indexEntry(paper, existing, 'ok', '', new Date().toISOString()));
        report.push({ id: paper.id, status: 'skip-unchanged' });
        continue;
      }
      await fs.writeFile(path.join(tmp, 'issue.json'), `${JSON.stringify(final, null, 2)}\n`);
      await commitTmp(paper.id);
      log(`ok：${final.date} ${final.pages.length} 版 / ${final.articles.length} 篇 / 图片 ${img.images} 张 / 用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      indexPapers.push(await indexEntry(paper, final, 'ok', ''));
      report.push({ id: paper.id, status: 'ok', pages: final.pages.length, articles: final.articles.length, images: img.images });
    } catch (e) {
      await discardTmp(paper.id);
      throw e;
    }
  } catch (e) {
    const errMsg = String(e?.message || '');
    if (NO_ISSUE_RE.test(errMsg)) {
      // 官网页面可达但无任何版面/文章：与「官网未出刊」同一处理，节假日空壳页不触发告警
      const { st, msg } = missingIssueState(paper, existing, date);
      if (st === 'error') hadError = true;
      log(`${st}：${msg}（${errMsg}）`);
      indexPapers.push(await indexEntry(paper, existing, st, msg));
      report.push({ id: paper.id, status: st });
      continue;
    }
    console.error(`[${paper.id}] 同步失败: ${e.message}`);
    // 12:00 前视为暂时性异常（源站尚未发布/网络抖动），标记 pending 由后续定时任务重试，不阻断整次部署与告警
    const late = nowHM() >= '12:00';
    const tolerate = paper.config?.tolerateMissing === true;
    if (late && !tolerate) {
      hadError = true;
      indexPapers.push(await indexEntry(paper, existing, 'error', '同步失败，展示上一期；我们正在重试'));
      report.push({ id: paper.id, status: 'error', error: e.message });
    } else {
      const msg = `今日尚未更新，先看上一期 ${existing?.date || '—'}`;
      log(`pending（抓取异常，稍后重试）：${e.message}`);
      indexPapers.push(await indexEntry(paper, existing, 'pending', msg));
      report.push({ id: paper.id, status: 'pending', error: e.message });
    }
  }
}

if (!dryRun) {
  // 清理旧数据：仅保留配置中的报纸最新一期目录，移除临时目录与已下线报纸的残留，避免占用空间
  const keepIds = new Set(registry.papers.filter((p) => p.enabled).map((p) => p.id));
  try {
    const dirs = await fs.readdir(LATEST, { withFileTypes: true });
    for (const ent of dirs) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('.tmp-') || !keepIds.has(ent.name)) {
        await fs.rm(path.join(LATEST, ent.name), { recursive: true, force: true });
        console.log(`[cleanup] 已移除过期数据目录：data/latest/${ent.name}`);
      }
    }
  } catch { /* ignore */ }
  await writeIndex({
    schemaVersion: 1,
    buildId: buildId(),
    generatedAt: new Date().toISOString(),
    papers: indexPapers,
  });
  console.log(`index.json 已更新：${indexPapers.map((p) => `${p.id}:${p.status}@${p.date || '-'}`).join(' | ')}`);
}
if (hadError) process.exitCode = 1;
