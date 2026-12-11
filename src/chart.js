import '@bryntum/core-community/fontawesome/css/fontawesome.css';
import '@bryntum/core-community/fontawesome/css/solid.css';
import '@bryntum/gantt-community/gantt.css';
import '@bryntum/gantt-community/svalbard.css';
import { Gantt } from '@bryntum/gantt-community';
import LocaleManager from '@bryntum/core-community/lib/Core/localization/LocaleManager.js';

import '@bryntum/gantt-community/lib/Gantt/localization/ZhCn.js';
import { chartDate, chartDay, dateStamp } from './calendar.js';
import { canAdjust, displayDate, effortTotals } from './adjustment.js';
import { attachBarResize, attachInlineEditing } from './chart-interactions.js';
import { DEPENDENCY_TYPES } from './snapshot.js';

const zoomLevels = [
  { unit: 'month', width: 98, name: '月' },
  { unit: 'week', width: 120, name: '周' },
  ...[37, 52, 74, 104, 146, 202].map(width => ({ unit: 'day', width, name: '日' })),
];
const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const formatNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const select = selector => document.querySelector(selector);

function weekBoundary(source, padding) {
  const date = new Date(source);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + padding * 7);
  return date;
}

function attachNotes(container, regionElement, lookup) {
  const popover = select('#note-popover');
  let anchor;
  let pinned = false;
  let closeTimer;

  function close() {
    clearTimeout(closeTimer);
    anchor?.removeAttribute('aria-describedby');
    anchor = null;
    pinned = false;
    popover.hidden = true;
  }

  function position() {
    if (!anchor?.isConnected || anchor.dataset.noteId !== popover.dataset.noteId) return close();
    const box = anchor.getBoundingClientRect();
    const region = regionElement.getBoundingClientRect();
    if (box.bottom <= region.top || box.top >= region.bottom || box.left >= region.right || box.right <= region.left) {
      return close();
    }
    const preferred = Math.min(box.right, region.right) + 8;
    const left = preferred + popover.offsetWidth <= innerWidth - 8 ? preferred :
      Math.max(8, Math.min(box.left, innerWidth - popover.offsetWidth - 8));
    popover.style.left = left + 'px';
    popover.style.top = Math.max(8, Math.min(box.top, innerHeight - popover.offsetHeight - 8)) + 'px';
  }

  function open(button, stick = false) {
    clearTimeout(closeTimer);
    if (pinned && !stick) return;
    if (pinned && stick && anchor === button) return close();
    anchor?.removeAttribute('aria-describedby');
    anchor = button;
    pinned = stick;
    const task = lookup.get(Number(button.dataset.noteId));
    select('#note-title').textContent = task.title;
    select('#note-text').textContent = task.note;
    popover.dataset.noteId = button.dataset.noteId;
    popover.hidden = false;
    popover.scrollTop = 0;
    anchor.setAttribute('aria-describedby', 'note-popover');
    position();
  }

  function maybeClose(destination) {
    if (!pinned && !popover.contains(destination) && !anchor?.contains(destination)) {
      closeTimer = setTimeout(close, 150);
    }
  }

  container.addEventListener('pointerover', event => {
    const button = event.target.closest('[data-note-id]');
    if (button && !button.contains(event.relatedTarget) && event.pointerType !== 'touch') open(button);
  });
  container.addEventListener('pointerout', event => {
    if (anchor?.contains(event.target)) maybeClose(event.relatedTarget);
  });
  container.addEventListener('focusin', event => {
    const button = event.target.closest('[data-note-id]');
    if (button && button.matches(':focus-visible')) open(button);
  });
  container.addEventListener('focusout', event => {
    if (event.target === anchor) maybeClose(event.relatedTarget);
  });
  container.addEventListener('click', event => {
    const button = event.target.closest('[data-note-id]');
    if (button) open(button, true);
  });
  popover.addEventListener('pointerenter', () => clearTimeout(closeTimer));
  popover.addEventListener('pointerleave', event => maybeClose(event.relatedTarget));
  document.addEventListener('pointerdown', event => {
    if (anchor && !event.target.closest('[data-note-id]') && !popover.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && anchor) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }, true);
  document.addEventListener('scroll', () => { if (anchor) position(); }, true);
  window.addEventListener('resize', () => { if (anchor) position(); });
}

