// 中国法定节假日（含调休）：
//   - 优先联网读取开源数据 holiday-cn（按国务院办公厅每年公布的放假安排维护，年份文件每年自动更新，无需改代码）；
//   - 同时内置固定公历节假日（元旦 / 劳动节 / 国庆节）兜底，即使断网或当年数据尚未发布也能识别；
//   - 只用于「官网无当日刊」时的状态判定（显示今日休刊），不会因节假日跳过抓取——人民日报等节假日仍照常出刊。

const FIXED_MMDD = {
  '01-01': '元旦',
  '05-01': '劳动节',
  '10-01': '国庆节',
  '10-02': '国庆节',
  '10-03': '国庆节',
};

function fixedHolidays(year) {
  const map = {};
  for (const [mmdd, name] of Object.entries(FIXED_MMDD)) map[`${year}-${mmdd}`] = name;
  return map;
}

/** 解析 holiday-cn 年度 JSON（{ days: [{ name, date, isOffDay }] }），只取放假（isOffDay=true）的日期 */
export function parseHolidayDays(data, year, map = {}) {
  if (!data || !Array.isArray(data.days)) return map;
  for (const d of data.days) {
    if (d && d.isOffDay === true && typeof d.date === 'string' && d.date.startsWith(`${year}-`)) {
      map[d.date] = String(d.name || '法定节假日').trim() || '法定节假日';
    }
  }
  return map;
}

export function holidaySources(year) {
  return [
    `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
    `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
    `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
  ];
}

/**
 * 加载目标日期所在年份的法定节假日表。
 * @returns {Promise<{ map: Record<string,string>, source: string, remote: boolean }>}
 */
export async function loadHolidays(date, { timeoutMs = 6000, fetchImpl = fetch } = {}) {
  const year = String(date).slice(0, 4);
  const map = fixedHolidays(year);
  for (const url of holidaySources(year)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        signal: ctrl.signal,
        headers: { 'user-agent': 'DailyPaperBot/1.0 (+https://github.com/asunnyboy861/daily-paper)' },
      });
      if (!res || !res.ok) continue;
      const data = await res.json();
      const before = Object.keys(map).length;
      parseHolidayDays(data, year, map);
      if (Object.keys(map).length > before) return { map, source: url, remote: true };
    } catch { /* 尝试下一个源 */ } finally {
      clearTimeout(timer);
    }
  }
  return { map, source: 'fixed-fallback', remote: false };
}
