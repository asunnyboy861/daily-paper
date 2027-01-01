// 静态站点生成器（预渲染，利于 SEO）：
//   site/ + data/latest/ → dist/
//   生成：首页、每报阅读页、每篇文章页、关于页、404、robots.txt、sitemap.xml、feed.xml、manifest.webmanifest
// 运行：node scripts/build.js

import fs from 'node:fs/promises';
import path from 'node:path';
import { todayCST, cnDate, buildId as makeBuildId, addDays, weekdayNum } from './lib/date.js';
import { escapeHtml as esc, truncate, extractImages } from './lib/text.js';

const OUT = 'dist';
const registry = JSON.parse(await fs.readFile('papers.json', 'utf8'));
const site = registry.site || {};
const SITE_NAME = site.name || '今报';
const SITE_TAGLINE = site.tagline || '每日数字报 · 与官方同步';
const SITE_URL = (process.env.SITE_URL || site.url || 'https://news.zzoutuo.com/').replace(/\/+$/, '');
const BASE = new URL(`${SITE_URL}/`).pathname.replace(/\/+$/, ''); // '' 或 '/daily-paper'
const BUILD_ID = process.env.BUILD_ID || makeBuildId();
const BUILD_TIME = new Date();

const url = (p = '') => `${BASE}/${String(p).replace(/^\/+/, '')}`;
const abs = (p = '') => `${SITE_URL}/${String(p).replace(/^\/+/, '')}`;
// 封面/版面图的版本号用「该期抓取时间」而非全局 BUILD_ID：同一期内容不变 → URL 不变 → 浏览器与 CDN 能命中缓存；
// 只有该报真正重新抓取（内容更新）时才换 URL，避免每天多次构建把所有版面图都变成新地址重新回源（加载变慢的主因）
const issueVer = (issue) => String(issue?.fetchedAt || issue?.date || BUILD_ID).replace(/[-:TZ.]/g, '').slice(0, 12);

// SEO：今日日期文案（用于标题/关键词的时效词，如「12月31日」）
const TODAY = todayCST();
const mdLabelOf = (date) => `${Number(String(date).slice(5, 7))}月${Number(String(date).slice(8, 10))}日`;
const MD_LABEL = mdLabelOf(TODAY);

// 站长平台站点验证 meta：可在 papers.json 的 site.verify 填，或在仓库 Variables 配 BAIDU_VERIFY 等
const VERIFY = {
  baidu: process.env.BAIDU_VERIFY || site.verify?.baidu || '',
  sogou: process.env.SOGOU_VERIFY || site.verify?.sogou || '',
  so360: process.env.SO360_VERIFY || site.verify?.so360 || '',
  bing: process.env.BING_VERIFY || site.verify?.bing || '',
  google: process.env.GOOGLE_VERIFY || site.verify?.google || '',
};
const VERIFY_META = [
  VERIFY.baidu ? `<meta name="baidu-site-verification" content="${esc(VERIFY.baidu)}">` : '',
  VERIFY.sogou ? `<meta name="sogou_site_verification" content="${esc(VERIFY.sogou)}">` : '',
  VERIFY.so360 ? `<meta name="360-site-verification" content="${esc(VERIFY.so360)}">` : '',
  VERIFY.bing ? `<meta name="msvalidate.01" content="${esc(VERIFY.bing)}">` : '',
  VERIFY.google ? `<meta name="google-site-verification" content="${esc(VERIFY.google)}">` : '',
].filter(Boolean).join('\n');

// 访问统计（百度统计）：papers.json 的 site.analytics.baidu 或仓库 Variables BAIDU_TONGJI_ID 填统计站点 ID；留空则完全不输出
const BAIDU_TONGJI_ID = process.env.BAIDU_TONGJI_ID || site.analytics?.baidu || '';
const ANALYTICS_HTML = BAIDU_TONGJI_ID
  ? `<script>var _hmt=_hmt||[];!function(){var hm=document.createElement("script");hm.src="https://hm.baidu.com/hm.js?${esc(BAIDU_TONGJI_ID)}";var s=document.getElementsByTagName("script")[0];s.parentNode.insertBefore(hm,s);}();</script>`
  : '';

// 地区/主题聚合页：覆盖「河南报纸电子版」「全国性报纸电子版」等长尾搜索词
const TOPICS = [
  {
    slug: 'national',
    name: '全国性报纸',
    region: '全国',
    title: '全国性报纸电子版大全_人民日报、光明日报、经济日报等中央报纸在线看｜今报',
    keywords: ['全国报纸电子版', '中央报纸电子版', '国家级报纸电子版', '全国电子报', '中央数字报', '人民日报电子版', '光明日报电子版', '经济日报电子版', '科技日报电子版', '人民日报海外版', '文摘报电子版'],
    intro: '汇集人民日报、人民日报海外版、光明日报、经济日报、科技日报、国际商报、上海证券报、中国医药报、文摘报、消费日报等全国性报纸的今日电子版与数字报，每日自动同步官方内容，支持高清版面图与文章在线阅读。',
  },
  {
    slug: 'henan',
    name: '河南报纸',
    region: '河南',
    title: '河南报纸电子版大全_大河报、河南商报、郑州日报、南阳日报在线看｜今报',
    keywords: ['河南报纸电子版', '郑州报纸电子版', '南阳报纸电子版', '河南电子报', '郑州数字报', '大河报电子版', '河南商报电子版', '郑州日报电子版', '南阳日报电子版', '河南报纸在线阅读'],
    intro: '汇总河南本地主要报纸：大河报、河南商报、郑州日报、南阳日报的今日电子版，每日自动同步官方数字报，提供当日高清版面图、全部文章在线读与官方 PDF 直达。',
  },
  {
    slug: 'guangdong',
    name: '广东报纸',
    region: '广东',
    title: '广东报纸电子版_广州日报、深圳商报今日数字报在线看｜今报',
    keywords: ['广东报纸电子版', '广州报纸电子版', '深圳报纸电子版', '广州日报电子版', '深圳商报电子版', '广州日报数字报', '深圳商报数字报', '广东电子报', '广州在线阅读报纸'],
    intro: '汇总广东地区报纸：广州日报、深圳商报的今日电子版，每日同步官方数字报，提供当日高清版面图与全部文章在线阅读。',
  },
  {
    slug: 'beijing',
    name: '北京报纸',
    region: '北京',
    title: '北京报纸电子版_新京报电子版今日数字报在线看｜今报',
    keywords: ['北京报纸电子版', '新京报电子版', '新京报数字报', '新京报今日电子版', '北京电子报', '北京报纸在线阅读'],
    intro: '汇总北京地区报纸：新京报的今日电子版，每日同步官方数字报，提供当日全部版面与文章在线阅读。',
  },
];

const index = JSON.parse(await fs.readFile('data/latest/index.json', 'utf8'));
const paperMeta = new Map(registry.papers.map((p) => [p.id, p]));
const entries = (index.papers || []).filter((e) => paperMeta.has(e.id));
const issueById = new Map();
for (const e of entries) {
  if (!e.issue) continue;
  try { issueById.set(e.id, JSON.parse(await fs.readFile(e.issue, 'utf8'))); } catch { /* ignore */ }
}
// 清理部分报纸标题里残留的 HTML 标签（如 <BR/>）与多余空白，避免页面/摘要出现源码标签
const tidyText = (s) => String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
for (const iss of issueById.values()) {
  for (const a of iss.articles || []) {
    for (const k of ['title', 'subtitle', 'headline', 'summary']) {
      if (a[k]) a[k] = tidyText(a[k]);
    }
  }
  for (const pg of iss.pages || []) {
    if (pg.name) pg.name = tidyText(pg.name);
  }
}
const TOPIC_PAPERS = new Map(TOPICS.map((t) => [t.slug, entries.filter((e) => {
  const region = String(paperMeta.get(e.id)?.region || '');
  return region === t.region || region.startsWith(`${t.region}·`);
})]));

const STATUS = {
  ok: { cls: 'ok', label: '今日已同步' },
  holiday: { cls: 'muted', label: '今日休刊' },
  pending: { cls: 'warn', label: '今日尚未发布' },
  error: { cls: 'err', label: '同步失败' },
};

function fmtHM(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  } catch { return ''; }
}

function fmtDateTime(iso) {
  if (!iso) return '';
  try {
    const p = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const g = (t) => p.find((x) => x.type === t)?.value || '';
    return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
  } catch { return ''; }
}

const rfc822 = (dateStr) => new Date(`${dateStr}T08:00:00+08:00`).toUTCString();

