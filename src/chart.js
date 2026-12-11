import '@bryntum/core-community/fontawesome/css/fontawesome.css';
import '@bryntum/core-community/fontawesome/css/solid.css';
import '@bryntum/gantt-community/gantt.css';
import '@bryntum/gantt-community/svalbard.css';
import { Gantt } from '@bryntum/gantt-community';
import LocaleManager from '@bryntum/core-community/lib/Core/localization/LocaleManager.js';

import '@bryntum/gantt-community/lib/Gantt/localization/ZhCn.js';
import { chartDate, chartDay, dateStamp, dayKey, isoWeek } from './calendar.js';
import { DEPENDENCY_TYPES } from './snapshot.js';

const tickWidths = [38, 52, 74, 104, 146, 202];
const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const formatNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const select = selector => document.querySelector(selector);

function weekBoundary(source, padding) {
  const date = new Date(source);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + padding * 7);
  return date;
}

function showNote(task) {
  select('#note-title').textContent = task.title;
  select('#note-text').textContent = task.note;
  select('#note-dialog').showModal();
}

function columns(plan, lookup, getDates) {
  function dateColumn(id, text, hideForMilestone) {
    return {
      id, type: 'column', field: id === 'start' ? 'startDate' : 'endDate', text, width: 105,
      sortable: false, editor: false,
      renderer({ record }) {
        if (hideForMilestone && lookup.get(record.id).type === 'milestone') return '';
        const stamp = getDates().get(record.id)[id];
        return stamp === null ? '—' : dayKey(stamp);
      },
    };
  }

  return [
    { type: 'name', text: '任务标题', width: 254, editor: false, sortable: false },
    dateColumn('start', '开始日期', true),
    dateColumn('end', '完成日期', false),
    { id: 'effort', type: 'column', text: '投入天数', width: 82, align: 'right', sortable: false, editor: false,
      renderer({ record }) {
        const value = lookup.get(record.id).effort;
        return Number.isFinite(value) ? formatNumber.format(value / (plan.effortHoursPerDay * 3600)) : '—';
      } },
    { id: 'notes', type: 'column', text: '备注', width: 156, sortable: false, editor: false,
      renderer({ record }) {
        const task = lookup.get(record.id);
        if (!task.note) return '';
        return { tag: 'button', type: 'button', className: 'note-cell',
          text: task.note, dataset: { noteId: task.id },
          'aria-label': '查看「' + task.title + '」的备注' };
      } },
  ];
}

function preset(engine) {
  return {
    base: 'weekAndDay',
    tickWidth: tickWidths[1],
    displayDateFormat: 'YYYY-MM-DD',
    shiftUnit: 'week',
    shiftIncrement: 1,
    timeResolution: { unit: 'day', increment: 1 },
    headers: [
      { unit: 'week', align: 'start', renderer(start, end, cell) {
        cell.headerCellCls += ' schedule-week';
        return '第 ' + isoWeek(start) + ' 周';
      } },
      { unit: 'day', renderer(start, end, cell) {
        const key = chartDay(start);
        const day = start.getDay();
        const weekend = day === 0 || day === 6;
        if (weekend) cell.headerCellCls += ' calendar-weekend';
        if (day === 1) cell.headerCellCls += ' week-first';
        if (day === 6) cell.headerCellCls += ' weekend-first';
        const working = engine.calendar.intervals(dateStamp(key)).length > 0;
        let flag = '';
        if (weekend && working) {
          flag = '加班';
          cell.headerCellCls += ' calendar-exception-work';
        } else if (!weekend && !working) {
          flag = '停工';
          cell.headerCellCls += ' calendar-exception-rest';
        }
        return '<span class="calendar-date" data-date="' + key + '">' + key.slice(5) + ' ' + weekdays[day] +
          (flag ? '<span class="calendar-flag">' + flag + '</span>' : '') + '</span>';
      } },
    ],
  };
}

