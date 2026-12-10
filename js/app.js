// Точка входа приложения: связывает хранилище, бизнес-логику, рендер и события браузера.

import {
  STORAGE_KEY,
  THEME_KEY,
  SOUND_KEY,
  MAX_TITLE_LENGTH,
  loadTasks,
  saveTasks,
  loadTheme,
  saveTheme,
  loadSoundEnabled,
  saveSoundEnabled,
  serializeBackup,
  parseBackupJson,
} from './storage.js';
import { createStore } from './store.js';
import { SoundEngine } from './sound.js';
import { createUI } from './ui.js';

const UNDO_DURATION_MS = 5000;
const REMOVE_ANIMATION_MS = 150;

function prefersReducedMotion() {
  return Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function resolveInitialTheme() {
  const saved = loadTheme();
  if (saved) {
    return saved;
  }
  const prefersDark =
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return prefersDark ? 'dark' : 'light';
}

function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  const isSecureContext =
    window.location.protocol === 'https:' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === 'localhost';
  if (!isSecureContext) {
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[pwa] Не удалось зарегистрировать Service Worker:', err);
    });
  });
}

function formatBackupFilename(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `todo-backup-${yyyy}-${mm}-${dd}.json`;
}

function initApp() {
  const loaded = loadTasks();
  const store = createStore({ initialTasks: loaded.tasks });
  const sound = new SoundEngine(loadSoundEnabled());
  const ui = createUI();

  let selectedPriority = 'normal';
  let editingId = null;
  let currentTheme = resolveInitialTheme();

  ui.renderTheme(currentTheme);
  ui.renderSoundToggle(sound.isEnabled());
  ui.renderSelectedPriority(selectedPriority);

  function persist() {
    const result = saveTasks(store.getTasks());
    if (!result.ok && result.error === 'quota_exceeded') {
      ui.showInputError('Хранилище браузера заполнено: часть изменений может не сохраниться.');
    }
  }

  function render() {
    const stats = store.getStats();
    const visibleTasks = store.getVisibleTasks();
    const filter = store.getFilter();
    const sort = store.getSort();
    const search = store.getSearch();

    ui.renderStats(stats);
    ui.renderToolbar({ stats, filter, sort, search });
    ui.renderTaskList({
      tasks: visibleTasks,
      stats,
      editingId,
      filter,
      search,
      handlers: {
        onToggle: handleToggle,
        onStartEdit: handleStartEdit,
        onSaveEdit: handleSaveEdit,
        onCancelEdit: handleCancelEdit,
        onDelete: handleDelete,
      },
    });
  }

  function triggerUndoToast(message) {
    ui.showToast({
      message,
      durationMs: UNDO_DURATION_MS,
      onUndo: () => {
        const undone = store.undo();
        if (undone.ok) {
          persist();
          render();
          sound.play('undo');
          ui.announce('Действие отменено');
        }
      },
      onExpire: () => {
        store.clearUndo();
      },
    });
  }

  function handleAdd(event) {
    event.preventDefault();
    const raw = ui.els.input.value;
    const res = store.addTask(raw, selectedPriority);

    if (!res.ok) {
      ui.showInputError(
        res.error === 'too_long'
          ? `Максимум ${MAX_TITLE_LENGTH} символов.`
          : 'Введите текст задачи перед добавлением.'
      );
      ui.els.input.focus();
      return;
    }

    ui.clearInputError();
    ui.els.input.value = '';
    ui.updateCharCounter(0, MAX_TITLE_LENGTH);
    editingId = null;

    // Если активен фильтр «Выполненные», переводим в «Все», чтобы новая задача сразу была видна.
    if (store.getFilter() === 'completed') {
      store.setFilter('all');
    }

    persist();
    render();
    sound.play('add');
    ui.announce(`Добавлена задача: ${res.task.title}`);
    ui.els.input.focus();
  }

  function handleToggle(id) {
    const res = store.toggleTask(id);
    if (!res.ok) {
      return;
    }
    persist();
    render();
    const stats = store.getStats();
    sound.play(res.task.completed && stats.progress === 100 ? 'done' : 'toggle');
    ui.announce(res.task.completed ? 'Задача выполнена' : 'Задача возвращена в активные');
  }

  function handleStartEdit(id) {
    editingId = id;
    render();
  }

  function handleSaveEdit(id, payload) {
    const res = store.updateTask(id, payload);
    if (!res.ok) {
      return res;
    }
    editingId = null;
    persist();
    render();
    ui.announce('Задача обновлена');
    return res;
  }

  function handleCancelEdit() {
    editingId = null;
    render();
  }

  function handleDelete(id, listItemEl) {
    const visibleBefore = store.getVisibleTasks();
    const deletedIndex = visibleBefore.findIndex((item) => item.id === id);

    const res = store.deleteTask(id);
    if (!res.ok) {
      return;
    }
    if (editingId === id) {
      editingId = null;
    }

    // Сохраняем синхронно до визуального исчезновения, чтобы мгновенная перезагрузка не потеряла удаление.
    persist();
    triggerUndoToast(res.undo.message);
    sound.play('delete');
    ui.announce('Задача удалена');

    const stats = store.getStats();
    ui.renderStats(stats);
    ui.renderToolbar({
      stats,
      filter: store.getFilter(),
      sort: store.getSort(),
      search: store.getSearch(),
    });

    const finishRemoval = () => {
      render();
      ui.focusTaskOrInput(deletedIndex === -1 ? 0 : deletedIndex);
    };

    if (!listItemEl || prefersReducedMotion()) {
      finishRemoval();
      return;
    }

    listItemEl.classList.add('is-removing');
    listItemEl.setAttribute('aria-hidden', 'true');
    setTimeout(finishRemoval, REMOVE_ANIMATION_MS);
  }

  function handleExportJson() {
    const json = serializeBackup(store.getTasks());
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = formatBackupFilename();
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ui.announce('Резервная копия JSON сохранена');
  }

  async function handleImportFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      if (!parsed.ok) {
        ui.showToast({
          message: 'Не удалось импортировать JSON: проверьте формат файла.',
          variant: 'error',
          durationMs: UNDO_DURATION_MS,
        });
        ui.announce('Ошибка импорта JSON');
        return;
      }

      const res = store.importTasks(parsed.tasks);
      if (res.ok) {
        editingId = null;
        persist();
        render();
        triggerUndoToast(res.undo.message);
        ui.announce(res.undo.message);
      }
    } catch {
      ui.showToast({
        message: 'Не удалось прочитать выбранный файл.',
        variant: 'error',
        durationMs: UNDO_DURATION_MS,
      });
    } finally {
      input.value = '';
    }
  }

  function handleClearCompleted() {
    const res = store.clearCompleted();
    if (!res.ok) {
      return;
    }
    editingId = null;
    persist();
    render();
    triggerUndoToast(res.undo.message);
    sound.play('delete');
    ui.announce(res.undo.message);
  }

  function handleLoadSamples() {
    store.loadSampleTasks();
    store.resetViewFilters();
    editingId = null;
    persist();
    render();
    sound.play('add');
    ui.announce('Загружены примеры задач');
  }

  function handleSoundToggle() {
    const nextEnabled = !sound.isEnabled();
    sound.setEnabled(nextEnabled);
    saveSoundEnabled(nextEnabled);
    ui.renderSoundToggle(nextEnabled);
    if (nextEnabled) {
      sound.play('toggle');
    }
    ui.announce(nextEnabled ? 'Звук интерфейса включен' : 'Звук интерфейса выключен');
  }

  function handleThemeToggle() {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    saveTheme(currentTheme);
    ui.renderTheme(currentTheme);
    sound.play('click');
    ui.announce(currentTheme === 'dark' ? 'Включена темная тема' : 'Включена светлая тема');
  }

  // Обработчики формы создания
  ui.els.form.addEventListener('submit', handleAdd);

  ui.els.input.addEventListener('input', () => {
    ui.updateCharCounter(ui.els.input.value.length, MAX_TITLE_LENGTH);
    if (!ui.els.inputError.hidden) {
      ui.clearInputError();
    }
  });

  for (const btn of ui.els.priorityButtons) {
    btn.addEventListener('click', () => {
      selectedPriority = btn.dataset.priority || 'normal';
      ui.renderSelectedPriority(selectedPriority);
    });
  }

  // Фильтры, поиск и сортировка
  for (const btn of ui.els.filterButtons) {
    btn.addEventListener('click', () => {
      store.setFilter(btn.dataset.filter);
      editingId = null;
      render();
    });
  }

  ui.els.searchInput.addEventListener('input', () => {
    store.setSearch(ui.els.searchInput.value);
    render();
  });

  ui.els.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (ui.els.searchInput.value.length > 0) {
        store.setSearch('');
        render();
      } else {
        ui.els.searchInput.blur();
      }
    }
  });

  ui.els.searchClearBtn.addEventListener('click', () => {
    store.setSearch('');
    render();
    ui.els.searchInput.focus();
  });

  ui.els.sortSelect.addEventListener('change', () => {
    store.setSort(ui.els.sortSelect.value);
    render();
  });

  ui.els.clearCompletedBtn.addEventListener('click', handleClearCompleted);
  ui.els.loadSamplesBtn.addEventListener('click', handleLoadSamples);
  ui.els.resetFiltersBtn.addEventListener('click', () => {
    store.resetViewFilters();
    render();
  });
  ui.els.soundToggle.addEventListener('click', handleSoundToggle);
  ui.els.themeToggle.addEventListener('click', handleThemeToggle);
  ui.els.exportJsonBtn.addEventListener('click', handleExportJson);
  ui.els.importJsonBtn.addEventListener('click', () => ui.els.importFileInput.click());
  ui.els.importFileInput.addEventListener('change', handleImportFile);
  ui.els.shortcutsBtn.addEventListener('click', () => ui.openShortcutsModal());
  ui.els.shortcutsCloseBtn.addEventListener('click', () => ui.closeShortcutsModal());
  ui.els.shortcutsModal.addEventListener('click', (event) => {
    if (event.target === ui.els.shortcutsModal) {
      ui.closeShortcutsModal();
    }
  });

  // Горячие клавиши: "/" для поиска, "?" для справки, "Esc" для закрытия модалки
  document.addEventListener('keydown', (event) => {
    if (ui.isShortcutsModalOpen()) {
      if (event.key === 'Escape' || event.key === '?') {
        event.preventDefault();
        ui.closeShortcutsModal();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        ui.els.shortcutsCloseBtn.focus();
      }
      return;
    }

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const target = event.target;
    const isEditable =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (isEditable) {
      return;
    }

    if (event.key === '?') {
      event.preventDefault();
      ui.openShortcutsModal();
      return;
    }

    if (event.key === '/' && !ui.els.toolbar.hidden) {
      event.preventDefault();
      ui.els.searchInput.focus();
      ui.els.searchInput.select();
    }
  });

  // Синхронизация задач и темы между открытыми вкладками
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      const fresh = loadTasks();
      store.replaceTasks(fresh.tasks);
      editingId = null;
      ui.hideToast();
      render();
    }
    if (event.key === THEME_KEY || event.key === null) {
      const nextTheme = resolveInitialTheme();
      if (nextTheme !== currentTheme) {
        currentTheme = nextTheme;
        ui.renderTheme(currentTheme);
      }
    }
    if (event.key === SOUND_KEY || event.key === null) {
      const nextSound = loadSoundEnabled();
      sound.setEnabled(nextSound);
      ui.renderSoundToggle(nextSound);
    }
  });

  // Реакция на смену системной темы, если пользователь не задавал тему вручную
  if (window.matchMedia) {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = (event) => {
      if (loadTheme() === null) {
        currentTheme = event.matches ? 'dark' : 'light';
        ui.renderTheme(currentTheme);
      }
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onSchemeChange);
    }
  }

  render();
  registerServiceWorker();
}

initApp();
