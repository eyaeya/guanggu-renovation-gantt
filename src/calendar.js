export const DAY = 86_400_000;
const SHANGHAI_OFFSET = 8 * 3_600_000;

export function dayStart(timestamp) {
  return Math.floor((timestamp + SHANGHAI_OFFSET) / DAY) * DAY - SHANGHAI_OFFSET;
}

export function dayKey(timestamp) {
  return new Date(timestamp + SHANGHAI_OFFSET).toISOString().slice(0, 10);
}

export function dateStamp(key) {
  const stamp = Date.parse(key + 'T00:00:00+08:00');
  if (!Number.isFinite(stamp) || dayKey(stamp) !== key) throw new Error('请输入有效的日期。');
  return stamp;
}

// Bryntum draws using the browser's local clock. Rebuild Shanghai wall time so the
// day grid and bar alignment agree even when the browser is in a different zone.
export function chartDate(timestamp) {
  const date = new Date(timestamp + SHANGHAI_OFFSET);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds());
}

export function chartDay(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((value, index) => String(value).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

export function isoWeek(date) {
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = thursday.getUTCDay() || 7;
  thursday.setUTCDate(thursday.getUTCDate() + 4 - weekday);
  const januaryFirst = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.ceil(((thursday - januaryFirst) / DAY + 1) / 7);
}

export function workCalendar({ weekly, overrides }) {
  function intervals(midnight) {
    const weekday = new Date(midnight + SHANGHAI_OFFSET).getUTCDay();
    const hours = overrides[dayKey(midnight)] ?? weekly[weekday];
    return hours.map(([from, to]) => [midnight + from * 1000, midnight + to * 1000]);
  }

  function seek(timestamp, direction) {
    let midnight = dayStart(timestamp);
    for (let day = 0; day < 3660; day += 1, midnight += direction * DAY) {
      const available = intervals(midnight);
      if (direction === 1) {
        for (const [start, end] of available) {
          if (timestamp < end) return [Math.max(timestamp, start), end];
        }
      } else {
        for (const [start, end] of available.reverse()) {
          if (timestamp > start) return [Math.min(timestamp, end), start];
        }
      }
    }
    throw new Error('项目日历中找不到可用的施工时段。');
  }

  function shift(timestamp, seconds) {
    if (seconds === 0) return timestamp;
    const direction = Math.sign(seconds);
    let remaining = Math.abs(Math.round(seconds * 1000));
    let cursor = timestamp;
    while (remaining > 0) {
      const [from, to] = seek(cursor, direction);
      const length = Math.abs(to - from);
      if (length >= remaining) return from + remaining * direction;
      remaining -= length;
      cursor = to;
    }
    return cursor;
  }

  function between(first, last) {
    if (first > last) return -between(last, first);
    let total = 0;
    for (let midnight = dayStart(first); midnight < last; midnight += DAY) {
      for (const [start, end] of intervals(midnight)) {
        total += Math.max(0, Math.min(end, last) - Math.max(start, first));
      }
    }
    return total / 1000;
  }

  return { intervals, shift, between, next: value => seek(value, 1)[0] };
}
