import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createStore, MAX_TITLE_LENGTH } from '../../js/store.js';
import {
  STORAGE_KEY,
  THEME_KEY,
  SOUND_KEY,
  loadTasks,
  saveTasks,
  loadTheme,
  saveTheme,
  loadSoundEnabled,
  saveSoundEnabled,
  sanitizeTask,
  serializeBackup,
  parseBackupJson,
} from '../../js/storage.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

describe('store.js: базовая логика и валидация', () => {
  it('добавляет задачу, обрезает пробелы и нормализует приоритет', () => {
    const store = createStore({ now: () => 1000 });
    const res1 = store.addTask('  Купить молоко  ');
    assert.equal(res1.ok, true);
    assert.equal(res1.task.title, 'Купить молоко');
    assert.equal(res1.task.priority, 'normal');
    assert.equal(res1.task.completed, false);

    const res2 = store.addTask('Срочный релиз', 'high');
    assert.equal(res2.ok, true);
    assert.equal(res2.task.priority, 'high');

    const res3 = store.addTask('Неизвестный приоритет', 'urgent');
    assert.equal(res3.ok, true);
    assert.equal(res3.task.priority, 'normal');
  });

  it('отклоняет пустые и пробельные строки', () => {
    const store = createStore();
    assert.deepEqual(store.addTask(''), { ok: false, error: 'empty' });
    assert.deepEqual(store.addTask('   \t\n  '), { ok: false, error: 'empty' });
    assert.deepEqual(store.addTask(null), { ok: false, error: 'empty' });
    assert.equal(store.getTasks().length, 0);
  });

  it('соблюдает ограничение длины в 280 символов', () => {
    const store = createStore();
    const exact = 'a'.repeat(MAX_TITLE_LENGTH);
    const over = 'a'.repeat(MAX_TITLE_LENGTH + 1);

    const okRes = store.addTask(exact);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.task.title.length, 280);

    const failRes = store.addTask(over);
    assert.equal(failRes.ok, false);
    assert.equal(failRes.error, 'too_long');
    assert.equal(store.getTasks().length, 1);
  });

  it('переключает выполнение и точно рассчитывает статистику и прогресс', () => {
    const store = createStore();
    assert.deepEqual(store.getStats(), { total: 0, active: 0, completed: 0, progress: 0 });

    const a = store.addTask('Задача 1').task;
    const b = store.addTask('Задача 2').task;
    store.addTask('Задача 3');

    assert.deepEqual(store.getStats(), { total: 3, active: 3, completed: 0, progress: 0 });

    const toggled = store.toggleTask(a.id);
    assert.equal(toggled.ok, true);
    assert.equal(toggled.task.completed, true);
    assert.deepEqual(store.getStats(), { total: 3, active: 2, completed: 1, progress: 33 });

    store.toggleTask(b.id);
    assert.deepEqual(store.getStats(), { total: 3, active: 1, completed: 2, progress: 67 });

    store.toggleTask(a.id);
    assert.deepEqual(store.getStats(), { total: 3, active: 2, completed: 1, progress: 33 });

    assert.equal(store.toggleTask('missing-id').ok, false);
  });

  it('редактирует текст и приоритет, защищая от пустого текста и переполнения', () => {
    const store = createStore();
    const { task } = store.addTask('Старый текст', 'low');

    const badEmpty = store.updateTask(task.id, { title: '   ' });
    assert.equal(badEmpty.ok, false);
    assert.equal(badEmpty.error, 'empty');

    const badLong = store.updateTask(task.id, { title: 'x'.repeat(281) });
    assert.equal(badLong.ok, false);
    assert.equal(badLong.error, 'too_long');

    const updated = store.updateTask(task.id, { title: '  Новый текст  ', priority: 'high' });
    assert.equal(updated.ok, true);
    assert.equal(updated.task.title, 'Новый текст');
    assert.equal(updated.task.priority, 'high');
    assert.equal(store.getTasks()[0].title, 'Новый текст');
  });

  it('удаляет одну задачу и восстанавливает её через Undo', () => {
    const store = createStore();
    const t1 = store.addTask('Первая').task;
    const t2 = store.addTask('Вторая').task;

    const del = store.deleteTask(t1.id);
    assert.equal(del.ok, true);
    assert.equal(del.removed.id, t1.id);
    assert.equal(store.getTasks().length, 1);
    assert.equal(store.hasUndo(), true);

    const restored = store.undo();
    assert.equal(restored.ok, true);
    assert.equal(restored.restoredCount, 1);
    assert.equal(store.getTasks().length, 2);
    assert.equal(store.hasUndo(), false);
    assert.equal(store.undo().ok, false);
    assert.deepEqual(
      store.getTasks().map((t) => t.id),
      [t2.id, t1.id]
    );
  });

  it('перезаписывает Undo-слот при повторном удалении', () => {
    const store = createStore();
    const t1 = store.addTask('Задача A').task;
    const t2 = store.addTask('Задача B').task;

    store.deleteTask(t1.id);
    store.deleteTask(t2.id);
    assert.equal(store.getTasks().length, 0);

    store.undo();
    assert.deepEqual(
      store.getTasks().map((t) => t.title),
      ['Задача B']
    );
  });

  it('очищает выполненные задачи и восстанавливает их через Undo', () => {
    const store = createStore();
    const t1 = store.addTask('Активная').task;
    const t2 = store.addTask('Готовая 1').task;
    const t3 = store.addTask('Готовая 2').task;

    assert.equal(store.clearCompleted().ok, false);

    store.toggleTask(t2.id);
    store.toggleTask(t3.id);

    const cleared = store.clearCompleted();
    assert.equal(cleared.ok, true);
    assert.equal(cleared.count, 2);
    assert.deepEqual(
      store.getTasks().map((t) => t.id),
      [t1.id]
    );

    const undone = store.undo();
    assert.equal(undone.ok, true);
    assert.equal(undone.restoredCount, 2);
    assert.equal(store.getTasks().length, 3);
  });

  it('фильтрует задачи по статусам all, active, completed', () => {
    const store = createStore();
    const a = store.addTask('Активная').task;
    const b = store.addTask('Выполненная').task;
    store.toggleTask(b.id);

    store.setFilter('all');
    assert.equal(store.getVisibleTasks().length, 2);

    store.setFilter('active');
    assert.deepEqual(
      store.getVisibleTasks().map((t) => t.id),
      [a.id]
    );

    store.setFilter('completed');
    assert.deepEqual(
      store.getVisibleTasks().map((t) => t.id),
      [b.id]
    );
  });

  it('выполняет регистронезависимый поиск с обрезкой пробелов', () => {
    const store = createStore();
    store.addTask('Проверить GitHub Pages');
    store.addTask('Сделать ревью CSS');
    store.addTask('Собрать презентацию PDF');

    store.setSearch('  github  ');
    assert.deepEqual(
      store.getVisibleTasks().map((t) => t.title),
      ['Проверить GitHub Pages']
    );

    store.setSearch('ПДФ');
    assert.equal(store.getVisibleTasks().length, 0);

    store.setSearch('pdf');
    assert.equal(store.getVisibleTasks().length, 1);
  });

  it('корректно сортирует в режимах newest, priority и active', () => {
    const store = createStore({ now: () => 5000 });
    const low = store.addTask('Низкая', 'low').task;
    const highDone = store.addTask('Высокая готовая', 'high').task;
    const normal = store.addTask('Обычная', 'normal').task;
    const highActive = store.addTask('Высокая активная', 'high').task;
    store.toggleTask(highDone.id);

    store.setSort('newest');
    assert.deepEqual(
      store.getVisibleTasks().map((t) => t.id),
      [highActive.id, normal.id, highDone.id, low.id]
    );

    store.setSort('priority');
    assert.deepEqual(
      store.getVisibleTasks().map((t) => t.id),
      [highActive.id, highDone.id, normal.id, low.id]
    );

    store.setSort('active');
    assert.deepEqual(
      store.getVisibleTasks().map((t) => t.id),
      [highActive.id, normal.id, low.id, highDone.id]
    );
  });

  it('загружает 4 примера задач с разными приоритетами и статусами', () => {
    const store = createStore();
    const res = store.loadSampleTasks();
    assert.equal(res.ok, true);
    assert.equal(store.getTasks().length, 4);

    const stats = store.getStats();
    assert.equal(stats.active, 3);
    assert.equal(stats.completed, 1);

    const priorities = new Set(store.getTasks().map((t) => t.priority));
    assert.deepEqual(priorities, new Set(['high', 'normal', 'low']));
  });

  it('replaceTasks заменяет список и очищает устаревший Undo-слот', () => {
    const store = createStore();
    const t1 = store.addTask('Локальная').task;
    store.deleteTask(t1.id);
    assert.equal(store.hasUndo(), true);

    store.replaceTasks([
      { id: 'ext-1', title: 'Из другой вкладки', completed: false, priority: 'high', createdAt: 10, updatedAt: 10 },
    ]);
    assert.equal(store.hasUndo(), false);
    assert.deepEqual(
      store.getTasks().map((t) => t.title),
      ['Из другой вкладки']
    );
  });

  it('importTasks заменяет список, сбрасывает фильтры и откатывается через Undo', () => {
    const store = createStore();
    store.addTask('Старая задача 1', 'high');
    store.addTask('Старая задача 2', 'low');
    store.setFilter('completed');
    store.setSearch('поиск');

    const imported = [
      { id: 'imp-1', title: 'Импорт 1', completed: false, priority: 'high', createdAt: 10, updatedAt: 10 },
      { id: 'imp-2', title: 'Импорт 2', completed: true, priority: 'normal', createdAt: 20, updatedAt: 20 },
    ];
    const res = store.importTasks(imported);
    assert.equal(res.ok, true);
    assert.equal(res.count, 2);
    assert.equal(store.getFilter(), 'all');
    assert.equal(store.getSearch(), '');
    assert.equal(store.hasUndo(), true);
    assert.deepEqual(
      store.getTasks().map((t) => t.id),
      ['imp-1', 'imp-2']
    );

    const undone = store.undo();
    assert.equal(undone.ok, true);
    assert.equal(undone.type, 'import');
    assert.deepEqual(
      store.getTasks().map((t) => t.title),
      ['Старая задача 2', 'Старая задача 1']
    );
  });
});