function pageLabel(page) {
  const m = String(page.name || '').match(/^([A-Z]?\d{1,3})版[：:]\s*(.*)$/);
  if (m) return `${m[1]} ${m[2] || ''}`.trim();
  return page.name || page.pageNo;
}

function header(active = '') {
  const links = [
    { href: url(''), label: '首页', key: 'home' },
    ...entries.map((e) => ({ href: url(`paper/${e.id}/`), label: e.name, key: e.id })),
    { href: url('about/'), label: '关于', key: 'about' },
  ];
  return `<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="${url('')}" aria-label="${esc(SITE_NAME)} 首页">
      <span class="brand-name">${esc(SITE_NAME)}</span>
      <span class="brand-sub">${esc(SITE_TAGLINE)}</span>
    </a>
    <nav class="nav" aria-label="主导航">
      ${links.map((l) => `<a href="${l.href}"${l.key === active ? ' class="active" aria-current="page"' : ''}>${esc(l.label)}</a>`).join('')}
    </nav>
    <button class="icon-btn" id="themeBtn" type="button" title="切换深浅色" aria-label="切换深浅色">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>
    </button>
  </div>
</header>`;
}

function footer() {
  const paperLinks = entries.map((e) => {
    const p = paperMeta.get(e.id) || {};
    return `<a href="${esc(p.homepage || '#')}" target="_blank" rel="noopener">${esc(e.name)}官网</a>`;
  }).join('');
  return `<footer class="site-footer">
  <div class="wrap">
    <p class="foot-brand">${esc(SITE_NAME)} · DailyPaper</p>
    <p>本站内容实时同步自各报官方电子版，版权归原报社所有，仅作个人阅读与索引，保留原文链接；仅保留最新一期，不存储 PDF。如权利人认为不妥，请通过 GitHub Issues 联系下架。</p>
    <p class="foot-links">${paperLinks}<a href="${url('about/')}">关于与来源声明</a><a href="${url('feed.xml')}">RSS 订阅</a><a href="${esc(site.repo ? `https://github.com/${site.repo}/issues` : '#')}" target="_blank" rel="noopener">反馈</a></p>
    <p>构建时间：${esc(fmtDateTime(BUILD_TIME.toISOString()))}（北京时间） · 数据仅保留最新一期</p>
  </div>
</footer>`;
}

function lightbox() {
  return `<div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="版面图预览" aria-hidden="true">
  <div class="lightbox-bar">
    <button type="button" data-lb="out" aria-label="缩小">−</button>
    <button type="button" data-lb="reset" aria-label="还原">1:1</button>
    <button type="button" data-lb="in" aria-label="放大">＋</button>
    <button type="button" data-lb="close" aria-label="关闭">×</button>
  </div>
  <img src="" alt="">
  <div class="lightbox-cap"></div>
</div>`;
}

function layout({ title, description, keywords, canonical, ogImage = '', ogType = 'website', jsonLd = [], bodyClass = '', active = '', body = '', robots = 'index,follow,max-image-preview:large', extraMeta = '' }) {
  const ld = jsonLd.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n');
  const ogImg = ogImage
    ? `<meta property="og:image" content="${esc(ogImage)}">\n<meta property="og:image:alt" content="${esc(title)}">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="${esc(ogImage)}">`
    : '<meta name="twitter:card" content="summary">';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="renderer" content="webkit">
<meta name="force-rendering" content="webkit">
<meta name="applicable-device" content="pc,mobile">
<meta name="format-detection" content="telephone=no">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="keywords" content="${esc(keywords)}">
<meta name="robots" content="${esc(robots)}">
<meta name="author" content="${esc(SITE_NAME)}">
<meta name="theme-color" content="#b3261e">
${VERIFY_META}
<link rel="canonical" href="${esc(canonical)}">
<link rel="alternate" hreflang="zh-CN" href="${esc(canonical)}">
<link rel="icon" href="${url('assets/icon.svg')}" type="image/svg+xml">
<link rel="manifest" href="${url('manifest.webmanifest')}">
<link rel="sitemap" type="application/xml" title="Sitemap" href="${url('sitemap.xml')}">
<link rel="alternate" type="application/rss+xml" title="${esc(SITE_NAME)} · 最新文章" href="${url('feed.xml')}">
<meta property="og:site_name" content="${esc(SITE_NAME)} DailyPaper">
<meta property="og:locale" content="zh_CN">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
${ogImg}
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
${extraMeta}
<link rel="stylesheet" href="${url('assets/styles.css')}?v=${BUILD_ID}">
${ld}
<script>window.__BUILD_ID__=${JSON.stringify(BUILD_ID)};window.__VERSION_URL__=${JSON.stringify(url('version.json'))};window.__SW_URL__=${JSON.stringify(url('sw.js'))};</script>
${ANALYTICS_HTML}
</head>
<body class="${bodyClass}">
${header(active)}
<main id="main">
${body}
</main>
${footer()}
${lightbox()}
<button class="to-top" type="button" aria-label="回到顶部" title="回到顶部">↑</button>
<script src="${url('assets/app.js')}?v=${BUILD_ID}" defer></script>
</body>
</html>
`;
}

