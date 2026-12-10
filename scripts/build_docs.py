"""Воспроизводимый генератор документации: скриншоты, 4-слайдовый PDF и видео-инструкция."""

from __future__ import annotations

import base64
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Locator, Page, sync_playwright

ROOT_DIR = Path(__file__).resolve().parents[1]
DOCS_DIR = ROOT_DIR / "docs"
SHOTS_DIR = DOCS_DIR / "screenshots"
QA_PDF_DIR = ROOT_DIR / "_qa_artifacts" / "pdf_check"
TEMPLATE_PATH = ROOT_DIR / "scripts" / "presentation.html"

DEMO_OVERLAY_SCRIPT = r"""
(() => {
  if (window.__demoOverlayInstalled) return;
  window.__demoOverlayInstalled = true;

  function ensureOverlay() {
    if (!document.body) return;

    if (!document.getElementById('__demo_style')) {
      const style = document.createElement('style');
      style.id = '__demo_style';
      style.textContent = `
        #__demo_cursor {
          position: fixed;
          left: -60px;
          top: -60px;
          width: 24px;
          height: 24px;
          margin-left: -12px;
          margin-top: -12px;
          border-radius: 50%;
          border: 2.5px solid #3f6a58;
          background: rgba(63, 106, 88, 0.22);
          box-shadow: 0 2px 10px rgba(63, 106, 88, 0.32);
          pointer-events: none;
          z-index: 99999;
          transition: transform 110ms ease, background-color 110ms ease;
        }
        #__demo_cursor.is-clicking {
          transform: scale(0.74);
          background: rgba(63, 106, 88, 0.48);
        }
        .__demo_ripple {
          position: fixed;
          width: 28px;
          height: 28px;
          margin-left: -14px;
          margin-top: -14px;
          border-radius: 50%;
          border: 2px solid #3f6a58;
          pointer-events: none;
          z-index: 99998;
          animation: __demo_ripple_anim 420ms ease-out forwards;
        }
        @keyframes __demo_ripple_anim {
          from { transform: scale(0.6); opacity: 0.9; }
          to { transform: scale(2.1); opacity: 0; }
        }
        #__demo_caption {
          position: fixed;
          left: 20px;
          bottom: 20px;
          max-width: 380px;
          padding: 10px 14px;
          border-radius: 12px;
          background: rgba(38, 37, 34, 0.92);
          color: #faf8f4;
          border: 1px solid rgba(250, 248, 244, 0.14);
          box-shadow: 0 10px 28px rgba(38, 37, 34, 0.28);
          font-family: "Segoe UI Variable Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
          font-size: 13px;
          line-height: 1.4;
          font-weight: 500;
          pointer-events: none;
          z-index: 99997;
          backdrop-filter: blur(6px);
          transition: opacity 180ms ease;
        }
        #__demo_caption .__step_tag {
          display: inline-block;
          margin-right: 8px;
          padding: 1px 7px;
          border-radius: 999px;
          background: #3f6a58;
          color: #faf8f4;
          font-size: 11px;
          font-weight: 700;
        }
      `;
      document.head.appendChild(style);
    }

    if (!document.getElementById('__demo_cursor')) {
      const cursor = document.createElement('div');
      cursor.id = '__demo_cursor';
      document.body.appendChild(cursor);
    }

    if (!document.getElementById('__demo_caption')) {
      const cap = document.createElement('div');
      cap.id = '__demo_caption';
      cap.style.opacity = '0';
      document.body.appendChild(cap);
    }
  }

  window.addEventListener('DOMContentLoaded', ensureOverlay);
  window.addEventListener('mousemove', (e) => {
    ensureOverlay();
    const c = document.getElementById('__demo_cursor');
    if (c) {
      c.style.left = `${e.clientX}px`;
      c.style.top = `${e.clientY}px`;
    }
  }, true);

  window.addEventListener('mousedown', (e) => {
    ensureOverlay();
    const c = document.getElementById('__demo_cursor');
    if (c) {
      c.classList.add('is-clicking');
      setTimeout(() => c.classList.remove('is-clicking'), 160);
    }
    const ripple = document.createElement('div');
    ripple.className = '__demo_ripple';
    ripple.style.left = `${e.clientX}px`;
    ripple.style.top = `${e.clientY}px`;
    document.body.appendChild(ripple);
    setTimeout(() => ripple.remove(), 450);
  }, true);

  window.__setDemoCaption = (step, text) => {
    ensureOverlay();
    const cap = document.getElementById('__demo_caption');
    if (!cap) return;
    cap.replaceChildren();
    const tag = document.createElement('span');
    tag.className = '__step_tag';
    tag.textContent = step;
    const msg = document.createElement('span');
    msg.textContent = text;
    cap.appendChild(tag);
    cap.appendChild(msg);
    cap.style.opacity = '1';
  };
})();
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


def find_ffmpeg() -> str | None:
    found = shutil.which("ffmpeg")
    if found:
        return found
    for candidate in (
        Path(r"D:\pinokio\bin\miniforge\Library\bin\ffmpeg.exe"),
        Path(r"D:\pinokio\bin\miniconda\Library\bin\ffmpeg.exe"),
        Path(r"C:\ffmpeg\bin\ffmpeg.exe"),
    ):
        if candidate.exists():
            return str(candidate)
    return None


def to_png_data_uri(path: Path) -> str:
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def count_pdf_pages(pdf_path: Path) -> int:
    data = pdf_path.read_bytes()
    # Подсчитываем объекты страниц (/Type /Page, но не /Type /Pages)
    return len(re.findall(rb"/Type\s*/Page(?![sA-Za-z])", data))


def capture_docs_screenshots(base_url: str) -> dict[str, Path]:
    SHOTS_DIR.mkdir(parents=True, exist_ok=True)
    desktop_light = SHOTS_DIR / "desktop-light.png"
    desktop_dark = SHOTS_DIR / "desktop-dark.png"
    mobile_light = SHOTS_DIR / "mobile-light.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            # Desktop light & dark
            ctx = browser.new_context(
                viewport={"width": 1160, "height": 860},
                device_scale_factor=2,
                color_scheme="light",
            )
            page = ctx.new_page()
            page.goto(base_url, wait_until="networkidle")
            page.locator("#load-samples-btn").click()
            page.wait_for_timeout(300)
            page.locator(".app-title").click()  # убираем фокус для чистого кадра
            page.wait_for_timeout(120)
            page.screenshot(path=str(desktop_light), full_page=False)

            page.locator("#theme-toggle").click()
            page.wait_for_timeout(250)
            page.locator(".app-title").click()
            page.wait_for_timeout(120)
            page.screenshot(path=str(desktop_dark), full_page=False)
            ctx.close()

            # Mobile light
            ctx_m = browser.new_context(
                viewport={"width": 375, "height": 740},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
                color_scheme="light",
            )
            page_m = ctx_m.new_page()
            page_m.goto(base_url, wait_until="networkidle")
            page_m.locator("#load-samples-btn").click()
            page_m.wait_for_timeout(300)
            page_m.screenshot(path=str(mobile_light), full_page=False)
            ctx_m.close()
        finally:
            browser.close()

    return {
        "desktop_light": desktop_light,
        "desktop_dark": desktop_dark,
        "mobile_light": mobile_light,
    }


def build_presentation_pdf(
    shots: dict[str, Path],
    unit_count: int = 23,
    e2e_count: int = 9,
    qa_dir: Path = QA_PDF_DIR,
) -> Path:
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    qa_dir.mkdir(parents=True, exist_ok=True)
    pdf_out = DOCS_DIR / "presentation.pdf"

    html = TEMPLATE_PATH.read_text(encoding="utf-8")
    html = (
        html.replace("{{SHOT_DESKTOP_LIGHT}}", to_png_data_uri(shots["desktop_light"]))
        .replace("{{SHOT_DESKTOP_DARK}}", to_png_data_uri(shots["desktop_dark"]))
        .replace("{{SHOT_MOBILE_LIGHT}}", to_png_data_uri(shots["mobile_light"]))
        .replace("{{UNIT_COUNT}}", str(unit_count))
        .replace("{{E2E_COUNT}}", str(e2e_count))
    )

    with tempfile.NamedTemporaryFile("w", suffix=".html", encoding="utf-8", delete=False) as tmp:
        tmp.write(html)
        tmp_html = Path(tmp.name)

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                page = browser.new_page(viewport={"width": 1280, "height": 720})
                page.goto(tmp_html.as_uri(), wait_until="networkidle")
                page.wait_for_timeout(200)

                # Снимаем PNG каждого слайда для визуального QA
                slides = page.locator("section.slide")
                slide_count = slides.count()
                for idx in range(slide_count):
                    slides.nth(idx).screenshot(path=str(qa_dir / f"slide_{idx + 1}.png"))

                page.pdf(
                    path=str(pdf_out),
                    width="1280px",
                    height="720px",
                    print_background=True,
                    prefer_css_page_size=True,
                    margin={"top": "0", "right": "0", "bottom": "0", "left": "0"},
                )
            finally:
                browser.close()
    finally:
        tmp_html.unlink(missing_ok=True)

    pages = count_pdf_pages(pdf_out)
    print(f"PDF generated: {pdf_out} ({pdf_out.stat().st_size} bytes, {pages} pages)")
    assert pages == 4, f"Ожидалось 4 страницы PDF, получено {pages}"
    return pdf_out


def move_and_click(page: Page, locator: Locator, steps: int = 16, pause_after: int = 320) -> None:
    box = locator.bounding_box()
    assert box is not None, "Не удалось получить координаты элемента для демо-курсора"
    cx = box["x"] + box["width"] / 2
    cy = box["y"] + box["height"] / 2
    page.mouse.move(cx, cy, steps=steps)
    page.wait_for_timeout(120)
    page.mouse.down()
    page.wait_for_timeout(70)
    page.mouse.up()
    page.wait_for_timeout(pause_after)


def set_caption(page: Page, step: str, text: str) -> None:
    page.evaluate("([s, t]) => window.__setDemoCaption && window.__setDemoCaption(s, t)", [step, text])


def record_demo_video(base_url: str) -> tuple[Path, Path | None]:
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    tmp_vid_dir = Path(tempfile.mkdtemp(prefix="todo_demo_vid_"))
    raw_webm: Path | None = None

    try:
        t0 = time.time()
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                ctx = browser.new_context(
                    viewport={"width": 1280, "height": 720},
                    record_video_dir=str(tmp_vid_dir),
                    record_video_size={"width": 1280, "height": 720},
                    color_scheme="light",
                )
                ctx.add_init_script(DEMO_OVERLAY_SCRIPT)
                page = ctx.new_page()

                # Шаг 1: Чистый старт и добавление 3 задач с разными приоритетами
                page.goto(base_url, wait_until="networkidle")
                page.mouse.move(640, 320, steps=10)
                set_caption(page, "1 / 7", "Чистый старт и добавление задач с приоритетами")
                page.wait_for_timeout(1400)

                move_and_click(page, page.locator("#priority-picker [data-priority='high']"), pause_after=220)
                move_and_click(page, page.locator("#task-input"), pause_after=150)
                page.keyboard.type("Проверить адаптив на экране 360px", delay=34)
                page.wait_for_timeout(200)
                move_and_click(page, page.locator("#add-task-btn"), pause_after=550)

                move_and_click(page, page.locator("#priority-picker [data-priority='normal']"), pause_after=200)
                move_and_click(page, page.locator("#task-input"), pause_after=140)
                page.keyboard.type("Подготовить релиз и ссылки", delay=34)
                page.keyboard.press("Enter")
                page.wait_for_timeout(550)

                move_and_click(page, page.locator("#priority-picker [data-priority='low']"), pause_after=200)
                move_and_click(page, page.locator("#task-input"), pause_after=140)
                page.keyboard.type("Разобрать заметки после созвона", delay=34)
                page.keyboard.press("Enter")
                page.wait_for_timeout(700)

                # Шаг 2: Отметка выполнения
                set_caption(page, "2 / 7", "Отметка выполнения и мгновенный прогресс")
                page.wait_for_timeout(500)
                move_and_click(
                    page,
                    page.locator(".task-item", has_text="Подготовить релиз").locator(".task-check"),
                    pause_after=1100,
                )

                # Шаг 3: Перезагрузка F5 (демонстрация localStorage)
                set_caption(page, "3 / 7", "Перезагрузка F5: задачи сохранены в localStorage")
                page.wait_for_timeout(600)
                page.reload(wait_until="networkidle")
                page.mouse.move(640, 340, steps=8)
                set_caption(page, "3 / 7", "После F5 все 3 задачи и прогресс 33% на месте")
                page.wait_for_timeout(1800)

                # Шаг 4: Фильтрация и поиск
                set_caption(page, "4 / 7", "Фильтры со счетчиками и мгновенный поиск")
                move_and_click(page, page.locator("[data-filter='active']"), pause_after=900)
                move_and_click(page, page.locator("[data-filter='all']"), pause_after=500)
                move_and_click(page, page.locator("#search-input"), pause_after=150)
                page.keyboard.type("адаптив", delay=55)
                page.wait_for_timeout(1100)
                move_and_click(page, page.locator("#search-clear"), pause_after=550)

                # Шаг 5: Редактирование задачи на месте
                set_caption(page, "5 / 7", "Редактирование текста и приоритета на месте")
                target_row = page.locator(".task-item", has_text="Разобрать заметки")
                move_and_click(page, target_row.locator(".edit-btn"), pause_after=350)
                edit_inp = page.locator(".edit-input")
                move_and_click(page, edit_inp, pause_after=150)
                edit_inp.fill("")
                page.keyboard.type("Согласовать план на следующий спринт", delay=30)
                page.wait_for_timeout(200)
                move_and_click(page, page.locator(".edit-actions .btn-primary"), pause_after=800)

                # Шаг 6: Удаление и отмена через Undo
                set_caption(page, "6 / 7", "Удаление задачи и быстрая отмена через Undo")
                row_to_del = page.locator(".task-item", has_text="Согласовать план")
                move_and_click(page, row_to_del.locator(".delete-btn"), pause_after=1350)
                move_and_click(page, page.locator("#toast-undo-btn"), pause_after=1100)

                # Шаг 7: Переключение на темную тему
                set_caption(page, "7 / 7", "Переключение на темную тему с сохранением")
                move_and_click(page, page.locator("#theme-toggle"), pause_after=2200)

                video_obj = page.video
                ctx.close()
                raw_webm = Path(video_obj.path())
            finally:
                browser.close()

        duration_approx = time.time() - t0
        assert raw_webm is not None and raw_webm.exists(), "Видеофайл не записан"

        ffmpeg = find_ffmpeg()
        if not ffmpeg:
            webm_out = DOCS_DIR / "demo-walkthrough.webm"
            shutil.copy2(raw_webm, webm_out)
            print(f"Video saved (no ffmpeg): {webm_out} ({webm_out.stat().st_size} bytes, ~{duration_approx:.1f}s)")
            return webm_out, None

        mp4_out = DOCS_DIR / "demo-walkthrough.mp4"
        gif_out = DOCS_DIR / "demo.gif"

        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(raw_webm),
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-crf",
                "24",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(mp4_out),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-i",
                str(raw_webm),
                "-vf",
                "fps=9,scale=760:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=96[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3",
                str(gif_out),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )

        # Проверяем точную длительность итогового MP4 через ffmpeg
        probe = subprocess.run(
            [ffmpeg, "-i", str(mp4_out)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", probe.stderr)
        dur_str = m.group(0) if m else f"~{duration_approx:.1f}s"
        print(
            f"Video MP4 generated: {mp4_out} ({mp4_out.stat().st_size / 1024:.1f} KB, {dur_str})"
        )
        print(f"Preview GIF generated: {gif_out} ({gif_out.stat().st_size / 1024:.1f} KB)")
        return mp4_out, gif_out
    finally:
        shutil.rmtree(tmp_vid_dir, ignore_errors=True)


def main() -> int:
    pdf_only = "--pdf-only" in sys.argv
    qa_dir = QA_PDF_DIR
    if "--qa-dir" in sys.argv:
        idx = sys.argv.index("--qa-dir")
        if idx + 1 < len(sys.argv):
            qa_dir = ROOT_DIR / sys.argv[idx + 1]

    with local_static_server(ROOT_DIR) as base_url:
        shots = capture_docs_screenshots(base_url)
        print("Screenshots saved:", ", ".join(p.name for p in shots.values()))
        build_presentation_pdf(shots, unit_count=24, e2e_count=10, qa_dir=qa_dir)
        if not pdf_only:
            record_demo_video(base_url)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