function label(task, span, width, path, renderData) {
  const milestone = task.type === 'milestone';
  const group = task.type === 'group';
  const narrow = width < Math.min(320, task.title.length * 13 + 16);
  renderData.cls[group ? 'schedule-group' : milestone ? 'schedule-milestone' : 'schedule-task'] = true;
  renderData.wrapperCls['path-task'] = path.has(task.id);
  renderData.wrapperCls['narrow-task'] = !milestone && narrow;
  renderData.wrapperCls['milestone-task'] = milestone;
  const start = dayKey(span.start);
  const end = dayKey(span.end);
  return {
    tag: 'span', className: 'task-caption',
    title: task.title + '  ' + (milestone ? end : start + ' — ' + end),
    children: [
      ...(milestone ? [] : [{ tag: 'span', className: 'bar-date bar-start', text: start }]),
      { tag: 'strong', className: 'task-name', text: task.title },
      { tag: 'span', className: 'bar-date bar-end', text: end },
    ],
  };
}

export async function mountChart(container, plan, engine, initialDates, initialTarget, onSelectTask) {
  LocaleManager.applyLocale('ZhCn');
  let dates = initialDates;
  let target = initialTarget;
  let highlighted = engine.critical(target, dates);
  let zoom = 1;
  function width() {
    return Math.min(702, Math.round(container.clientWidth * (container.clientWidth < 720 ? 0.42 : 0.51)));
  }
  function tasks(parent, expanded) {
    return engine.children.get(parent).map(id => {
      const task = engine.byId.get(id);
      const span = dates.get(id);
      const children = tasks(id, expanded);
      return {
        id, name: task.title, expanded: expanded.get(id) ?? true,
        manuallyScheduled: true,
        startDate: span.start === null ? null : chartDate(span.start),
        endDate: span.end === null ? null : chartDate(span.end),
        ...(children.length ? { children } : {}),
      };
    });
  }
  const dependencies = plan.dependencies.map(edge => ({
    id: edge.id, fromTask: edge.from, toTask: edge.to, type: DEPENDENCY_TYPES[edge.kind],
    readOnly: true,
  }));
  const shortDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeZone: 'Asia/Shanghai' });
  const gantt = new Gantt({
    appendTo: container,
    readOnly: true,
    rowHeight: 49,
    barMargin: 15,
    weekStartDay: 1,
    startDate: weekBoundary(chartDate(plan.start), -1),
    endDate: weekBoundary(chartDate(plan.end), 2),
    columns: columns(plan, engine.byId, () => dates),
    viewPreset: preset(engine),
    subGridConfigs: { locked: { width: width() }, normal: { flex: 1 } },
    allowColumnReorder: false,
    features: {
      cellEdit: false, cellMenu: false, headerMenu: false, contextMenu: false, timeAxisHeaderMenu: false,
      taskEdit: false, basicTaskEdit: false, taskMenu: false, taskDrag: false, taskResize: false, taskDragCreate: false,
      taskTooltip: false, percentBar: false, scheduleMenu: false,
      dependencies: { allowCreate: false, showTooltip: false, renderer({ domConfig, dependencyRecord }) {
        domConfig.class['path-edge'] = highlighted.edges.has(dependencyRecord.id);
      } },
    },
    project: { startDate: chartDate(plan.start), tasks: tasks(null, new Map()), dependencies },
    taskRenderer({ taskRecord, renderData }) {
      return label(engine.byId.get(taskRecord.id), dates.get(taskRecord.id), renderData.width,
        highlighted.tasks, renderData);
    },
    listeners: {
      taskClick({ taskRecord }) { onSelectTask(taskRecord.id); },
      cellClick({ record }) { if (record) onSelectTask(record.id); },
    },
  });
  await gantt.project.commitAsync();
  checkChartData(initialDates);
  gantt.timeAxisSubGrid.scrollable.x = gantt.timeAxisViewModel
    .getPositionFromDate(weekBoundary(chartDate(plan.start), 0));

  function checkChartData(source) {
    for (const [id, span] of source) {
      const record = gantt.taskStore.getById(id);
      const start = record?.startDate ? Number(record.startDate) : null;
      const end = record?.endDate ? Number(record.endDate) : null;
      if (!record || start !== (span.start === null ? null : Number(chartDate(span.start))) ||
        end !== (span.end === null ? null : Number(chartDate(span.end)))) {
        throw new Error('甘特图日期校验失败：' + engine.byId.get(id).title);
      }
    }
    if (gantt.dependencyStore.count !== dependencies.length) throw new Error('甘特图依赖条数校验失败。');
    for (const expected of dependencies) {
      const actual = gantt.dependencyStore.getById(expected.id);
      if (actual?.fromEvent?.id !== expected.fromTask || actual?.toEvent?.id !== expected.toTask ||
        actual?.type !== expected.type) throw new Error('甘特图依赖关系校验失败。');
    }
  }

  function repaintBands() {
    const canvas = gantt.foregroundCanvas;
    if (!canvas) return;
    const size = gantt.timeAxisViewModel.tickSize;
    canvas.classList.add('week-bands');
    canvas.style.setProperty('--weekend-offset', size * 5 + 'px');
    canvas.style.setProperty('--week-span', size * 7 + 'px');
  }

  gantt.timeAxisViewModel.on('update', repaintBands);
  repaintBands();
  new ResizeObserver(() => { gantt.subGrids.locked.width = width(); }).observe(container);

  container.addEventListener('click', event => {
    const button = event.target.closest('[data-note-id]');
    if (button) showNote(engine.byId.get(Number(button.dataset.noteId)));
  });

  async function render(updated, newTarget) {
    const prior = dates;
    dates = updated;
    target = newTarget;
    highlighted = engine.critical(target, dates);
    if (prior !== dates) {
      const horizontal = gantt.timeAxisSubGrid.scrollable.x;
      const vertical = gantt.scrollable.y;
      const expanded = new Map(plan.tasks.filter(task => task.type === 'group').map(task => [
        task.id, gantt.taskStore.getById(task.id)?.isExpanded(gantt.taskStore),
      ]));
      const from = Math.min(...[...dates.values()].map(span => span.start ?? Infinity));
      const to = Math.max(...[...dates.values()].map(span => span.end ?? -Infinity));
      if (chartDate(from) < gantt.startDate || chartDate(to) > gantt.endDate) {
        await gantt.setTimeSpan(weekBoundary(chartDate(Math.min(from, plan.start)), -1),
          weekBoundary(chartDate(Math.max(to, plan.end)), 2));
      }
      await gantt.project.loadInlineData({ tasksData: tasks(null, expanded), dependenciesData: dependencies });
      checkChartData(dates);
      gantt.timeAxisSubGrid.scrollable.x = horizontal;
      gantt.scrollable.y = vertical;
    }
    gantt.refreshRows();
    gantt.features.dependencies?.draw();
  }

  function zoomBy(delta) {
    const next = Math.max(0, Math.min(tickWidths.length - 1, zoom + delta));
    if (next === zoom) return;
    const current = gantt.timeAxisSubGrid.scrollable.x;
    const ratio = tickWidths[next] / tickWidths[zoom];
    gantt.timeAxisViewModel.setTickSize(tickWidths[next]);
    gantt.timeAxisSubGrid.scrollable.x = current * ratio;
    zoom = next;
    repaintBands();
  }
  function reveal(id) {
    const span = dates.get(id);
    if (span?.start != null) {
      const record = gantt.taskStore.getById(id);
      if (record) gantt.scrollTaskIntoView(record, { animate: false });
    }
  }
  return {
    render, zoomBy, reveal,
    today() {
      const now = chartDate(Date.now());
      if (now < gantt.startDate || now > gantt.endDate) {
        const button = select('#today');
        button.title = '今天（' + shortDate.format(Date.now()) + '）在当前时间轴之外';
        return;
      }
      gantt.scrollToDate(now, { block: 'center', animate: false });
    },
  };
}