// ============ 首页 ============
function renderHome() {
  const today = TODAY;
  const names = entries.map((e) => e.name);
  const topNames = names.slice(0, 3).join('、');
  const titleNames = `${names[0] || ''}、${names[2] || names[1] || ''}`;
  const title = `今日报纸电子版在线看_${MD_LABEL}${titleNames}等${names.length}份报纸数字报｜${SITE_NAME}`;
  const description = `${SITE_NAME}每日自动同步${topNames}等${names.length}份报纸${MD_LABEL}电子版：今日数字报高清版面图、全部文章在线阅读、官方PDF直达，手机电脑均可看，仅保留最新一期。`;
  const keywords = [
    '今日报纸电子版', '在线看报纸', '报纸电子版在线看', '今日数字报', '数字报', '电子报', '电子报大全', '在线读报',
    '电子版报纸', '报纸在线阅读', '手机看报纸', '免费看报纸', '今日报纸', '今天报纸电子版',
    '今日报纸头版', '今日头版头条', '今天报纸头条', '今日要闻', '今日新闻头条', '每日读报', '新闻早报', '报纸头版',
    `${MD_LABEL}报纸`, `${MD_LABEL}报纸电子版`, `${MD_LABEL}今日报纸`, `${MD_LABEL}头版头条`,
    '国家报纸电子版', '全国性报纸电子版', '中央报纸电子版', '地方报纸电子版',
    '河南报纸电子版', '郑州报纸电子版', '广东报纸电子版', '北京报纸电子版',
    ...names.map((n) => `${n}电子版`), ...names.map((n) => `${n}数字报`), ...names.map((n) => `${n}${MD_LABEL}`), ...names.map((n) => `${n}头版`),
    SITE_NAME, '今报电子版', 'DailyPaper',
  ].join(',');

  const cards = entries.map((e, idx) => {
    const p = paperMeta.get(e.id) || {};
    const issue = issueById.get(e.id) || null;
    const st = STATUS[e.status] || STATUS.pending;
    const paperUrl = url(`paper/${e.id}/`);
    const cover = e.cover ? `${url(e.cover)}?v=${issueVer(issue)}` : '';
    const headlines = (issue?.articles || []).slice(0, 5).map((a) => `<li><a href="${url(`paper/${e.id}/a/${a.id}.html`)}">${esc(a.title)}</a></li>`).join('');
    const msg = e.status === 'ok' ? '' : `<div class="card-msg ${st.cls}">${esc(e.message || st.label)}</div>`;
    const metaDate = issue ? `${cnDate(issue.date)} ${issue.weekday || ''}` : '暂无数据';
    return `<article class="card" style="--accent:${esc(p.accent || '#b3261e')}">
  <a class="card-cover" href="${paperUrl}" aria-label="阅读${esc(e.name)}本期">
    ${cover ? `<img src="${cover}" alt="${esc(e.name)} ${esc(issue?.date || '')} ${esc(issue?.pages?.[0]?.name || '头版')} 版面封面" width="480" height="694" loading="${idx < 2 ? 'eager' : 'lazy'}" fetchpriority="${idx === 0 ? 'high' : 'auto'}" decoding="async">` : `<span class="noimg">${esc(e.name)}</span>`}
  </a>
  <div class="card-body">
    <div class="card-title-row">
      <h2 class="card-title"><a href="${paperUrl}">${esc(e.name)}</a></h2>
      <span class="card-region">${esc(e.region || '')}</span>
    </div>
    <div class="card-meta">
      <span class="card-badge ${st.cls}">${esc(st.label)}</span>
      <span>${esc(metaDate)}</span>
      <span>共 ${issue?.pageCount ?? 0} 版</span>
      <span>${issue?.articleCount ?? 0} 篇文章</span>
      ${e.syncedAt ? `<span>同步于 ${esc(fmtHM(e.syncedAt))}</span>` : ''}
    </div>
    ${msg}
    ${headlines ? `<ul class="card-headlines" aria-label="本期要闻">${headlines}</ul>` : ''}
    <div class="card-actions">
      <a class="btn btn-primary" href="${paperUrl}">阅读本期</a>
      ${p.direct ? `<a class="btn btn-ghost" href="${url(`live/${e.id}/`)}">官方直连</a>` : (e.sourceIssue ? `<a class="btn btn-ghost" href="${esc(e.sourceIssue)}" target="_blank" rel="noopener">官方原版</a>` : '')}
    </div>
  </div>
</article>`;
  }).join('\n');

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: `${SITE_NAME} DailyPaper`,
      alternateName: '今报 · 每日数字报',
      url: abs(''),
      description,
      inLanguage: 'zh-CN',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: '今日报纸',
      itemListElement: entries.map((e, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: `${e.name}电子版 ${issueById.get(e.id)?.date ? cnDate(issueById.get(e.id).date) : ''}`.trim(),
        url: abs(`paper/${e.id}/`),
      })),
    },
  ];

  const seoLinks = entries.map((e) => `<a href="${url(`paper/${e.id}/`)}">${esc(e.name)}电子版</a>`).join('');
  const topicLinks = `<a href="${url('headlines/')}">今日头版头条</a>${TOPICS.map((t) => `<a href="${url(`topic/${t.slug}/`)}">${esc(t.name)}电子版</a>`).join('')}`;
  const latest = entries.map((e) => {
    const issue = issueById.get(e.id);
    const a = issue?.articles?.[0];
    return a ? { e, a } : null;
  }).filter(Boolean).slice(0, 12);
  const latestHtml = latest.length
    ? `<section class="seo-block latest-articles" aria-label="今日报纸头版头条与要闻">
    <h2>${esc(MD_LABEL)}报纸头版头条与要闻</h2>
    <ul class="article-list">${latest.map(({ e, a }) => `<li><a class="al-title" href="${url(`paper/${e.id}/a/${a.id}.html`)}">${esc(a.title)}<span class="al-meta">${esc(e.name)}</span></a></li>`).join('')}</ul>
    <p class="seo-more"><a href="${url('headlines/')}">查看全部 ${entries.length} 份报纸今日头版头条 →</a></p>
  </section>`
    : '';
  const body = `<div class="wrap">
  <section class="hero">
    <span class="hero-date">${esc(cnDate(today))} ${esc(new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' }).format(BUILD_TIME))}</span>
    <h1>今日报纸电子版，在线看</h1>
    <p>每日自动同步 ${names.map((n) => `<strong>${esc(n)}</strong>`).join('、')} 官方电子版：高清版面、全部文章、官方 PDF 直达。</p>
    <p class="hero-note">每天北京时间 06:00–12:00 多次同步 · 仅保留最新一期 · 不存储 PDF · 与官方内容一致 · <a class="hero-link" href="${url('headlines/')}">今日各报头版头条速览 →</a></p>
  </section>
  <section class="cards" aria-label="今日报纸电子版列表">
${cards}
  </section>
  <section class="seo-block" aria-label="今日报纸电子版大全">
    <h2>今日报纸电子版大全（${entries.length}份，每日更新）</h2>
    <p>${esc(SITE_NAME)}DailyPaper 是一个每日自动更新的在线看报纸网站，同步 ${esc(names.join('、'))} 等 ${entries.length} 份报纸的官方电子版/数字报，提供今日高清版面图、全部文章文字阅读、今日头版头条速览与原版 PDF 直达链接，支持手机与电脑访问。</p>
    <div class="seo-links">${seoLinks}</div>
    <div class="seo-links seo-topics">${topicLinks}</div>
    <p class="seo-tip">常用搜索：今日报纸电子版、在线看报纸、今日头版头条、${esc(MD_LABEL)}报纸电子版、${esc(names.map((n) => `${n}电子版`).join('、'))}。</p>
  </section>
  ${latestHtml}
</div>`;

  return layout({
    title, description, keywords, canonical: abs(''), ogImage: entries[0]?.cover ? abs(entries[0].cover) : '', active: 'home', body, jsonLd,
  });
}

