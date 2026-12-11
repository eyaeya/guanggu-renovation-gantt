import './style.css';
import { dayKey } from './calendar.js';
import { unseal } from './crypto.js';
import { compileSchedule } from './schedule.js';
import { isLocked, validateSnapshot } from './snapshot.js';

const get = id => document.getElementById(id);
const input = get('password');
const unlockButton = get('unlock-button');
const gateError = get('gate-error');
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function makeOption(value, text) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = text;
  return option;
}

async function showPlan(plan, envelope) {
  const engine = compileSchedule(plan);
  const criticalSelect = get('critical-target');
  const criticalTargets = [...plan.criticalTargets].sort((a, b) => Number(b.id === -1) - Number(a.id === -1));
  criticalSelect.replaceChildren(...criticalTargets.map(({ id }) =>
    makeOption(id, id === -1 ? '整项目' : engine.byId.get(id).title)));
  criticalSelect.disabled = criticalTargets.length < 2;
  let target = criticalTargets[0]?.id ?? -1;
  const key = 'gg-renovation:' + envelope.version;
  let edits = new Map();
  let dates = engine.baseline;
  try {
    const saved = storage()?.getItem(key);
    if (saved) {
      edits = new Map(JSON.parse(saved));
      dates = engine.apply(edits);
    }
  } catch {
    edits = new Map();
    dates = engine.baseline;
    try { storage()?.removeItem(key); } catch { /* storage is optional */ }
  }

  const gate = get('gate');
  const viewer = get('viewer');
  get('plan-meta').textContent = '发布于 ' + dateFormat.format(new Date(envelope.publishedAt)) +
    '　版本 ' + envelope.version.slice(0, 8) + '　北京时间';
  const taskSelect = get('simulation-task');
  const eligible = plan.tasks.filter(task => engine.leafIds.has(task.id) && !isLocked(task));
  taskSelect.replaceChildren(...eligible.map(task => makeOption(task.id, task.title)));
  const dayInput = get('simulation-day');
  const durationInput = get('simulation-duration');
  const durationField = get('simulation-duration-field');
  const status = get('simulation-status');
  const simulate = get('simulation-toggle');
  const panel = get('simulation');
  const reset = get('reset');
  let busy = false;

  function report(message, error = false) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  function redrawInputs() {
    const task = engine.byId.get(Number(taskSelect.value));
    if (!task) return;
    const span = dates.get(task.id);
    const milestone = task.type === 'milestone';
    get('simulation-day-label').textContent = milestone ? '完成日期' : '开始日期';
    dayInput.value = dayKey(milestone ? span.end : span.start);
    dayInput.disabled = task.done > 0;
    durationField.hidden = milestone;
    const duration = edits.get(task.id)?.duration ?? task.duration.seconds;
    durationInput.value = String(Number((duration / secondsPerDay(task)).toFixed(6)));
    reset.disabled = edits.size === 0 || busy;
  }

  function secondsPerDay(task) {
    return task.duration.elapsed ? 86400 : plan.durationHoursPerDay * 3600;
  }

  function selectFromChart(id) {
    if (!panel.hidden && eligible.some(task => task.id === id)) {
      taskSelect.value = String(id);
      redrawInputs();
    }
  }

  viewer.hidden = false;
  gate.hidden = true;
  let chart;
  try {
    const { mountChart } = await import('./chart.js');
    chart = await mountChart(get('gantt'), plan, engine, dates, target, selectFromChart);
  } catch (error) {
    viewer.hidden = true;
    gate.hidden = false;
    throw error;
  }

  criticalSelect.addEventListener('change', async () => {
    target = Number(criticalSelect.value);
    await chart.render(dates, target);
    if (target !== -1) chart.reveal(target);
  });
  get('zoom-out').addEventListener('click', () => chart.zoomBy(-1));
  get('zoom-in').addEventListener('click', () => chart.zoomBy(1));
  get('today').addEventListener('click', () => chart.today());
  taskSelect.addEventListener('change', () => {
    redrawInputs();
    chart.reveal(Number(taskSelect.value));
    report(edits.size ? '当前有 ' + edits.size + ' 项试排调整。' : '输入日期或工期，试算后续排期。');
  });
  simulate.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    simulate.textContent = panel.hidden ? '试排' : '收起试排';
    simulate.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
      redrawInputs();
      report(engine.issue || (edits.size ? '当前有 ' + edits.size + ' 项试排调整。' : '输入日期或工期，试算后续排期。'), Boolean(engine.issue));
      taskSelect.focus();
    }
  });
  get('apply-edit').disabled = Boolean(engine.issue) || eligible.length === 0;
  if (engine.issue) {
    taskSelect.disabled = dayInput.disabled = durationInput.disabled = true;
  }

  function persist() {
    try {
      if (edits.size) storage()?.setItem(key, JSON.stringify([...edits]));
      else storage()?.removeItem(key);
    } catch { /* The open tab can still simulate without session storage. */ }
  }

  async function showEdits(candidate, updated) {
    busy = true;
    get('apply-edit').disabled = reset.disabled = criticalSelect.disabled = true;
    try {
      await chart.render(updated, target);
      dates = updated;
      edits = candidate;
      persist();
      redrawInputs();
    } finally {
      busy = false;
      get('apply-edit').disabled = Boolean(engine.issue) || eligible.length === 0;
      reset.disabled = edits.size === 0;
      criticalSelect.disabled = criticalTargets.length < 2;
    }
  }

  get('simulation-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const id = Number(taskSelect.value);
    const task = engine.byId.get(id);
    const existing = dates.get(id);
    const baseline = engine.baseline.get(id);
    const candidate = new Map(edits);
    const draft = { ...candidate.get(id) };
    const visibleDate = dayKey(task.type === 'milestone' ? existing.end : existing.start);
    const originalDate = dayKey(task.type === 'milestone' ? baseline.end : baseline.start);
    if (!dayInput.disabled && dayInput.value !== visibleDate) {
      if (!dayInput.value) return report('请选择日期。', true);
      if (dayInput.value === originalDate) delete draft.day;
      else draft.day = dayInput.value;
    }
    if (task.type !== 'milestone') {
      const field = durationInput.valueAsNumber;
      if (!Number.isFinite(field) || field <= 0) return report('请输入大于零的工期。', true);
      const seconds = Math.round(field * secondsPerDay(task));
      if (seconds === task.duration.seconds) delete draft.duration;
      else draft.duration = seconds;
    }
    if (Object.keys(draft).length) candidate.set(id, draft);
    else candidate.delete(id);
    try {
      const updated = engine.apply(candidate);
      const changes = plan.tasks.filter(task => {
        const before = dates.get(task.id);
        const after = updated.get(task.id);
        return before.start !== after.start || before.end !== after.end;
      }).length;
      await showEdits(candidate, updated);
      if (changes) chart.reveal(id);
      report(changes ? '已更新 ' + changes + ' 项排期。' : '排期日期保持原样。');
    } catch (error) {
      report(error.message, true);
      redrawInputs();
    }
  });

  reset.addEventListener('click', async () => {
    if (busy) return;
    await showEdits(new Map(), engine.baseline);
    report('已恢复发布版本。');
  });
}

get('unlock').addEventListener('submit', async event => {
  event.preventDefault();
  if (unlockButton.disabled) return;
  unlockButton.disabled = true;
  gateError.textContent = '';
  try {
    const response = await fetch(new URL('plan.encrypted.json', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error('暂时无法加载计划，请稍后重试。');
    const envelope = await response.json();
    let plan;
    try {
      plan = validateSnapshot(await unseal(envelope, input.value));
    } catch (error) {
      if (error.name === 'OperationError') throw new Error('密码不正确，请重试。');
      throw error;
    }
    await showPlan(plan, envelope);
    input.value = '';
  } catch (error) {
    gateError.textContent = error.message || '暂时无法打开计划，请稍后重试。';
    input.focus();
    input.select();
  } finally {
    unlockButton.disabled = false;
  }
});
