// 离线契约测试（Node 内置测试运行器，无额外依赖）：用 test/fixtures 中的官方 HTML 快照验证适配器与校验逻辑（不联网）
// 运行：npm test   （即 node --test test/）

import fs from 'node:fs';
import path from 'node:path';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fetchIssue } from '../adapters/founder.js';
import { fetchIssue as fetchAmuc } from '../adapters/amuc.js';
import { fetchIssue as fetchStdaily } from '../adapters/stdaily.js';
import { fetchIssue as fetchXfrb } from '../adapters/xfrb.js';
import { fetchIssue as fetchBjnews } from '../adapters/bjnews.js';
import { fetchIssue as fetchCnpharm } from '../adapters/cnpharm.js';
import { normalizePageName, parsePageNo, sanitizeContent, toText, extractImages } from '../scripts/lib/text.js';
import { validateIssue } from '../scripts/validate.js';

const registry = JSON.parse(fs.readFileSync('papers.json', 'utf8'));
const paperOf = (id) => registry.papers.find((p) => p.id === id);
const fixture = (rel) => fs.readFileSync(path.join('test/fixtures', rel), 'utf8');

function mockHttp(map) {
  return {
    async get(url) {
      const key = Object.keys(map).find((k) => url.includes(k));
      if (!key) return null; // 未提供快照的页面按 404 处理
      return { status: 200, text: map[key] };
    },
  };
}

describe('text 工具', () => {
  test('版面名归一化', () => {
    assert.equal(normalizePageName('01版封面'), '01版：封面');
    assert.equal(normalizePageName('第02版：要闻综合'), '02版：要闻综合');
    assert.equal(normalizePageName('A01版：头版'), 'A01版：头版');
    assert.equal(normalizePageName('01 头版'), '01版：头版');
    assert.equal(normalizePageName('A1:新闻'), 'A1版：新闻');
    assert.equal(parsePageNo('01版：头版'), '01');
    assert.equal(parsePageNo('A1版：新闻'), 'A1');
  });
  test('版面序号提取', () => {
    assert.equal(parsePageNo('01版：封面', 'https://x/page/1/2026-12/28/01/2026122801_pdf.pdf'), '01');
    assert.equal(parsePageNo('A01版：头版', 'https://x/resfile/2026-12-28/A01/hnsb20261228A01.pdf'), 'A01');
    assert.equal(parsePageNo('', 'https://x/resfile/2026-12-28/A07/hnsb20261228A07.pdf'), 'A07');
  });
  test('正文清洗：去脚本/事件属性、img 绝对化、去段落前导全角空格', () => {
    const dirty = '<P>　　正文第一段<script>alert(1)</script></P><img src="../../../resfile/a.jpg" onerror="alert(1)"><P>第二段</P>';
    const clean = sanitizeContent(dirty, 'https://newpaper.dahe.cn/hnsb/html/2026-12/28/content_1.htm');
    assert.ok(!clean.includes('<script'));
    assert.ok(!clean.includes('onerror'));
    assert.ok(clean.includes('src="https://newpaper.dahe.cn/hnsb/resfile/a.jpg"'));
    assert.match(clean, /<p>正文第一段<\/p>/);
    assert.equal(toText(clean), '正文第一段第二段');
    assert.deepEqual(extractImages(clean), ['https://newpaper.dahe.cn/hnsb/resfile/a.jpg']);
  });
});