// ============ 今日报纸头版头条聚合页（长尾词 / 时效内容入口） ============
function renderHeadlines() {
  const pageUrl = abs('headlines/');
  const names = entries.map((e) => e.name);
  const title = `今日报纸头版头条_今日要闻速览_${entries.length}份报纸头版在线阅读｜${SITE_NAME}`;
  const description = truncate(`${MD_LABEL}今日报纸头版头条速览：${names.slice(0, 3).join('、')}等${entries.length}份报纸的头版头条、今日要闻与高清版面图，每日自动同步官方电子版，手机电脑免费在线阅读。`, 118);
  const keywords = [
    '今日报纸头版', '今日头版头条', '今天报纸头条', '今日要闻', '今日新闻头条', '今日头条新闻', '报纸头版',
    '每日读报', '新闻早报', '今日报纸', '今日报纸电子版', '在线看报纸', '报纸电子版', MD_LABEL,
    `${MD_LABEL}头版头条`, `${MD_LABEL}今日要闻`,
    ...names.map((n) => `${n}头版`), ...names.map((n) => `${n}头版头条`),
    SITE_NAME, 'DailyPaper',
  ].join(',');
  const groups = entries.map((e) => {
    const issue = issueById.get(e.id);
    if (!issue) return '';
    const paperUrl = url(`paper/${e.id}/`);
    const cover = e.cover ? `${url(e.cover)}?v=${issueVer(issue)}` : '';
    const byId = new Map(issue.articles.map((a) => [a.id, a]));
    const firstPage = issue.pages[0];
    const front = (firstPage?.articleIds || []).map((id) => byId.get(id)).filter(Boolean);
    const list = (front.length ? front : issue.articles).slice(0, 3);
    if (!list.length) return '';
    const lead = list[0];
    const leadSum = lead.summary || lead.headline || truncate(lead.contentText, 80);
    const rest = list.slice(1).map((a) => `<li><a href="${url(`paper/${e.id}/a/${a.id}.html`)}">${esc(a.title)}</a></li>`).join('');
    return `<article class="headline-item" style="--accent:${esc(paperMeta.get(e.id)?.accent || '#b3261e')}">
  <a class="headline-cover" href="${paperUrl}" aria-label="${esc(e.name)}电子版">
    ${cover ? `<img src="${cover}" alt="${esc(e.name)} ${esc(issue.date)} ${esc(firstPage?.name || '头版')} 封面" width="120" height="174" loading="lazy" decoding="async">` : `<span class="noimg">${esc(e.name)}</span>`}
  </a>
  <div class="headline-body">
    <div class="headline-head">
      <h2 class="headline-paper"><a href="${paperUrl}">${esc(e.name)}头版头条</a></h2>
      <span class="headline-meta">${esc(cnDate(issue.date))} · 第${esc(firstPage?.pageNo || '01')}版 · 共${issue.pageCount}版</span>
    </div>
    <p class="headline-lead"><a href="${url(`paper/${e.id}/a/${lead.id}.html`)}">${esc(lead.title)}</a></p>
    ${leadSum ? `<p class="headline-sum">${esc(leadSum)}</p>` : ''}
    ${rest ? `<ul class="headline-rest">${rest}</ul>` : ''}
    <p class="headline-more"><a href="${paperUrl}">查看${esc(e.name)}电子版全部版面 →</a></p>
  </div>
</article>`;
  }).filter(Boolean).join('\n');

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${MD_LABEL}今日报纸头版头条`,
      url: pageUrl,
      description,
      inLanguage: 'zh-CN',
      datePublished: TODAY,
      dateModified: BUILD_TIME.toISOString(),
      isPartOf: { '@type': 'WebSite', name: `${SITE_NAME} DailyPaper`, url: abs('') },
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: entries.length,
        itemListElement: entries.map((e, i) => ({ '@type': 'ListItem', position: i + 1, name: `${e.name}头版头条`, url: abs(`paper/${e.id}/`) })),
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: abs('') },
        { '@type': 'ListItem', position: 2, name: '今日报纸头版头条', item: pageUrl },
      ],
    },
  ];

  const body = `<div class="wrap">
  <nav class="crumbs" aria-label="面包屑"><a href="${url('')}">首页</a><span class="sep">›</span><span>今日头版头条</span></nav>
  <header class="paper-masthead">
    <h1>今日报纸头版头条</h1>
    <div class="paper-sub">
      <span>${esc(cnDate(TODAY))}</span><span class="dot"></span>
      <span>${entries.length} 份报纸</span><span class="dot"></span>
      <span>每日自动同步官方电子版</span>
    </div>
  </header>
  <section class="seo-block" aria-label="今日头版头条说明">
    <p>${esc(MD_LABEL)}今日报纸头版头条速览：汇总 ${esc(names.join('、'))} 等 ${entries.length} 份报纸的今日头版要闻与重点文章，点开即可阅读全文或查看当日高清版面图。</p>
    <div class="seo-links">${entries.map((e) => `<a href="${url(`paper/${e.id}/`)}">${esc(e.name)}电子版</a>`).join('')}</div>
  </section>
  <section class="headline-list" aria-label="今日各报头版头条">${groups || '<p class="notice">今日头版头条尚在同步中，请稍后刷新。</p>'}</section>
  <section class="seo-block" aria-label="更多入口">
    <h2>更多报纸电子版入口</h2>
    <div class="seo-links">${TOPICS.map((t) => `<a href="${url(`topic/${t.slug}/`)}">${esc(t.name)}电子版</a>`).join('')}<a href="${url('')}">全部${entries.length}份报纸电子版</a></div>
    <p class="seo-tip">常用搜索：今日头版头条、今日报纸头版、今天报纸头条、今日要闻、${esc(names.slice(0, 4).map((n) => `${n}头版`).join('、'))}。</p>
  </section>
</div>`;

  return layout({
    title, description, keywords, canonical: pageUrl, ogImage: entries[0]?.cover ? abs(entries[0].cover) : '', active: '', body, jsonLd,
  });
}

// ============ 报纸阅读页 ============
function renderPaper(e) {
  const p = paperMeta.get(e.id) || {};
  const issue = issueById.get(e.id);
  const accent = p.accent || '#b3261e';
  const paperUrl = abs(`paper/${e.id}/`);

  if (!issue) {
    const title = `${e.name}电子版_今日数字报在线阅读｜${SITE_NAME}`;
    const liveBtn = p.direct ? `<p><a class="btn btn-primary" href="${url(`live/${e.id}/`)}">打开官方原版直连（实时）</a></p>` : '';
    const body = `<div class="wrap"><nav class="crumbs"><a href="${url('')}">首页</a><span class="sep">›</span><span>${esc(e.name)}</span></nav>
    <div class="paper-masthead" style="--accent:${esc(accent)}"><h1>${esc(e.name)}电子版</h1></div>
    <p class="notice">尚未同步到${esc(e.name)}的内容，请稍后再来。${liveBtn}</p></div>`;
    return layout({ title, description: `${e.name}电子版尚未同步。`, keywords: `${e.name}电子版,${e.name}数字报,在线看报纸`, canonical: paperUrl, active: e.id, body, jsonLd: [] });
  }

  const st = STATUS[e.status] || STATUS.pending;
  const pageNames = issue.pages.map((pg) => pg.name);
  const title = `${e.name}电子版_${cnDate(issue.date)}今日数字报在线阅读（${issue.pageCount}版）｜${SITE_NAME}`;
  const description = truncate(`${e.name}${cnDate(issue.date)}（${issue.weekday}）电子版/数字报，共${issue.pageCount}版：${pageNames.slice(0, 6).join('、')}。在线阅读今日全部${issue.articleCount}篇文章、高清版面图与官方PDF。`, 118);
  const keywords = [
    `${e.name}电子版`, `${e.name}数字报`, `${e.name}电子报`, `${e.name}今日版面`, `${e.name}在线阅读`, `${e.name}PDF`,
    `${e.name}电子版今日`, `${e.name}数字报在线看`, `${e.name}头版`, `${e.name}头版头条`, `${e.name}今日头条`,
    `${e.name}${cnDate(issue.date)}`, `${MD_LABEL}${e.name}`,
    `${p.shortName || ''}电子版`, p.publisher || '',
    '今日报纸', '今日报纸头版', '在线看报纸', '电子报', '数字报', `${p.region || ''}报纸`, `${p.region || ''}报纸电子版`, ...pageNames,
  ].filter(Boolean).join(',');
  const ogImage = e.cover ? abs(e.cover) : '';

  const tabs = issue.pages.map((pg, i) => `<a class="page-tab${i === 0 ? ' active' : ''}" href="#page-${esc(pg.pageNo)}">${esc(pageLabel(pg))}</a>`).join('');

  const sections = issue.pages.map((pg) => {
    const arts = (pg.articleIds || []).map((id) => issue.articles.find((a) => a.id === id)).filter(Boolean);
    const list = arts.map((a) => {
      const sum = a.summary || a.headline || truncate(a.contentText, 90);
      return `<li>
  <a class="al-title" href="${url(`paper/${e.id}/a/${a.id}.html`)}">${esc(a.title)}${a.wordCount ? `<span class="al-meta">约${a.wordCount}字</span>` : ''}</a>
  ${sum ? `<p class="al-summary">${esc(sum)}</p>` : ''}
</li>`;
    }).join('');
    const imgUrl = pg.image ? `${url(`data/latest/${e.id}/${pg.image}`)}?v=${issueVer(issue)}` : '';
    const fig = imgUrl
      ? `<figure class="page-figure">
  <a class="lightbox-link" href="${imgUrl}" data-full="${imgUrl}" data-caption="${esc(e.name)} ${esc(issue.date)} ${esc(pg.name)}">
    <img src="${imgUrl}" alt="${esc(e.name)} ${esc(issue.date)} ${esc(pg.name)} 版面图" width="${pg.imageWidth || 1400}" height="${pg.imageHeight || 2025}" loading="${pg.pageNo === issue.pages[0].pageNo ? 'eager' : 'lazy'}" decoding="async" fetchpriority="${pg.pageNo === issue.pages[0].pageNo ? 'high' : 'auto'}">
  </a>
  <figcaption>点击版面图可放大 · 手机双指缩放/双击、电脑滚轮/双击 · 拖动平移</figcaption>
</figure>`
      : `<div class="page-noimg">本版暂无版面图，请查看官方 PDF 原版。</div>`;
    return `<section class="page-section" id="page-${esc(pg.pageNo)}" aria-label="${esc(pg.name)}">
  <div class="page-head">
    <h2>${esc(pg.name)}</h2>
    ${pg.pdfUrl ? `<a class="pdf-link" href="${esc(pg.pdfUrl)}" target="_blank" rel="noopener">官方 PDF</a>` : ''}
  </div>
  <div class="page-body">
    ${fig}
    <div class="page-articles">
      <h3>本版文章（${arts.length}）</h3>
      <ul class="article-list">${list || '<li>本版暂无文章数据，请查看版面图或官方 PDF。</li>'}</ul>
    </div>
  </div>
</section>`;
  }).join('\n');

  const notice = e.status === 'ok' ? '' : `<p class="notice${e.status === 'error' ? ' err' : ''}">${esc(e.message || st.label)}</p>`;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${e.name}电子版 ${cnDate(issue.date)}`,
      url: paperUrl,
      description,
      inLanguage: 'zh-CN',
      datePublished: issue.date,
      dateModified: issue.fetchedAt || issue.date,
      isPartOf: { '@type': 'WebSite', name: `${SITE_NAME} DailyPaper`, url: abs('') },
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: issue.articles.length,
        itemListElement: issue.articles.slice(0, 100).map((a, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: a.title,
          url: abs(`paper/${e.id}/a/${a.id}.html`),
        })),
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: abs('') },
        { '@type': 'ListItem', position: 2, name: `${e.name}电子版`, item: paperUrl },
      ],
    },
  ];

  const region = String(p.region || '');
  const topic = TOPICS.find((t) => region === t.region || region.startsWith(`${t.region}·`)) || null;
  const sameRegion = entries.filter((x) => {
    if (x.id === e.id) return false;
    const r = String(paperMeta.get(x.id)?.region || '');
    return topic && (r === topic.region || r.startsWith(`${topic.region}·`));
  });
  const morePapers = [...sameRegion, ...entries.filter((x) => x.id !== e.id && !sameRegion.includes(x))].slice(0, 7);
  const moreHtml = `<section class="seo-block more-papers" aria-label="更多报纸电子版">
    <h2>更多报纸电子版（${esc(MD_LABEL)}）</h2>
    <div class="seo-links">${morePapers.map((x) => `<a href="${url(`paper/${x.id}/`)}">${esc(x.name)}电子版</a>`).join('')}${topic ? `<a href="${url(`topic/${topic.slug}/`)}">更多${esc(topic.name)}电子版</a>` : ''}<a href="${url('headlines/')}">今日头版头条</a><a href="${url('')}">全部${entries.length}份报纸电子版</a></div>
    <p class="seo-tip">${esc(e.name)}电子版每日自动同步官方数字报，在线阅读${esc(MD_LABEL)}高清版面图、全部文章与头版头条，并可直达官方 PDF 原版。</p>
  </section>`;

  const firstPage = issue.pages[0];
  const frontArts = (firstPage?.articleIds || []).map((id) => issue.articles.find((a) => a.id === id)).filter(Boolean);
  const leadArt = frontArts[0] || issue.articles[0];
  const paperIntro = `<div class="paper-intro">
    <p>${esc(e.name)}电子版（${esc(cnDate(issue.date))} ${esc(issue.weekday || '')}）今日共 ${issue.pageCount} 版、${issue.articleCount} 篇文章${leadArt ? `，头版头条为《${esc(leadArt.title)}》` : ''}。本页提供${esc(e.name)}今日全部版面高清图与文章在线阅读，并附官方原版与 PDF 直达链接。</p>
    <p class="paper-intro-more">${leadArt ? `<a href="${url(`paper/${e.id}/a/${leadArt.id}.html`)}">阅读${esc(e.name)}头版头条 →</a>` : ''}<a href="${url('headlines/')}">今日各报头版头条 →</a></p>
  </div>`;

  const body = `<div class="wrap" style="--accent:${esc(accent)}">
  <nav class="crumbs" aria-label="面包屑"><a href="${url('')}">首页</a><span class="sep">›</span><span>${esc(e.name)}</span></nav>
  <header class="paper-masthead">
    <h1>${esc(e.name)}电子版</h1>
    <div class="paper-sub">
      <span>${esc(cnDate(issue.date))} ${esc(issue.weekday || '')}</span><span class="dot"></span>
      <span>共 ${issue.pageCount} 版</span><span class="dot"></span>
      <span>${issue.articleCount} 篇文章</span><span class="dot"></span>
      <span class="card-badge ${st.cls}">${esc(st.label)}${e.syncedAt ? ` · ${esc(fmtHM(e.syncedAt))}` : ''}</span>
    </div>
    <div class="paper-actions">
      <a class="btn btn-primary" href="${esc(issue.issueUrl)}" target="_blank" rel="noopener">查看官方原版</a>
      ${p.direct ? `<a class="btn btn-ghost" href="${url(`live/${e.id}/`)}">官方原版直连（实时）</a>` : ''}
      <a class="btn btn-ghost" href="${esc(p.homepage || issue.sourceHome)}" target="_blank" rel="noopener">${esc(e.name)}官网</a>
      <a class="btn btn-ghost" href="${url('')}">返回首页</a>
    </div>
    ${notice}
  </header>
  ${paperIntro}
  <nav class="page-tabs" aria-label="版面导航">${tabs}</nav>
  ${sections}
  ${moreHtml}
</div>`;

  return layout({
    title, description, keywords, canonical: paperUrl, ogImage, ogType: 'website', jsonLd, active: e.id, body,
  });
}