function titleColumnWidth(plan, lookup) {
  const ctx = document.createElement('canvas').getContext('2d');
  const family = getComputedStyle(document.body).fontFamily;
  return Math.ceil(Math.max(130, ...plan.tasks.map(task => {
    let depth = 0;
    for (let parent = task.parentId; parent !== null; parent = lookup.get(parent).parentId) depth += 1;
    ctx.font = (task.type === 'group' ? '600 ' : '400 ') + '12px ' + family;
    return ctx.measureText(task.title).width + depth * 20 + 39;
  })));
}

function columns(plan, engine, getDates, getEfforts) {
  const lookup = engine.byId;

  function editable(task, field, text, value, label) {
    if (!canAdjust(engine, task, field)) return text;
    return {
      tag: 'button', type: 'button', className: 'inline-value', text,
      title: '修改' + label + '（临时试排）',
      'aria-label': '修改「' + task.title + '」的' + label,
      dataset: { taskId: task.id, inlineField: field, value },
    };
  }

  function dateColumn(id, text, hideForMilestone) {
    return {
      id, type: 'column', field: id === 'start' ? 'startDate' : 'endDate', text, width: 88, minWidth: 84,
      sortable: false, editor: false,
      renderer({ record }) {
        const task = lookup.get(record.id);
        if (hideForMilestone && task.type === 'milestone') return '';
        const stamp = getDates().get(record.id)[id];
        if (stamp === null) return '—';
        const date = displayDate(stamp);
        return editable(task, id === 'start' ? 'move' : 'end', date, date, text);
      },
    };
  }

  return [
    { id: 'title', type: 'name', text: '任务标题', width: titleColumnWidth(plan, lookup), editor: false, sortable: false },
    dateColumn('start', '开始日期', true),
    dateColumn('end', '完成日期', false),
    { id: 'effort', type: 'column', text: '投入', width: 54, minWidth: 44, align: 'right', sortable: false, editor: false,
      renderer({ record }) {
        const value = getEfforts().get(record.id) / (plan.effortHoursPerDay * 3600);
        if (!Number.isFinite(value)) return '—';
        return editable(lookup.get(record.id), 'effort', formatNumber.format(value),
          String(Number(value.toFixed(6))), '投入天数');
      } },
    { id: 'notes', type: 'column', text: '备注', width: 94, sortable: false, editor: false,
      renderer({ record }) {
        const task = lookup.get(record.id);
        if (!task.note) return '';
        return { tag: 'button', type: 'button', className: 'note-cell',
          text: task.note, dataset: { noteId: task.id },
          'aria-label': '查看「' + task.title + '」的备注' };
      } },
  ];
}

function preset(engine, level) {
  return {
    base: 'weekAndDay',
    tickWidth: level.width,
    displayDateFormat: 'YYYY/MM/DD',
    shiftUnit: level.unit === 'day' ? 'week' : level.unit,
    shiftIncrement: 1,
    timeResolution: { unit: 'day', increment: 1 },
    headers: [{
      unit: level.unit,
      align: 'center',
      renderer(start, end, cell) {
        const key = chartDay(start);
        const monthAndDay = key.slice(5).replace('-', '/');
        if (level.unit === 'month') return key.slice(0, 7).replace('-', '/');
        if (level.unit === 'week') {
          cell.headerCellCls += ' week-first';
          return monthAndDay;
        }

        const day = start.getDay();
        const weekend = day === 0 || day === 6;
        if (weekend) cell.headerCellCls += ' calendar-weekend';
        if (day === 1) cell.headerCellCls += ' week-first';
        if (day === 6) cell.headerCellCls += ' weekend-first';
        const working = engine.calendar.intervals(dateStamp(key)).length > 0;
        if (!weekend && !working) cell.headerCellCls += ' calendar-exception-rest';
        const detail = weekend ? (working ? '' : '原计划休息') : (working ? '' : '停工');
        return '<span class="calendar-date" data-date="' + key + '" data-working="' + working +
          '" title="' + detail + '"><span>' + monthAndDay + '</span><span>周' +
          weekdays[day] + '</span></span>';
      },
    }],
  };
}

