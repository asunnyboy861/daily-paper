// 一次性/可重复执行：更新腾讯云 SCF 代理函数代码，写入定时触发器（北京时间 06/08/10/12 点调 GitHub workflow_dispatch）
// 运行环境需提供 TENCENT_SECRET_ID / TENCENT_SECRET_KEY / TENCENT_REGION / TENCENT_FUNCTION 与 GH_DISPATCH_TOKEN
// 运行：node scripts/setup-scf.js

import fs from 'node:fs/promises';
import { callTencentApi } from './lib/tencent.js';

const secretId = process.env.TENCENT_SECRET_ID;
const secretKey = process.env.TENCENT_SECRET_KEY;
const region = process.env.TENCENT_REGION || 'ap-guangzhou';
const functionName = process.env.TENCENT_FUNCTION || 'dp-cn-fetch';
const ghToken = process.env.GH_DISPATCH_TOKEN;
const ghRepo = process.env.GH_REPO || 'asunnyboy861/daily-paper';
if (!secretId || !secretKey) throw new Error('缺少 TENCENT_SECRET_ID / TENCENT_SECRET_KEY');
if (!ghToken) throw new Error('缺少 GH_DISPATCH_TOKEN');

const api = (action, payload, timeoutMs = 60000) => callTencentApi({
  service: 'scf', action, version: '2018-04-16', region, payload, secretId, secretKey, timeoutMs,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 更新代码后函数会短暂进入 Updating 状态，需等待恢复 Active 再改配置/触发器
async function waitActive() {
  for (let i = 0; i < 24; i++) {
    const fn = await api('GetFunction', { FunctionName: functionName });
    if (!fn.Status || fn.Status === 'Active') return;
    await sleep(5000);
  }
}

async function apiWhenActive(action, payload, timeoutMs = 60000) {
  for (let i = 0; i < 12; i++) {
    try { return await api(action, payload, timeoutMs); }
    catch (e) {
      if (/Updating|稍后重试/.test(`${e.code} ${e.message}`)) { await sleep(5000); continue; }
      throw e;
    }
  }
}

// 1) 更新函数代码
const zip = await fs.readFile('tencent/scf/dp-cn-fetch.zip');
await api('UpdateFunctionCode', { FunctionName: functionName, Code: { ZipFile: zip.toString('base64') } });
console.log('[scf] UpdateFunctionCode ok', zip.length, 'bytes');
await waitActive();

// 2) 环境变量（保留已有变量，仅合并）
const cur = await api('GetFunction', { FunctionName: functionName });
const existing = cur.Environment?.Variables || [];
const vars = new Map(existing.map((v) => [v.Key, v.Value]));
vars.set('GH_TOKEN', ghToken);
vars.set('GH_REPO', ghRepo);
vars.set('GH_WORKFLOW', 'sync.yml');
await apiWhenActive('UpdateFunctionConfiguration', {
  FunctionName: functionName,
  Environment: { Variables: [...vars.entries()].map(([Key, Value]) => ({ Key, Value })) },
});
console.log('[scf] Environment updated keys:', [...vars.keys()].join(','));
await waitActive();

// 3) 定时触发器：SCF timer cron 为 7 段（秒 分 时 日 月 星期 年），时区 UTC+8
const crons = [
  ['dp-timer-06', '0 7 6 * * * *'],
  ['dp-timer-07', '0 7 7 * * * *'],
  ['dp-timer-08', '0 7 8 * * * *'],
  ['dp-timer-09', '0 7 9 * * * *'],
  ['dp-timer-10', '0 7 10 * * * *'],
  ['dp-timer-12', '0 7 12 * * * *'],
];
const list = await apiWhenActive('ListTriggers', { FunctionName: functionName, Limit: 20 });
const have = new Set((list.Triggers || []).map((t) => t.TriggerName));
for (const [TriggerName, TriggerDesc] of crons) {
  if (have.has(TriggerName)) { console.log('[scf] trigger exists:', TriggerName, TriggerDesc); continue; }
  try {
    await apiWhenActive('CreateTrigger', { FunctionName: functionName, TriggerName, Type: 'timer', TriggerDesc, Enable: '1' });
    console.log('[scf] trigger created:', TriggerName, TriggerDesc);
  } catch (e) {
    console.log('[scf] trigger create failed:', TriggerName, e.code || '', e.message);
  }
}
const list2 = await api('ListTriggers', { FunctionName: functionName, Limit: 20 });
console.log('[scf] triggers now:', (list2.Triggers || []).map((t) => `${t.TriggerName}:${t.TriggerDesc}`).join(' | '));

// 4) 立即调用一次 dispatch 验证（会触发一次真实同步）
if (process.env.TEST_DISPATCH !== '0') {
  const resp = await apiWhenActive('Invoke', {
    FunctionName: functionName,
    InvocationType: 'RequestResponse',
    Qualifier: '$LATEST',
    ClientContext: JSON.stringify({ action: 'dispatch', reason: 'setup-test' }),
  }, 90000);
  console.log('[scf] test dispatch =>', resp.Result?.RetMsg || JSON.stringify(resp).slice(0, 300));
}