// ============ 文章阅读页 ============
function navMaps(issue) {
  const byId = new Map(issue.articles.map((a) => [a.id, a]));
  const prev = new Map();
  const next = new Map();
  for (const pg of issue.pages) {
    const list = (pg.articleIds || []).map((id) => byId.get(id)).filter(Boolean);
    list.forEach((a, i) => {
      if (i > 0) prev.set(a.id, list[i - 1]);
      if (i < list.length - 1) next.set(a.id, list[i + 1]);
    });
  }
  return { prev, next };
}

function renderArticle(e, issue, a, prev, next) {
  const p = paperMeta.get(e.id) || {};
  const accent = p.accent || '#b3261e';
  const articleUrl = abs(`paper/${e.id}/a/${a.id}.html`);
  const paperUrl = url(`paper/${e.id}/`);
  const pageAnchor = `${paperUrl}#page-${a.pageNo}`;
  const page = issue.pages.find((pg) => pg.pageNo === a.pageNo);
  const pageImageAbs = page?.image ? abs(`data/latest/${e.id}/${page.image}`) : '';

  const title = `${a.title}_${e.name}电子版｜${SITE_NAME}`;
  const description = truncate(a.summary || a.headline || a.contentText || `${e.name}${cnDate(issue.date)}${a.pageName}文章`, 110);
  const keywords = [
    a.title, e.name, `${e.name}电子版`, `${e.name}数字报`, `${e.name}电子版今日`, `${e.name}${cnDate(issue.date)}`, `${MD_LABEL}${e.name}`,
    a.pageName, `${e.name}${a.pageName}`, p.region || '', p.publisher || '', '今日报纸', '在线阅读', '电子报',
  ].filter(Boolean).join(',');
  const ogImage = a.images?.[0] || pageImageAbs || (e.cover ? abs(e.cover) : '');

  const inlineImgs = new Set(extractImages(a.contentHtml || ''));
  const galleryImgs = (a.images || []).filter((u) => !inlineImgs.has(u));
  const hasText = (a.contentText || '').length > 0;

  const gallery = galleryImgs.length
    ? `<div class="article-gallery">${galleryImgs.map((u, i) => `<figure><img src="${esc(u)}" alt="${esc(a.title)} 配图 ${i + 1}" loading="lazy" decoding="async" referrerpolicy="no-referrer"></figure>`).join('')}</div>`
    : '';
  const content = hasText || inlineImgs.size
    ? `<div class="article-content">${a.contentHtml || ''}</div>`
    : '';
  const imageOnlyNote = !hasText && (galleryImgs.length || inlineImgs.size)
    ? `<p class="image-only-note">本篇为图片版文章，完整内容请查看上方配图、<a href="${pageAnchor}">版面图</a>或<a href="${esc(a.url)}" target="_blank" rel="noopener">官方原文</a>。</p>`
    : '';

  const navLink = (cls, label, item) => `<a class="${cls}" href="${url(`paper/${e.id}/a/${item.id}.html`)}"><span class="an-label">${label}</span><span class="an-title">${esc(item.title)}</span></a>`;
  const navHtml = [
    prev ? navLink('prev', '← 上一篇', prev) : '',
    next ? navLink('next', '下一篇 →', next) : '',
  ].join('');
  const navBlock = navHtml ? `<nav class="article-nav" aria-label="上下篇">${navHtml}</nav>` : '';

  // 本版其他文章：增强站内内链与主题相关性（利于搜索引擎抓取）
  const pageArticles = (page?.articleIds || []).map((id) => issue.articles.find((x) => x.id === id)).filter(Boolean);
  const related = pageArticles.filter((x) => x.id !== a.id).slice(0, 8);
  const relatedHtml = related.length
    ? `<section class="related-articles" aria-label="本版其他文章">
      <h2>${esc(a.pageName)} 其他文章</h2>
      <ul class="article-list">${related.map((x) => `<li><a class="al-title" href="${url(`paper/${e.id}/a/${x.id}.html`)}">${esc(x.title)}</a></li>`).join('')}</ul>
    </section>`
    : '';

  const extraMeta = [
    `<meta property="article:published_time" content="${esc(a.publishedAt || issue.date)}">`,
    `<meta property="article:modified_time" content="${esc(issue.fetchedAt || issue.date)}">`,
    `<meta property="article:section" content="${esc(a.pageName)}">`,
    p.publisher ? `<meta property="article:author" content="${esc(p.publisher)}">` : '',
    `<meta name="publishdate" content="${esc(a.publishedAt || issue.date)}">`,
  ].filter(Boolean).join('\n');

  const articleLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: a.title,
    description,
    datePublished: a.publishedAt || issue.date,
    dateModified: issue.fetchedAt,
    inLanguage: 'zh-CN',
    articleSection: a.pageName,
    isAccessibleForFree: true,
    ...(a.wordCount ? { wordCount: a.wordCount } : {}),
    url: articleUrl,
    mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
    isBasedOn: a.url,
    sameAs: a.url,
    author: { '@type': 'Organization', name: p.publisher || e.name },
    publisher: { '@type': 'Organization', name: e.name, url: p.homepage || issue.sourceHome },
    isPartOf: { '@type': 'PublicationIssue', name: `${e.name} ${issue.date}`, issueNumber: issue.date, url: abs(`paper/${e.id}/`) },
  };
  if (ogImage) articleLd.image = [ogImage];

  const jsonLd = [
    articleLd,
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: abs('') },
        { '@type': 'ListItem', position: 2, name: `${e.name}电子版`, item: abs(`paper/${e.id}/`) },
        { '@type': 'ListItem', position: 3, name: a.pageName, item: `${abs(`paper/${e.id}/`)}#page-${a.pageNo}` },
        { '@type': 'ListItem', position: 4, name: a.title, item: articleUrl },
      ],
    },
  ];

  const body = `<div class="progress-bar" aria-hidden="true"></div>
<div class="wrap" style="--accent:${esc(accent)}">
  <nav class="crumbs" aria-label="面包屑">
    <a href="${url('')}">首页</a><span class="sep">›</span>
    <a href="${paperUrl}">${esc(e.name)}</a><span class="sep">›</span>
    <a href="${pageAnchor}">${esc(a.pageName)}</a>
  </nav>
  <article class="article-wrap">
    <header class="article-header">
      ${a.headline ? `<p class="article-headline">${esc(a.headline)}</p>` : ''}
      <h1 class="article-title">${esc(a.title)}</h1>
      ${a.subtitle ? `<p class="article-subtitle">${esc(a.subtitle)}</p>` : ''}
      <div class="article-meta">
        <span>${esc(e.name)} · ${esc(cnDate(issue.date))}</span>
        <span>${esc(a.pageName)}</span>
        ${a.author ? `<span>作者：${esc(a.author)}</span>` : ''}
        ${a.wordCount ? `<span>约 ${a.wordCount} 字</span>` : ''}
        <span>同步于 ${esc(fmtHM(issue.fetchedAt))}</span>
      </div>
      <div class="article-tools">
        <a class="tool-btn" href="${pageAnchor}">返回本版</a>
        <a class="tool-btn" href="${esc(a.url)}" target="_blank" rel="noopener">官方原文</a>
        ${page?.pdfUrl ? `<a class="tool-btn" href="${esc(page.pdfUrl)}" target="_blank" rel="noopener">官方 PDF</a>` : ''}
        <span class="tool-group" role="group" aria-label="字号调节">
          <button class="tool-btn" type="button" data-font="dec" aria-label="减小字号">A-</button>
          <button class="tool-btn" type="button" data-font="reset" aria-label="默认字号">A</button>
          <button class="tool-btn" type="button" data-font="inc" aria-label="增大字号">A+</button>
        </span>
      </div>
    </header>
    ${content}
    ${gallery}
    ${imageOnlyNote}
    <footer class="article-footer">
      <a class="btn btn-primary" href="${pageAnchor}">返回 ${esc(a.pageName)}</a>
      <a class="btn btn-ghost" href="${esc(a.url)}" target="_blank" rel="noopener">查看官方原文</a>
      ${page?.pdfUrl ? `<a class="btn btn-ghost" href="${esc(page.pdfUrl)}" target="_blank" rel="noopener">查看本版 PDF</a>` : ''}
    </footer>
    ${relatedHtml}
    ${navBlock}
  </article>
</div>`;

  return layout({
    title, description, keywords, canonical: articleUrl, ogImage, ogType: 'article', jsonLd, active: e.id, body, bodyClass: 'page-article', extraMeta,
  });
}