function label(task, span, width, path, renderData, engine) {
  const milestone = task.type === 'milestone';
  const group = task.type === 'group';
  const narrow = width < Math.min(320, task.title.length * 13 + 16);
  renderData.cls[group ? 'schedule-group' : milestone ? 'schedule-milestone' : 'schedule-task'] = true;
  renderData.wrapperCls['path-task'] = path.has(task.id);
  renderData.wrapperCls['narrow-task'] = !milestone && narrow;
  renderData.wrapperCls['milestone-task'] = milestone;
  const start = displayDate(span.start);
  const end = displayDate(span.end);
  function resize(field) {
    return {
      tag: 'span', className: 'bar-resize resize-' + field,
      title: field === 'start' ? '拖动调整开始日期' : '拖动调整完成日期',
      dataset: { taskId: task.id, resizeField: field },
    };
  }
  return {
    tag: 'span', className: 'task-caption',
    title: task.title + '  ' + (milestone ? end : start + ' — ' + end),
    children: [
      ...(milestone ? [] : [{ tag: 'span', className: 'bar-date bar-start', text: start }]),
      { tag: 'strong', className: 'task-name', text: task.title },
      { tag: 'span', className: 'bar-date bar-end', text: end },
      ...(canAdjust(engine, task, 'start') ? [resize('start')] : []),
      ...(canAdjust(engine, task, 'end') ? [resize('end')] : []),
    ],
  };
}

