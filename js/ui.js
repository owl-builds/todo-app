// Слой рендеринга DOM.
// Весь пользовательский текст выводится строго через textContent (полный отказ от innerHTML).

const SVG_NS = 'http://www.w3.org/2000/svg';
const RING_CIRCUMFERENCE = 2 * Math.PI * 33; // r = 33 -> 207.345

const PRIORITY_META = Object.freeze({
  high: { label: 'Высокий', className: 'priority-high' },
  normal: { label: 'Обычный', className: 'priority-normal' },
  low: { label: 'Низкий', className: 'priority-low' },
});

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) {
    el.className = options.className;
  }
  if (options.text !== undefined) {
    el.textContent = options.text;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== undefined && value !== null) {
        el.setAttribute(key, String(value));
      }
    }
  }
  return el;
}

function createSvgIcon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');

  const addPath = (d, extra = {}) => {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', extra.strokeWidth || '1.8');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    if (extra.fill) {
      p.setAttribute('fill', extra.fill);
    }
    svg.appendChild(p);
  };

  if (name === 'check') {
    addPath('M4.5 10.5L8.2 14.2L15.5 6.3', { strokeWidth: '2.2' });
  } else if (name === 'edit') {
    addPath('M13.7 3.6a1.9 1.9 0 0 1 2.7 2.7L7.3 15.4 3.5 16.5l1.1-3.8 9.1-9.1z', {
      strokeWidth: '1.6',
    });
  } else if (name === 'trash') {
    addPath('M4.5 5.8h11M8 5.8V4.3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M6.2 5.8l.7 9.6a1.4 1.4 0 0 0 1.4 1.3h3.4a1.4 1.4 0 0 0 1.4-1.3l.7-9.6', {
      strokeWidth: '1.6',
    });
  } else if (name === 'sun') {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '10');
    c.setAttribute('cy', '10');
    c.setAttribute('r', '3.5');
    c.setAttribute('stroke', 'currentColor');
    c.setAttribute('stroke-width', '1.7');
    svg.appendChild(c);
    addPath('M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M15.3 4.7L14 6M6 14l-1.3 1.3', {
      strokeWidth: '1.6',
    });
  } else if (name === 'moon') {
    addPath('M15.7 12.2A6.2 6.2 0 0 1 7.8 4.3a6.5 6.5 0 1 0 7.9 7.9z', {
      strokeWidth: '1.7',
    });
  } else if (name === 'undo') {
    addPath('M6.5 7.5L3.5 10.5L6.5 13.5M4 10.5h7.2a4 4 0 1 1 0 8H9.5', {
      strokeWidth: '1.8',
    });
  } else if (name === 'sound-on') {
    addPath('M3.8 8.2h2.8l3.6-3.1v9.8l-3.6-3.1H3.8a.8.8 0 0 1-.8-.8V9a.8.8 0 0 1 .8-.8z', {
      strokeWidth: '1.6',
    });
    addPath('M13.2 7.2a4 4 0 0 1 0 5.6M15.4 5a7 7 0 0 1 0 10', {
      strokeWidth: '1.6',
    });
  } else if (name === 'sound-off') {
    addPath('M3.8 8.2h2.8l3.6-3.1v9.8l-3.6-3.1H3.8a.8.8 0 0 1-.8-.8V9a.8.8 0 0 1 .8-.8z', {
      strokeWidth: '1.6',
    });
    addPath('M13.2 7.8l4 4.4M17.2 7.8l-4 4.4', {
      strokeWidth: '1.7',
    });
  }

  return svg;
}

