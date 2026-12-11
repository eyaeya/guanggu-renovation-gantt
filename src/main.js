import './style.css';
import { applyAdjustment, displayDate } from './adjustment.js';
import { unseal } from './crypto.js';
import { compileSchedule } from './schedule.js';
import { validateSnapshot } from './snapshot.js';

const get = id => document.getElementById(id);
const input = get('password');
const unlockButton = get('unlock-button');
const gateError = get('gate-error');
const gateRefresh = get('gate-refresh');

class LoadFailure extends Error {}

async function loadEnvelope() {
  try {
    const response = await fetch(new URL('plan.encrypted.json', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error('Plan response status ' + response.status);
    return await response.json();
  } catch (cause) {
    throw new LoadFailure('施工计划暂时加载失败。', { cause });
  }
}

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
  get('plan-meta').textContent = '发布于 ' + displayDate(Date.parse(envelope.publishedAt)) +
    '　版本 ' + envelope.version.slice(0, 8) + '　北京时间';
  const status = get('simulation-status');
  const reset = get('reset');
  let busy = false;

  function report(message, error = false) {
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  let mountChart;
  try {
    ({ mountChart } = await import('./chart.js'));
  } catch (cause) {
    throw new LoadFailure('密码已验证，甘特图组件暂时加载失败。', { cause });
  }

  viewer.hidden = false;
  gate.hidden = true;
  let chart;
  try {
    chart = await mountChart(get('gantt'), plan, engine, dates, target, editTask);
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
  const zoomOut = get('zoom-out');
  const zoomIn = get('zoom-in');
  const scale = get('zoom-scale');
  function syncZoom() {
    const { name, canShrink, canEnlarge } = chart.zoomState();
    scale.value = name;
    zoomOut.disabled = !canShrink;
    zoomIn.disabled = !canEnlarge;
  }
  async function zoom(delta) {
    if (busy) return;
    busy = true;
    try {
      await chart.zoomBy(delta);
      syncZoom();
    } catch (error) {
      report(error.message, true);
    } finally {
      busy = false;
    }
  }
  zoomOut.addEventListener('click', () => zoom(-1));
  zoomIn.addEventListener('click', () => zoom(1));
  get('today').addEventListener('click', () => chart.today());
  syncZoom();
  reset.disabled = edits.size === 0;
  if (engine.issue) report(engine.issue, true);
  else if (edits.size) report('已载入本标签页的试排。');

  function persist() {
    try {
      if (edits.size) storage()?.setItem(key, JSON.stringify([...edits]));
      else storage()?.removeItem(key);
    } catch { /* The open tab can still simulate without session storage. */ }
  }

  async function showEdits(candidate, updated) {
    busy = true;
    reset.disabled = criticalSelect.disabled = true;
    try {
      await chart.render(updated, target);
      dates = updated;
      edits = candidate;
      persist();
    } finally {
      busy = false;
      reset.disabled = edits.size === 0;
      criticalSelect.disabled = criticalTargets.length < 2;
    }
  }

  async function editTask(change) {
    if (busy) return;
    try {
      const { candidate, updated } = applyAdjustment(plan, engine, edits, dates, change);
      if (candidate === edits) return;
      const changes = plan.tasks.filter(task => {
        const before = dates.get(task.id);
        const after = updated.get(task.id);
        return before.start !== after.start || before.end !== after.end;
      }).length;
      await showEdits(candidate, updated);
      report(changes ? '已联动更新 ' + changes + ' 项排期。' : '排期日期保持原样。');
    } catch (error) {
      report(error.message, true);
    }
  }

  reset.addEventListener('click', async () => {
    if (busy) return;
    try {
      await showEdits(new Map(), engine.baseline);
      report('已恢复发布版本。');
    } catch (error) {
      report(error.message, true);
    }
  });
}

gateRefresh.addEventListener('click', () => {
  // A new page URL fetches the latest entry point after a Pages deployment.
  const url = new URL(location.href);
  url.searchParams.set('refresh', Date.now().toString());
  location.replace(url);
});

get('unlock').addEventListener('submit', async event => {
  event.preventDefault();
  if (unlockButton.disabled) return;
  unlockButton.disabled = true;
  unlockButton.textContent = '正在打开…';
  gateError.textContent = '';
  gateRefresh.hidden = true;
  try {
    const envelope = await loadEnvelope();
    let plan;
    try {
      plan = validateSnapshot(await unseal(envelope, input.value));
    } catch (error) {
      if (error.name !== 'OperationError') throw error;
      gateError.textContent = '密码不正确，请重试。';
      input.focus();
      input.select();
      return;
    }
    await showPlan(plan, envelope);
    input.value = '';
  } catch (error) {
    console.error(error);
    gateError.textContent = error instanceof LoadFailure
      ? error.message + '请先刷新页面。如果仍打不开，可以切换网络，或开启网络代理后再试。'
      : '暂时无法打开施工计划，请刷新页面后重试。';
    gateRefresh.hidden = false;
    gateRefresh.focus();
  } finally {
    unlockButton.disabled = false;
    unlockButton.textContent = '查看计划';
  }
});
