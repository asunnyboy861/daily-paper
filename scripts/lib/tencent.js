// 腾讯云 API v3 调用（TC3-HMAC-SHA256 签名，零依赖）
// 用于：① 国内云函数 SCF 抓取代理 Invoke；② 初始化子用户/密钥（一次性引导脚本）
// 环境变量：TENCENT_SECRET_ID、TENCENT_SECRET_KEY、TENCENT_REGION、TENCENT_FUNCTION

import crypto from 'node:crypto';

const sha256hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest();

export async function callTencentApi({
  service, action, version, region = '', payload = {}, secretId, secretKey, timeoutMs = 60000,
}) {
  const host = `${service}.tencentcloudapi.com`;
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const body = JSON.stringify(payload);
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256hex(body)].join('\n');
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = ['TC3-HMAC-SHA256', timestamp, credentialScope, sha256hex(canonicalRequest)].join('\n');
  const secretDate = hmac(`TC3${secretKey}`, date);
  const secretService = hmac(secretDate, service);
  const secretSigning = hmac(secretService, 'tc3_request');
  const signature = crypto.createHmac('sha256', secretSigning).update(stringToSign).digest('hex');
  const authorization = `TC3-HMAC-SHA256 Credential=${secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const headers = {
    'Content-Type': contentType,
    Host: host,
    Authorization: authorization,
    'X-TC-Action': action,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Version': version,
    ...(region ? { 'X-TC-Region': region } : {}),
  };
  const res = await fetch(`https://${host}`, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`tencent api non-json (${res.status}): ${text.slice(0, 200)}`); }
  const resp = json.Response || {};
  if (resp.Error) {
    const err = new Error(`${action} error: ${resp.Error.Code} ${resp.Error.Message}`);
    err.code = resp.Error.Code;
    err.requestId = resp.RequestId;
    throw err;
  }
  return resp;
}

/** 调用 SCF 函数（同步返回），返回函数返回值对象 */
export async function invokeScf(payload, opts = {}) {
  const secretId = opts.secretId || process.env.TENCENT_SECRET_ID;
  const secretKey = opts.secretKey || process.env.TENCENT_SECRET_KEY;
  const region = opts.region || process.env.TENCENT_REGION || 'ap-guangzhou';
  const functionName = opts.functionName || process.env.TENCENT_FUNCTION || 'dp-cn-fetch';
  if (!secretId || !secretKey) throw new Error('缺少 TENCENT_SECRET_ID / TENCENT_SECRET_KEY');
  const resp = await callTencentApi({
    service: 'scf',
    action: 'Invoke',
    version: '2018-04-16',
    region,
    payload: {
      FunctionName: functionName,
      InvocationType: 'RequestResponse',
      Qualifier: '$LATEST',
      // 实测：SCF Invoke 的 ClientContext 需传「原始 JSON 字符串」（base64 会报 bad http request body）
      ClientContext: JSON.stringify(payload),
    },
    secretId,
    secretKey,
    timeoutMs: opts.timeoutMs || 90000,
  });
  const raw = resp.Result?.RetMsg || '';
  let out = null;
  try { out = JSON.parse(raw); } catch { throw new Error(`SCF 返回非 JSON: ${raw.slice(0, 200)}`); }
  return out;
}