export function createUI() {
  const els = {
    currentDate: document.getElementById('current-date'),
    form: document.getElementById('task-form'),
    input: document.getElementById('task-input'),
    charCounter: document.getElementById('char-counter'),
    inputError: document.getElementById('input-error'),
    priorityButtons: Array.from(document.querySelectorAll('#priority-picker [data-priority]')),
    progressSection: document.getElementById('progress-section'),
    progressText: document.getElementById('progress-text'),
    progressPercent: document.getElementById('progress-percent'),
    progressTrack: document.getElementById('progress-track'),
    progressRingFg: document.getElementById('progress-ring-fg'),
    progressStatus: document.getElementById('progress-status'),
    progressDoneBadge: document.getElementById('progress-done-badge'),
    toolbar: document.getElementById('toolbar'),
    filterButtons: Array.from(document.querySelectorAll('#filter-group [data-filter]')),
    countAll: document.getElementById('count-all'),
    countActive: document.getElementById('count-active'),
    countCompleted: document.getElementById('count-completed'),
    searchInput: document.getElementById('search-input'),
    searchClearBtn: document.getElementById('search-clear'),
    sortSelect: document.getElementById('sort-select'),
    clearCompletedBtn: document.getElementById('clear-completed-btn'),
    taskList: document.getElementById('task-list'),
    emptyInitial: document.getElementById('empty-initial'),
    emptyFiltered: document.getElementById('empty-filtered'),
    emptyFilteredText: document.getElementById('empty-filtered-text'),
    loadSamplesBtn: document.getElementById('load-samples-btn'),
    resetFiltersBtn: document.getElementById('reset-filters-btn'),
    soundToggle: document.getElementById('sound-toggle'),
    soundIconSlot: document.getElementById('sound-icon-slot'),
    themeToggle: document.getElementById('theme-toggle'),
    themeIconSlot: document.getElementById('theme-icon-slot'),
    toast: document.getElementById('toast'),
    toastMessage: document.getElementById('toast-message'),
    toastUndoBtn: document.getElementById('toast-undo-btn'),
    toastProgress: document.getElementById('toast-progress'),
    exportJsonBtn: document.getElementById('export-json-btn'),
    importJsonBtn: document.getElementById('import-json-btn'),
    importFileInput: document.getElementById('import-file-input'),
    shortcutsBtn: document.getElementById('shortcuts-btn'),
    shortcutsModal: document.getElementById('shortcuts-modal'),
    shortcutsCloseBtn: document.getElementById('shortcuts-close-btn'),
    liveRegion: document.getElementById('sr-live-region'),
  };

  let toastTimer = null;
  let toastActionHandler = null;
  let lastFocusedBeforeModal = null;

  if (els.progressRingFg) {
    els.progressRingFg.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(3)}`;
    els.progressRingFg.style.strokeDashoffset = `${RING_CIRCUMFERENCE.toFixed(3)}`;
  }

  function renderCurrentDate(date = new Date()) {
    if (!els.currentDate) {
      return;
    }
    try {
      const dayMonth = new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'long',
      }).format(date);
      const weekday = new Intl.DateTimeFormat('ru-RU', {
        weekday: 'long',
      }).format(date);
      els.currentDate.textContent = `${dayMonth}, ${weekday}`;
    } catch {
      els.currentDate.textContent = 'Сегодня';
    }
  }

  function renderSoundToggle(enabled) {
    const isOn = Boolean(enabled);
    els.soundIconSlot.replaceChildren(createSvgIcon(isOn ? 'sound-on' : 'sound-off'));
    els.soundToggle.classList.toggle('is-active', isOn);
    els.soundToggle.setAttribute('aria-pressed', String(isOn));
    const label = isOn ? 'Выключить звук интерфейса' : 'Включить звук интерфейса';
    els.soundToggle.setAttribute('aria-label', label);
    els.soundToggle.setAttribute('title', label);
  }

  renderCurrentDate();

  function renderTheme(theme) {
    document.documentElement.dataset.theme = theme;
    els.themeIconSlot.replaceChildren(createSvgIcon(theme === 'dark' ? 'sun' : 'moon'));
    const nextLabel =
      theme === 'dark' ? 'Переключить на светлую тему' : 'Переключить на темную тему';
    els.themeToggle.setAttribute('aria-label', nextLabel);
    els.themeToggle.setAttribute('title', nextLabel);
  }

  function renderSelectedPriority(priority) {
    for (const btn of els.priorityButtons) {
      const isActive = btn.dataset.priority === priority;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
  }

  function updateCharCounter(length, maxLength = 280) {
    const shouldShow = length >= 220;
    els.charCounter.hidden = !shouldShow;
    if (!shouldShow) {
      els.charCounter.textContent = '';
      els.charCounter.classList.remove('is-warn', 'is-limit');
      return;
    }
    els.charCounter.textContent = `${length} / ${maxLength}`;
    els.charCounter.classList.toggle('is-warn', length >= 260 && length < maxLength);
    els.charCounter.classList.toggle('is-limit', length >= maxLength);
  }

  function showInputError(message) {
    els.inputError.textContent = message;
    els.inputError.hidden = false;
    els.input.setAttribute('aria-invalid', 'true');
    els.input.classList.remove('is-shake');
    void els.input.offsetWidth;
    els.input.classList.add('is-shake');
  }

  function clearInputError() {
    els.inputError.textContent = '';
    els.inputError.hidden = true;
    els.input.removeAttribute('aria-invalid');
    els.input.classList.remove('is-shake');
  }

  function renderStats(stats) {
    const hasTasks = stats.total > 0;
    els.progressSection.hidden = !hasTasks;
    if (!hasTasks) {
      return;
    }

    const isAllDone = stats.total >= 1 && stats.progress === 100;
    els.progressText.textContent = `Выполнено ${stats.completed} из ${stats.total}`;
    els.progressPercent.textContent = `${stats.progress}%`;
    els.progressTrack.setAttribute('aria-valuenow', String(stats.progress));

    if (els.progressRingFg) {
      const offset = RING_CIRCUMFERENCE * (1 - stats.progress / 100);
      els.progressRingFg.style.strokeDashoffset = `${offset.toFixed(3)}`;
    }

    if (els.progressDoneBadge) {
      els.progressDoneBadge.hidden = !isAllDone;
    }

    if (els.progressStatus) {
      if (isAllDone) {
        els.progressStatus.textContent = 'Отличный темп: все запланированные дела выполнены.';
      } else if (stats.completed === 0) {
        els.progressStatus.textContent = `В работе задач: ${stats.active}. Начните с самого важного.`;
      } else if (stats.progress >= 50) {
        els.progressStatus.textContent = `Больше половины готово: осталось закрыть ${stats.active}.`;
      } else {
        els.progressStatus.textContent = `Хороший старт: осталось закрыть задач: ${stats.active}.`;
      }
    }
  }

  function renderToolbar({ stats, filter, sort, search }) {
    const hasTasks = stats.total > 0;
    els.toolbar.hidden = !hasTasks;

    els.countAll.textContent = String(stats.total);
    els.countActive.textContent = String(stats.active);
    els.countCompleted.textContent = String(stats.completed);

    for (const btn of els.filterButtons) {
      const active = btn.dataset.filter === filter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    if (els.sortSelect.value !== sort) {
      els.sortSelect.value = sort;
    }
    if (els.searchInput.value !== search) {
      els.searchInput.value = search;
    }
    els.searchClearBtn.hidden = search.length === 0;
    els.clearCompletedBtn.hidden = stats.completed === 0;
  }

  function buildTaskViewRow(task, handlers) {
    const li = createEl('li', {
      className: `task-item${task.completed ? ' is-completed' : ''}`,
      attrs: { 'data-task-id': task.id },
    });

    const checkBtn = createEl('button', {
      className: `task-check${task.completed ? ' is-checked' : ''}`,
      attrs: {
        type: 'button',
        role: 'checkbox',
        'aria-checked': String(task.completed),
        'aria-label': task.completed
          ? `Вернуть задачу в активные: ${task.title}`
          : `Отметить задачу выполненной: ${task.title}`,
      },
    });
    const checkBoxVisual = createEl('span', { className: 'task-check-box' });
    checkBoxVisual.appendChild(createSvgIcon('check'));
    checkBtn.appendChild(checkBoxVisual);
    checkBtn.addEventListener('click', () => handlers.onToggle(task.id));

    const content = createEl('div', { className: 'task-content' });
    const titleEl = createEl('span', {
      className: 'task-title',
      text: task.title,
      attrs: { title: 'Двойной клик для редактирования' },
    });
    titleEl.addEventListener('dblclick', () => handlers.onStartEdit(task.id));

    const meta = createEl('div', { className: 'task-meta' });
    const priorityInfo = PRIORITY_META[task.priority] || PRIORITY_META.normal;
    const badge = createEl('span', {
      className: `priority-badge ${priorityInfo.className}`,
    });
    badge.appendChild(createEl('span', { className: 'priority-dot', attrs: { 'aria-hidden': 'true' } }));
    badge.appendChild(createEl('span', { text: priorityInfo.label }));
    meta.appendChild(badge);

    content.appendChild(titleEl);
    content.appendChild(meta);

    const actions = createEl('div', { className: 'task-actions' });

    const editBtn = createEl('button', {
      className: 'icon-btn edit-btn',
      attrs: {
        type: 'button',
        'aria-label': `Редактировать задачу: ${task.title}`,
        title: 'Редактировать',
      },
    });
    editBtn.appendChild(createSvgIcon('edit'));
    editBtn.addEventListener('click', () => handlers.onStartEdit(task.id));

    const deleteBtn = createEl('button', {
      className: 'icon-btn delete-btn',
      attrs: {
        type: 'button',
        'aria-label': `Удалить задачу: ${task.title}`,
        title: 'Удалить',
      },
    });
    deleteBtn.appendChild(createSvgIcon('trash'));
    deleteBtn.addEventListener('click', () => handlers.onDelete(task.id, li));

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);

    li.appendChild(checkBtn);
    li.appendChild(content);
    li.appendChild(actions);

    return li;
  }

  function buildTaskEditRow(task, handlers) {
    const li = createEl('li', {
      className: 'task-item is-editing',
      attrs: { 'data-task-id': task.id },
    });

    const form = createEl('form', { className: 'edit-form', attrs: { novalidate: '' } });
    const input = createEl('input', {
      className: 'edit-input',
      attrs: {
        type: 'text',
        maxlength: '280',
        'aria-label': 'Текст задачи',
      },
    });
    input.value = task.title;

    const editError = createEl('p', {
      className: 'edit-error',
      attrs: { role: 'alert', hidden: '' },
    });

    let selectedPriority = task.priority;

    const controlsRow = createEl('div', { className: 'edit-controls' });
    const priorityGroup = createEl('div', {
      className: 'priority-pills priority-pills--compact',
      attrs: { role: 'group', 'aria-label': 'Приоритет задачи' },
    });

    const priorityBtns = ['low', 'normal', 'high'].map((level) => {
      const meta = PRIORITY_META[level];
      const btn = createEl('button', {
        className: `priority-pill ${meta.className}${level === selectedPriority ? ' is-active' : ''}`,
        attrs: {
          type: 'button',
          'data-edit-priority': level,
          'aria-pressed': String(level === selectedPriority),
        },
      });
      btn.appendChild(createEl('span', { className: 'priority-dot', attrs: { 'aria-hidden': 'true' } }));
      btn.appendChild(createEl('span', { text: meta.label }));
      btn.addEventListener('click', () => {
        selectedPriority = level;
        for (const candidate of priorityBtns) {
          const isSelected = candidate.dataset.editPriority === level;
          candidate.classList.toggle('is-active', isSelected);
          candidate.setAttribute('aria-pressed', String(isSelected));
        }
      });
      priorityGroup.appendChild(btn);
      return btn;
    });

    const btnGroup = createEl('div', { className: 'edit-actions' });
    const cancelBtn = createEl('button', {
      className: 'btn btn-secondary btn-sm',
      text: 'Отмена',
      attrs: { type: 'button' },
    });
    const saveBtn = createEl('button', {
      className: 'btn btn-primary btn-sm',
      text: 'Сохранить',
      attrs: { type: 'submit' },
    });

    cancelBtn.addEventListener('click', () => handlers.onCancelEdit());

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handlers.onCancelEdit();
      }
    });

    input.addEventListener('input', () => {
      if (!editError.hidden) {
        editError.hidden = true;
        editError.textContent = '';
      }
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const res = handlers.onSaveEdit(task.id, {
        title: input.value,
        priority: selectedPriority,
      });
      if (res && !res.ok) {
        editError.textContent =
          res.error === 'too_long'
            ? 'Максимум 280 символов.'
            : 'Текст задачи не может быть пустым.';
        editError.hidden = false;
        input.focus();
      }
    });

    btnGroup.appendChild(cancelBtn);
    btnGroup.appendChild(saveBtn);
    controlsRow.appendChild(priorityGroup);
    controlsRow.appendChild(btnGroup);

    form.appendChild(input);
    form.appendChild(editError);
    form.appendChild(controlsRow);
    li.appendChild(form);

    requestAnimationFrame(() => {
      input.focus();
      const len = input.value.length;
      input.setSelectionRange(len, len);
    });

    return li;
  }

  function renderTaskList({ tasks, stats, editingId, filter, search, handlers }) {
    els.taskList.replaceChildren();

    if (stats.total === 0) {
      els.taskList.hidden = true;
      els.emptyInitial.hidden = false;
      els.emptyFiltered.hidden = true;
      return;
    }

    els.emptyInitial.hidden = true;

    if (tasks.length === 0) {
      els.taskList.hidden = true;
      els.emptyFiltered.hidden = false;
      if (search.trim().length > 0) {
        els.emptyFilteredText.textContent = `По запросу «${search.trim()}» задач не найдено.`;
      } else if (filter === 'active') {
        els.emptyFilteredText.textContent = 'Все задачи уже выполнены.';
      } else if (filter === 'completed') {
        els.emptyFilteredText.textContent = 'Выполненных задач пока нет.';
      } else {
        els.emptyFilteredText.textContent = 'По текущим условиям задач нет.';
      }
      return;
    }

    els.emptyFiltered.hidden = true;
    els.taskList.hidden = false;

    const fragment = document.createDocumentFragment();
    for (const task of tasks) {
      const row =
        task.id === editingId
          ? buildTaskEditRow(task, handlers)
          : buildTaskViewRow(task, handlers);
      fragment.appendChild(row);
    }
    els.taskList.appendChild(fragment);
  }

  function showToast({ message, onUndo = null, onExpire = null, durationMs = 5000, variant = 'default' }) {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    toastActionHandler = typeof onUndo === 'function' ? onUndo : null;
    els.toastMessage.textContent = message;
    els.toastUndoBtn.hidden = toastActionHandler === null;
    els.toast.classList.toggle('is-error', variant === 'error');
    els.toast.hidden = false;
    els.toast.classList.remove('is-visible');
    els.toastProgress.style.animation = 'none';
    void els.toast.offsetWidth;
    els.toast.classList.add('is-visible');
    els.toastProgress.style.animation = `toast-countdown ${durationMs}ms linear forwards`;

    toastTimer = setTimeout(() => {
      hideToast();
      if (typeof onExpire === 'function') {
        onExpire();
      }
    }, durationMs);
  }

  function hideToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastActionHandler = null;
    els.toast.classList.remove('is-visible', 'is-error');
    els.toast.hidden = true;
  }

  function openShortcutsModal() {
    if (!els.shortcutsModal.hidden) {
      return;
    }
    lastFocusedBeforeModal =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    els.shortcutsModal.hidden = false;
    els.shortcutsCloseBtn.focus();
  }

  function closeShortcutsModal() {
    if (els.shortcutsModal.hidden) {
      return;
    }
    els.shortcutsModal.hidden = true;
    if (lastFocusedBeforeModal && document.contains(lastFocusedBeforeModal)) {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  function isShortcutsModalOpen() {
    return !els.shortcutsModal.hidden;
  }

  function focusTaskOrInput(targetIndex) {
    const checks = els.taskList.querySelectorAll('.task-item:not(.is-removing) .task-check');
    if (checks.length > 0) {
      const safeIndex = Math.max(0, Math.min(targetIndex, checks.length - 1));
      checks[safeIndex].focus({ preventScroll: true });
      return;
    }
    els.input.focus({ preventScroll: true });
  }

  els.toastUndoBtn.addEventListener('click', () => {
    const handler = toastActionHandler;
    hideToast();
    if (typeof handler === 'function') {
      handler();
    }
  });

  function announce(message) {
    els.liveRegion.textContent = '';
    requestAnimationFrame(() => {
      els.liveRegion.textContent = message;
    });
  }

  return {
    els,
    renderCurrentDate,
    renderSoundToggle,
    renderTheme,
    renderSelectedPriority,
    updateCharCounter,
    showInputError,
    clearInputError,
    renderStats,
    renderToolbar,
    renderTaskList,
    showToast,
    hideToast,
    openShortcutsModal,
    closeShortcutsModal,
    isShortcutsModalOpen,
    focusTaskOrInput,
    announce,
  };
}
