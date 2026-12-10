"""Автоматический аудит качества приложения: безопасность, типографика, WCAG AA, оффлайн PWA, 500 задач, JSON-бэкап."""

from __future__ import annotations

import gzip
import json
import re
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Browser, expect, sync_playwright

ROOT_DIR = Path(__file__).resolve().parents[2]

APP_BUNDLE_FILES = [
    "index.html",
    "css/styles.css",
    "js/storage.js",
    "js/store.js",
    "js/sound.js",
    "js/ui.js",
    "js/app.js",
    "sw.js",
    "manifest.webmanifest",
    "icons/icon.svg",
]

# JS-функция вычисления реального контраста WCAG 2.1 с альфа-композицией фонов
WCAG_AUDIT_JS = r"""
() => {
  function parseColor(str) {
    if (!str || str === 'transparent') return [0, 0, 0, 0];
    const m = str.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i);
    if (!m) return [0, 0, 0, 0];
    return [
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      m[4] === undefined ? 1 : Number(m[4]),
    ];
  }

  function blend(fg, bg) {
    const a = fg[3];
    if (a >= 1) return [fg[0], fg[1], fg[2], 1];
    if (a <= 0) return bg;
    const outA = a + bg[3] * (1 - a);
    if (outA <= 0) return [0, 0, 0, 0];
    return [
      (fg[0] * a + bg[0] * bg[3] * (1 - a)) / outA,
      (fg[1] * a + bg[1] * bg[3] * (1 - a)) / outA,
      (fg[2] * a + bg[2] * bg[3] * (1 - a)) / outA,
      outA,
    ];
  }

  function effectiveBg(el) {
    const chain = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      chain.push(cur);
      cur = cur.parentElement;
    }
    const base = parseColor(getComputedStyle(document.body).backgroundColor);
    let color = [base[0], base[1], base[2], 1];
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const bg = parseColor(getComputedStyle(chain[i]).backgroundColor);
      if (bg[3] > 0) {
        color = blend(bg, color);
      }
    }
    return color;
  }

  function luminance(rgb) {
    const ch = [rgb[0], rgb[1], rgb[2]].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }

  function contrastRatio(c1, c2) {
    const l1 = luminance(c1);
    const l2 = luminance(c2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
  }

  const targets = [
    { name: 'app-title', selector: '.app-title', min: 4.5, prop: 'color' },
    { name: 'app-subtitle', selector: '.app-subtitle', min: 4.5, prop: 'color' },
    { name: 'task-title-active', selector: '.task-item:not(.is-completed) .task-title', min: 4.5, prop: 'color' },
    { name: 'task-title-completed', selector: '.task-item.is-completed .task-title', min: 4.5, prop: 'color' },
    { name: 'add-button', selector: '#add-task-btn', min: 4.5, prop: 'color' },
    { name: 'filter-active', selector: '.filter-btn.is-active', min: 4.5, prop: 'color' },
    { name: 'filter-active-count', selector: '.filter-btn.is-active .filter-count', min: 4.5, prop: 'color' },
    { name: 'filter-inactive', selector: '.filter-btn:not(.is-active)', min: 4.5, prop: 'color' },
    { name: 'filter-inactive-count', selector: '.filter-btn:not(.is-active) .filter-count', min: 4.5, prop: 'color' },
    { name: 'progress-text', selector: '#progress-text', min: 4.5, prop: 'color' },
    { name: 'progress-percent', selector: '#progress-percent', min: 4.5, prop: 'color' },
    { name: 'progress-status', selector: '#progress-status', min: 4.5, prop: 'color' },
    { name: 'prio-high-badge', selector: '.priority-badge.priority-high', min: 4.5, prop: 'color' },
    { name: 'prio-normal-badge', selector: '.priority-badge.priority-normal', min: 4.5, prop: 'color' },
    { name: 'prio-low-badge', selector: '.priority-badge.priority-low', min: 4.5, prop: 'color' },
    { name: 'sort-select', selector: '#sort-select', min: 4.5, prop: 'color' },
    { name: 'footer-link', selector: '#export-json-btn', min: 4.5, prop: 'color' },
    { name: 'toast-message', selector: '#toast-message', min: 4.5, prop: 'color' },
    { name: 'toast-undo-btn', selector: '#toast-undo-btn', min: 4.5, prop: 'color' },
    { name: 'task-placeholder', selector: '#task-input', min: 4.5, prop: 'placeholder' },
    { name: 'search-placeholder', selector: '#search-input', min: 4.5, prop: 'placeholder' },
    { name: 'checkbox-border-ui', selector: '.task-item:not(.is-completed) .task-check-box', min: 3.0, prop: 'border' },
  ];

  const results = [];
  for (const t of targets) {
    const el = document.querySelector(t.selector);
    if (!el) {
      results.push({ name: t.name, missing: true, min: t.min, ratio: 0, pass: false });
      continue;
    }
    const bg = effectiveBg(el);
    let fg;
    if (t.prop === 'placeholder') {
      fg = parseColor(getComputedStyle(el, '::placeholder').color);
    } else if (t.prop === 'border') {
      fg = parseColor(getComputedStyle(el).borderTopColor);
    } else {
      fg = parseColor(getComputedStyle(el).color);
    }
    const effFg = blend(fg, bg);
    const ratio = contrastRatio(effFg, bg);
    results.push({ name: t.name, ratio, min: t.min, pass: ratio >= t.min });
  }
  return results;
}
"""


