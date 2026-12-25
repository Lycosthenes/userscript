export const WATCH_PAGE_STYLES = `
    #bclip-hud {
      position: fixed;
      right: 18px;
      bottom: 22px;
      z-index: 99999;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #e2e8f0;
      font-size: 12px;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      pointer-events: none;
    }
    #bclip-hud > * { pointer-events: auto; }
    #bclip-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 12px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(56, 189, 248, 0.45);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
      cursor: pointer;
      user-select: none;
      transition: opacity 0.18s ease, transform 0.18s ease, border-color 0.18s ease, padding 0.18s ease;
    }
    #bclip-pill:hover { border-color: rgba(56, 189, 248, 0.85); }
    #bclip-pill.is-idle {
      padding: 6px 8px;
      opacity: 0.36;
      border-color: rgba(148, 163, 184, 0.25);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
    }
    #bclip-pill.is-idle:hover {
      opacity: 0.96;
      border-color: rgba(56, 189, 248, 0.7);
    }
    #bclip-pill.is-idle .bclip-pill-label { display: none; }
    #bclip-pill.is-idle:hover .bclip-pill-label { display: inline; }
    #bclip-panel {
      width: 382px;
      max-height: 78vh;
      overflow-y: auto;
      border-radius: 16px;
      background: rgba(15, 23, 42, 0.97);
      border: 1px solid rgba(71, 85, 105, 0.78);
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.68);
      padding: 14px;
      margin-bottom: 10px;
      display: none;
    }
    #bclip-panel.open { display: block; }
    #bclip-toast {
      margin-bottom: 8px;
      padding: 7px 12px;
      border-radius: 10px;
      background: rgba(15, 23, 42, 0.96);
      border: 1px solid rgba(56, 189, 248, 0.55);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
      color: #f8fafc;
      font-size: 12px;
      max-width: 340px;
      line-height: 1.4;
      opacity: 0;
      transform: translateY(6px);
      transition: opacity 0.18s ease, transform 0.18s ease;
      pointer-events: none;
      display: none;
    }
    #bclip-toast.show { display: block; opacity: 1; transform: translateY(0); }
    #bclip-toast.is-err { border-color: rgba(244, 63, 94, 0.75); color: #fecdd3; }
    #bclip-toast.is-ok { border-color: rgba(16, 185, 129, 0.75); color: #a7f3d0; }
    .bclip-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .bclip-btn {
      border: 1px solid rgba(71, 85, 105, 0.8);
      background: #1e293b;
      color: #e2e8f0;
      border-radius: 8px;
      padding: 5px 9px;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }
    .bclip-btn:hover { background: #334155; }
    .bclip-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .bclip-btn.xs { padding: 3px 6px; font-size: 10px; border-radius: 6px; }
    .bclip-btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 600; }
    .bclip-btn.primary:hover { background: #0369a1; }
    .bclip-btn.danger { background: rgba(159, 18, 57, 0.3); border-color: rgba(244, 63, 94, 0.5); color: #fda4af; }
    .bclip-btn.danger:hover { background: rgba(159, 18, 57, 0.55); }
    .bclip-btn.up.active { background: rgba(16, 185, 129, 0.25); border-color: #10b981; color: #6ee7b7; }
    .bclip-btn.down.active { background: rgba(244, 63, 94, 0.25); border-color: #f43f5e; color: #fda4af; }
    .bclip-link { color: #7dd3fc; text-decoration: none; font-size: 11px; white-space: nowrap; }
    .bclip-link:hover { text-decoration: underline; color: #bae6fd; }
    .bclip-input {
      width: 100%;
      box-sizing: border-box;
      padding: 6px 9px;
      border-radius: 8px;
      background: #020617;
      border: 1px solid #334155;
      color: #f1f5f9;
      font-size: 12px;
      outline: none;
    }
    .bclip-input:focus { border-color: #38bdf8; }
    .bclip-seg-item {
      padding: 7px 9px;
      border-radius: 10px;
      background: rgba(2, 6, 23, 0.72);
      border: 1px solid rgba(51, 65, 85, 0.65);
      margin-bottom: 6px;
      transition: border-color 0.14s ease, background 0.14s ease;
    }
    .bclip-seg-item.current {
      border-color: #38bdf8;
      background: rgba(14, 165, 233, 0.16);
    }
    .bclip-site-card {
      padding: 8px 10px;
      border-radius: 10px;
      background: rgba(2, 6, 23, 0.75);
      border: 1px solid rgba(51, 65, 85, 0.7);
      margin-bottom: 7px;
    }
    .bclip-site-card.is-disabled { opacity: 0.55; }
    .bclip-tag {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10px;
      background: rgba(56, 189, 248, 0.14);
      color: #7dd3fc;
      border: 1px solid rgba(56, 189, 248, 0.25);
    }
    .bclip-tag.ok { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.3); }
    .bclip-tag.warn { background: rgba(245, 158, 11, 0.14); color: #fcd34d; border-color: rgba(245, 158, 11, 0.3); }

    /* ============ 主交互进度条改造（仅当分 P 存在游戏分段时激活） ============ */
    .bpx-player-progress-wrap.bclip-has-chapters .bpx-player-progress-schedule-current {
      background: transparent !important;
      background-color: transparent !important;
    }
    .bpx-player-progress-wrap.bclip-has-chapters .bpx-player-progress-schedule-buffer {
      background-color: rgba(255, 255, 255, 0.14) !important;
    }
    .bpx-player-progress-wrap.bclip-has-chapters .bpx-player-progress-thumb {
      position: relative;
      z-index: 6;
    }
    .bpx-player-progress-wrap.bclip-has-chapters:not(.bpx-state-pulling) .bpx-player-progress-thumb-icon {
      transform: scale(0.95) !important;
      filter: drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9));
    }
    .bpx-player-progress-wrap.bclip-has-chapters.bpx-state-active:not(.bpx-state-pulling) .bpx-player-progress-thumb-icon {
      transform: scale(1.12) !important;
    }

    /* ============ 控制栏收起后的 2px 底部迷你进度条同步改造 ============ */
    .bpx-player-shadow-progress-area.bclip-has-chapters .bpx-player-progress-schedule {
      overflow: visible !important;
    }
    .bpx-player-shadow-progress-area.bclip-has-chapters .bpx-player-progress-schedule-buffer {
      background-color: rgba(255, 255, 255, 0.12) !important;
    }
    .bpx-player-shadow-progress-area.bclip-has-chapters .bpx-player-progress-schedule-current {
      background: transparent !important;
      background-color: transparent !important;
    }
    .bclip-shadow-playhead {
      position: absolute;
      inset: 0;
      pointer-events: none !important;
      z-index: 5;
      transform: translate3d(0%, 0, 0);
      will-change: transform;
    }
    .bclip-shadow-playhead::before {
      content: '';
      position: absolute;
      left: -1.5px;
      top: -1px;
      bottom: -1px;
      width: 3px;
      border-radius: 1.5px;
      background: #ffffff;
      box-shadow: 0 0 4px rgba(0, 0, 0, 0.95), 0 0 2px rgba(255, 255, 255, 0.9);
    }

    .bclip-progress-layer {
      position: absolute;
      inset: 0;
      pointer-events: none !important;
      z-index: 1;
    }
    .bclip-progress-seg {
      position: absolute;
      top: 0;
      bottom: 0;
      opacity: 0.86;
      pointer-events: none !important;
      transition: opacity 0.12s ease, filter 0.12s ease;
    }
    .bclip-progress-seg.has-seam { box-shadow: inset 1.5px 0 0 rgba(15, 23, 42, 0.9); }
    .bclip-progress-seg.is-hover { opacity: 1; filter: brightness(1.18); }
    .bclip-progress-tip {
      position: absolute;
      left: 0;
      bottom: 100%;
      transform: translate3d(0, -14px, 0);
      will-change: transform;
      pointer-events: none !important;
      z-index: 30;
      display: none;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid rgba(148, 163, 184, 0.35);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55);
      color: #f8fafc;
      font-size: 11px;
      line-height: 1.3;
      white-space: nowrap;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .bclip-progress-tip.visible { display: inline-flex; }

    /* ============ 原生控制栏时间旁「当前游戏」胶囊 ============ */
    .bclip-ctrl-badge {
      display: none;
      align-items: center;
      gap: 5px;
      height: 22px;
      margin-left: 8px;
      padding: 0 8px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.72);
      border: 1px solid rgba(148, 163, 184, 0.32);
      color: #f1f5f9;
      font-size: 12px;
      line-height: 1;
      max-width: 210px;
      cursor: pointer;
      user-select: none;
      vertical-align: middle;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .bclip-ctrl-badge.visible { display: inline-flex; }
    .bclip-ctrl-badge:hover {
      background: rgba(15, 23, 42, 0.95);
      border-color: rgba(56, 189, 248, 0.75);
    }
    .bclip-ctrl-badge-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
    .bclip-ctrl-badge-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  `