export async function mountChart(container, plan, engine, initialDates, initialTarget, onEdit) {
  LocaleManager.applyLocale('ZhCn');
  let dates = initialDates;
  let target = initialTarget;
  let highlighted = engine.critical(target, dates);
  let zoom = 3;
  let efforts = effortTotals(plan, engine, dates);
  const tableColumns = columns(plan, engine, () => dates, () => efforts);
  const preferredWidth = tableColumns.reduce((sum, column) => sum + column.width, 0);
  let chosenWidth;
  function bounds() {
    return [Math.min(140, Math.round(container.clientWidth * 0.4)),
      Math.max(155, container.clientWidth - Math.min(250, Math.round(container.clientWidth * 0.49)))];
  }
  function clamp(requested) {
    const [min, max] = bounds();
    return Math.min(max, Math.max(min, requested));
  }
  function tableWidth() {
    return clamp(chosenWidth ?? Math.min(preferredWidth,
      Math.round(container.clientWidth * (container.clientWidth < 720 ? 0.42 : 0.58))));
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
  const gantt = new Gantt({
    appendTo: container,
    readOnly: true,
    rowHeight: 38,
    barMargin: 11,
    weekStartDay: 1,
    startDate: weekBoundary(chartDate(plan.start), -1),
    endDate: weekBoundary(chartDate(plan.end), 2),
    columns: tableColumns,
    viewPreset: preset(engine, zoomLevels[zoom]),
    subGridConfigs: {
      locked: { width: tableWidth(), minWidth: bounds()[0], maxWidth: bounds()[1], resizable: true },
      normal: { flex: 1 },
    },
    allowColumnReorder: false,
    features: {
      cellEdit: false, cellMenu: false, headerMenu: false, contextMenu: false, timeAxisHeaderMenu: false,
      taskEdit: false, basicTaskEdit: false, taskMenu: false, taskDrag: false, taskResize: false, taskDragCreate: false,
      taskTooltip: false, percentBar: false, scheduleMenu: false,
      regionResize: { showSplitterButtons: false },
      dependencies: { allowCreate: false, showTooltip: false, renderer({ domConfig, dependencyRecord }) {
        domConfig.class['path-edge'] = highlighted.edges.has(dependencyRecord.id);
      } },
    },
    project: { startDate: chartDate(plan.start), tasks: tasks(null, new Map()), dependencies },
    taskRenderer({ taskRecord, renderData }) {
      return label(engine.byId.get(taskRecord.id), dates.get(taskRecord.id), renderData.width,
        highlighted.tasks, renderData, engine);
    },
    listeners: {
      splitterDragEnd({ subGrid }) { chosenWidth = subGrid.width; },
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
    const unit = zoomLevels[zoom].unit;
    const dayWidth = unit === 'week' ? size / 7 : size;
    canvas.classList.toggle('week-bands', unit !== 'month');
    canvas.style.setProperty('--weekend-offset', dayWidth * 5 + 'px');
    canvas.style.setProperty('--week-span', dayWidth * 7 + 'px');
    const weekday = gantt.timeAxis.startDate.getDay();
    canvas.style.backgroundPositionX = -dayWidth * ((weekday + 6) % 7) + 'px';
  }

  gantt.timeAxisViewModel.on('update', repaintBands);
  repaintBands();
  const locked = gantt.subGrids.locked;
  const splitter = locked.headerSplitter;
  splitter.tabIndex = 0;
  splitter.title = '拖动调整左右栏宽度';
  splitter.setAttribute('role', 'separator');
  splitter.setAttribute('aria-label', '调整左侧表格宽度');
  splitter.setAttribute('aria-orientation', 'vertical');
  function announceWidth() {
    const [min, max] = bounds();
    splitter.setAttribute('aria-valuemin', String(min));
    splitter.setAttribute('aria-valuemax', String(max));
    splitter.setAttribute('aria-valuenow', String(Math.round(locked.width)));
  }
  locked.on('resize', announceWidth);
  splitter.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    chosenWidth = clamp(locked.width + (event.key === 'ArrowRight' ? 24 : -24));
    locked.width = chosenWidth;
    announceWidth();
  });
  new ResizeObserver(() => {
    [locked.minWidth, locked.maxWidth] = bounds();
    locked.width = tableWidth();
    announceWidth();
  }).observe(container);

  attachNotes(container, locked.element, engine.byId);
  attachInlineEditing(container, onEdit);
  attachBarResize(container, gantt, () => dates, onEdit);

  async function render(updated, newTarget) {
    const prior = dates;
    dates = updated;
    target = newTarget;
    highlighted = engine.critical(target, dates);
    if (prior !== dates) {
      efforts = effortTotals(plan, engine, dates);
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

  async function zoomBy(delta) {
    const next = Math.max(0, Math.min(zoomLevels.length - 1, zoom + delta));
    if (next === zoom) return;
    const region = gantt.timeAxisSubGrid;
    const model = gantt.timeAxisViewModel;
    const centerOffset = region.element.clientWidth / 2;
    const anchor = model.getDateFromPosition(region.scrollable.x + centerOffset, null, true);
    const level = zoomLevels[next];
    const sameUnit = level.unit === zoomLevels[zoom].unit;
    zoom = next;
    if (sameUnit) model.setTickSize(level.width);
    else gantt.viewPreset = preset(engine, level);
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (anchor) {
      const position = gantt.timeAxisViewModel.getPositionFromDate(anchor);
      if (position >= 0) region.scrollable.x = Math.max(0, position - centerOffset);
    }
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
    zoomState: () => ({
      name: zoomLevels[zoom].name, canShrink: zoom > 0, canEnlarge: zoom < zoomLevels.length - 1,
    }),
    today() {
      const now = chartDate(Date.now());
      if (now < gantt.startDate || now > gantt.endDate) {
        const button = select('#today');
        button.title = '今天（' + displayDate(Date.now()) + '）在当前时间轴之外';
        return;
      }
      gantt.scrollToDate(now, { block: 'center', animate: false });
    },
  };
}