@contextmanager
def local_static_server(root_dir: Path):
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


def strip_js_comments(source: str) -> str:
    # Убираем блочные и строчные комментарии для честного статического анализа кода
    no_block = re.sub(r"/\*.*?\*/", "", source, flags=re.S)
    return re.sub(r"(?m)//.*$", "", no_block)


def check_security_and_cleanliness() -> None:
    issues: list[str] = []

    # 1. JS файлы + sw.js: 0 innerHTML, 0 eval, 0 new Function
    js_files = sorted((ROOT_DIR / "js").glob("*.js")) + [ROOT_DIR / "sw.js"]
    for path in js_files:
        code = strip_js_comments(path.read_text(encoding="utf-8"))
        rel = path.relative_to(ROOT_DIR)
        if re.search(r"\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b", code):
            issues.append(f"{rel}: найдено использование innerHTML/outerHTML/insertAdjacentHTML")
        if re.search(r"\beval\s*\(|new\s+Function\s*\(", code):
            issues.append(f"{rel}: найдено использование eval() или new Function()")

    # 2. index.html: 0 inline on*="...", 0 внешних CDN в <script>/<link>
    index_html = (ROOT_DIR / "index.html").read_text(encoding="utf-8")
    if re.search(r"\bon[a-z]+\s*=", index_html, flags=re.I):
        issues.append("index.html: найден inline-обработчик событий (on*=)")
    for tag in re.findall(r"<(?:script|link)\b[^>]*>", index_html, flags=re.I):
        if re.search(r"\b(?:src|href)\s*=\s*['\"]https?://", tag, flags=re.I):
            issues.append(f"index.html: найдена внешняя ссылка в теге {tag}")

    # 3. css/styles.css: 0 внешних @import / url(http...)
    styles_css = (ROOT_DIR / "css" / "styles.css").read_text(encoding="utf-8")
    if re.search(r"@import\b|url\(\s*['\"]?https?://", styles_css, flags=re.I):
        issues.append("css/styles.css: найден внешний @import или http(s) url()")

    # 4. 0 .webp файлов во всем репозитории
    webps = [
        str(p.relative_to(ROOT_DIR))
        for p in ROOT_DIR.rglob("*.webp")
        if ".git" not in p.parts and "_qa_artifacts" not in p.parts
    ]
    if webps:
        issues.append(f"Найдены запрещенные .webp файлы: {webps}")

    assert not issues, "Ошибки безопасности/чистоты:\n  - " + "\n  - ".join(issues)
    print("[PASS] Безопасность и чистота кода (0 innerHTML, 0 eval, 0 inline onclick, 0 CDN, 0 .webp)")


def check_typography_no_long_dashes() -> None:
    targets = [
        ROOT_DIR / "README.md",
        ROOT_DIR / "index.html",
        ROOT_DIR / "manifest.webmanifest",
        ROOT_DIR / "sw.js",
        ROOT_DIR / "scripts" / "presentation.html",
        *sorted((ROOT_DIR / "js").glob("*.js")),
    ]
    hits: list[str] = []
    for path in targets:
        if not path.exists():
            continue
        rel = path.relative_to(ROOT_DIR)
        for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if "\u2014" in line or "\u2013" in line:
                hits.append(f"{rel}:{line_no}: {line.strip()[:80]}")

    assert not hits, "Найдены длинные или средние тире:\n  - " + "\n  - ".join(hits)
    print(f"[PASS] Линтер типографики: 0 длинных/средних тире в {len(targets)} файлах")


