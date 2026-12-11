import { chartDate, chartDay } from './calendar.js';

export function attachInlineEditing(container, onEdit) {
  let editor;
  let finishEdit;
  function open(button) {
    if (editor || !button.isConnected) return;
    const cell = button.parentElement;
    const { taskId, inlineField, value } = button.dataset;
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = inlineField === 'effort' ? 'decimal' : 'text';
    input.value = value;
    input.autocomplete = 'off';
    input.className = 'inline-editor';
    input.setAttribute('aria-label', button.getAttribute('aria-label'));
    editor = input;

    function finish(apply, restoreFocus = false) {
      if (editor !== input) return;
      editor = null;
      const change = input.value.trim();
      if (input.parentNode === cell) {
        input.replaceWith(button);
        if (restoreFocus) button.focus({ preventScroll: true });
        if (apply && change !== value) onEdit({ id: Number(taskId), field: inlineField, value: change });
      }
    }

    input.addEventListener('blur', () => finish(true));
    button.replaceWith(input);
    input.focus({ preventScroll: true });
    input.select();

    // Capture editing keys before the grid's own navigation swallows them.
    finishEdit = finish;
  }

  container.addEventListener('keydown', event => {
    if (event.target === editor) {
      event.stopPropagation();
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        finishEdit(event.key === 'Enter', true);
      }
      return;
    }
    const button = event.target.closest('[data-inline-field]');
    if (button && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      open(button);
    }
  }, true);
  container.addEventListener('click', event => {
    const button = event.target.closest('[data-inline-field]');
    if (button) {
      event.preventDefault();
      event.stopPropagation();
      open(button);
    }
  }, true);
}

export function attachBarResize(container, gantt, getDates, onEdit) {
  container.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-resize-field]');
    if (!handle || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const { taskId, resizeField: field } = handle.dataset;
    const id = Number(taskId);
    const pointerId = event.pointerId;
    const region = gantt.timeAxisSubGrid;
    const model = gantt.timeAxisViewModel;
    const stamp = getDates().get(id)[field];
    const edge = model.getPositionFromDate(chartDate(stamp));
    const origin = event.clientX;
    const offset = region.scrollable.x;
    const guide = document.createElement('div');
    guide.className = 'resize-guide';
    document.body.append(guide);
    const row = handle.closest('.b-gantt-task-wrap').getBoundingClientRect();
    let day = chartDay(chartDate(stamp));

    function move(pointer) {
      if (pointer.pointerId !== pointerId) return;
      const position = edge + pointer.clientX - origin + region.scrollable.x - offset;
      const date = model.getDateFromPosition(position, null, true);
      if (!date) return;
      day = chartDay(date);
      const bounds = region.element.getBoundingClientRect();
      guide.style.left = Math.max(bounds.left, Math.min(bounds.right - 1, bounds.left + position - region.scrollable.x)) + 'px';
      guide.style.top = row.top + 'px';
      guide.style.height = row.height + 'px';
      guide.textContent = day.replaceAll('-', '/');
    }

    function finish(pointer) {
      if (pointer.pointerId !== pointerId) return;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      handle.removeEventListener('lostpointercapture', finish);
      guide.remove();
      if (pointer.type === 'pointerup' && Math.abs(pointer.clientX - origin) >= 2) {
        const position = edge + pointer.clientX - origin + region.scrollable.x - offset;
        const atRelease = model.getDateFromPosition(position, null, true);
        onEdit({ id, field, value: atRelease ? chartDay(atRelease) : day });
      }
    }

    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
    handle.setPointerCapture(pointerId);
    move(event);
  }, true);
}
