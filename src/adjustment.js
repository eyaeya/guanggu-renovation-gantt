import { dateStamp, dayKey, dayStart } from './calendar.js';
import { isLocked } from './snapshot.js';

export function displayDate(timestamp) {
  return dayKey(timestamp).replaceAll('-', '/');
}

export function canAdjust(engine, task, field) {
  if (engine.issue || !task || !engine.leafIds.has(task.id) || isLocked(task)) return false;
  if (field === 'move' || field === 'start') return task.type === 'task' && task.done === 0;
  return field === 'end' || task.type === 'task';
}

function durationBetween(task, calendar, start, end) {
  return task.duration.elapsed ? (end - start) / 1000 : calendar.between(start, end);
}

function effortRate(plan, task) {
  if (task.duration.seconds && task.effort > 0) return task.effort / task.duration.seconds;
  return plan.effortHoursPerDay * 3600 / (task.duration.elapsed ? 86400 : plan.durationHoursPerDay * 3600);
}

export function effortTotals(plan, engine, dates) {
  const values = new Map();
  for (const task of plan.tasks.toReversed()) {
    const children = engine.children.get(task.id);
    let effort = task.effort;
    if (children.length) {
      for (const id of children) effort += values.get(id) - engine.byId.get(id).effort;
    } else if (task.type === 'task') {
      const span = dates.get(task.id);
      if (span.start !== null && span.end !== null) {
        const seconds = durationBetween(task, engine.calendar, span.start, span.end);
        if (seconds !== task.duration.seconds) effort = seconds * effortRate(plan, task);
      }
    }
    values.set(task.id, effort);
  }
  return values;
}

function timeOnDay(calendar, task, field, day, original) {
  const slots = calendar.intervals(day);
  if (!slots.length) throw new Error('所选日期为项目休息日。');
  const desired = day + original - dayStart(original);
  if (task.type === 'milestone' || task.duration.elapsed) return desired;
  if (field === 'end') {
    for (const [start, end] of slots.toReversed()) {
      if (desired > start) return Math.min(desired, end);
    }
    return slots[0][1];
  }
  for (const [start, end] of slots) {
    if (desired < end) return Math.max(desired, start);
  }
  return slots[0][0];
}

export function applyAdjustment(plan, engine, edits, dates, { id, field, value }) {
  const task = engine.byId.get(id);
  if (!canAdjust(engine, task, field)) throw new Error(engine.issue || '此字段的排期已锁定。');
  const original = dates.get(id);
  const candidate = new Map(edits);
  const draft = { ...edits.get(id) };
  let expectedStart;
  let expectedEnd;

  if (field === 'effort') {
    const text = String(value).trim();
    const days = Number(text);
    if (!text || !Number.isFinite(days) || days <= 0) throw new Error('请输入大于零的投入天数。');
    const seconds = Math.round(days * plan.effortHoursPerDay * 3600 / effortRate(plan, task));
    if (!Number.isSafeInteger(seconds * 1000)) throw new Error('投入天数超出可计算范围。');
    if (seconds === task.duration.seconds) delete draft.duration;
    else draft.duration = seconds;
  } else {
    const endField = field === 'end';
    const day = dateStamp(String(value).trim().replaceAll('/', '-'));
    const current = endField ? original.end : original.start;
    if (day === dayStart(current)) return { candidate: edits, updated: dates };

    const when = timeOnDay(engine.calendar, task, field, day, current);
    delete draft.day;

    if (field === 'move' || task.type === 'milestone') {
      expectedStart = when;
    } else {
      expectedStart = endField ? original.start : when;
      expectedEnd = endField ? when : original.end;
      if (expectedEnd <= expectedStart) throw new Error('完成日期须晚于开始日期。');
      const seconds = durationBetween(task, engine.calendar, expectedStart, expectedEnd);
      if (seconds <= 0) throw new Error('所选日期之间没有施工时段。');
      if (seconds === task.duration.seconds) delete draft.duration;
      else draft.duration = seconds;
    }
    if (expectedStart === task.start) delete draft.start;
    else draft.start = expectedStart;
  }

  if (Object.keys(draft).length) candidate.set(id, draft);
  else candidate.delete(id);
  const updated = engine.apply(candidate);
  const span = updated.get(id);
  if ((expectedStart !== undefined && span.start !== expectedStart) ||
    (expectedEnd !== undefined && span.end !== expectedEnd)) {
    throw new Error('所选日期与任务依赖或工作时段冲突。');
  }
  return { candidate, updated };
}