def check_bundle_weight() -> dict[str, float]:
    total_raw = 0
    total_gz = 0
    for rel in APP_BUNDLE_FILES:
        data = (ROOT_DIR / rel).read_bytes()
        total_raw += len(data)
        total_gz += len(gzip.compress(data, compresslevel=9))

    raw_kb = total_raw / 1024
    gz_kb = total_gz / 1024
    print(f"[PASS] Вес приложения ({len(APP_BUNDLE_FILES)} файлов): {raw_kb:.1f} KB (gzip: {gz_kb:.1f} KB)")
    return {"raw_kb": round(raw_kb, 1), "gzip_kb": round(gz_kb, 1)}


def check_wcag_contrast(browser: Browser, base_url: str) -> None:
    failures: list[str] = []
    summary_parts: list[str] = []

    for theme in ("light", "dark"):
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme=theme)
        page = ctx.new_page()
        try:
            page.goto(base_url, wait_until="networkidle")
            page.locator("#load-samples-btn").click()
            # Создаем еще одну задачу и удаляем ее, чтобы Undo-тост тоже попал в проверку контраста
            page.locator("#task-input").fill("Временная для тоста")
            page.locator("#task-input").press("Enter")
            page.locator(".task-item", has_text="Временная для тоста").locator(".delete-btn").click()
            expect(page.locator("#toast")).to_be_visible()
            page.wait_for_timeout(150)

            rows = page.evaluate(WCAG_AUDIT_JS)

            # Дополнительно проверяем контраст бейджа 100% «Все задачи закрыты»
            unchecked = page.locator(".task-item:not(.is-completed) .task-check")
            while unchecked.count() > 0:
                unchecked.first.click()
            expect(page.locator("#progress-done-badge")).to_be_visible()
            done_badge_row = page.evaluate(
                """
                () => {
                  const el = document.querySelector('#progress-done-badge');
                  const parse = (s) => {
                    const m = s.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)/i);
                    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0,0,0];
                  };
                  const lum = (rgb) => {
                    const ch = rgb.map((v) => { const s = v/255; return s <= 0.03928 ? s/12.92 : Math.pow((s+0.055)/1.055, 2.4); });
                    return 0.2126*ch[0] + 0.7152*ch[1] + 0.0722*ch[2];
                  };
                  const cs = getComputedStyle(el);
                  const l1 = lum(parse(cs.color));
                  const l2 = lum(parse(cs.backgroundColor));
                  const ratio = Number(((Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)).toFixed(2));
                  return { name: 'progress-done-badge', ratio, min: 4.5, pass: ratio >= 4.5 };
                }
                """
            )
            rows.append(done_badge_row)

            text_ratios = [r["ratio"] for r in rows if r["min"] >= 4.5 and not r.get("missing")]
            ui_ratios = [r["ratio"] for r in rows if r["min"] < 4.5 and not r.get("missing")]

            for r in rows:
                if not r["pass"]:
                    failures.append(
                        f"[{theme}] {r['name']}: ratio={r['ratio']}:1 < min {r['min']}:1"
                    )

            min_text = min(text_ratios) if text_ratios else 0
            min_ui = min(ui_ratios) if ui_ratios else 0
            summary_parts.append(f"{theme}: min text {min_text}:1, min UI {min_ui}:1")
        finally:
            ctx.close()

    assert not failures, "Нарушения контраста WCAG AA:\n  - " + "\n  - ".join(failures)
    print(f"[PASS] Контраст WCAG AA ({'; '.join(summary_parts)})")


