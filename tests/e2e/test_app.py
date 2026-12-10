"""Полный набор E2E-тестов приложения «Список задач» на Python Playwright."""

from __future__ import annotations

import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Browser, BrowserContext, Page, expect, sync_playwright

ROOT_DIR = Path(__file__).resolve().parents[2]


class ErrorCollector:
    """Отслеживает console.error, pageerror и неуспешные сетевые запросы."""

    def __init__(self) -> None:
        self.console_errors: list[str] = []
        self.page_errors: list[str] = []
        self.failed_requests: list[str] = []

    def attach(self, page: Page) -> None:
        page.on(
            "console",
            lambda msg: self.console_errors.append(msg.text) if msg.type == "error" else None,
        )
        page.on("pageerror", lambda err: self.page_errors.append(str(err)))
        page.on(
            "response",
            lambda resp: self.failed_requests.append(f"{resp.status} {resp.url}")
            if resp.status >= 400
            else None,
        )

    def assert_clean(self, label: str) -> None:
        assert not self.console_errors, f"[{label}] console.error: {self.console_errors}"
        assert not self.page_errors, f"[{label}] pageerror: {self.page_errors}"
        assert not self.failed_requests, f"[{label}] HTTP >= 400: {self.failed_requests}"


@contextmanager
def local_static_server(root_dir: Path):
    """Поднимает локальный http.server на свободном порту и чисто закрывает его."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]

    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
        cwd=str(root_dir),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    deadline = time.time() + 5.0
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                break
        except OSError:
            time.sleep(0.05)

    try:
        yield f"http://127.0.0.1:{port}/"
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()


def open_clean_context(
    browser: Browser,
    *,
    width: int,
    height: int,
    is_mobile: bool = False,
) -> tuple[BrowserContext, Page, ErrorCollector]:
    ctx = browser.new_context(
        viewport={"width": width, "height": height},
        is_mobile=is_mobile,
        has_touch=is_mobile,
        color_scheme="light",
    )
    page = ctx.new_page()
    collector = ErrorCollector()
    collector.attach(page)
    return ctx, page, collector


def add_task_ui(page: Page, text: str, priority: str | None = None, via_enter: bool = True) -> None:
    if priority:
        page.locator(f"#priority-picker [data-priority='{priority}']").click()
    inp = page.locator("#task-input")
    inp.fill(text)
    if via_enter:
        inp.press("Enter")
    else:
        page.locator("#add-task-btn").click()


def test_crud_with_reloads_across_viewports(browser: Browser, base_url: str) -> None:
    viewports = [
        ("desktop", 1440, 900, False),
        ("tablet", 768, 1024, False),
        ("mobile", 360, 740, True),
    ]
    for name, w, h, mobile in viewports:
        ctx, page, errors = open_clean_context(browser, width=w, height=h, is_mobile=mobile)
        try:
            page.goto(base_url, wait_until="networkidle")
            expect(page.locator("#empty-initial")).to_be_visible()
            expect(page.locator("#toolbar")).to_be_hidden()

            # 1. Создание + reload
            add_task_ui(page, f"Проверить {name} релиз", priority="high", via_enter=(not mobile))
            expect(page.locator(".task-item")).to_have_count(1)
            expect(page.locator(".task-title")).to_have_text(f"Проверить {name} релиз")
            expect(page.locator(".priority-badge")).to_contain_text("Высокий")

            page.reload(wait_until="networkidle")
            expect(page.locator(".task-item")).to_have_count(1)
            expect(page.locator(".task-title")).to_have_text(f"Проверить {name} релиз")

            # 2. Отметка выполнения + reload
            page.locator(".task-check").click()
            expect(page.locator(".task-item.is-completed")).to_have_count(1)
            expect(page.locator("#progress-percent")).to_have_text("100%")

            page.reload(wait_until="networkidle")
            expect(page.locator(".task-item.is-completed")).to_have_count(1)
            expect(page.locator("#progress-text")).to_have_text("Выполнено 1 из 1")

            # 3. Редактирование (текст + приоритет) + reload
            page.locator(".edit-btn").click()
            edit_input = page.locator(".edit-input")
            expect(edit_input).to_be_visible()
            edit_input.fill(f"Обновленная задача {name}")
            page.locator("[data-edit-priority='low']").click()
            page.locator(".edit-actions .btn-primary").click()

            expect(page.locator(".task-title")).to_have_text(f"Обновленная задача {name}")
            expect(page.locator(".priority-badge")).to_contain_text("Низкий")

            page.reload(wait_until="networkidle")
            expect(page.locator(".task-title")).to_have_text(f"Обновленная задача {name}")
            expect(page.locator(".priority-badge")).to_contain_text("Низкий")

            # 4. Удаление + reload
            page.locator(".delete-btn").click()
            expect(page.locator("#toast")).to_be_visible()
            expect(page.locator(".task-item")).to_have_count(0)

            page.reload(wait_until="networkidle")
            expect(page.locator(".task-item")).to_have_count(0)
            expect(page.locator("#empty-initial")).to_be_visible()

            errors.assert_clean(f"crud_{name}")
        finally:
            ctx.close()


def test_validation_and_char_counter(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        dialogs: list[str] = []
        page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
        page.goto(base_url, wait_until="networkidle")

        # Пустой ввод и пробелы
        page.locator("#add-task-btn").click()
        expect(page.locator("#input-error")).to_be_visible()
        expect(page.locator(".task-item")).to_have_count(0)
        assert not dialogs, "Не должно быть alert() при пустом вводе"

        page.locator("#task-input").fill("    ")
        page.locator("#task-input").press("Enter")
        expect(page.locator("#input-error")).to_be_visible()

        # Счетчик символов появляется от 220
        page.locator("#task-input").fill("а" * 100)
        expect(page.locator("#char-counter")).to_be_hidden()

        page.locator("#task-input").fill("а" * 225)
        expect(page.locator("#char-counter")).to_be_visible()
        expect(page.locator("#char-counter")).to_have_text("225 / 280")

        # Проверка отказа от пустого текста при редактировании + Esc
        add_task_ui(page, "Исходная задача")
        page.locator(".task-title").dblclick()
        page.locator(".edit-input").fill("   ")
        page.locator(".edit-input").press("Enter")
        expect(page.locator(".edit-error")).to_be_visible()
        page.locator(".edit-input").press("Escape")
        expect(page.locator(".task-title")).to_have_text("Исходная задача")

        errors.assert_clean("validation_and_counter")
    finally:
        ctx.close()


def test_undo_delete_and_clear_completed(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        page.goto(base_url, wait_until="networkidle")
        add_task_ui(page, "Задача 1", priority="high")
        add_task_ui(page, "Задача 2", priority="normal")
        add_task_ui(page, "Задача 3", priority="low")

        # Удаляем одну и отменяем через Undo
        page.locator(".task-item", has_text="Задача 2").locator(".delete-btn").click()
        expect(page.locator("#toast")).to_be_visible()
        expect(page.locator(".task-item")).to_have_count(2)

        page.locator("#toast-undo-btn").click()
        expect(page.locator(".task-item")).to_have_count(3)
        expect(page.locator(".task-item", has_text="Задача 2")).to_be_visible()

        page.reload(wait_until="networkidle")
        expect(page.locator(".task-item")).to_have_count(3)

        # Отмечаем две задачи и нажимаем «Очистить выполненные», затем Undo
        page.locator(".task-item", has_text="Задача 1").locator(".task-check").click()
        page.locator(".task-item", has_text="Задача 3").locator(".task-check").click()
        expect(page.locator("#clear-completed-btn")).to_be_visible()

        page.locator("#clear-completed-btn").click()
        expect(page.locator(".task-item")).to_have_count(1)
        expect(page.locator("#toast")).to_be_visible()

        page.locator("#toast-undo-btn").click()
        expect(page.locator(".task-item")).to_have_count(3)

        page.reload(wait_until="networkidle")
        expect(page.locator(".task-item")).to_have_count(3)
        expect(page.locator(".task-item.is-completed")).to_have_count(2)

        errors.assert_clean("undo")
    finally:
        ctx.close()


def test_samples_filters_search_sort_and_hotkeys(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        page.goto(base_url, wait_until="networkidle")
        page.locator("#load-samples-btn").click()
        expect(page.locator(".task-item")).to_have_count(4)
        expect(page.locator("#count-all")).to_have_text("4")
        expect(page.locator("#count-active")).to_have_text("3")
        expect(page.locator("#count-completed")).to_have_text("1")

        # Фильтры
        page.locator("[data-filter='active']").click()
        expect(page.locator(".task-item")).to_have_count(3)
        page.locator("[data-filter='completed']").click()
        expect(page.locator(".task-item")).to_have_count(1)
        page.locator("[data-filter='all']").click()
        expect(page.locator(".task-item")).to_have_count(4)

        # Горячая клавиша "/" вне полей ввода фокусирует поиск, Esc очищает
        page.locator(".app-title").click()
        page.keyboard.press("/")
        expect(page.locator("#search-input")).to_be_focused()
        page.keyboard.type("GitHub")
        expect(page.locator(".task-item")).to_have_count(1)
        expect(page.locator(".task-title")).to_contain_text("GitHub Pages")

        # Пустой результат поиска + сброс
        page.locator("#search-input").fill("несуществующийзапрос123")
        expect(page.locator("#empty-filtered")).to_be_visible()
        page.locator("#search-input").press("Escape")
        expect(page.locator("#search-input")).to_have_value("")
        expect(page.locator(".task-item")).to_have_count(4)

        # Сортировка по приоритету: первая задача с высоким приоритетом
        page.locator("#sort-select").select_option("priority")
        first_badge = page.locator(".task-item").first.locator(".priority-badge")
        expect(first_badge).to_contain_text("Высокий")

        # Сортировка «Сначала активные»: выполненная задача в конце
        page.locator("#sort-select").select_option("active")
        expect(page.locator(".task-item").last).to_have_class(
            "task-item is-completed"
        )

        errors.assert_clean("filters_search_sort")
    finally:
        ctx.close()


def test_theme_persistence(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        page.goto(base_url, wait_until="networkidle")
        assert page.evaluate("document.documentElement.dataset.theme") == "light"

        page.locator("#theme-toggle").click()
        assert page.evaluate("document.documentElement.dataset.theme") == "dark"

        page.reload(wait_until="networkidle")
        assert page.evaluate("document.documentElement.dataset.theme") == "dark"

        page.locator("#theme-toggle").click()
        assert page.evaluate("document.documentElement.dataset.theme") == "light"

        errors.assert_clean("theme")
    finally:
        ctx.close()


def test_cross_tab_sync(browser: Browser, base_url: str) -> None:
    ctx, page1, errors = open_clean_context(browser, width=1280, height=800)
    try:
        page2 = ctx.new_page()
        errors.attach(page2)

        page1.goto(base_url, wait_until="networkidle")
        page2.goto(base_url, wait_until="networkidle")

        add_task_ui(page1, "Синхронизация между вкладками", priority="high")
        expect(page2.locator(".task-item")).to_have_count(1)
        expect(page2.locator(".task-title")).to_have_text("Синхронизация между вкладками")

        page1.locator(".task-check").click()
        expect(page2.locator(".task-item.is-completed")).to_have_count(1)

        page1.locator("#theme-toggle").click()
        expect(page2.locator("html")).to_have_attribute("data-theme", "dark")

        errors.assert_clean("cross_tab_sync")
    finally:
        ctx.close()


def test_xss_safety(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        page.goto(base_url, wait_until="networkidle")
        payloads = [
            '<img src=x onerror="window.__xss=true">',
            '<script>window.__xss=true</script>',
        ]
        for payload in payloads:
            add_task_ui(page, payload)

        expect(page.locator(".task-item")).to_have_count(2)
        xss_triggered = page.evaluate("window.__xss")
        assert xss_triggered is None, f"XSS сработал: {xss_triggered}"

        titles = page.locator(".task-title").all_text_contents()
        for payload in payloads:
            assert payload in titles, f"Ожидался буквальный текст {payload}, получено {titles}"

        page.reload(wait_until="networkidle")
        assert page.evaluate("window.__xss") is None
        expect(page.locator(".task-item")).to_have_count(2)

        errors.assert_clean("xss")
    finally:
        ctx.close()


def test_stress_100_tasks_and_mobile_overflow_and_corrupted_storage(
    browser: Browser, base_url: str
) -> None:
    # 1. Инъекция битого JSON в localStorage до загрузки
    ctx, page, errors = open_clean_context(browser, width=360, height=740, is_mobile=True)
    try:
        page.add_init_script(
            """
            if (!sessionStorage.getItem('injected_once')) {
              localStorage.setItem('todo_app_state_v1', '{broken_json');
              sessionStorage.setItem('injected_once', '1');
            }
            """
        )
        page.goto(base_url, wait_until="networkidle")
        expect(page.locator("#empty-initial")).to_be_visible()

        # 2. Сверхдлинное слово 180 символов без пробелов + эмодзи на 360px
        long_word = ("СверхдлинноеСловоБезПробелов" * 7)[:180] + " 🚀🔥✅"
        add_task_ui(page, long_word, priority="high", via_enter=False)
        expect(page.locator(".task-item")).to_have_count(1)

        overflow_info = page.evaluate(
            "({scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth})"
        )
        assert (
            overflow_info["scrollWidth"] <= overflow_info["innerWidth"]
        ), f"Горизонтальный скролл на 360px: {overflow_info}"

        # 3. Проверка доступности: aria-label на иконочных кнопках и размер touch-целей >= 38px
        a11y_check = page.evaluate(
            """
            () => {
              const iconButtons = Array.from(document.querySelectorAll('.icon-btn, #theme-toggle, #sound-toggle, .task-check'));
              const missingLabels = iconButtons
                .filter((btn) => !btn.getAttribute('aria-label') || btn.getAttribute('aria-label').trim() === '')
                .map((btn) => btn.className || btn.id);

              const touchTargets = Array.from(
                document.querySelectorAll('.task-check, .icon-btn, #theme-toggle, #sound-toggle, #add-task-btn, .filter-btn')
              ).filter((el) => el.offsetParent !== null);

              const smallTargets = touchTargets
                .map((el) => {
                  const r = el.getBoundingClientRect();
                  return { id: el.id || el.className, w: Math.round(r.width), h: Math.round(r.height) };
                })
                .filter((t) => t.w < 38 || t.h < 38);

              return { missingLabels, smallTargets };
            }
            """
        )
        assert not a11y_check["missingLabels"], f"Нет aria-label: {a11y_check['missingLabels']}"
        assert not a11y_check["smallTargets"], f"Слишком мелкие кнопки на 360px: {a11y_check['smallTargets']}"

        errors.assert_clean("mobile_edge_and_a11y")
    finally:
        ctx.close()

    # 4. Стресс-тест: 100 задач подряд на десктопе
    ctx_s, page_s, errors_s = open_clean_context(browser, width=1440, height=900)
    try:
        page_s.goto(base_url, wait_until="networkidle")
        started = time.time()
        for i in range(1, 101):
            page_s.locator("#task-input").fill(f"Стресс-задача #{i}")
            page_s.locator("#task-input").press("Enter")
        elapsed = time.time() - started

        expect(page_s.locator(".task-item")).to_have_count(100)
        expect(page_s.locator("#count-all")).to_have_text("100")

        page_s.locator("#search-input").fill("#77")
        expect(page_s.locator(".task-item")).to_have_count(1)
        page_s.locator("#search-clear").click()
        expect(page_s.locator(".task-item")).to_have_count(100)

        page_s.reload(wait_until="networkidle")
        expect(page_s.locator(".task-item")).to_have_count(100)
        assert elapsed < 25.0, f"Добавление 100 задач заняло слишком долго: {elapsed:.2f}s"

        errors_s.assert_clean("stress_100")
    finally:
        ctx_s.close()


def test_shortcuts_modal_and_smart_focus(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        page.goto(base_url, wait_until="networkidle")

        # Открытие модалки горячих клавиш по "?" вне полей ввода
        page.locator(".app-title").click()
        page.keyboard.press("?")
        expect(page.locator("#shortcuts-modal")).to_be_visible()
        expect(page.locator("#shortcuts-close-btn")).to_be_focused()

        # Закрытие по Esc
        page.keyboard.press("Escape")
        expect(page.locator("#shortcuts-modal")).to_be_hidden()

        # Открытие кликом по кнопке "?" в футере и закрытие кликом по фону с возвратом фокуса
        page.locator("#shortcuts-btn").click()
        expect(page.locator("#shortcuts-modal")).to_be_visible()
        page.locator("#shortcuts-modal").click(position={"x": 10, "y": 10})
        expect(page.locator("#shortcuts-modal")).to_be_hidden()
        expect(page.locator("#shortcuts-btn")).to_be_focused()

        # Умный перенос фокуса при удалении задачи: на следующую задачу, затем в #task-input
        add_task_ui(page, "Первая для фокуса")
        add_task_ui(page, "Вторая для фокуса")
        expect(page.locator(".task-item")).to_have_count(2)

        # Удаляем верхнюю ("Вторая для фокуса") -> фокус должен перейти на оставшийся чекбокс
        page.locator(".task-item").first.locator(".delete-btn").click()
        expect(page.locator(".task-item")).to_have_count(1)
        expect(page.locator(".task-item").first.locator(".task-check")).to_be_focused()

        # Удаляем последнюю задачу -> фокус должен перейти в поле ввода #task-input
        page.locator(".task-item").first.locator(".delete-btn").click()
        expect(page.locator(".task-item")).to_have_count(0)
        expect(page.locator("#task-input")).to_be_focused()

        errors.assert_clean("shortcuts_and_focus")
    finally:
        ctx.close()


def test_circular_progress_live_date_and_sound(browser: Browser, base_url: str) -> None:
    ctx, page, errors = open_clean_context(browser, width=1440, height=900)
    try:
        page.goto(base_url, wait_until="networkidle")

        # 1. Живая дата в шапке через Intl.DateTimeFormat('ru-RU')
        date_text = page.locator("#current-date").inner_text().strip()
        assert len(date_text) >= 8 and "," in date_text, f"Неожиданный формат живой даты: {date_text!r}"

        # 2. Звук по умолчанию выключен, переключение сохраняется после reload
        sound_btn = page.locator("#sound-toggle")
        expect(sound_btn).to_have_attribute("aria-pressed", "false")
        sound_btn.click()
        expect(sound_btn).to_have_attribute("aria-pressed", "true")

        page.reload(wait_until="networkidle")
        expect(page.locator("#sound-toggle")).to_have_attribute("aria-pressed", "true")
        page.locator("#sound-toggle").click()
        expect(page.locator("#sound-toggle")).to_have_attribute("aria-pressed", "false")

        # 3. Круговой SVG-прогресс и статус 100% «Все задачи закрыты»
        add_task_ui(page, "Первая задача прогресса", priority="high")
        add_task_ui(page, "Вторая задача прогресса", priority="normal")

        track = page.locator("#progress-track")
        ring_fg = page.locator("#progress-ring-fg")
        badge = page.locator("#progress-done-badge")

        expect(track).to_have_attribute("role", "progressbar")
        expect(track).to_have_attribute("aria-valuenow", "0")
        expect(page.locator("#progress-percent")).to_have_text("0%")
        expect(badge).to_be_hidden()

        offset_0 = float(ring_fg.evaluate("el => parseFloat(el.style.strokeDashoffset)"))
        assert offset_0 > 200.0, f"Ожидался полный dashoffset при 0%, получено {offset_0}"

        # Выполняем 1 из 2 -> 50%
        page.locator(".task-item").first.locator(".task-check").click()
        expect(track).to_have_attribute("aria-valuenow", "50")
        expect(page.locator("#progress-percent")).to_have_text("50%")
        expect(badge).to_be_hidden()
        offset_50 = float(ring_fg.evaluate("el => parseFloat(el.style.strokeDashoffset)"))
        assert 95.0 < offset_50 < 112.0, f"Ожидался половинный dashoffset при 50%, получено {offset_50}"

        # Выполняем 2 из 2 -> 100% + плашка «Все задачи закрыты»
        page.locator(".task-item").last.locator(".task-check").click()
        expect(track).to_have_attribute("aria-valuenow", "100")
        expect(page.locator("#progress-percent")).to_have_text("100%")
        expect(badge).to_be_visible()
        expect(badge).to_have_text("Все задачи закрыты")
        expect(page.locator("#progress-status")).to_contain_text("выполнены")
        offset_100 = float(ring_fg.evaluate("el => parseFloat(el.style.strokeDashoffset)"))
        assert offset_100 < 1.0, f"Ожидался нулевой dashoffset при 100%, получено {offset_100}"

        # Снимаем отметку -> плашка снова скрывается
        page.locator(".task-item").first.locator(".task-check").click()
        expect(track).to_have_attribute("aria-valuenow", "50")
        expect(badge).to_be_hidden()

        errors.assert_clean("circular_progress_date_sound")
    finally:
        ctx.close()


def main() -> int:
    tests = [
        ("CRUD + reload (Desktop / Tablet / Mobile)", test_crud_with_reloads_across_viewports),
        ("Валидация пустых задач и счетчик символов", test_validation_and_char_counter),
        ("Undo при удалении и очистке выполненных", test_undo_delete_and_clear_completed),
        ("Примеры, фильтры, поиск, сортировка и горячие клавиши", test_samples_filters_search_sort_and_hotkeys),
        ("Переключение и сохранение темы", test_theme_persistence),
        ("Межвкладочная синхронизация (storage event)", test_cross_tab_sync),
        ("Защита от XSS-инъекций", test_xss_safety),
        ("Битый localStorage, 360px overflow, A11y и 100 задач", test_stress_100_tasks_and_mobile_overflow_and_corrupted_storage),
        ("Модалка горячих клавиш (?) и умный перенос фокуса", test_shortcuts_modal_and_smart_focus),
        ("Круговой SVG-прогресс, статус 100%, живая дата и звук", test_circular_progress_live_date_and_sound),
    ]

    passed = 0
    with local_static_server(ROOT_DIR) as base_url:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                for label, fn in tests:
                    t0 = time.time()
                    fn(browser, base_url)
                    dt = time.time() - t0
                    passed += 1
                    print(f"[PASS] {label} ({dt:.2f}s)")
            finally:
                browser.close()

    print(f"\nE2E SUMMARY: {passed}/{len(tests)} passed, 0 errors")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
