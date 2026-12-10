// Изолированный слой хранения состояния в localStorage с валидацией и защитой от сбоев.

export const STORAGE_KEY = 'todo_app_state_v1';
export const THEME_KEY = 'todo_app_theme_v1';
export const SOUND_KEY = 'todo_app_sound_v1';
export const SCHEMA_VERSION = 1;
export const MAX_TITLE_LENGTH = 280;

const VALID_PRIORITIES = new Set(['low', 'normal', 'high']);
const VALID_THEMES = new Set(['light', 'dark']);

function getDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Проверяет и нормализует объект задачи из внешнего источника.
 * Возвращает чистый объект или null, если запись непригодна.
 */
export function sanitizeTask(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
    return null;
  }
  if (typeof raw.title !== 'string') {
    return null;
  }

  const normalizedTitle = raw.title.trim().slice(0, MAX_TITLE_LENGTH);
  if (normalizedTitle.length === 0) {
    return null;
  }

  const now = Date.now();
  const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : now;
  const updatedAt = Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;

  return {
    id: raw.id.trim(),
    title: normalizedTitle,
    completed: Boolean(raw.completed),
    priority: VALID_PRIORITIES.has(raw.priority) ? raw.priority : 'normal',
    createdAt,
    updatedAt,
  };
}

/**
 * Безопасно читает список задач из localStorage.
 * При повреждении JSON или схемы мягко сбрасывает ключ и возвращает пустой список.
 */
export function loadTasks(storage = getDefaultStorage()) {
  if (!storage) {
    return { tasks: [], recovered: false };
  }

  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch (err) {
    console.warn('[storage] Не удалось прочитать localStorage:', err);
    return { tasks: [], recovered: true, reason: 'read_error' };
  }

  if (raw === null || raw === '') {
    return { tasks: [], recovered: false };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    console.warn('[storage] Обнаружен поврежденный JSON, состояние сброшено:', err);
    safeRemove(storage, STORAGE_KEY);
    return { tasks: [], recovered: true, reason: 'invalid_json' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.version !== SCHEMA_VERSION ||
    !Array.isArray(parsed.tasks)
  ) {
    console.warn('[storage] Невалидная схема данных, состояние сброшено.');
    safeRemove(storage, STORAGE_KEY);
    return { tasks: [], recovered: true, reason: 'invalid_schema' };
  }

  const seenIds = new Set();
  const cleanTasks = [];
  let droppedCount = 0;

  for (const item of parsed.tasks) {
    const clean = sanitizeTask(item);
    if (!clean || seenIds.has(clean.id)) {
      droppedCount += 1;
      continue;
    }
    seenIds.add(clean.id);
    cleanTasks.push(clean);
  }

  if (droppedCount > 0) {
    console.warn(`[storage] Отброшено некорректных записей: ${droppedCount}.`);
    saveTasks(cleanTasks, storage);
    return { tasks: cleanTasks, recovered: true, reason: 'partial_recovery' };
  }

  return { tasks: cleanTasks, recovered: false };
}

/**
 * Сохраняет список задач в localStorage с перехватом QuotaExceededError и иных сбоев.
 */
export function saveTasks(tasks, storage = getDefaultStorage()) {
  if (!storage) {
    return { ok: false, error: 'storage_unavailable' };
  }

  const payload = {
    version: SCHEMA_VERSION,
    updatedAt: Date.now(),
    tasks: Array.isArray(tasks) ? tasks : [],
  };

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err &&
      (err.name === 'QuotaExceededError' ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        err.code === 22 ||
        err.code === 1014);
    console.warn('[storage] Не удалось сохранить задачи:', err);
    return { ok: false, error: isQuota ? 'quota_exceeded' : 'write_error' };
  }
}

export function loadTheme(storage = getDefaultStorage()) {
  if (!storage) {
    return null;
  }
  try {
    const saved = storage.getItem(THEME_KEY);
    return VALID_THEMES.has(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveTheme(theme, storage = getDefaultStorage()) {
  if (!storage || !VALID_THEMES.has(theme)) {
    return false;
  }
  try {
    storage.setItem(THEME_KEY, theme);
    return true;
  } catch (err) {
    console.warn('[storage] Не удалось сохранить тему:', err);
    return false;
  }
}

export function loadSoundEnabled(storage = getDefaultStorage()) {
  if (!storage) {
    return false;
  }
  try {
    return storage.getItem(SOUND_KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveSoundEnabled(enabled, storage = getDefaultStorage()) {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
    return true;
  } catch (err) {
    console.warn('[storage] Не удалось сохранить настройку звука:', err);
    return false;
  }
}

function safeRemove(storage, key) {
  try {
    storage.removeItem(key);
  } catch {
    // Игнорируем ошибку очистки при недоступном хранилище.
  }
}

/**
 * Формирует читаемый JSON для резервного копирования задач.
 */
export function serializeBackup(tasks) {
  const cleanTasks = [];
  const seenIds = new Set();
  for (const item of Array.isArray(tasks) ? tasks : []) {
    const clean = sanitizeTask(item);
    if (clean && !seenIds.has(clean.id)) {
      seenIds.add(clean.id);
      cleanTasks.push(clean);
    }
  }

  return JSON.stringify(
    {
      version: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      tasks: cleanTasks,
    },
    null,
    2
  );
}

/**
 * Валидирует и разбирает JSON-файл резервной копии.
 * Не изменяет текущие данные при ошибке формата или схемы.
 */
export function parseBackupJson(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return { ok: false, error: 'empty_file' };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.version !== SCHEMA_VERSION ||
    !Array.isArray(parsed.tasks)
  ) {
    return { ok: false, error: 'invalid_schema' };
  }

  const seenIds = new Set();
  const cleanTasks = [];
  let droppedCount = 0;

  for (const item of parsed.tasks) {
    const clean = sanitizeTask(item);
    if (!clean || seenIds.has(clean.id)) {
      droppedCount += 1;
      continue;
    }
    seenIds.add(clean.id);
    cleanTasks.push(clean);
  }

  if (parsed.tasks.length > 0 && cleanTasks.length === 0) {
    return { ok: false, error: 'invalid_tasks' };
  }

  return { ok: true, tasks: cleanTasks, droppedCount };
}