// ============ 官方原版直连页（不依赖服务器抓取，纯官方 URL 直链/嵌入，随构建日期自动更新） ============
const pad2 = (s) => String(s).padStart(2, '0');

function fillDirect(tpl, date, page) {
  const [Y, M, D] = date.split('-');
  return String(tpl || '')
    .replaceAll('{YYYY}', Y).replaceAll('{MM}', M).replaceAll('{DD}', D)
    .replaceAll('{YYYYMMDD}', `${Y}${M}${D}`)
    .replaceAll('{YYYY-MM-DD}', `${Y}-${M}-${D}`)
    .replaceAll('{YYYY}-{MM}', `${Y}-${M}`)
    .replaceAll('{PAGE}', page || '');
}

/** 直连页使用的目标日期：按 dateOffsets 取首个出版日；若今天非出版日则回退到最近出版日 */
function directDate(paper, today) {
  const offsets = Array.isArray(paper.config?.dateOffsets) ? paper.config.dateOffsets : [0];
  for (const o of offsets) {
    const d = addDays(today, o);
    if (paper.publishDays.includes(weekdayNum(d))) return d;
  }
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, -i);
    if (paper.publishDays.includes(weekdayNum(d))) return d;
  }
  return today;
}

function renderLive(e) {
  const p = paperMeta.get(e.id) || {};
  const d = p.direct;
  if (!d) return null;
  const accent = p.accent || '#b3261e';
  const date = directDate(p, todayCST());
  const dateStr = cnDate(date);
  const entryUrl = fillDirect(d.entry, date, '');
  const paperUrl = url(`paper/${e.id}/`);
  const liveUrl = abs(`live/${e.id}/`);
  const title = `${e.name}电子版_${dateStr}_官方原版直连（今日数字报）｜${SITE_NAME}`;
  const description = `${e.name}${dateStr}官方电子版原版直连：直接嵌入/打开官方数字报当日版面，与官方实时同步，无需等待服务器抓取。`;
  const keywords = `${e.name}电子版,${e.name}数字报,${e.name}今日版面,${e.name}官方原版,${e.name}${dateStr},今日报纸,在线看报纸,电子报,数字报`;

  const frame = d.mode === 'iframe'
    ? `<div class="live-frame-wrap"><iframe class="live-frame" src="${esc(entryUrl)}" title="${esc(e.name)}官方数字报 ${esc(date)}" loading="lazy" referrerpolicy="no-referrer"></iframe></div>
  <p class="live-tip">上方直接嵌入官方电子版原版页面（内容与官方实时同步）；若显示空白或加载慢，请<a href="${esc(entryUrl)}" target="_blank" rel="noopener">在新窗口打开官方原版</a>。</p>`
    : `<p class="live-tip">${esc(e.name)}官方站点设置了禁止嵌入（X-Frame-Options: SAMEORIGIN），请点击下方按钮在新窗口打开官方原版版面。</p>
  <p><a class="btn btn-primary" href="${esc(entryUrl)}" target="_blank" rel="noopener">打开${esc(e.name)}官方原版（${esc(dateStr)}）</a></p>`;

  const rows = (d.pages || []).map((pg) => {
    const btns = [];
    if (d.nodePattern) {
      const nodeUrl = new URL(fillDirect(d.nodePattern, date, pg), entryUrl).href;
      btns.push(`<a class="btn btn-ghost btn-sm" href="${esc(nodeUrl)}" target="_blank" rel="noopener">第${esc(pg)}版</a>`);
    }
    if (d.pageImage) btns.push(`<a class="btn btn-ghost btn-sm" href="${esc(fillDirect(d.pageImage, date, pg))}" target="_blank" rel="noopener">${esc(pg)}版 大图</a>`);
    if (d.pdf) btns.push(`<a class="btn btn-ghost btn-sm" href="${esc(fillDirect(d.pdf, date, pg))}" target="_blank" rel="noopener">${esc(pg)}版 PDF</a>`);
    return `<div class="live-page-row"><span class="live-page-name">${esc(pg)}版</span><span class="live-page-btns">${btns.join('')}</span></div>`;
  }).join('');

  const jsonLd = [
    {
      '@context': 'https://schema.org', '@type': 'WebPage',
      name: `${e.name}官方原版直连 ${dateStr}`, url: liveUrl, description, inLanguage: 'zh-CN',
      isPartOf: { '@type': 'WebSite', name: `${SITE_NAME} DailyPaper`, url: abs('') },
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: abs('') },
        { '@type': 'ListItem', position: 2, name: `${e.name}电子版`, item: abs(`paper/${e.id}/`) },
        { '@type': 'ListItem', position: 3, name: '官方原版直连', item: liveUrl },
      ],
    },
  ];

  const body = `<div class="wrap" style="--accent:${esc(accent)}">
  <nav class="crumbs" aria-label="面包屑">
    <a href="${url('')}">首页</a><span class="sep">›</span>
    <a href="${paperUrl}">${esc(e.name)}</a><span class="sep">›</span>
    <span>官方原版直连</span>
  </nav>
  <header class="paper-masthead">
    <h1>${esc(e.name)} · 官方原版直连</h1>
    <div class="paper-sub">
      <span>官方版面日期：${esc(dateStr)}</span><span class="dot"></span>
      <span>实时直连官方站点，不依赖服务器抓取</span>
    </div>
    <div class="paper-actions">
      <a class="btn btn-primary" href="${esc(entryUrl)}" target="_blank" rel="noopener">打开官方原版</a>
      <a class="btn btn-ghost" href="${paperUrl}">本站整理版（文字阅读）</a>
      <a class="btn btn-ghost" href="${url('')}">返回首页</a>
    </div>
  </header>
  ${frame}
  <section class="live-pages" aria-label="各版直连">
    <h2 class="live-h2">各版直连（官方大图 / 官方 PDF / 官方版面页）</h2>
    <div class="live-grid">${rows || '<p class="live-tip">本页仅提供官方原版入口。</p>'}</div>
    <p class="live-tip">说明：直连链接按日期规则自动生成，随本页每日构建自动更新；链接指向官方站点，若官方尚未出版对应日期会显示 404。</p>
  </section>
</div>`;

  return layout({ title, description, keywords, canonical: liveUrl, ogImage: '', active: e.id, body, jsonLd });
}

