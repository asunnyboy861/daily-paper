import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHolidayDays, loadHolidays } from '../scripts/lib/holidays.js';

test('parseHolidayDays 只取放假日期，忽略调休上班日与其他年份', () => {
  const data = {
    days: [
      { name: '元旦', date: '2027-01-01', isOffDay: true },
      { name: '元旦', date: '2027-01-04', isOffDay: false },
      { name: '春节', date: '2027-02-06', isOffDay: true },
      { name: '其他年', date: '2026-01-01', isOffDay: true },
    ],
  };
  assert.deepEqual(parseHolidayDays(data, '2027', {}), {
    '2027-01-01': '元旦',
    '2027-02-06': '春节',
  });
});

test('loadHolidays 优先使用联网年表数据', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      days: [
        { name: '元旦', date: '2027-01-01', isOffDay: true },
        { name: '清明节', date: '2027-04-05', isOffDay: true },
      ],
    }),
  });
  const r = await loadHolidays('2027-04-05', { fetchImpl });
  assert.equal(r.remote, true);
  assert.equal(r.map['2027-04-05'], '清明节');
  assert.equal(r.map['2027-01-01'], '元旦');
});

test('loadHolidays 联网失败时回退到固定公历节假日', async () => {
  const fetchImpl = async () => { throw new Error('offline'); };
  const r = await loadHolidays('2027-01-01', { fetchImpl, timeoutMs: 30 });
  assert.equal(r.remote, false);
  assert.equal(r.source, 'fixed-fallback');
  assert.equal(r.map['2027-01-01'], '元旦');
  assert.equal(r.map['2027-05-01'], '劳动节');
  assert.equal(r.map['2027-10-01'], '国庆节');
});
