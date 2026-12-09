// Чистая бизнес-логика списка задач без зависимости от DOM.
// Используется приложением в браузере и напрямую покрывается unit-тестами в Node.js.

export const MAX_TITLE_LENGTH = 280;

export const PRIORITY_WEIGHT = Object.freeze({
  high: 3,
  normal: 2,
  low: 1,
});

export const VALID_PRIORITIES = new Set(['low', 'normal', 'high']);
export const VALID_FILTERS = new Set(['all', 'active', 'completed']);
export const VALID_SORTS = new Set(['newest', 'priority', 'active']);

function generateId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function cloneTask(task) {
  return { ...task };
}

function cloneTasks(list) {
  return list.map(cloneTask);
}

/**
 * Создает экземпляр хранилища состояния приложения.
 */
export function createStore({ initialTasks = [], now = () => Date.now() } = {}) {
  let tasks = cloneTasks(initialTasks);
  let filter = 'all';
  let sort = 'newest';
  let search = '';
  let undoSlot = null;
  let lastTimestamp = tasks.reduce((acc, item) => Math.max(acc, item.createdAt || 0), 0);

  function nextTimestamp() {
    const current = now();
    lastTimestamp = current > lastTimestamp ? current : lastTimestamp + 1;
    return lastTimestamp;
  }

  function validateTitle(rawTitle) {
    if (typeof rawTitle !== 'string') {
      return { ok: false, error: 'empty' };
    }
    const trimmed = rawTitle.trim();
    if (trimmed.length === 0) {
      return { ok: false, error: 'empty' };
    }
    if (trimmed.length > MAX_TITLE_LENGTH) {
      return { ok: false, error: 'too_long', maxLength: MAX_TITLE_LENGTH };
    }
    return { ok: true, value: trimmed };
  }

  function normalizePriority(priority) {
    return VALID_PRIORITIES.has(priority) ? priority : 'normal';
  }

  return {
    getTasks() {
      return cloneTasks(tasks);
    },

    replaceTasks(nextTasks) {
      tasks = cloneTasks(Array.isArray(nextTasks) ? nextTasks : []);
      lastTimestamp = tasks.reduce((acc, item) => Math.max(acc, item.createdAt || 0), lastTimestamp);
      undoSlot = null;
      return this.getTasks();
    },

    importTasks(nextTasks) {
      if (!Array.isArray(nextTasks)) {
        return { ok: false, error: 'invalid_tasks' };
      }

      const message =
        nextTasks.length === 0
          ? 'Импортирован пустой список'
          : `Импортировано задач: ${nextTasks.length}`;

      undoSlot = {
        type: 'import',
        count: nextTasks.length,
        message,
        snapshot: cloneTasks(tasks),
      };

      tasks = cloneTasks(nextTasks);
      lastTimestamp = tasks.reduce((acc, item) => Math.max(acc, item.createdAt || 0), lastTimestamp);
      filter = 'all';
      search = '';

      return {
        ok: true,
        count: tasks.length,
        undo: { type: undoSlot.type, count: tasks.length, message },
      };
    },

    addTask(rawTitle, priority = 'normal') {
      const check = validateTitle(rawTitle);
      if (!check.ok) {
        return check;
      }

      const ts = nextTimestamp();
      const task = {
        id: generateId(),
        title: check.value,
        completed: false,
        priority: normalizePriority(priority),
        createdAt: ts,
        updatedAt: ts,
      };

      tasks = [task, ...tasks];
      return { ok: true, task: cloneTask(task) };
    },

    toggleTask(id) {
      const index = tasks.findIndex((item) => item.id === id);
      if (index === -1) {
        return { ok: false, error: 'not_found' };
      }

      const updated = {
        ...tasks[index],
        completed: !tasks[index].completed,
        updatedAt: nextTimestamp(),
      };
      tasks = [...tasks.slice(0, index), updated, ...tasks.slice(index + 1)];
      return { ok: true, task: cloneTask(updated) };
    },

    updateTask(id, changes = {}) {
      const index = tasks.findIndex((item) => item.id === id);
      if (index === -1) {
        return { ok: false, error: 'not_found' };
      }

      const current = tasks[index];
      let nextTitle = current.title;
      if (Object.prototype.hasOwnProperty.call(changes, 'title')) {
        const check = validateTitle(changes.title);
        if (!check.ok) {
          return check;
        }
        nextTitle = check.value;
      }

      const nextPriority = Object.prototype.hasOwnProperty.call(changes, 'priority')
        ? normalizePriority(changes.priority)
        : current.priority;

      const updated = {
        ...current,
        title: nextTitle,
        priority: nextPriority,
        updatedAt: nextTimestamp(),
      };

      tasks = [...tasks.slice(0, index), updated, ...tasks.slice(index + 1)];
      return { ok: true, task: cloneTask(updated) };
    },

    deleteTask(id) {
      const index = tasks.findIndex((item) => item.id === id);
      if (index === -1) {
        return { ok: false, error: 'not_found' };
      }

      const removed = cloneTask(tasks[index]);
      undoSlot = {
        type: 'delete',
        count: 1,
        message: 'Задача удалена',
        snapshot: cloneTasks(tasks),
      };
      tasks = [...tasks.slice(0, index), ...tasks.slice(index + 1)];
      return { ok: true, removed, undo: { type: undoSlot.type, count: 1, message: undoSlot.message } };
    },

    clearCompleted() {
      const completedCount = tasks.filter((item) => item.completed).length;
      if (completedCount === 0) {
        return { ok: false, count: 0 };
      }

      const message =
        completedCount === 1
          ? 'Удалена 1 выполненная задача'
          : `Очищено выполненных задач: ${completedCount}`;

      undoSlot = {
        type: 'clear_completed',
        count: completedCount,
        message,
        snapshot: cloneTasks(tasks),
      };
      tasks = tasks.filter((item) => !item.completed);
      return {
        ok: true,
        count: completedCount,
        undo: { type: undoSlot.type, count: completedCount, message },
      };
    },

    undo() {
      if (!undoSlot) {
        return { ok: false };
      }
      const restoredCount = undoSlot.count;
      const type = undoSlot.type;
      tasks = cloneTasks(undoSlot.snapshot);
      undoSlot = null;
      return { ok: true, type, restoredCount };
    },

    clearUndo() {
      undoSlot = null;
    },

    hasUndo() {
      return undoSlot !== null;
    },

    getFilter() {
      return filter;
    },

    setFilter(nextFilter) {
      if (VALID_FILTERS.has(nextFilter)) {
        filter = nextFilter;
      }
      return filter;
    },

    getSort() {
      return sort;
    },

    setSort(nextSort) {
      if (VALID_SORTS.has(nextSort)) {
        sort = nextSort;
      }
      return sort;
    },

    getSearch() {
      return search;
    },

    setSearch(query) {
      search = typeof query === 'string' ? query : '';
      return search;
    },

    resetViewFilters() {
      filter = 'all';
      search = '';
    },

    getStats() {
      const total = tasks.length;
      let completed = 0;
      for (const item of tasks) {
        if (item.completed) {
          completed += 1;
        }
      }
      const active = total - completed;
      const progress = total === 0 ? 0 : Math.round((completed / total) * 100);
      return { total, active, completed, progress };
    },

    getVisibleTasks() {
      const normalizedQuery = search.trim().toLowerCase();

      const filtered = tasks.filter((item) => {
        if (filter === 'active' && item.completed) {
          return false;
        }
        if (filter === 'completed' && !item.completed) {
          return false;
        }
        if (normalizedQuery.length > 0 && !item.title.toLowerCase().includes(normalizedQuery)) {
          return false;
        }
        return true;
      });

      return filtered
        .map(cloneTask)
        .sort((a, b) => {
          if (sort === 'priority') {
            const weightDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
            if (weightDiff !== 0) {
              return weightDiff;
            }
            if (a.completed !== b.completed) {
              return a.completed ? 1 : -1;
            }
            return b.createdAt - a.createdAt;
          }

          if (sort === 'active') {
            if (a.completed !== b.completed) {
              return a.completed ? 1 : -1;
            }
            const weightDiff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
            if (weightDiff !== 0) {
              return weightDiff;
            }
            return b.createdAt - a.createdAt;
          }

          return b.createdAt - a.createdAt;
        });
    },

    loadSampleTasks() {
      const samples = [
        {
          title: 'Проверить адаптив интерфейса на экране смартфона 360px',
          priority: 'high',
          completed: false,
        },
        {
          title: 'Подготовить короткое демо и ссылку на релиз',
          priority: 'normal',
          completed: false,
        },
        {
          title: 'Разобрать заметки после командного созвона',
          priority: 'low',
          completed: false,
        },
        {
          title: 'Настроить автоматическую публикацию на GitHub Pages',
          priority: 'normal',
          completed: true,
        },
      ];

      const created = [];
      for (const sample of samples.reverse()) {
        const ts = nextTimestamp();
        const item = {
          id: generateId(),
          title: sample.title,
          completed: sample.completed,
          priority: sample.priority,
          createdAt: ts,
          updatedAt: ts,
        };
        tasks = [item, ...tasks];
        created.push(cloneTask(item));
      }

      return { ok: true, tasks: created };
    },
  };
}