// ============ 关于页 ============
function renderAbout() {
  const title = `关于${SITE_NAME}｜今日报纸电子版在线看·数据来源与版权声明`;
  const description = `${SITE_NAME}DailyPaper：每日自动同步${entries.slice(0, 3).map((e) => e.name).join('、')}等${entries.length}份报纸电子版/数字报，仅保留最新一期、不存储PDF，提供高清版面图、文章在线阅读与官方原文链接。`;
  const keywords = [
    SITE_NAME, 'DailyPaper', '关于今报', '今报官网', '今报网址', 'news.zzoutuo.com', '今日报纸电子版', '在线看报纸', '电子报', '数字报', '报纸电子版',
    '今日头版头条', '报纸电子版怎么看', '手机看报纸', '免费电子报', '免费看报纸',
    ...entries.map((e) => `${e.name}电子版`), '版权声明', '数据来源',
  ].join(',');
  const faqs = [
    ['今报的数据从哪里来？', `所有版面与文章均在每次同步时实时抓取自各报官方电子版（${entries.map((e) => e.name).join('、')}），并校验官方页面日期标记；内容版权归原报社所有，本站不做二次创作。`],
    ['今报可以看哪些报纸的电子版？', `目前支持${entries.map((e) => `${e.name}电子版`).join('、')}，共${entries.length}份报纸的今日数字报在线阅读与高清版面图。`],
    ['多久更新一次？', '每天北京时间 06:07、07:07、08:07、09:07、10:07、12:07 自动同步；当日已同步成功则跳过。官方出刊后最迟在下一个同步窗口内可见。'],
    ['为什么有时显示的是上一期？', '官方尚未出刊、休刊（如部分报纸周末或法定节假日休刊）或抓取失败时，本站会保留最新一期并明确标注状态，不会用旧内容冒充新刊。'],
    ['网站存储 PDF 吗？会不会占空间？', '不存储。本站只保存最新一期的文章正文数据与转码后的版面图，PDF 仅保留官方直链；每次同步整体替换，不累积历史。'],
    ['版面图为什么和官方略有差异？', '郑州日报版面图由官方 PDF 渲染转码为 WebP，河南商报使用官方大图转码为 WebP，便于移动端快速加载；如需原版请点击“官方 PDF”。'],
    ['如何添加更多报纸？', '本站采用“注册表 + 适配器”结构：方正电子报系报纸只需在 papers.json 增加一段配置；其他系统只需新增一个适配器文件，详见仓库 README 与操作指南。'],
    ['今报的网址是什么？', '今报（DailyPaper）的正式网址是 https://news.zzoutuo.com/ ，原 https://asunnyboy861.github.io/daily-paper/ 会自动跳转到新域名；建议收藏新网址，每天北京时间 06:00 后即可查看当日最新报纸电子版。'],
    ['手机上怎么看今日报纸电子版？', '用手机浏览器直接打开 https://news.zzoutuo.com/ ，选择要看的报纸即可：版面图支持双指缩放、双击放大与拖动，文章页可调节字号，不需要下载任何 App。'],
    ['在本站看报纸电子版收费吗？', '免费，也不需要登录。本站只做各报官方电子版的整理与索引，所有文章与版面均保留官方原文与官方 PDF 直链，版权归原报社所有。'],
    ['怎么快速找到今日报纸头版头条？', `打开首页的「今日报纸头版头条与要闻」，或直接访问 ${abs('headlines/')} ，可一次看完 ${entries.length} 份报纸的今日头版要闻与重点文章。`],
  ];
  const faqHtml = faqs.map(([q, a]) => `<div class="qa"><strong>${esc(q)}</strong><span>${esc(a)}</span></div>`).join('');
  const paperLinks = entries.map((e) => {
    const p = paperMeta.get(e.id) || {};
    return `<a href="${url(`paper/${e.id}/`)}"><strong>${esc(e.name)}</strong><span>${esc(p.publisher || '')} · 官方站点 ${esc(p.homepage || '')}</span></a>`;
  }).join('');

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'AboutPage',
      name: `关于${SITE_NAME}`,
      url: abs('about/'),
      description,
      inLanguage: 'zh-CN',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map(([q, a]) => ({
        '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a },
      })),
    },
  ];

  const body = `<div class="wrap"><div class="prose">
  <h1>关于${esc(SITE_NAME)}</h1>
  <p>${esc(SITE_NAME)}（DailyPaper）是一个每日自动同步的电子报阅读站：把各报官方数字报的当日版面与文章整理成干净、快速、移动端友好的阅读页面，并始终保留官方原文与官方 PDF 直达链接。</p>
  <h2>数据来源</h2>
  <div class="paper-links">${paperLinks}</div>
  <h2>同步机制</h2>
  <ul>
    <li>每天北京时间 06:07 / 07:07 / 08:07 / 09:07 / 10:07 / 12:07 自动抓取官方当日页面，实时校验日期标记与结构；</li>
    <li>仅保留最新一期：每次同步整体替换，不累积历史、不存储 PDF（只保存官方 PDF 直链）；</li>
    <li>官方未出刊 / 休刊 / 抓取失败时保留上一期，并在页面标注“今日尚未发布 / 今日休刊 / 同步失败”；</li>
    <li>每篇文章均提供“官方原文”链接，每版均提供“官方 PDF”链接，可随时回到官方核对。</li>
  </ul>
  <h2>版权声明</h2>
  <p>本站内容版权归原报社所有，仅作个人阅读与索引，不用于商业用途；如权利人认为不妥，请通过 GitHub Issues 联系，我们将及时下架相关内容。</p>
  <h2>常见问题</h2>
  ${faqHtml}
  <h2>技术说明</h2>
  <p>本站是纯静态站点：GitHub Actions 每日同步 → 校验 → 生成静态页面 → GitHub Pages 部署；适配器接口与数据契约见仓库内《操作指南》。</p>
</div></div>`;

  return layout({ title, description, keywords, canonical: abs('about/'), active: 'about', body, jsonLd });
}