describe('storage.js: сериализация, валидация и отказоустойчивость', () => {
  it('сохраняет и загружает валидный список задач', () => {
    const mem = createMemoryStorage();
    const list = [
      { id: '1', title: 'Тест 1', completed: false, priority: 'high', createdAt: 100, updatedAt: 100 },
      { id: '2', title: 'Тест 2', completed: true, priority: 'low', createdAt: 200, updatedAt: 250 },
    ];

    const saved = saveTasks(list, mem);
    assert.equal(saved.ok, true);

    const loaded = loadTasks(mem);
    assert.equal(loaded.recovered, false);
    assert.deepEqual(loaded.tasks, list);
  });

  it('мягко восстанавливается после битого JSON и очищает ключ', () => {
    const mem = createMemoryStorage({ [STORAGE_KEY]: '{broken_json' });
    const loaded = loadTasks(mem);
    assert.equal(loaded.recovered, true);
    assert.equal(loaded.reason, 'invalid_json');
    assert.deepEqual(loaded.tasks, []);
    assert.equal(mem.getItem(STORAGE_KEY), null);
  });

  it('восстанавливается после подмены типа и неверной схемы', () => {
    for (const badRaw of ['null', '123', '"text"', '[]', '{"version":99,"tasks":[]}', '{"version":1,"tasks":"bad"}']) {
      const mem = createMemoryStorage({ [STORAGE_KEY]: badRaw });
      const loaded = loadTasks(mem);
      assert.equal(loaded.recovered, true);
      assert.equal(loaded.reason, 'invalid_schema');
      assert.deepEqual(loaded.tasks, []);
      assert.equal(mem.getItem(STORAGE_KEY), null);
    }
  });

  it('отфильтровывает битые элементы массива, дубликаты id и нормализует поля', () => {
    const payload = {
      version: 1,
      tasks: [
        { id: 'ok-1', title: '  Хорошая задача  ', completed: 1, priority: 'weird', createdAt: 10 },
        { id: 'ok-1', title: 'Дубликат ID', completed: false, priority: 'high' },
        { id: '', title: 'Пустой ID' },
        { id: 'bad-2', title: '   ' },
        null,
        42,
      ],
    };
    const mem = createMemoryStorage({ [STORAGE_KEY]: JSON.stringify(payload) });
    const loaded = loadTasks(mem);

    assert.equal(loaded.recovered, true);
    assert.equal(loaded.reason, 'partial_recovery');
    assert.equal(loaded.tasks.length, 1);
    assert.equal(loaded.tasks[0].id, 'ok-1');
    assert.equal(loaded.tasks[0].title, 'Хорошая задача');
    assert.equal(loaded.tasks[0].completed, true);
    assert.equal(loaded.tasks[0].priority, 'normal');

    const longSanitized = sanitizeTask({ id: 'long', title: 'z'.repeat(400), completed: false });
    assert.equal(longSanitized.title.length, 280);
  });

  it('перехватывает QuotaExceededError при записи без падения', () => {
    const brokenStorage = {
      setItem() {
        const err = new Error('Storage full');
        err.name = 'QuotaExceededError';
        throw err;
      },
    };
    const res = saveTasks([{ id: '1', title: 'X', completed: false, priority: 'normal', createdAt: 1, updatedAt: 1 }], brokenStorage);
    assert.equal(res.ok, false);
    assert.equal(res.error, 'quota_exceeded');
  });

  it('безопасно сохраняет и читает тему оформления', () => {
    const mem = createMemoryStorage();
    assert.equal(loadTheme(mem), null);
    assert.equal(saveTheme('dark', mem), true);
    assert.equal(loadTheme(mem), 'dark');
    assert.equal(saveTheme('neon', mem), false);
    assert.equal(mem.getItem(THEME_KEY), 'dark');
  });

  it('безопасно сохраняет и читает настройку звука (по умолчанию выкл)', () => {
    const mem = createMemoryStorage();
    assert.equal(loadSoundEnabled(mem), false);
    assert.equal(saveSoundEnabled(true, mem), true);
    assert.equal(loadSoundEnabled(mem), true);
    assert.equal(mem.getItem(SOUND_KEY), 'on');
    assert.equal(saveSoundEnabled(false, mem), true);
    assert.equal(loadSoundEnabled(mem), false);
    assert.equal(mem.getItem(SOUND_KEY), 'off');
  });

  it('serializeBackup и parseBackupJson корректно экспортируют и валидируют бэкап', () => {
    const rawList = [
      { id: 'b-1', title: 'Бэкап 1', completed: false, priority: 'high', createdAt: 10, updatedAt: 10 },
      { id: 'b-1', title: 'Дубликат', completed: false, priority: 'low', createdAt: 11, updatedAt: 11 },
      { id: 'b-2', title: 'Бэкап 2', completed: true, priority: 'low', createdAt: 20, updatedAt: 25 },
    ];
    const json = serializeBackup(rawList);
    const parsed = parseBackupJson(json);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.droppedCount, 0);
    assert.equal(parsed.tasks.length, 2);
    assert.equal(parsed.tasks[0].title, 'Бэкап 1');
    assert.equal(parsed.tasks[1].completed, true);
  });

  it('parseBackupJson отклоняет пустой файл, битый JSON, неверную схему и мусорный массив', () => {
    assert.deepEqual(parseBackupJson(''), { ok: false, error: 'empty_file' });
    assert.deepEqual(parseBackupJson('{broken'), { ok: false, error: 'invalid_json' });
    assert.deepEqual(parseBackupJson('{"version":2,"tasks":[]}'), { ok: false, error: 'invalid_schema' });
    assert.deepEqual(parseBackupJson('[]'), { ok: false, error: 'invalid_schema' });
    assert.deepEqual(parseBackupJson('{"version":1,"tasks":[null,{"id":""}]}'), {
      ok: false,
      error: 'invalid_tasks',
    });
  });

  it('parseBackupJson восстанавливает валидные записи из частично поврежденного бэкапа', () => {
    const mixed = JSON.stringify({
      version: 1,
      tasks: [
        { id: 'good-1', title: '  Валидная задача  ', completed: false, priority: 'high', createdAt: 1 },
        { id: 'bad-empty', title: '   ' },
        null,
      ],
    });
    const parsed = parseBackupJson(mixed);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.droppedCount, 2);
    assert.equal(parsed.tasks.length, 1);
    assert.equal(parsed.tasks[0].title, 'Валидная задача');
  });
});
