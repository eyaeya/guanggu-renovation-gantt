import test from 'node:test';
import assert from 'node:assert/strict';
import { chartDate, chartDay, dateStamp, dayKey, workCalendar } from '../src/calendar.js';
import { applyAdjustment, displayDate, effortTotals } from '../src/adjustment.js';
import { seal, unseal } from '../src/crypto.js';
import { compileSchedule } from '../src/schedule.js';
import { validateSnapshot } from '../src/snapshot.js';

const date = (key, hour) => dateStamp(key) + hour * 3600000;
const work = [[8 * 3600, 12 * 3600], [14 * 3600, 18 * 3600]];
const calendar = {
  weekly: [[], work, work, work, work, work, []],
  overrides: { '2027-01-17': work, '2027-01-19': [] },
};

function task(id, start, end, fields = {}) {
  const limits = {
    manualStart: null, manualEnd: null, startEarliest: null,
    startLatest: null, endEarliest: null, endLatest: null,
  };
  return {
    id, title: '任务 ' + id, start, end, parentId: null, type: 'task', done: 0,
    duration: { seconds: 28800, elapsed: false }, effort: 28800, limits,
    ...fields,
  };
}
const frozen = task(1, date('2027-01-14', 8), date('2027-01-14', 18), { done: 28800 });
const first = task(3, date('2027-01-15', 8), date('2027-01-15', 18), { parentId: 2 });
const second = task(4, date('2027-01-17', 8), date('2027-01-17', 18));
const result = task(5, second.end, second.end, { type: 'milestone', duration: { seconds: 0 }, effort: 0 });
const phase = task(2, first.start, first.end, { type: 'group' });
const plan = {
  schema: 1, start: frozen.start, end: result.end, calendar,
  effortHoursPerDay: 8, durationHoursPerDay: 8,
  tasks: [frozen, phase, first, second, result],
  dependencies: [
    { id: 1, from: 1, to: 2, kind: 'FS' },
    { id: 2, from: 2, to: 4, kind: 'FS' },
    { id: 3, from: 4, to: 5, kind: 'FS' },
  ],
  criticalTargets: [{ id: -1 }, { id: 5 }],
  criticalSlack: 0,
};

test('Shanghai dates use slash formatting across New Year', () => {
  const dateInChina = date('2027-01-01', 1);
  assert.equal(dayKey(dateInChina), '2027-01-01');
  assert.equal(chartDay(chartDate(dateInChina)), '2027-01-01');
  assert.equal(displayDate(dateInChina), '2027/01/01');
});

test('work calendar distinguishes a working Sunday, weekday closure and lunch break', () => {
  const effective = workCalendar(calendar);
  assert.equal(effective.shift(date('2027-01-15', 8), 57600), date('2027-01-17', 18));
  assert.equal(effective.shift(date('2027-01-20', 18), -57600), date('2027-01-18', 8));
  assert.equal(effective.between(date('2027-01-17', 12), date('2027-01-17', 14)), 0);
  assert.equal(effective.intervals(dateStamp('2027-01-19')).length, 0);
});

test('resizing and moving tasks reflow group dependencies and milestone dates', () => {
  const engine = compileSchedule(validateSnapshot(plan));
  assert.equal(engine.issue, '');
  assert.equal(engine.baseline.get(5).end, date('2027-01-17', 18));
  const longer = engine.apply(new Map([[3, { duration: 57600 }]]));
  assert.equal(longer.get(2).end, date('2027-01-17', 18));
  assert.equal(longer.get(4).start, date('2027-01-18', 8));
  assert.equal(longer.get(5).end, date('2027-01-18', 18));
  const shorter = engine.apply(new Map([[3, { duration: 14400 }]]));
  assert.equal(shorter.get(3).end, date('2027-01-15', 12));
  assert.equal(shorter.get(4).start, date('2027-01-15', 14));
  const shifted = engine.apply(new Map([[3, { day: '2027-01-17' }]]));
  assert.equal(shifted.get(5).end, date('2027-01-18', 18));
  assert.throws(() => engine.apply(new Map([[3, { day: '2027-01-16' }]])), /项目休息日/);
  assert.throws(() => engine.apply(new Map([[1, { duration: 57600 }]])), /已锁定/);
  assert.equal(engine.apply(new Map()), engine.baseline);
});

test('direct date and effort edits share the scheduling engine and keep the other edge during resize', () => {
  const engine = compileSchedule(plan);
  const longer = applyAdjustment(plan, engine, new Map(), engine.baseline, { id: 3, field: 'end', value: '2027/01/17' });
  assert.equal(longer.updated.get(3).start, first.start);
  assert.equal(longer.updated.get(3).end, date('2027-01-17', 18));
  assert.equal(longer.updated.get(5).end, date('2027-01-18', 18));
  assert.equal(effortTotals(plan, engine, longer.updated).get(3), 57600);
  assert.equal(effortTotals(plan, engine, longer.updated).get(2), 57600);

  const left = applyAdjustment(plan, engine, longer.candidate, longer.updated, { id: 3, field: 'start', value: '2027/01/17' });
  assert.equal(left.updated.get(3).start, date('2027-01-17', 8));
  assert.equal(left.updated.get(3).end, longer.updated.get(3).end);

  const moved = applyAdjustment(plan, engine, new Map(), engine.baseline, { id: 3, field: 'move', value: '2027/01/17' });
  assert.equal(moved.updated.get(3).end, date('2027-01-17', 18));
  assert.equal(effortTotals(plan, engine, moved.updated).get(3), 28800);

  const effort = applyAdjustment(plan, engine, new Map(), engine.baseline, { id: 3, field: 'effort', value: '2' });
  assert.deepEqual(effort.updated.get(3), longer.updated.get(3));
  assert.throws(() => applyAdjustment(plan, engine, new Map(), engine.baseline,
    { id: 3, field: 'end', value: '2027/01/16' }), /项目休息日/);
});

test('critical path follows group edges for both the project and the chosen milestone', () => {
  const engine = compileSchedule(plan);
  for (const target of [-1, 5]) {
    const critical = engine.critical(target, engine.baseline);
    assert.deepEqual(critical.edges, new Set([3, 2, 1]));
    assert.deepEqual(critical.tasks, new Set([5, 4, 2, 3, 1]));
  }
});

test('snapshot authentication rejects an incorrect password and changed metadata', async () => {
  const envelope = await seal({ content: '测试计划' }, 'test-pw', 'v1');
  assert.equal(JSON.stringify(envelope).includes('测试计划'), false);
  assert.deepEqual(await unseal(envelope, 'test-pw'), { content: '测试计划' });
  await assert.rejects(unseal(envelope, 'bad-pw'), { name: 'OperationError' });
  await assert.rejects(unseal({ ...envelope, version: 'v2' }, 'test-pw'), { name: 'OperationError' });
});