// ============ 地区/主题聚合页（长尾关键词落地页） ============
function renderTopic(t) {
  const list = TOPIC_PAPERS.get(t.slug) || [];
  const topicUrl = abs(`topic/${t.slug}/`);
  const title = t.title;
  const description = truncate(`${t.intro}${MD_LABEL}已同步${list.length}份报纸电子版。`, 118);
  const keywords = [...t.keywords, '今日报纸电子版', '在线看报纸', SITE_NAME, 'DailyPaper'].join(',');
  const items = list.map((e) => {
    const issue = issueById.get(e.id);
    const cover = e.cover ? `${url(e.cover)}?v=${issueVer(issue)}` : '';
    const headlines = (issue?.articles || []).slice(0, 3).map((a) => `<li><a href="${url(`paper/${e.id}/a/${a.id}.html`)}">${esc(a.title)}</a></li>`).join('');
    return `<article class="pick-card" style="--accent:${esc(paperMeta.get(e.id)?.accent || '#b3261e')}">
  <a class="pick-cover" href="${url(`paper/${e.id}/`)}" aria-label="${esc(e.name)}电子版">
    ${cover ? `<img src="${cover}" alt="${esc(e.name)} ${esc(issue?.date || '')} 电子版封面" width="120" height="174" loading="lazy" decoding="async">` : `<span class="noimg">${esc(e.name)}</span>`}
  </a>
  <div class="pick-body">
    <h2 class="pick-title"><a href="${url(`paper/${e.id}/`)}">${esc(e.name)}电子版</a></h2>
    <p class="pick-meta">${esc(issue ? `${cnDate(issue.date)} · 共${issue.pageCount}版 · ${issue.articleCount}篇文章` : '每日自动同步')}</p>
    ${headlines ? `<ul class="pick-headlines">${headlines}</ul>` : ''}
  </div>
</article>`;
  }).join('');
  const otherTopics = TOPICS.filter((x) => x.slug !== t.slug).map((x) => `<a href="${url(`topic/${x.slug}/`)}">${esc(x.name)}电子版</a>`).join('');
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${t.name}电子版`,
      url: topicUrl,
      description,
      inLanguage: 'zh-CN',
      isPartOf: { '@type': 'WebSite', name: `${SITE_NAME} DailyPaper`, url: abs('') },
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: list.length,
        itemListElement: list.map((e, i) => ({ '@type': 'ListItem', position: i + 1, name: `${e.name}电子版`, url: abs(`paper/${e.id}/`) })),
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: abs('') },
        { '@type': 'ListItem', position: 2, name: `${t.name}电子版`, item: topicUrl },
      ],
    },
  ];
  const body = `<div class="wrap">
  <nav class="crumbs" aria-label="面包屑"><a href="${url('')}">首页</a><span class="sep">›</span><span>${esc(t.name)}电子版</span></nav>
  <header class="paper-masthead">
    <h1>${esc(t.name)}电子版在线看</h1>
    <div class="paper-sub"><span>${esc(MD_LABEL)}</span><span class="dot"></span><span>共 ${list.length} 份报纸</span><span class="dot"></span><span>每日自动同步官方电子版</span></div>
  </header>
  <section class="seo-block" aria-label="${esc(t.name)}电子版介绍">
    <p>${esc(t.intro)}</p>
    <div class="seo-links">${list.map((e) => `<a href="${url(`paper/${e.id}/`)}">${esc(e.name)}电子版</a>`).join('')}</div>
  </section>
  <section class="pick-list" aria-label="${esc(t.name)}列表">${items}</section>
  <section class="seo-block" aria-label="更多报纸电子版">
    <h2>更多报纸电子版</h2>
    <div class="seo-links"><a href="${url('headlines/')}">今日头版头条</a>${otherTopics}<a href="${url('')}">全部 ${entries.length} 份报纸电子版</a></div>
    <p class="seo-tip">常用搜索：${esc(t.keywords.slice(0, 8).join('、'))}。</p>
  </section>
</div>`;
  return layout({
    title, description, keywords, canonical: topicUrl, ogImage: entries[0]?.cover ? abs(entries[0].cover) : '', active: '', body, jsonLd,
  });
}

// ============ 404 ============
function render404() {
  const body = `<div class="wrap"><div class="prose" style="text-align:center;padding-top:60px">
  <h1>404 · 页面走丢了</h1>
  <p>你访问的页面不存在，可能报纸已更新为最新一期，旧文章链接已失效。</p>
  <p><a class="btn btn-primary" href="${url('')}">回到首页看今日报纸</a></p>
</div></div>`;
  return layout({
    title: `页面不存在｜${SITE_NAME}`, description: '页面不存在', keywords: SITE_NAME, canonical: abs('404.html'), body, jsonLd: [], robots: 'noindex,follow',
  });
}

// ============ 写文件 ============
async function writeFile(rel, content) {
  const file = path.join(OUT, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });
await fs.cp('site', OUT, { recursive: true });
await fs.cp('data/latest', path.join(OUT, 'data/latest'), { recursive: true });

// 首页 + 今日头版头条聚合页
await writeFile('index.html', renderHome());
await writeFile('headlines/index.html', renderHeadlines());

// 每报 + 每篇文章
const sitemapUrls = [
  { loc: abs(''), lastmod: entries[0]?.date || todayCST(), priority: '1.0', changefreq: 'daily' },
  { loc: abs('headlines/'), lastmod: entries[0]?.date || todayCST(), priority: '0.9', changefreq: 'daily' },
  { loc: abs('about/'), lastmod: todayCST(), priority: '0.5', changefreq: 'monthly' },
];
const feedItems = [];

for (const e of entries) {
  const issue = issueById.get(e.id);
  await writeFile(`paper/${e.id}/index.html`, renderPaper(e));
  sitemapUrls.push({ loc: abs(`paper/${e.id}/`), lastmod: issue?.date || todayCST(), priority: '0.9', changefreq: 'daily' });
  const liveHtml = renderLive(e);
  if (liveHtml) {
    await writeFile(`live/${e.id}/index.html`, liveHtml);
    sitemapUrls.push({ loc: abs(`live/${e.id}/`), lastmod: todayCST(), priority: '0.8', changefreq: 'daily' });
  }
  if (!issue) continue;

  const { prev, next } = navMaps(issue);
  for (const a of issue.articles) {
    await writeFile(`paper/${e.id}/a/${a.id}.html`, renderArticle(e, issue, a, prev.get(a.id) || null, next.get(a.id) || null));
    sitemapUrls.push({
      loc: abs(`paper/${e.id}/a/${a.id}.html`),
      lastmod: issue.date,
      priority: '0.7',
      changefreq: 'daily',
    });
    feedItems.push({ e, issue, a });
  }
}

await writeFile('about/index.html', renderAbout());

// 地区/主题聚合页（河南报纸电子版、全国性报纸电子版等长尾词落地页）
for (const t of TOPICS) {
  await writeFile(`topic/${t.slug}/index.html`, renderTopic(t));
  sitemapUrls.push({ loc: abs(`topic/${t.slug}/`), lastmod: TODAY, priority: '0.8', changefreq: 'daily' });
}
await writeFile('404.html', render404());

// robots.txt：显式欢迎国内主流搜索引擎（百度/搜狗/360/神马/头条/必应/谷歌）
await writeFile('robots.txt', `User-agent: Baiduspider
Allow: /

User-agent: Baiduspider-mobile
Allow: /

User-agent: Sogou web spider
Allow: /

User-agent: 360Spider
Allow: /

User-agent: HaosouSpider
Allow: /

User-agent: YisouSpider
Allow: /

User-agent: Bytespider
Allow: /

User-agent: Googlebot
Allow: /

User-agent: bingbot
Allow: /

User-agent: *
Allow: /

Sitemap: ${abs('sitemap.xml')}
`);

// version.json：供前端检测站点是否有新构建（旧缓存页自动刷新到当日版本）
await writeFile('version.json', JSON.stringify({ buildId: BUILD_ID, date: todayCST(), generatedAt: BUILD_TIME.toISOString() }));

// sitemap.xml：附百度移动适配声明（mobile:mobile），对国内搜索引擎更友好
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:mobile="http://www.baidu.com/schemas/sitemap-mobile/1/">
${sitemapUrls.map((u) => `  <url>\n    <loc>${esc(u.loc)}</loc>\n    <lastmod>${esc(u.lastmod)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n    <mobile:mobile type="pc,mobile"/>\n  </url>`).join('\n')}
</urlset>
`;
await writeFile('sitemap.xml', sitemap);

// feed.xml（RSS 2.0，取最新文章，最多 60 条）
const feedLimit = feedItems.slice(0, 60);
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${esc(SITE_NAME)} · 最新文章</title>
  <link>${esc(abs(''))}</link>
  <description>${esc(`${SITE_NAME} DailyPaper · ${SITE_TAGLINE}`)}</description>
  <language>zh-CN</language>
  <lastBuildDate>${rfc822(entries[0]?.date || todayCST())}</lastBuildDate>
  <atom:link href="${esc(abs('feed.xml'))}" rel="self" type="application/rss+xml"/>
${feedLimit.map(({ e, issue, a }) => {
  const link = abs(`paper/${e.id}/a/${a.id}.html`);
  const desc = truncate(a.summary || a.headline || a.contentText || a.title, 160);
  return `  <item>
    <title>${esc(`${a.title} - ${e.name}${a.pageName ? ` ${a.pageName}` : ''}`)}</title>
    <link>${esc(link)}</link>
    <guid isPermaLink="true">${esc(link)}</guid>
    <pubDate>${rfc822(issue.date)}</pubDate>
    <category>${esc(e.name)}</category>
    <description>${esc(desc)}</description>
  </item>`;
}).join('\n')}
</channel>
</rss>
`;
await writeFile('feed.xml', feed);

// manifest
await writeFile('manifest.webmanifest', `${JSON.stringify({
  name: `${SITE_NAME} DailyPaper`,
  short_name: SITE_NAME,
  description: `${SITE_TAGLINE}`,
  start_url: url(''),
  scope: url(''),
  display: 'standalone',
  background_color: '#f6f1e7',
  theme_color: '#b3261e',
  lang: 'zh-CN',
  icons: [{ src: url('assets/icon.svg'), sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
}, null, 2)}\n`);

console.log(`dist 构建完成：${entries.map((e) => `${e.id}(${issueById.get(e.id)?.pages?.length || 0}版/${issueById.get(e.id)?.articles?.length || 0}篇)`).join(' | ')} | 文章页 ${feedItems.length} 个 | sitemap ${sitemapUrls.length} 条 | buildId ${BUILD_ID}`);