describe('FounderAdapter · 郑州日报（zzrb）', () => {
  const paper = paperOf('zzrb');
  const http = mockHttp({
    'node_1.htm': fixture('zzrb/index.html'),
    'node_3.htm': fixture('zzrb/node_3.html'),
    'content_': fixture('zzrb/content_1575401.html'),
  });

  test('解析出首页面、PDF、兜底预览图与文章', async () => {
    const issue = await fetchIssue(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.date, '2026-12-28');
    assert.equal(issue.issueUrl, 'https://zzrb.zynews.cn/html/2026-12/28/node_3.htm');
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, '01');
    assert.equal(p.name, '01版：封面');
    assert.match(p.pdfUrl, /\/page\/1\/2026-12\/28\/01\/2026122801_pdf\.pdf$/);
    assert.equal(p.imageSource, null); // 走 PDF 渲染
    assert.match(p.imageFallback, /2026122801_brief\.jpg$/);
    assert.ok(p.articleIds.length >= 7);

    const a = issue.articles.find((x) => x.id === '1575401');
    assert.ok(a);
    assert.ok(a.title.includes('全国规模以上工业企业利润增长14.8'));
    assert.equal(a.pageNo, '01');
    assert.ok(a.contentText.length > 100);
    assert.ok(a.contentHtml.includes('<p>'));
    assert.equal(a.publishedAt, '2026-12-28');
    assert.equal(a.url, 'https://zzrb.zynews.cn/html/2026-12/28/content_1575401.htm');
  });

  test('日期不一致时返回 null（防旧期冒充新期）', async () => {
    const issue = await fetchIssue(paper, '2026-12-27', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('FounderAdapter · 河南商报（hnsb）', () => {
  const paper = paperOf('hnsb');
  const http = mockHttp({
    'node_1.htm': fixture('hnsb/node_1846.html'),
    'node_1846.htm': fixture('hnsb/node_1846.html'),
    'content_': fixture('hnsb/content_1846_1826158.html'),
  });

  test('解析出 A01 头版、官方大图、PDF 与文章', async () => {
    const issue = await fetchIssue(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.date, '2026-12-28');
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, 'A01');
    assert.equal(p.name, 'A01版：头版');
    assert.equal(p.pdfUrl, 'https://newpaper.dahe.cn/hnsb/resfile/2026-12-28/A01/hnsb20261228A01.pdf');
    assert.equal(p.imageSource, 'https://newpaper.dahe.cn/hnsb/resfile/2026-12-28/A01/hnsb20261228A01.jpg');
    assert.match(p.imageFallback, /hnsb20261228A01_s\.jpg$/);
    assert.deepEqual(p.articleIds, ['1846_1826157', '1846_1826158']);

    const a = issue.articles.find((x) => x.id === '1846_1826158');
    assert.equal(a.title, '河南高等级航道实现“零的突破”');
    assert.ok(a.headline.includes('淮河淮滨至三河尖航道'));
    assert.equal(a.publishedAt, '2026-12-28');
    assert.ok(a.contentText.length > 200);
    assert.ok(a.images.length >= 2);
    assert.match(a.images[0], /^https:\/\/newpaper\.dahe\.cn\/hnsb\/resfile\//);
  });

  test('休刊日/日期不一致返回 null', async () => {
    const issue = await fetchIssue(paper, '2026-12-27', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('FounderAdapter · 大河报（dhb）', () => {
  const paper = paperOf('dhb');
  const http = mockHttp({
    'node_1.htm': fixture('dhb/node_982.html'),
    'node_982.htm': fixture('dhb/node_982.html'),
    'content_': fixture('dhb/content_982_1826145.html'),
  });

  test('解析出 A01 头版、官方大图、PDF 与标题', async () => {
    const issue = await fetchIssue(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, 'A01');
    assert.equal(p.name, 'A01版：头版');
    assert.equal(p.pdfUrl, 'https://newpaper.dahe.cn/dhb/resfile/2026-12-28/A01/dhb20261228A01.pdf');
    assert.equal(p.imageSource, 'https://newpaper.dahe.cn/dhb/resfile/2026-12-28/A01/dhb20261228A01.jpg');
    const a = issue.articles.find((x) => x.id === '982_1826145');
    assert.ok(a);
    assert.equal(a.title, '全国规模以上工业企业利润前11个月增长14.8%');
    assert.equal(a.publishedAt, '2026-12-28');
  });
});

describe('amuc 适配器 · 人民日报（rmrb）', () => {
  const paper = paperOf('rmrb');
  const http = mockHttp({
    'node_01.html': fixture('rmrb/node_01.html'),
    'content_': fixture('rmrb/content_30200085.html'),
  });

  test('解析出版面、PDF、官方大图（去 .2）、正文与元数据', async () => {
    const issue = await fetchAmuc(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.date, '2026-12-28');
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, '01');
    assert.equal(p.name, '01版：要闻');
    assert.equal(p.pdfUrl, 'https://paper.people.com.cn/rmrb/pc/attachement/202612/28/65031812-2804-481d-b30c-732acc094cc8.pdf');
    assert.equal(p.imageSource, 'https://paper.people.com.cn/rmrb/pc/pic/202612/28/d302f1b2-438c-47f9-9046-3daaffcaaf11.jpg.2');
    assert.match(p.imageFallback, /\.jpg\.2$/);
    assert.ok(p.articleIds.length >= 5);

    const a = issue.articles.find((x) => x.id === '30200085');
    assert.ok(a);
    assert.ok(a.title.includes('促进民营经济健康发展'));
    assert.ok(a.contentText.includes('民营经济是推进中国式现代化的生力军'));
    assert.equal(a.publishedAt, '2026-12-28');
    assert.ok(a.author.length > 0);
    assert.equal(a.pageNo, '01');
  });

  test('日期不符返回 null', async () => {
    const issue = await fetchAmuc(paper, '2026-12-27', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('FounderAdapter · 南阳日报（nyrb，老版方正模板）', () => {
  const paper = paperOf('nyrb');
  const node5 = fixture('nyrb/node_5.html');
  const http = mockHttp({
    'node_1.htm': fixture('nyrb/node_1.html'),
    'node_5.htm': node5,
    'node_6.htm': node5,
    'node_7.htm': node5,
    'node_8.htm': node5,
    'content_': fixture('nyrb/content_1060202.html'),
  });

  test('索引页首页面定位、版面名过滤与引题解析', async () => {
    const issue = await fetchIssue(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.pages.length, 4);
    const p = issue.pages[0];
    assert.equal(p.pageNo, 'A1');
    assert.equal(p.name, 'A1版：时政要闻');
    assert.equal(p.pdfUrl, 'http://epaper.01ny.cn/http_rb/page/1/2026-12/28/A1/20261228A1_pdf.pdf');
    assert.equal(p.imageSource, 'http://epaper.01ny.cn/http_rb/page/1/2026-12/28/A1/20261228A1_brief.jpg'); // 官方 brief 大图（1344×1968）
    assert.match(p.imageFallback, /20261228A1_brief\.jpg$/);
    const a = issue.articles.find((x) => x.id === '1060202');
    assert.ok(a);
    assert.equal(a.title, '做好元旦春节期间正风肃纪工作');
    assert.equal(a.headline, '中纪委印发通知');
    assert.ok(a.contentText.length > 50);
  });
});

describe('stdaily 适配器 · 科技日报（kjrb，API 型）', () => {
  const paper = paperOf('kjrb');
  const http = {
    async postJson(url) {
      if (url.includes('/period/periodTime')) return { status: 200, json: JSON.parse(fixture('kjrb/periodTime.json')) };
      if (url.includes('/article/editionId')) return { status: 200, json: JSON.parse(fixture('kjrb/edition.json')) };
      if (url.includes('/article/articleId')) return { status: 200, json: JSON.parse(fixture('kjrb/article.json')) };
      return null;
    },
  };

  test('解析最新期号、8 个版面与文章正文', async () => {
    const issue = await fetchStdaily(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.pages.length, 8);
    const p = issue.pages[0];
    assert.equal(p.pageNo, '01');
    assert.equal(p.name, '01版：今日要闻');
    assert.match(p.imageSource, /^https:\/\/kjrbdy\.stdaily\.com\/epaper\/img\/edition_img\//);
    assert.equal(p.pdfUrl, null);
    const a = issue.articles[0];
    assert.equal(a.title, '蓄力创新，央企基础研究力度持续加码');
    assert.equal(a.headline, '落实中央企业科技创新“十五五”规划——');
    assert.equal(a.pageNo, '01');
    assert.ok(a.contentText.includes('中央企业负责人会议在京举行'));
    assert.equal(a.publishedAt, '2026-12-28');
    assert.ok(a.url.includes('isDetail=1'));
  });

  test('期号日期不符返回 null', async () => {
    const issue = await fetchStdaily(paper, '2026-12-27', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('xfrb 适配器 · 消费日报', () => {
  const paper = paperOf('xfrb');
  const http = mockHttp({
    'Qpaper.html': fixture('xfrb/Qpaper.html'),
    '78096.html': fixture('xfrb/78096.html'),
  });

  test('解析版面目录、官方 PDF、缩略图与文章正文', async () => {
    const issue = await fetchXfrb(paper, '2026-12-29', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, 'A1');
    assert.equal(p.name, 'A1版：新闻');
    assert.match(p.pdfUrl, /\/UploadFiles\/file\/20261229\/.+\.pdf$/);
    assert.equal(p.imageSource, null); // 走 PDF 渲染
    assert.match(p.imageFallback, /\/UploadFiles\/image\/20261229\/.+\.jpg$/);
    const a = issue.articles.find((x) => x.id === '78096');
    assert.ok(a);
    assert.equal(a.title, '11月塑料制品出口额同比增长17.6%');
    assert.equal(a.publishedAt, '2026-12-29');
    assert.ok(a.contentText.includes('塑料制品出口额104.4亿美元'));
    assert.ok(!a.contentHtml.includes('pinglun'));
  });

  test('日期不一致返回 null', async () => {
    const issue = await fetchXfrb(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('bjnews 适配器 · 新京报', () => {
  const paper = paperOf('bjnews');
  const http = mockHttp({
    'data.json': fixture('bjnews/data.json'),
    '20261229_A01_02_4965_2137569570066534401.html': fixture('bjnews/20261229_A01_02_4965_2137569570066534401.html'),
  });

  test('解析 data.json 版面、CDN 版面图与文章页正文（跳过转版占位）', async () => {
    const issue = await fetchBjnews(paper, '2026-12-29', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, 'A01');
    assert.equal(p.name, 'A01版：头版');
    assert.match(p.imageSource, /^https:\/\/epfile\.bjnews\.com\.cn\//);
    assert.equal(issue.articles.length, 1); // 其余 2 个转版占位（A03·北京 / A04·北京）被跳过
    const a = issue.articles[0];
    assert.equal(a.title, '北京至上海首次开行“一站直达”列车');
    assert.equal(a.publishedAt, '2026-12-29');
    assert.ok(a.contentText.includes('北京南站'));
    assert.ok(a.images.length >= 1);
  });

  test('日期不一致返回 null', async () => {
    const issue = await fetchBjnews(paper, '2026-12-28', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('cnpharm 适配器 · 中国医药报', () => {
  const paper = paperOf('cnpharm');
  const http = mockHttp({
    '/1.html': fixture('cnpharm/1.html'),
    '327341.html': fixture('cnpharm/327341.html'),
  });

  test('解析版面、官方 PDF、缩略图兜底与文章正文', async () => {
    const issue = await fetchCnpharm(paper, '2026-12-24', { http, log: { warn() {} } });
    assert.ok(issue);
    assert.equal(issue.pages.length, 1);
    const p = issue.pages[0];
    assert.equal(p.pageNo, '01');
    assert.equal(p.name, '01版：医药专刊');
    assert.equal(p.pdfUrl, 'http://bk.cnpharm.com/zgyyb/2026/12/24/01.pdf');
    assert.equal(p.imageSource, null); // 走 PDF 渲染
    assert.match(p.imageFallback, /\/zgyyb\/2026\/12\/24\/L01\.jpg$/);
    const a = issue.articles.find((x) => x.id === '327341');
    assert.ok(a);
    assert.equal(a.title, '【药事2026】全球医药市场十大趋势');
    assert.equal(a.publishedAt, '2026-12-24');
    assert.ok(a.contentText.includes('全球医药市场'));
  });

  test('日期不一致返回 null', async () => {
    const issue = await fetchCnpharm(paper, '2026-12-23', { http, log: { warn() {} } });
    assert.equal(issue, null);
  });
});

describe('数据校验 validateIssue', () => {
  const paper = paperOf('zzrb');
  const dir = path.join('test', 'tmp', 'validate');
  fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pages', '01.webp'), Buffer.alloc(6000));

  const base = () => ({
    schemaVersion: 1,
    paperId: 'zzrb',
    date: '2026-12-28',
    issueUrl: 'https://zzrb.zynews.cn/html/2026-12/28/node_3.htm',
    fetchedAt: new Date().toISOString(),
    contentHash: 'sha256:abc',
    pageCount: 1,
    articleCount: 1,
    pages: [{ pageNo: '01', name: '01版：封面', pdfUrl: 'https://x/a.pdf', image: 'pages/01.webp', articleIds: ['1'] }],
    articles: [{ id: '1', title: '测试标题', url: 'https://x/content_1.htm', pageNo: '01', contentText: '这是一段足够长的正文内容用于通过校验规则。', images: [], wordCount: 20 }],
  });

  test('合法数据通过', () => {
    assert.deepEqual(validateIssue(paper, base(), dir), []);
  });
  test('引用不存在的文章 / 标题过短 / 图片缺失 均被拦截', () => {
    const bad = base();
    bad.pages[0].articleIds.push('999');
    bad.articles[0].title = '短';
    bad.pages[0].image = 'pages/02.webp';
    const errs = validateIssue(paper, bad, dir);
    assert.ok(errs.some((e) => e.includes('不存在的文章')));
    assert.ok(errs.some((e) => e.includes('标题长度异常')));
    assert.ok(errs.some((e) => e.includes('版面图文件不存在')));
  });
});