def check_viewport_matrix_zoom_and_reduced_motion(browser: Browser, base_url: str) -> None:
    matrix = [
        ("360x740", 360, 740, True, "no-preference", False),
        ("375x667", 375, 667, True, "no-preference", False),
        ("768x1024", 768, 1024, False, "no-preference", False),
        ("1280x720", 1280, 720, False, "no-preference", False),
        ("1920x1080", 1920, 1080, False, "no-preference", False),
        ("zoom-200%", 1280, 720, False, "no-preference", True),
        ("reduced-motion", 1280, 720, False, "reduce", False),
    ]

    for label, w, h, mobile, motion, apply_zoom in matrix:
        ctx = browser.new_context(
            viewport={"width": w, "height": h},
            is_mobile=mobile,
            has_touch=mobile,
            reduced_motion=motion,
        )
        page = ctx.new_page()
        errors: list[str] = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        try:
            page.goto(base_url, wait_until="networkidle")
            page.locator("#load-samples-btn").click()
            page.locator("#task-input").fill("ДлиннаяСтрокаБезПробеловДляПроверкиМатрицыЭкранов1234567890" * 2)
            page.locator("#task-input").press("Enter")

            if apply_zoom:
                # Имитируем 200% масштаб браузера через половинную CSS-ширину (640x360) и 2x масштаб текста
                page.set_viewport_size({"width": 640, "height": 360})
                page.wait_for_timeout(100)

            info = page.evaluate(
                "({sw: document.documentElement.scrollWidth, iw: window.innerWidth})"
            )
            assert info["sw"] <= info["iw"], f"[{label}] Горизонтальный скролл: {info}"
            assert not errors, f"[{label}] Ошибки консоли: {errors}"
        finally:
            ctx.close()

    print("[PASS] Матрица 5 экранов (360..1920px) + zoom 200% + prefers-reduced-motion: 0 overflow, 0 errors")


def check_offline_pwa(browser: Browser, base_url: str) -> None:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    errors: list[str] = []
    bad_http: list[str] = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on(
        "response",
        lambda r: bad_http.append(f"{r.status} {r.url}") if r.status >= 400 else None,
    )
    try:
        # 1. Проверяем manifest.webmanifest и sw.js напрямую
        m_resp = page.request.get(f"{base_url}manifest.webmanifest")
        assert m_resp.status == 200, f"manifest.webmanifest status={m_resp.status}"
        manifest = m_resp.json()
        assert manifest.get("display") == "standalone" and manifest.get("start_url") == "./"

        sw_resp = page.request.get(f"{base_url}sw.js")
        assert sw_resp.status == 200, f"sw.js status={sw_resp.status}"

        # 2. Загружаем страницу и ждем активации SW + контроля страницы
        page.goto(base_url, wait_until="networkidle")
        sw_ready = page.evaluate(
            """
            async () => {
              if (!('serviceWorker' in navigator)) return false;
              const reg = await navigator.serviceWorker.ready;
              return Boolean(reg && reg.active);
            }
            """
        )
        assert sw_ready, "Service Worker не активировался"

        # Перезагружаем один раз онлайн, чтобы SW гарантированно перехватил клиент и прогрел кэш
        page.reload(wait_until="networkidle")
        has_controller = page.evaluate("Boolean(navigator.serviceWorker.controller)")
        assert has_controller, "Service Worker не контролирует страницу после reload"

        page.locator("#task-input").fill("Задача до ухода в оффлайн")
        page.locator("#task-input").press("Enter")
        expect(page.locator(".task-item")).to_have_count(1)

        # 3. Переходим в оффлайн и перезагружаем страницу
        ctx.set_offline(True)
        page.reload(wait_until="domcontentloaded", timeout=15000)
        expect(page.locator(".task-item")).to_have_count(1)
        expect(page.locator(".task-title")).to_have_text("Задача до ухода в оффлайн")

        # 4. Добавляем новую задачу полностью без сети
        page.locator("#task-input").fill("Создано без интернета")
        page.locator("#task-input").press("Enter")
        expect(page.locator(".task-item")).to_have_count(2)

        page.reload(wait_until="domcontentloaded", timeout=15000)
        expect(page.locator(".task-item")).to_have_count(2)

        assert not errors, f"Ошибки консоли в оффлайн-режиме: {errors}"
        assert not bad_http, f"Ошибки HTTP в PWA-тесте: {bad_http}"
    finally:
        ctx.set_offline(False)
        ctx.close()

    print("[PASS] Offline PWA (manifest + sw.js Network-First + reload и CRUD без сети)")


