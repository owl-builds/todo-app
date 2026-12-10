// Опциональный мягкий тактильный звук на чистом Web Audio API (в характере палитры «Керамика»).
// По умолчанию звук выключен и безопасен для headless-браузеров.

export class SoundEngine {
  constructor(initiallyEnabled = false) {
    this.enabled = Boolean(initiallyEnabled);
    this.ctx = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  isEnabled() {
    return this.enabled;
  }

  ensureContext() {
    if (typeof window === 'undefined') {
      return null;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Проигрывает короткий мягкий отклик (24-34 мс) без внешних аудиофайлов.
   */
  play(eventType = 'click') {
    if (!this.enabled) {
      return;
    }
    try {
      const ctx = this.ensureContext();
      if (!ctx) {
        return;
      }

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      let freq = 480;
      let duration = 0.028;
      let peakGain = 0.032;

      if (eventType === 'toggle') {
        freq = 580;
        duration = 0.032;
      } else if (eventType === 'done') {
        freq = 660;
        duration = 0.036;
      } else if (eventType === 'delete') {
        freq = 330;
        duration = 0.026;
      } else if (eventType === 'add') {
        freq = 520;
        duration = 0.028;
      } else if (eventType === 'undo') {
        freq = 440;
        duration = 0.03;
      }

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.006);
    } catch {
      // Беззвучно игнорируем ограничения Web Audio API.
    }
  }
}