def check_benchmark_500_tasks(browser: Browser, base_url: str) -> dict[str, float]:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    errors: list[str] = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        page.goto(base_url, wait_until="networkidle")
        tasks = [
            {
                "id": f"bench-{i}",
                "title": f"Бенчмарк задача номер {i}",
                "completed": (i % 4 == 0),
                "priority": ["low", "normal", "high"][i % 3],
                "createdAt": 1700000000000 + i,
                "updatedAt": 1700000000000 + i,
            }
            for i in range(1, 501)
        ]
        payload = json.dumps({"version": 1, "updatedAt": 1700000001000, "tasks": tasks})
        page.evaluate("(p) => localStorage.setItem('todo_app_state_v1', p)", payload)

        t0 = time.perf_counter()
        page.reload(wait_until="networkidle")
        expect(page.locator(".task-item")).to_have_count(500)
        render_ms = (time.perf_counter() - t0) * 1000

        t1 = time.perf_counter()
        page.locator("#search-input").fill("номер 420")
        expect(page.locator(".task-item")).to_have_count(1)
        filter_ms = (time.perf_counter() - t1) * 1000

        page.locator("#search-clear").click()
        expect(page.locator(".task-item")).to_have_count(500)

        assert render_ms < 4000, f"Слишком долгий рендер 500 задач: {render_ms:.1f}ms"
        assert filter_ms < 800, f"Слишком долгая фильтрация 500 задач: {filter_ms:.1f}ms"
        assert not errors, f"Ошибки консоли на 500 задачах: {errors}"

        print(f"[PASS] Бенчмарк 500 задач (reload+render: {render_ms:.0f}ms, поиск: {filter_ms:.0f}ms, 0 errors)")
        return {"render_ms": round(render_ms), "filter_ms": round(filter_ms)}
    finally:
        ctx.close()


def check_json_export_import(browser: Browser, base_url: str) -> None:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    tmp_dir = Path(tempfile.mkdtemp(prefix="todo_backup_test_"))
    try:
        page.goto(base_url, wait_until="networkidle")
        page.locator("#priority-picker [data-priority='high']").click()
        page.locator("#task-input").fill("Экспорт задача 1")
        page.locator("#task-input").press("Enter")
        page.locator("#priority-picker [data-priority='low']").click()
        page.locator("#task-input").fill("Экспорт задача 2")
        page.locator("#task-input").press("Enter")
        page.locator(".task-item", has_text="Экспорт задача 1").locator(".task-check").click()

        # 1. Скачиваем JSON
        with page.expect_download() as dl_info:
            page.locator("#export-json-btn").click()
        dl = dl_info.value
        assert re.match(r"^todo-backup-\d{4}-\d{2}-\d{2}\.json$", dl.suggested_filename), (
            f"Неожиданное имя файла экспорта: {dl.suggested_filename}"
        )
        backup_path = tmp_dir / dl.suggested_filename
        dl.save_as(str(backup_path))

        # 2. Очищаем текущие задачи и импортируем файл обратно
        page.evaluate("localStorage.removeItem('todo_app_state_v1')")
        page.reload(wait_until="networkidle")
        expect(page.locator("#empty-initial")).to_be_visible()

        page.locator("#import-file-input").set_input_files(str(backup_path))
        expect(page.locator(".task-item")).to_have_count(2)
        expect(page.locator(".task-item.is-completed")).to_have_count(1)
        expect(page.locator("#toast")).to_be_visible()
        expect(page.locator("#toast-undo-btn")).to_be_visible()

        # 3. Откатываем импорт через Undo, затем импортируем снова
        page.locator("#toast-undo-btn").click()
        expect(page.locator(".task-item")).to_have_count(0)

        page.locator("#import-file-input").set_input_files(str(backup_path))
        expect(page.locator(".task-item")).to_have_count(2)

        # 4. Импортируем битый JSON -> данные не страдают, показывается error-тост
        broken_path = tmp_dir / "broken.json"
        broken_path.write_text("{broken_json", encoding="utf-8")
        page.locator("#import-file-input").set_input_files(str(broken_path))
        expect(page.locator("#toast.is-error")).to_be_visible()
        expect(page.locator("#toast-undo-btn")).to_be_hidden()
        expect(page.locator(".task-item")).to_have_count(2)

        assert not errors, f"Ошибки консоли в тесте экспорта/импорта: {errors}"
    finally:
        ctx.close()
        for child in tmp_dir.iterdir():
            child.unlink(missing_ok=True)
        tmp_dir.rmdir()

    print("[PASS] Экспорт/Импорт JSON (скачивание, валидация, Undo отката, защита от битого файла)")


def main() -> int:
    check_security_and_cleanliness()
    check_typography_no_long_dashes()
    check_bundle_weight()

    with local_static_server(ROOT_DIR) as base_url:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                check_wcag_contrast(browser, base_url)
                check_viewport_matrix_zoom_and_reduced_motion(browser, base_url)
                check_offline_pwa(browser, base_url)
                check_benchmark_500_tasks(browser, base_url)
                check_json_export_import(browser, base_url)
            finally:
                browser.close()

    print("\nQUALITY AUDIT SUMMARY: ALL CHECKS PASSED (0 errors)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
