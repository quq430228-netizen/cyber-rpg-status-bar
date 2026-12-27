(() => {
  "use strict";

  const STORAGE_KEYS = {
    api: "cyber_rpg_status_api_v1",
    profile: "cyber_rpg_status_profile_v1",
    archives: "cyber_rpg_status_archives_v1",
    session: "cyber_rpg_status_session_v1",
    sound: "cyber_rpg_status_sound_v1",
  };

  const API_PRESETS = {
    deepseek: {
      provider: "openai_compat",
      base_url: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
    },
    siliconflow: {
      provider: "openai_compat",
      base_url: "https://api.siliconflow.cn/v1",
      model: "Qwen/Qwen2.5-72B-Instruct",
    },
    gemini: {
      provider: "gemini",
      base_url: "",
      model: "gemini-2.5-flash",
    },
  };

  const ACHIEVEMENTS = [
    { id: "first_forge", icon: "🔮", name: "初入公会", desc: "首次提炼出勇者状态卡" },
    { id: "quest_3", icon: "⚔️", name: "讨伐先锋", desc: "累计完成 3 项任务" },
    { id: "quest_10", icon: "👑", name: "副本清道夫", desc: "累计完成 10 项任务" },
    { id: "slacker_king", icon: "🐟", name: "摸鱼宗师", desc: "单次摸鱼嫌疑度 ≥ 65%" },
    { id: "lv_3", icon: "🔥", name: "觉醒肝帝", desc: "勇者等级达到 LV.3" },
    { id: "archivist", icon: "📚", name: "档案收藏家", desc: "保存至少 2 份状态快照" },
  ];

  const EXTRA_FORTUNES = [
    "宜先把大任务切碎成 10 分钟小块，忌对着屏幕原地内耗。",
    "幸运提示：清完第一条主线，你的焦虑条会自动掉 30%。",
    "星象显示今日咖啡与温水双修效果最佳，别忘了活动脖颈。",
    "忌同时打开十个无关标签页，单线程施法暴击率最高。",
    "今日玄学：写下一个丑陋的初稿，胜过大脑里完美的空气。",
    "公会温馨提醒：你已经比昨天光想着不动手时强太多啦！",
  ];

  const state = {
    mode: "offline",
    npcId: "mia",
    moodId: "auto",
    samples: [],
    sampleIndex: 0,
    npcs: [],
    moods: [],
    bridge: { hub_running: false, connected: false, paused: false, message: "" },
    currentResult: null,
    currentRawText: "",
    busy: false,
    soundOn: true,
    profile: {
      heroName: "无名冒险者",
      xp: 0,
      level: 1,
      clearedCount: 0,
      forgedCount: 0,
      unlocked: [],
    },
    archives: [],
    apiConfig: {
      provider: "openai_compat",
      base_url: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      api_key: "",
    },
  };

  const $ = (id) => document.getElementById(id);

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore quota errors
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  }

  /* ---- Web Audio Synthesizer ---- */
  let audioCtx = null;
  function getAudioCtx() {
    if (!state.soundOn) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playTone(freq, dur, type = "sine", vol = 0.06, slideTo = null, delay = 0) {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  function playSound(name) {
    if (!state.soundOn) return;
    if (name === "click") playTone(520, 0.06, "triangle", 0.045, 680);
    else if (name === "forge") {
      playTone(220, 0.14, "sawtooth", 0.04, 440, 0);
      playTone(440, 0.18, "triangle", 0.05, 660, 0.09);
      playTone(660, 0.24, "sine", 0.06, 880, 0.2);
    } else if (name === "slash") {
      playTone(680, 0.09, "triangle", 0.06, 260, 0);
      playTone(880, 0.12, "sine", 0.05, 1170, 0.07);
    } else if (name === "levelup") {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        playTone(f, 0.22, "triangle", 0.065, null, idx * 0.09);
      });
    } else if (name === "error") {
      playTone(210, 0.16, "sawtooth", 0.05, 140, 0);
    }
  }

  /* ---- UI Feedback (Top-Center, Max 2 Stacked) ---- */
  function showToast(msg, duration = 2600) {
    const stack = $("toastStack");
    while (stack.children.length >= 2) {
      stack.removeChild(stack.firstChild);
    }
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, duration);
  }

  function showAlert(msg) {
    if (!msg) {
      $("alertBanner").classList.add("hidden");
      return;
    }
    $("alertText").textContent = msg;
    $("alertBanner").classList.remove("hidden");
  }

  function spawnFloatXp(text, anchorEl) {
    const el = document.createElement("div");
    el.className = "float-xp";
    el.textContent = text;
    if (anchorEl && anchorEl.getBoundingClientRect) {
      const r = anchorEl.getBoundingClientRect();
      el.style.left = `${Math.max(20, r.left + r.width / 2 - 28)}px`;
      el.style.top = `${Math.max(20, r.top - 4)}px`;
    } else {
      el.style.left = "50%";
      el.style.top = "40%";
    }
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  /* ---- Richly Illustrated Anime/Chibi Inline SVG Generators ---- */
  function renderHeroAvatarSVG(archetype, vitals) {
    const energy = clamp(vitals?.energy ?? 65, 0, 100);
    const slacking = clamp(vitals?.slacking ?? 30, 0, 100);
    const focus = clamp(vitals?.focus ?? 60, 0, 100);
    const uid = archetype + "_h";

    const palettes = {
      hacker: { p: "#22d3ee", s: "#4f46e5", hair: "#0f172a", hl: "#38bdf8", skin: "#f7d4bc", coat: "#162040", bg1: "#0c3556", bg2: "#080d22" },
      mage: { p: "#c084fc", s: "#38bdf8", hair: "#3b0764", hl: "#e879f9", skin: "#fae0cc", coat: "#2e1065", bg1: "#311259", bg2: "#090a1f" },
      knight: { p: "#fbbf24", s: "#38bdf8", hair: "#334155", hl: "#93c5fd", skin: "#f5cfb2", coat: "#1e3a5f", bg1: "#1a355b", bg2: "#080e20" },
      slacker: { p: "#fbbf24", s: "#f472b6", hair: "#7c2d12", hl: "#fdba74", skin: "#f9dac4", coat: "#3f1f3a", bg1: "#3d2240", bg2: "#0a0c1e" },
      alchemist: { p: "#34d399", s: "#a855f7", hair: "#064e3b", hl: "#6ee7b7", skin: "#f6d7be", coat: "#134e4a", bg1: "#0f3f3c", bg2: "#070e1c" },
    };
    const c = palettes[archetype] || palettes.knight;

    // Facial expressions reacting to live vitals
    let eyes = `
      <ellipse cx="47" cy="60" rx="4.2" ry="5" fill="#0f172a"/>
      <ellipse cx="73" cy="60" rx="4.2" ry="5" fill="#0f172a"/>
      <circle cx="48.5" cy="58" r="1.7" fill="#fff"/>
      <circle cx="74.5" cy="58" r="1.7" fill="#fff"/>
      <circle cx="46" cy="62" r="1.1" fill="${c.p}"/>
      <circle cx="72" cy="62" r="1.1" fill="${c.p}"/>`;
    let brows = `
      <path d="M40 51 Q47 47 54 51" stroke="${c.hair}" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M66 51 Q73 47 80 51" stroke="${c.hair}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
    let mouth = `<path d="M52 75 Q60 80 68 75" stroke="#9a4f3f" stroke-width="2.3" fill="none" stroke-linecap="round"/>`;

    if (slacking >= 65) {
      brows = `
        <path d="M40 50 Q47 52 53 49" stroke="${c.hair}" stroke-width="2.4" fill="none" stroke-linecap="round"/>
        <path d="M67 49 Q73 52 80 50" stroke="${c.hair}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
      eyes = `
        <path d="M41 60 Q47 64 53 60" stroke="#1e293b" stroke-width="2.8" fill="none" stroke-linecap="round"/>
        <path d="M67 60 Q73 64 79 60" stroke="#1e293b" stroke-width="2.8" fill="none" stroke-linecap="round"/>`;
      mouth = `<path d="M53 75 Q60 79 67 74" stroke="#9a4f3f" stroke-width="2.3" fill="none" stroke-linecap="round"/>`;
    } else if (energy < 42) {
      brows = `
        <path d="M40 52 L53 49" stroke="${c.hair}" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        <path d="M80 52 L67 49" stroke="${c.hair}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`;
      eyes = `
        <ellipse cx="47" cy="61" rx="4" ry="3.2" fill="#0f172a"/>
        <ellipse cx="73" cy="61" rx="4" ry="3.2" fill="#0f172a"/>
        <circle cx="48" cy="59.8" r="1.2" fill="#fff"/>
        <circle cx="74" cy="59.8" r="1.2" fill="#fff"/>
        <path d="M42 66 Q47 68 52 66" stroke="#6366f1" stroke-width="1.3" fill="none" opacity="0.55"/>
        <path d="M68 66 Q73 68 78 66" stroke="#6366f1" stroke-width="1.3" fill="none" opacity="0.55"/>`;
      mouth = `<path d="M53 77 Q60 73 67 77" stroke="#9a4f3f" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
    } else if (focus >= 72) {
      brows = `
        <path d="M40 48 L54 52" stroke="${c.hair}" stroke-width="2.8" fill="none" stroke-linecap="round"/>
        <path d="M80 48 L66 52" stroke="${c.hair}" stroke-width="2.8" fill="none" stroke-linecap="round"/>`;
    }

    // Class-specific costume, hair & props
    let backProp = "";
    let hairBack = `<path d="M27 68 C25 22, 95 22, 93 68 L90 88 L30 88 Z" fill="${c.hair}"/>`;
    let hairFront = `<path d="M31 48 C37 26, 83 26, 89 48 C81 39, 71 45, 62 36 C54 46, 42 40, 31 48 Z" fill="${c.hair}"/>
                     <path d="M37 42 Q49 32 61 39" stroke="${c.hl}" stroke-width="1.6" fill="none" opacity="0.45"/>`;
    let propFront = "";

    if (archetype === "hacker") {
      backProp = `<path d="M16 26 L26 26 M16 32 L22 32 M94 28 L104 28 M96 34 L104 34" stroke="#22d3ee" stroke-width="1.6" opacity="0.55" stroke-linecap="round"/>`;
      propFront = `
        <rect x="33" y="52" width="54" height="14" rx="5" fill="rgba(6,182,212,0.22)" stroke="#22d3ee" stroke-width="2"/>
        <line x1="36" y1="59" x2="84" y2="59" stroke="#67e8f9" stroke-width="1" opacity="0.65"/>
        <circle cx="31" cy="59" r="3" fill="#22d3ee"/>
        <circle cx="89" cy="59" r="3" fill="#22d3ee"/>
        <path d="M40 90 L60 112 L80 90" stroke="#22d3ee" stroke-width="2.2" fill="none"/>
        <rect x="18" y="88" width="16" height="12" rx="2" fill="#082f49" stroke="#38bdf8" stroke-width="1.2"/>
        <line x1="21" y1="92" x2="31" y2="92" stroke="#67e8f9" stroke-width="1.2"/>
        <line x1="21" y1="96" x2="28" y2="96" stroke="#a855f7" stroke-width="1.2"/>`;
    } else if (archetype === "mage") {
      backProp = `<circle cx="96" cy="36" r="10" fill="rgba(192,132,252,0.22)" stroke="#e879f9" stroke-width="1.4"/>
                  <polygon points="96,29 98.5,35 103,36 98.5,38 96,43 93.5,38 89,36 93.5,35" fill="#fde047"/>`;
      propFront = `
        <path d="M18 42 L60 6 L102 42 Q60 32 18 42 Z" fill="#4c1d95" stroke="#c084fc" stroke-width="2"/>
        <ellipse cx="60" cy="41" rx="41" ry="8" fill="#312e81" stroke="#38bdf8" stroke-width="1.6"/>
        <path d="M46 31 Q60 22 74 31" stroke="#fbbf24" stroke-width="2.4" fill="none"/>
        <circle cx="60" cy="24" r="4.2" fill="#fde047"/>
        <path d="M36 90 L60 112 L84 90" stroke="#fbbf24" stroke-width="2.2" fill="none"/>
        <circle cx="60" cy="96" r="5" fill="#22d3ee" stroke="#fef08a" stroke-width="1.5"/>`;
    } else if (archetype === "slacker") {
      hairBack = `<path d="M26 68 C22 22, 98 22, 94 68 L91 92 L29 92 Z" fill="${c.hair}"/>`;
      propFront = `
        <rect x="33" y="31" width="54" height="12" rx="6" fill="#fbbf24" stroke="#b45309" stroke-width="1.4"/>
        <path d="M43 37 Q47 34 51 37 M69 37 Q73 34 77 37" stroke="#78350f" stroke-width="1.6" fill="none"/>
        <rect x="24" y="50" width="9" height="18" rx="4" fill="#f472b6" stroke="#fde047" stroke-width="1.5"/>
        <rect x="87" y="50" width="9" height="18" rx="4" fill="#f472b6" stroke="#fde047" stroke-width="1.5"/>
        <path d="M92 84 C98 76, 108 82, 102 90 C107 92, 99 100, 92 94 Z" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1"/>
        <circle cx="96" cy="87" r="1.2" fill="#0f172a"/>`;
    } else if (archetype === "alchemist") {
      propFront = `
        <circle cx="44" cy="40" r="9.5" fill="#064e3b" stroke="#fbbf24" stroke-width="2.4"/>
        <circle cx="76" cy="40" r="9.5" fill="#064e3b" stroke="#fbbf24" stroke-width="2.4"/>
        <circle cx="44" cy="40" r="4.5" fill="#34d399"/>
        <circle cx="76" cy="40" r="4.5" fill="#34d399"/>
        <line x1="53.5" y1="40" x2="66.5" y2="40" stroke="#fbbf24" stroke-width="2.5"/>
        <path d="M24 96 L30 84 L36 96 Q30 102 24 96 Z" fill="#34d399" stroke="#e2e8f0" stroke-width="1.4"/>
        <rect x="28" y="79" width="4" height="5" fill="#e2e8f0"/>
        <path d="M40 90 L60 112 L80 90" stroke="#34d399" stroke-width="2" fill="none"/>`;
    } else {
      // knight
      backProp = `<path d="M20 96 L28 32 L34 32 L28 96 Z" fill="#94a3b8" stroke="#e0f2fe" stroke-width="1.2" opacity="0.72"/>
                  <rect x="21" y="64" width="16" height="4" rx="1" fill="#fbbf24"/>`;
      propFront = `
        <path d="M28 42 L44 31 L60 36 L76 31 L92 42" stroke="#fbbf24" stroke-width="3" fill="none" stroke-linecap="round"/>
        <polygon points="60,24 64,34 60,40 56,34" fill="#38bdf8" stroke="#fef08a" stroke-width="1.4"/>
        <path d="M18 106 L34 86 L46 96 Z" fill="#334155" stroke="#fbbf24" stroke-width="1.5"/>
        <path d="M102 106 L86 86 L74 96 Z" fill="#334155" stroke="#fbbf24" stroke-width="1.5"/>`;
    }

    // Live FX overlays
    let fx = "";
    if (energy < 42) {
      fx += `<path d="M88 46 Q94 55 88 60 Q82 55 88 46 Z" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1"/>`;
    }
    if (slacking >= 65) {
      fx += `<text x="86" y="26" font-size="13" font-weight="900" fill="#fde047">Z</text>
             <text x="96" y="18" font-size="9.5" font-weight="900" fill="#fde047">z</text>`;
    }
    if (focus >= 72) {
      fx += `<circle cx="60" cy="60" r="52" fill="none" stroke="${c.p}" stroke-width="1.6" stroke-dasharray="8 6" opacity="0.7"/>`;
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
      <defs>
        <radialGradient id="hbg_${uid}" cx="50%" cy="38%" r="65%">
          <stop offset="0%" stop-color="${c.p}" stop-opacity="0.42"/>
          <stop offset="55%" stop-color="${c.bg1}"/>
          <stop offset="100%" stop-color="${c.bg2}"/>
        </radialGradient>
        <radialGradient id="fsh_${uid}" cx="50%" cy="42%" r="60%">
          <stop offset="60%" stop-color="#000" stop-opacity="0"/>
          <stop offset="100%" stop-color="#000" stop-opacity="0.16"/>
        </radialGradient>
      </defs>
      <rect width="120" height="120" fill="url(#hbg_${uid})"/>
      <circle cx="60" cy="60" r="46" fill="none" stroke="${c.p}" stroke-width="1" opacity="0.28"/>
      <circle cx="60" cy="60" r="36" fill="${c.p}" fill-opacity="0.08"/>
      ${backProp}
      <path d="M18 120 C22 90, 40 83, 60 83 C80 83, 98 90, 102 120 Z" fill="${c.coat}" stroke="${c.p}" stroke-width="1.8"/>
      <rect x="52" y="76" width="16" height="14" rx="5" fill="${c.skin}"/>
      ${hairBack}
      <ellipse cx="60" cy="59" rx="26" ry="28" fill="${c.skin}"/>
      <ellipse cx="42" cy="68" rx="4.5" ry="2.2" fill="#fb7185" opacity="0.26"/>
      <ellipse cx="78" cy="68" rx="4.5" ry="2.2" fill="#fb7185" opacity="0.26"/>
      ${brows}
      ${eyes}
      ${mouth}
      <ellipse cx="60" cy="59" rx="26" ry="28" fill="url(#fsh_${uid})"/>
      ${hairFront}
      ${propFront}
      ${fx}
    </svg>`;
  }

  function renderNpcAvatarSVG(npcId) {
    if (npcId === "arcana") {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
        <defs><radialGradient id="ng_a" cx="50%" cy="35%" r="65%"><stop offset="0%" stop-color="#a855f7" stop-opacity="0.65"/><stop offset="100%" stop-color="#0d0b22"/></radialGradient></defs>
        <rect width="80" height="80" fill="url(#ng_a)"/>
        <path d="M12 80 C16 58, 28 54, 40 54 C52 54, 64 58, 68 80 Z" fill="#3b0764" stroke="#c084fc" stroke-width="1.5"/>
        <path d="M14 42 Q40 4 66 42 Z" fill="#4c1d95" stroke="#fbbf24" stroke-width="1.4"/>
        <ellipse cx="40" cy="40" rx="17" ry="18" fill="#f3d4bc"/>
        <path d="M23 36 Q40 22 57 36 L54 30 Q40 16 26 30 Z" fill="#e2e8f0"/>
        <circle cx="33" cy="40" r="2.6" fill="#0f172a"/>
        <circle cx="47" cy="40" r="5.5" fill="rgba(253,224,71,0.18)" stroke="#fbbf24" stroke-width="1.6"/>
        <circle cx="47" cy="40" r="2" fill="#22d3ee"/>
        <path d="M35 50 Q40 53 45 50" stroke="#94a3b8" stroke-width="2" fill="none" stroke-linecap="round"/>
      </svg>`;
    }
    if (npcId === "k900") {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
        <defs><radialGradient id="ng_k" cx="50%" cy="35%" r="65%"><stop offset="0%" stop-color="#3b82f6" stop-opacity="0.6"/><stop offset="100%" stop-color="#071126"/></radialGradient></defs>
        <rect width="80" height="80" fill="url(#ng_k)"/>
        <path d="M14 80 C18 58, 30 55, 40 55 C50 55, 62 58, 66 80 Z" fill="#1e3a8a" stroke="#60a5fa" stroke-width="1.4"/>
        <polygon points="40,56 36,68 40,76 44,68" fill="#38bdf8"/>
        <ellipse cx="40" cy="39" rx="17" ry="18" fill="#dbeafe" stroke="#60a5fa" stroke-width="1.5"/>
        <path d="M23 32 C26 16, 54 16, 57 32 C49 25, 31 25, 23 32 Z" fill="#0f172a"/>
        <rect x="26" y="34" width="28" height="9" rx="4" fill="#0f172a" stroke="#38bdf8" stroke-width="1.5"/>
        <line x1="30" y1="38.5" x2="36" y2="38.5" stroke="#22d3ee" stroke-width="2.6" stroke-linecap="round"/>
        <line x1="44" y1="38.5" x2="50" y2="38.5" stroke="#22d3ee" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M35 50 L45 50" stroke="#334155" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    }
    if (npcId === "neko404") {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
        <defs><radialGradient id="ng_n" cx="50%" cy="35%" r="65%"><stop offset="0%" stop-color="#ec4899" stop-opacity="0.6"/><stop offset="100%" stop-color="#180a22"/></radialGradient></defs>
        <rect width="80" height="80" fill="url(#ng_n)"/>
        <polygon points="22,30 25,10 36,24" fill="#1e1b4b" stroke="#22d3ee" stroke-width="1.6"/>
        <polygon points="58,30 55,10 44,24" fill="#1e1b4b" stroke="#22d3ee" stroke-width="1.6"/>
        <polygon points="25,26 27,16 33,24" fill="#f472b6"/>
        <polygon points="55,26 53,16 47,24" fill="#f472b6"/>
        <path d="M16 80 C20 59, 30 56, 40 56 C50 56, 60 59, 64 80 Z" fill="#312e81" stroke="#f472b6" stroke-width="1.4"/>
        <circle cx="40" cy="60" r="3.5" fill="#fbbf24"/>
        <ellipse cx="40" cy="40" rx="18" ry="18" fill="#fce7f3"/>
        <path d="M22 36 C25 18, 55 18, 58 36 C51 28, 44 33, 40 26 C35 33, 28 28, 22 36 Z" fill="#ec4899"/>
        <circle cx="33" cy="41" r="3" fill="#1e1b4b"/><circle cx="34" cy="39.8" r="1.1" fill="#fff"/>
        <circle cx="47" cy="41" r="3" fill="#1e1b4b"/><circle cx="48" cy="39.8" r="1.1" fill="#fff"/>
        <path d="M35 49 Q37.5 52 40 49 Q42.5 52 45 49" stroke="#be185d" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      </svg>`;
    }
    // default: mia
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
      <defs><radialGradient id="ng_m" cx="50%" cy="35%" r="65%"><stop offset="0%" stop-color="#06b6d4" stop-opacity="0.62"/><stop offset="100%" stop-color="#071226"/></radialGradient></defs>
      <rect width="80" height="80" fill="url(#ng_m)"/>
      <path d="M16 56 L16 34 C16 14, 64 14, 64 34 L64 56 Z" fill="#0e7490"/>
      <path d="M14 80 C18 58, 29 55, 40 55 C51 55, 62 58, 66 80 Z" fill="#0f172a" stroke="#22d3ee" stroke-width="1.5"/>
      <polygon points="40,56 34,64 40,68 46,64" fill="#f59e0b"/>
      <ellipse cx="40" cy="40" rx="17" ry="18" fill="#f9dcc4"/>
      <path d="M22 36 C26 17, 56 17, 58 36 C51 28, 43 32, 37 25 C32 32, 26 29, 22 36 Z" fill="#22d3ee"/>
      <circle cx="33" cy="41" r="2.9" fill="#0f172a"/><circle cx="34" cy="39.8" r="1.1" fill="#fff"/>
      <path d="M44 41 Q47 38 50 41" stroke="#0f172a" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      <path d="M35 50 Q41 54 46 49" stroke="#be123c" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      <rect x="19" y="36" width="5" height="11" rx="2" fill="#fbbf24"/>
      <path d="M22 47 Q28 53 36 52" stroke="#fbbf24" stroke-width="1.4" fill="none"/>
    </svg>`;
  }

  function renderRadarSVG(radar) {
    const axes = [
      { key: "execution", label: "执行" },
      { key: "focus", label: "专注" },
      { key: "resilience", label: "抗压" },
      { key: "slacking_skill", label: "摸鱼" },
      { key: "creativity", label: "脑洞" },
      { key: "luck", label: "幸运" },
    ];
    const cx = 116;
    const cy = 104;
    const maxR = 64;
    const pointAt = (idx, ratio) => {
      const ang = (Math.PI * 2 * idx) / axes.length - Math.PI / 2;
      return [cx + Math.cos(ang) * maxR * ratio, cy + Math.sin(ang) * maxR * ratio];
    };

    const ringPolys = [0.25, 0.5, 0.75, 1]
      .map((r) => {
        const pts = axes.map((_, i) => pointAt(i, r).map((n) => n.toFixed(1)).join(",")).join(" ");
        return `<polygon points="${pts}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="${r === 1 ? 1.4 : 1}"/>`;
      })
      .join("");

    const spokes = axes
      .map((_, i) => {
        const [x, y] = pointAt(i, 1);
        return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.18)" stroke-width="1"/>`;
      })
      .join("");

    const dataPts = axes.map((a, i) => pointAt(i, clamp(radar?.[a.key] ?? 50, 8, 100) / 100));
    const dataPoly = dataPts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const dots = dataPts
      .map((p) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4" fill="#fde047" stroke="#0f172a" stroke-width="1.2"/>`)
      .join("");

    const labels = axes
      .map((a, i) => {
        const [x, y] = pointAt(i, 1.32);
        const val = clamp(radar?.[a.key] ?? 50, 0, 100);
        return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="11" fill="#e2e8f0" font-weight="800">${a.label} <tspan fill="#67e8f9">${val}</tspan></text>`;
      })
      .join("");

    return `<svg viewBox="0 0 232 208" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="六维能力星盘">
      <defs>
        <linearGradient id="radFill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#a855f7" stop-opacity="0.42"/>
        </linearGradient>
        <linearGradient id="radStroke" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#67e8f9"/>
          <stop offset="100%" stop-color="#e879f9"/>
        </linearGradient>
      </defs>
      <circle cx="${cx}" cy="${cy}" r="${maxR + 8}" fill="none" stroke="rgba(168,85,247,0.28)" stroke-width="1" stroke-dasharray="3 5"/>
      ${ringPolys}
      ${spokes}
      <polygon points="${dataPoly}" fill="url(#radFill)" stroke="url(#radStroke)" stroke-width="2.2"/>
      ${dots}
      ${labels}
    </svg>`;
  }

  /* ---- Profile & Achievements ---- */
  function xpNeededForLevel(lv) {
    return lv * 200;
  }

  function unlockAchievement(id) {
    if (state.profile.unlocked.includes(id)) return;
    const ach = ACHIEVEMENTS.find((a) => a.id === id);
    if (!ach) return;
    state.profile.unlocked.push(id);
    saveJSON(STORAGE_KEYS.profile, state.profile);
    showToast(`🏆 解锁成就：${ach.icon} ${ach.name}`, 3200);
  }

  function addXp(amount, anchorEl) {
    if (!amount) return;
    state.profile.xp += amount;
    spawnFloatXp(`${amount > 0 ? "+" : ""}${amount} XP`, anchorEl);

    let leveledUp = false;
    while (state.profile.xp >= xpNeededForLevel(state.profile.level)) {
      state.profile.xp -= xpNeededForLevel(state.profile.level);
      state.profile.level += 1;
      leveledUp = true;
    }
    if (state.profile.xp < 0) state.profile.xp = 0;

    if (state.profile.level >= 3) unlockAchievement("lv_3");
    saveJSON(STORAGE_KEYS.profile, state.profile);
    renderProfile();

    if (leveledUp) {
      playSound("levelup");
      $("levelUpNum").textContent = `LV.${state.profile.level}`;
      $("levelUpOverlay").classList.remove("hidden");
      setTimeout(() => $("levelUpOverlay").classList.add("hidden"), 2000);
    }
  }

  function renderProfile() {
    const need = xpNeededForLevel(state.profile.level);
    const pct = Math.min(100, Math.round((state.profile.xp / need) * 100));
    $("hudLvTag").textContent = `LV.${state.profile.level}`;
    $("hudLvXp").textContent = `${state.profile.xp} / ${need} XP`;
    $("growthStats").textContent = `已讨伐 ${state.profile.clearedCount} 项`;
    $("growthXpFill").style.width = `${pct}%`;

    $("achievementRow").innerHTML = ACHIEVEMENTS.map((a) => {
      const ok = state.profile.unlocked.includes(a.id);
      return `<span class="ach-chip ${ok ? "unlocked" : ""}" title="${escapeHtml(a.desc)}">${a.icon} ${escapeHtml(a.name)}</span>`;
    }).join("");
  }

  function vitalWord(key, val) {
    if (key === "slacking") return val >= 70 ? "警报" : val >= 50 ? "偏高" : "可控";
    if (key === "energy") return val >= 75 ? "充沛" : val >= 45 ? "正常" : "濒危";
    if (key === "focus") return val >= 75 ? "心流" : val >= 45 ? "凝神" : "涣散";
    return val >= 75 ? "稳健" : val >= 45 ? "波动" : "危急";
  }

  function persistSession() {
    if (!state.currentResult) {
      try { localStorage.removeItem(STORAGE_KEYS.session); } catch {}
      return;
    }
    saveJSON(STORAGE_KEYS.session, {
      rawText: state.currentRawText,
      result: state.currentResult,
      npcId: state.npcId,
      moodId: state.moodId,
    });
  }

  function resetCurrentSession() {
    playSound("click");
    state.currentResult = null;
    state.currentRawText = "";
    persistSession();
    $("rawInput").value = "";
    updateCharCount();
    $("sampleHint").textContent = "Ctrl + Enter 立即提炼";
    $("statusPlaceholder").classList.remove("hidden");
    $("mainQuestList").innerHTML = `<div class="empty-hint">提炼后将自动拆出主线 BOSS 副本</div>`;
    $("sideQuestList").innerHTML = `<div class="empty-hint">轻装小事会归类到这里</div>`;
    $("lootGrid").innerHTML = "";
    $("questProgressText").textContent = "主线 0 / 0";
    $("questProgressFill").style.width = "0%";
    $("lootStatusTip").textContent = "清完主线解锁";
    showToast("🔄 已清空当前面板，随时开始新一轮！");
  }

  /* ---- Render Status Dashboard ---- */
  function renderResult(data) {
    if (!data) {
      $("statusPlaceholder").classList.remove("hidden");
      return;
    }
    state.currentResult = data;
    $("statusPlaceholder").classList.add("hidden");

    const hero = data.hero || {};
    const vitals = data.vitals || { energy: 60, focus: 60, slacking: 30, sanity: 65 };
    const radar = data.radar || {};
    const npc = data.npc || {};

    const modeBadge = $("resultModeBadge");
    if (data.is_real_ai) {
      modeBadge.textContent = data.mode === "bridge" ? "🟢 真 AI · Edge Gemini" : "⚡ 真 AI · API 极速";
      modeBadge.classList.add("real-ai");
    } else {
      modeBadge.textContent = "本地规则引擎（非真 AI）";
      modeBadge.classList.remove("real-ai");
    }

    $("heroAvatarBox").innerHTML = renderHeroAvatarSVG(hero.avatar_archetype, vitals);
    const rankEl = $("heroRank");
    const rk = hero.rank || "S";
    rankEl.textContent = rk;
    rankEl.className = `rank-stamp rank-${rk.replace("+", "")}`;

    $("heroTitle").textContent = hero.title || "赛博勇者";
    $("heroClass").textContent = hero.job_class || "冒险者";
    $("heroNameDisplay").textContent = hero.name || state.profile.heroName || "无名冒险者";
    $("heroPower").textContent = String(hero.combat_power || 3200);
    $("heroSummaryTag").textContent = hero.summary_tag || "";

    const e = clamp(vitals.energy, 0, 100);
    const f = clamp(vitals.focus, 0, 100);
    const s = clamp(vitals.slacking, 0, 100);
    const n = clamp(vitals.sanity, 0, 100);

    $("valEnergy").textContent = `${e}%`;
    $("barEnergy").style.width = `${e}%`;
    $("stateEnergy").textContent = vitalWord("energy", e);

    $("valFocus").textContent = `${f}%`;
    $("barFocus").style.width = `${f}%`;
    $("stateFocus").textContent = vitalWord("focus", f);

    $("valSlacking").textContent = `${s}%`;
    $("barSlacking").style.width = `${s}%`;
    $("stateSlacking").textContent = vitalWord("slacking", s);

    $("valSanity").textContent = `${n}%`;
    $("barSanity").style.width = `${n}%`;
    $("stateSanity").textContent = vitalWord("sanity", n);

    $("vitalSlackWrap").classList.toggle("pulse-alert", s >= 70);
    $("radarWrap").innerHTML = renderRadarSVG(radar);

    const buffs = Array.isArray(data.buffs) ? data.buffs : [];
    $("buffsList").innerHTML = buffs
      .map(
        (b) => `
      <div class="buff-chip ${b.type === "debuff" ? "debuff" : ""}">
        <div class="buff-icon">${escapeHtml(b.icon || "✨")}</div>
        <div class="buff-info">
          <div class="buff-head-line">
            <span class="buff-name">${escapeHtml(b.name)}</span>
            <span class="buff-tag">${b.type === "debuff" ? "-DEBUFF" : "+BUFF"}</span>
          </div>
          <div class="buff-desc">${escapeHtml(b.desc)}</div>
        </div>
      </div>`
      )
      .join("");

    $("npcPortrait").innerHTML = renderNpcAvatarSVG(npc.id || state.npcId);
    $("npcNameDisplay").textContent = npc.display_name || "毒舌公会接待员·米娅";
    $("npcComment").textContent = npc.comment || "";
    $("npcFortune").textContent = npc.fortune || EXTRA_FORTUNES[0];

    renderQuests();
    renderLoot();
    persistSession();
  }

  function renderQuests() {
    const data = state.currentResult;
    if (!data) return;

    const mainList = Array.isArray(data.main_quests) ? data.main_quests : [];
    const sideList = Array.isArray(data.side_quests) ? data.side_quests : [];
    const mainDone = mainList.filter((q) => q.done).length;
    const pct = mainList.length ? Math.round((mainDone / mainList.length) * 100) : 0;

    $("questProgressText").textContent = `主线 ${mainDone} / ${mainList.length}`;
    $("questProgressFill").style.width = `${pct}%`;
    $("lootStatusTip").textContent = mainList.length > 0 && mainDone === mainList.length ? "🎉 已全部解锁！" : "清完主线解锁";

    const buildQuestHtml = (q, group) => {
      const cat = group === "main" ? q.difficulty || "精英" : "side";
      const badgeText = group === "main" ? q.difficulty || "精英" : q.tag || "支线";
      return `
        <div class="quest-item cat-${escapeHtml(cat)} ${q.done ? "done" : ""}" data-group="${group}" data-id="${escapeHtml(q.id)}">
          <button type="button" class="q-check" title="${q.done ? "取消完成" : "标记讨伐完成"}">${q.done ? "✓" : ""}</button>
          <div class="q-body">
            <div class="q-top">
              <span class="q-badge">${escapeHtml(badgeText)}</span>
              <span class="q-xp">+${clamp(q.xp, 10, 500)} XP</span>
            </div>
            <div class="q-title">${escapeHtml(q.title)}</div>
            <div class="q-raw">${escapeHtml(q.raw_task || "")}</div>
            ${q.hint ? `<div class="q-hint">💡 ${escapeHtml(q.hint)}</div>` : ""}
          </div>
        </div>`;
    };

    $("mainQuestList").innerHTML = mainList.length
      ? mainList.map((q) => buildQuestHtml(q, "main")).join("")
      : `<div class="empty-hint">暂无主线任务</div>`;
    $("sideQuestList").innerHTML = sideList.length
      ? sideList.map((q) => buildQuestHtml(q, "side")).join("")
      : `<div class="empty-hint">暂无支线委托</div>`;

    document.querySelectorAll(".quest-item .q-check").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const item = e.currentTarget.closest(".quest-item");
        toggleQuest(item.dataset.group, item.dataset.id, e.currentTarget);
      });
    });
  }

  function renderLoot() {
    const list = Array.isArray(state.currentResult?.loot_drops) ? state.currentResult.loot_drops : [];
    $("lootGrid").innerHTML = list
      .slice(0, 3)
      .map(
        (l) => `
      <div class="loot-item rarity-${escapeHtml(l.rarity || "稀有")}" title="${escapeHtml(l.desc || "")}">
        <div class="loot-icon-pedestal">${escapeHtml(l.icon || "🎁")}</div>
        <div class="loot-name">${escapeHtml(l.name)}</div>
        <span class="loot-rarity">${escapeHtml(l.rarity || "稀有")}</span>
      </div>`
      )
      .join("");
  }

  function toggleQuest(group, id, btnEl) {
    if (!state.currentResult) return;
    const list = group === "main" ? state.currentResult.main_quests : state.currentResult.side_quests;
    const q = (list || []).find((x) => x.id === id);
    if (!q) return;

    q.done = !q.done;
    if (q.done) {
      playSound("slash");
      state.profile.clearedCount += 1;
      if (state.profile.clearedCount >= 3) unlockAchievement("quest_3");
      if (state.profile.clearedCount >= 10) unlockAchievement("quest_10");
      addXp(clamp(q.xp, 10, 500), btnEl);
      const mainDoneAll =
        state.currentResult.main_quests.length > 0 &&
        state.currentResult.main_quests.every((x) => x.done);
      if (group === "main" && mainDoneAll) {
        showToast("🎉 主线全清！今日战利品已解锁！", 3600);
        playSound("levelup");
      }
    } else {
      playSound("click");
      state.profile.clearedCount = Math.max(0, state.profile.clearedCount - 1);
      addXp(-clamp(q.xp, 10, 500), btnEl);
    }
    saveJSON(STORAGE_KEYS.profile, state.profile);
    renderProfile();
    renderQuests();
    persistSession();
  }

  /* ---- API Calls ---- */
  async function loadStatus() {
    try {
      const resp = await fetch("/api/status");
      const data = await resp.json();
      if (!data.ok) return;
      state.npcs = data.npcs || [];
      state.moods = data.moods || [];
      state.samples = data.samples || [];
      state.bridge = data.bridge || state.bridge;

      $("npcSelect").innerHTML = state.npcs
        .map((n) => `<option value="${escapeHtml(n.id)}">${escapeHtml(n.icon)} ${escapeHtml(n.display_name)}</option>`)
        .join("");
      $("npcSelect").value = state.npcId;

      $("moodPills").innerHTML = state.moods
        .map(
          (m) =>
            `<button type="button" class="mood-pill ${m.id === state.moodId ? "active" : ""}" data-mood="${escapeHtml(
              m.id
            )}">${escapeHtml(m.label)}</button>`
        )
        .join("");
      document.querySelectorAll(".mood-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          playSound("click");
          state.moodId = btn.dataset.mood;
          document.querySelectorAll(".mood-pill").forEach((b) => b.classList.toggle("active", b === btn));
        });
      });

      updateBridgeBox();
    } catch {
      showAlert("无法连接本地服务，请确认 python server.py 正在运行。");
    }
  }

  function updateBridgeBox() {
    const box = $("bridgeStatusBox");
    if (!box) return;
    box.textContent = state.bridge.message || "未检测到 Edge 桥接状态。";
    box.classList.toggle("online", Boolean(state.bridge.connected));
  }

  async function runAnalyze() {
    if (state.busy) return;
    const rawText = $("rawInput").value.trim();
    if (!rawText) {
      playSound("error");
      showAlert("碎片熔炉还是空的！先粘贴一段待办/聊天记录，或点「🎲 换样本」。");
      return;
    }

    showAlert("");
    state.busy = true;
    state.currentRawText = rawText;
    state.profile.heroName = $("heroNameInput").value.trim() || "无名冒险者";
    saveJSON(STORAGE_KEYS.profile, state.profile);

    const btn = $("btnAnalyze");
    const btnText = $("btnAnalyzeText");
    btn.disabled = true;
    btnText.textContent =
      state.mode === "bridge"
        ? "正在召唤 Edge 网页端 Gemini…"
        : state.mode === "api"
        ? "正在连接大模型 API 提炼…"
        : "正在熔炉提炼中…";

    try {
      const resp = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: state.mode,
          raw_text: rawText,
          npc_id: state.npcId,
          mood_id: state.moodId,
          hero_name: state.profile.heroName,
          api_config: state.mode === "api" ? state.apiConfig : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        playSound("error");
        showAlert(data.error || "提炼失败，请稍后重试。");
        return;
      }

      playSound("forge");
      renderResult(data);
      state.profile.forgedCount += 1;
      unlockAchievement("first_forge");
      if ((data.vitals?.slacking || 0) >= 65) unlockAchievement("slacker_king");
      saveJSON(STORAGE_KEYS.profile, state.profile);
      renderProfile();
      showToast(data.is_real_ai ? "✨ 真 AI 勇者面板已锻造！" : "勇者面板已锻造（本地引擎）");
    } catch {
      playSound("error");
      showAlert("请求本地后端失败，请检查服务是否仍在运行。");
    } finally {
      state.busy = false;
      btn.disabled = false;
      btnText.textContent = "注入碎片 · 提炼勇者状态";
    }
  }

  async function rerollRoast() {
    if (!state.currentResult) {
      showToast("先提炼一张勇者状态卡再换吐槽吧！");
      return;
    }
    playSound("click");
    try {
      const resp = await fetch("/api/reroll_roast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          npc_id: state.npcId,
          hero_title: state.currentResult.hero?.title || "赛博勇者",
          vitals: state.currentResult.vitals || {},
          main_count: (state.currentResult.main_quests || []).length,
          prev_comment: state.currentResult.npc?.comment || "",
        }),
      });
      const data = await resp.json();
      if (data.ok) {
        state.currentResult.npc = {
          id: data.npc_id,
          name: data.npc_name,
          display_name: data.display_name,
          icon: data.icon,
          comment: data.comment,
          fortune: data.fortune,
        };
        $("npcPortrait").innerHTML = renderNpcAvatarSVG(data.npc_id);
        $("npcNameDisplay").textContent = data.display_name;
        $("npcComment").textContent = data.comment;
        $("npcFortune").textContent = data.fortune;
        persistSession();
      }
    } catch {
      showToast("换句吐槽失败，请稍后重试。");
    }
  }

  /* ---- Archives ---- */
  function saveCurrentArchive() {
    if (!state.currentResult) {
      showToast("还没有可保存的状态面板，先提炼一次吧！");
      return;
    }
    playSound("click");
    const entry = {
      id: `arc_${Date.now()}`,
      savedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      rawText: state.currentRawText,
      data: JSON.parse(JSON.stringify(state.currentResult)),
    };
    state.archives.unshift(entry);
    state.archives = state.archives.slice(0, 30);
    saveJSON(STORAGE_KEYS.archives, state.archives);
    if (state.archives.length >= 2) unlockAchievement("archivist");
    updateArchiveBadge();
    renderArchives();
    showToast("💾 已存入冒险档案库！");
  }

  function updateArchiveBadge() {
    $("archiveCount").textContent = String(state.archives.length);
  }

  function renderArchives() {
    const box = $("archiveList");
    if (!state.archives.length) {
      box.innerHTML = `<div class="empty-hint">档案库还是空的，提炼后点右下角「💾 存入档案」即可收藏。</div>`;
      return;
    }
    box.innerHTML = state.archives
      .map((a) => {
        const h = a.data?.hero || {};
        const v = a.data?.vitals || {};
        const mq = a.data?.main_quests || [];
        const done = mq.filter((x) => x.done).length;
        return `
          <div class="archive-item">
            <div class="archive-item-main">
              <div class="archive-item-title">[${escapeHtml(h.rank || "S")}] ${escapeHtml(h.title || "勇者")} · ${escapeHtml(h.job_class || "")}</div>
              <div class="archive-item-meta">${escapeHtml(a.savedAt)} · 精力 ${clamp(v.energy, 0, 100)}% / 摸鱼 ${clamp(v.slacking, 0, 100)}% · 主线 ${done}/${mq.length}</div>
            </div>
            <div class="archive-item-btns">
              <button type="button" class="mini-btn" data-arc-load="${escapeHtml(a.id)}">读取</button>
              <button type="button" class="mini-btn mini-btn-danger" data-arc-del="${escapeHtml(a.id)}">删除</button>
            </div>
          </div>`;
      })
      .join("");

    box.querySelectorAll("[data-arc-load]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = state.archives.find((x) => x.id === btn.dataset.arcLoad);
        if (!found) return;
        $("rawInput").value = found.rawText || "";
        updateCharCount();
        renderResult(found.data);
        closeModal("modalArchives");
        playSound("click");
        showToast("已读取历史勇者快照！");
      });
    });
    box.querySelectorAll("[data-arc-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.archives = state.archives.filter((x) => x.id !== btn.dataset.arcDel);
        saveJSON(STORAGE_KEYS.archives, state.archives);
        updateArchiveBadge();
        renderArchives();
        playSound("click");
      });
    });
  }

  /* ---- Report Copy ---- */
  function buildReportText() {
    const d = state.currentResult;
    if (!d) return "";
    const h = d.hero || {};
    const v = d.vitals || {};
    return [
      `🔮【赛博 RPG 状态栏战报 v2.3】`,
      `勇者：${h.name} | 称号：${h.title} (${h.job_class})`,
      `评级：${h.rank} | 战力：${h.combat_power} | 模式：${d.is_real_ai ? "真 AI 提炼" : "本地规则引擎（非真 AI）"}`,
      `状态：HP精力 ${v.energy}%  MP专注 ${v.focus}%  SLK摸鱼 ${v.slacking}%  SAN稳定 ${v.sanity}%`,
      ``,
      `⚔️ 主线讨伐：`,
      ...(d.main_quests || []).map((q) => `- [${q.done ? "x" : " "}] ${q.title}（+${q.xp} XP）`),
      ``,
      `🌿 支线委托：`,
      ...(d.side_quests || []).map((q) => `- [${q.done ? "x" : " "}] ${q.title}（+${q.xp} XP）`),
      ``,
      `💬 ${d.npc?.display_name || "NPC"}：${d.npc?.comment || ""}`,
      `🎴 今日勇者签：${d.npc?.fortune || ""}`,
    ].join("\n");
  }

  async function copyReport() {
    const text = buildReportText();
    if (!text) {
      showToast("先提炼一张勇者状态卡再复制战报吧！");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      playSound("click");
      showToast("📋 战报已复制到剪贴板！");
    } catch {
      showToast("浏览器未授权自动复制，请手动复制。");
    }
  }

  /* ---- SSR Collector Canvas Poster (with Illustrated SVG Portrait!) ---- */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 4) {
    const chars = Array.from(String(text || ""));
    let line = "";
    let lineNum = 0;
    for (let i = 0; i < chars.length; i++) {
      const test = line + chars[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, y + lineNum * lineHeight);
        line = chars[i];
        lineNum++;
        if (lineNum >= maxLines - 1) {
          const rest = chars.slice(i).join("");
          ctx.fillText(rest.length > 30 ? rest.slice(0, 29) + "…" : rest, x, y + lineNum * lineHeight);
          return;
        }
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, x, y + lineNum * lineHeight);
  }

  function loadSvgAsImage(svgMarkup) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgMarkup);
    });
  }

  async function renderPosterCanvas(data) {
    const canvas = $("posterCanvas");
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const h = data.hero || {};
    const v = data.vitals || {};
    const r = data.radar || {};

    const avatarImg = await loadSvgAsImage(renderHeroAvatarSVG(h.avatar_archetype, v));

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#0b112a");
    bg.addColorStop(0.5, "#17143a");
    bg.addColorStop(1, "#090d1f");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle floor grid
    ctx.strokeStyle = "rgba(125,160,235,0.065)";
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

    // Ornate double card frame
    const borderGrad = ctx.createLinearGradient(0, 0, W, H);
    borderGrad.addColorStop(0, "#22d3ee");
    borderGrad.addColorStop(0.5, "#a855f7");
    borderGrad.addColorStop(1, "#fbbf24");
    roundRect(ctx, 32, 32, W - 64, H - 64, 30);
    ctx.strokeStyle = borderGrad;
    ctx.lineWidth = 4;
    ctx.stroke();

    roundRect(ctx, 44, 44, W - 88, H - 88, 22);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Header bar
    ctx.fillStyle = "#67e8f9";
    ctx.font = "bold 28px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText("赛博 RPG 状态栏 v2.3  ·  SSR 典藏卡", 76, 98);
    ctx.textAlign = "right";
    ctx.fillStyle = data.is_real_ai ? "#6ee7b7" : "#fde68a";
    ctx.font = "bold 22px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(data.is_real_ai ? "真 AI 提炼" : "本地规则引擎（非真 AI）", W - 76, 98);
    ctx.textAlign = "left";

    // Hero Showcase Card with Illustrated Portrait
    roundRect(ctx, 68, 126, W - 136, 250, 24);
    const hGrad = ctx.createLinearGradient(68, 126, W - 68, 376);
    hGrad.addColorStop(0, "rgba(22,34,70,0.96)");
    hGrad.addColorStop(1, "rgba(44,20,78,0.92)");
    ctx.fillStyle = hGrad;
    ctx.fill();
    ctx.strokeStyle = "rgba(192,132,252,0.55)";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Draw Portrait Frame & Image
    roundRect(ctx, 94, 152, 198, 198, 22);
    ctx.fillStyle = "#080d20";
    ctx.fill();
    ctx.strokeStyle = "#22d3ee";
    ctx.lineWidth = 3;
    ctx.stroke();
    if (avatarImg) {
      ctx.save();
      roundRect(ctx, 96, 154, 194, 194, 20);
      ctx.clip();
      ctx.drawImage(avatarImg, 96, 154, 194, 194);
      ctx.restore();
    }

    // Rank Badge
    roundRect(ctx, W - 208, 154, 110, 82, 16);
    const rkGrad = ctx.createLinearGradient(W - 208, 154, W - 98, 236);
    rkGrad.addColorStop(0, "#f59e0b");
    rkGrad.addColorStop(1, "#ec4899");
    ctx.fillStyle = rkGrad;
    ctx.fill();
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 44px 'Bahnschrift', 'Microsoft YaHei UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(h.rank || "S", W - 153, 211);
    ctx.textAlign = "left";

    // Hero Text
    ctx.fillStyle = "#c084fc";
    ctx.font = "bold 25px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(`${h.job_class || "冒险者"}  ·  ${h.name || "无名冒险者"}`, 322, 198);

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 42px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(h.title || "赛博勇者", 322, 260);

    ctx.fillStyle = "#67e8f9";
    ctx.font = "bold 24px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(`综合战力 ${h.combat_power || 3200}   |   LV.${state.profile.level}`, 322, 314);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "20px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(h.summary_tag || "", 322, 348);

    // 4 Glossy Segmented Vital Bars
    const vitalDefs = [
      { code: "HP", label: "精力槽", val: clamp(v.energy, 0, 100), c1: "#059669", c2: "#34d399" },
      { code: "MP", label: "专注魔力", val: clamp(v.focus, 0, 100), c1: "#0284c7", c2: "#38bdf8" },
      { code: "SLK", label: "摸鱼嫌疑度", val: clamp(v.slacking, 0, 100), c1: "#e11d48", c2: "#fb7185" },
      { code: "SAN", label: "精神稳定度", val: clamp(v.sanity, 0, 100), c1: "#7c3aed", c2: "#c084fc" },
    ];
    vitalDefs.forEach((vd, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const bx = 68 + col * 484;
      const by = 408 + row * 94;
      roundRect(ctx, bx, by, 460, 78, 16);
      ctx.fillStyle = "rgba(8,13,28,0.9)";
      ctx.fill();
      ctx.strokeStyle = "rgba(148,163,184,0.22)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#f1f5f9";
      ctx.font = "bold 23px 'Microsoft YaHei UI', sans-serif";
      ctx.fillText(`[${vd.code}] ${vd.label}`, bx + 20, by + 33);
      ctx.textAlign = "right";
      ctx.fillStyle = vd.c2;
      ctx.fillText(`${vd.val}%`, bx + 440, by + 33);
      ctx.textAlign = "left";

      roundRect(ctx, bx + 20, by + 46, 420, 20, 8);
      ctx.fillStyle = "#050814";
      ctx.fill();
      const fg = ctx.createLinearGradient(bx + 20, 0, bx + 440, 0);
      fg.addColorStop(0, vd.c1);
      fg.addColorStop(1, vd.c2);
      roundRect(ctx, bx + 20, by + 46, Math.max(14, 4.2 * vd.val), 20, 8);
      ctx.fillStyle = fg;
      ctx.fill();
    });

    // Radar (left) + Quests (right)
    const rcx = 264;
    const rcy = 782;
    const maxR = 128;
    const axes = [
      ["执行", r.execution],
      ["专注", r.focus],
      ["抗压", r.resilience],
      ["摸鱼", r.slacking_skill],
      ["脑洞", r.creativity],
      ["幸运", r.luck],
    ];
    [0.33, 0.66, 1].forEach((ratio) => {
      ctx.beginPath();
      axes.forEach((_, i) => {
        const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
        const px = rcx + Math.cos(ang) * maxR * ratio;
        const py = rcy + Math.sin(ang) * maxR * ratio;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.strokeStyle = "rgba(148,163,184,0.28)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
    ctx.beginPath();
    axes.forEach((a, i) => {
      const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      const ratio = clamp(a[1] ?? 50, 8, 100) / 100;
      const px = rcx + Math.cos(ang) * maxR * ratio;
      const py = rcy + Math.sin(ang) * maxR * ratio;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = "rgba(139,92,246,0.34)";
    ctx.fill();
    ctx.strokeStyle = "#22d3ee";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.font = "bold 20px 'Microsoft YaHei UI', sans-serif";
    ctx.fillStyle = "#e2e8f0";
    ctx.textAlign = "center";
    axes.forEach((a, i) => {
      const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      ctx.fillText(`${a[0]} ${clamp(a[1], 0, 100)}`, rcx + Math.cos(ang) * (maxR + 34), rcy + Math.sin(ang) * (maxR + 28));
    });
    ctx.textAlign = "left";

    // Quests Card
    roundRect(ctx, 472, 622, W - 540, 326, 22);
    ctx.fillStyle = "rgba(8,13,28,0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(139,92,246,0.38)";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = "#fde68a";
    ctx.font = "bold 26px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText("⚔️ 今日核心讨伐悬赏", 500, 668);

    let qy = 716;
    (data.main_quests || []).slice(0, 4).forEach((q) => {
      ctx.fillStyle = q.done ? "#6ee7b7" : "#f8fafc";
      ctx.font = "bold 22px 'Microsoft YaHei UI', sans-serif";
      const txt = `${q.done ? "✓" : "◆"} ${q.title}`;
      ctx.fillText(txt.length > 20 ? txt.slice(0, 19) + "…" : txt, 500, qy);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "18px 'Microsoft YaHei UI', sans-serif";
      const raw = q.raw_task || "";
      ctx.fillText(raw.length > 26 ? raw.slice(0, 25) + "…" : raw, 524, qy + 26);
      qy += 60;
    });

    // NPC Dialogue Box
    roundRect(ctx, 68, 988, W - 136, 240, 22);
    ctx.fillStyle = "rgba(18,26,56,0.94)";
    ctx.fill();
    ctx.strokeStyle = "rgba(34,211,238,0.48)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#67e8f9";
    ctx.font = "bold 25px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(`${data.npc?.icon || "🗡️"} ${data.npc?.display_name || "毒舌 NPC 点评"}`, 102, 1036);

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "23px 'Microsoft YaHei UI', sans-serif";
    wrapCanvasText(ctx, data.npc?.comment || "", 102, 1082, W - 204, 34, 3);

    ctx.fillStyle = "#fde68a";
    ctx.font = "bold 22px 'Microsoft YaHei UI', sans-serif";
    ctx.fillText(`🎴 今日勇者签：${data.npc?.fortune || ""}`, 102, 1194);

    ctx.fillStyle = "#64748b";
    ctx.font = "19px 'Microsoft YaHei UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`赛博 RPG 状态栏 v2.3  ·  零依赖本地运行  ·  ${new Date().toLocaleDateString("zh-CN")}`, W / 2, 1280);
    ctx.textAlign = "left";
  }

  /* ---- Modals & Helpers ---- */
  function openModal(id) { $(id).classList.remove("hidden"); }
  function closeModal(id) { $(id).classList.add("hidden"); }
  function updateCharCount() { $("charCount").textContent = `${$("rawInput").value.length} / 3000`; }
  function syncApiFieldsVisibility() { $("fieldBaseUrl").classList.toggle("hidden", $("apiProvider").value === "gemini"); }

  function addQuickTask() {
    const input = $("quickTaskInput");
    const text = input.value.trim();
    if (!text) return;
    if (!state.currentResult) {
      showToast("先点一次「注入碎片」生成状态面板再追加任务吧！");
      return;
    }
    const newTask = {
      id: `s_custom_${Date.now()}`,
      title: `【临时委托】${text.slice(0, 14)}${text.length > 14 ? "…" : ""}`,
      raw_task: text,
      tag: "支线",
      xp: 50,
      hint: "临时记下就是为了不占脑子，做完点勾！",
      done: false,
    };
    state.currentResult.side_quests = state.currentResult.side_quests || [];
    state.currentResult.side_quests.push(newTask);
    input.value = "";
    playSound("click");
    renderQuests();
    showToast("➕ 已追加到支线委托！");
  }

  function insertNextSample() {
    if (!state.samples.length) return;
    const sample = state.samples[state.sampleIndex % state.samples.length];
    state.sampleIndex += 1;
    $("rawInput").value = sample.text;
    $("sampleHint").textContent = `当前样本：${sample.title}`;
    updateCharCount();
  }

  /* ---- Event Bindings ---- */
  function bindEvents() {
    $("npcSelect").addEventListener("change", (e) => {
      state.npcId = e.target.value;
      playSound("click");
      if (state.currentResult) rerollRoast();
    });

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        playSound("click");
        state.mode = btn.dataset.mode;
        document.querySelectorAll(".mode-btn").forEach((b) => b.classList.toggle("active", b === btn));
        showAlert("");
        if (state.mode === "api" && !state.apiConfig.api_key) {
          showToast("💡 已切到 API 极速模式，请点右上角「API」填写 Key");
        }
      });
    });

    $("btnSoundToggle").addEventListener("click", () => {
      state.soundOn = !state.soundOn;
      saveJSON(STORAGE_KEYS.sound, { on: state.soundOn });
      $("btnSoundToggle").textContent = state.soundOn ? "🔊 音效" : "🔇 静音";
      if (state.soundOn) playSound("click");
    });

    $("btnAlertClose").addEventListener("click", () => showAlert(""));

    $("btnPaste").addEventListener("click", async () => {
      playSound("click");
      try {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          $("rawInput").value = text.trim();
          updateCharCount();
          showToast("📋 已读取剪贴板碎片！");
        } else {
          showToast("剪贴板里暂时没有文字内容。");
        }
      } catch {
        showToast("浏览器未授权读取剪贴板，请直接按 Ctrl+V。");
      }
    });

    $("btnSample").addEventListener("click", () => {
      playSound("click");
      insertNextSample();
    });

    $("btnQuickDemo").addEventListener("click", () => {
      playSound("click");
      if (!$("rawInput").value.trim()) insertNextSample();
      runAnalyze();
    });

    $("btnClear").addEventListener("click", () => {
      playSound("click");
      $("rawInput").value = "";
      $("sampleHint").textContent = "Ctrl + Enter 立即提炼";
      updateCharCount();
    });

    $("rawInput").addEventListener("input", updateCharCount);
    $("rawInput").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runAnalyze();
      }
    });

    $("heroNameInput").addEventListener("change", () => {
      state.profile.heroName = $("heroNameInput").value.trim() || "无名冒险者";
      saveJSON(STORAGE_KEYS.profile, state.profile);
      if (state.currentResult?.hero) {
        state.currentResult.hero.name = state.profile.heroName;
        $("heroNameDisplay").textContent = state.profile.heroName;
      }
    });

    $("btnAnalyze").addEventListener("click", runAnalyze);
    $("heroTitle").title = "点击可自定义修改今日勇者称号";
    $("heroTitle").addEventListener("click", () => {
      if (!state.currentResult?.hero) return;
      const next = prompt("输入你想改的今日勇者称号（最多 20 字）：", state.currentResult.hero.title || "");
      if (next !== null && next.trim()) {
        state.currentResult.hero.title = next.trim().slice(0, 20);
        $("heroTitle").textContent = state.currentResult.hero.title;
        persistSession();
        playSound("click");
        showToast("✨ 勇者称号已更新！");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        ["modalApi", "modalArchives", "modalPoster"].forEach((id) => closeModal(id));
      }
    });
    $("btnRerollRoast").addEventListener("click", rerollRoast);
    $("btnAddTask").addEventListener("click", addQuickTask);
    $("quickTaskInput").addEventListener("keydown", (e) => { if (e.key === "Enter") addQuickTask(); });
    $("btnCopyReport").addEventListener("click", copyReport);
    $("btnSaveArchive").addEventListener("click", saveCurrentArchive);
    $("btnResetSession").addEventListener("click", resetCurrentSession);

    document.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll(".modal-backdrop").forEach((bd) => {
      bd.addEventListener("click", (e) => { if (e.target === bd) bd.classList.add("hidden"); });
    });

    $("btnOpenApi").addEventListener("click", () => {
      $("apiProvider").value = state.apiConfig.provider || "openai_compat";
      $("apiBaseUrl").value = state.apiConfig.base_url || "";
      $("apiModel").value = state.apiConfig.model || "";
      $("apiKey").value = state.apiConfig.api_key || "";
      syncApiFieldsVisibility();
      loadStatus();
      openModal("modalApi");
    });
    $("apiProvider").addEventListener("change", syncApiFieldsVisibility);
    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = API_PRESETS[btn.dataset.preset];
        if (!p) return;
        $("apiProvider").value = p.provider;
        $("apiBaseUrl").value = p.base_url;
        $("apiModel").value = p.model;
        syncApiFieldsVisibility();
        playSound("click");
      });
    });
    $("btnSaveApi").addEventListener("click", () => {
      state.apiConfig = {
        provider: $("apiProvider").value,
        base_url: $("apiBaseUrl").value.trim(),
        model: $("apiModel").value.trim(),
        api_key: $("apiKey").value.trim(),
      };
      saveJSON(STORAGE_KEYS.api, state.apiConfig);
      closeModal("modalApi");
      playSound("click");
      showToast("⚙️ API 配置已保存到本机浏览器！");
    });
    $("btnClearApi").addEventListener("click", () => {
      state.apiConfig.api_key = "";
      $("apiKey").value = "";
      saveJSON(STORAGE_KEYS.api, state.apiConfig);
      showToast("已清除本地保存的 API Key。");
    });

    $("btnOpenArchives").addEventListener("click", () => {
      renderArchives();
      openModal("modalArchives");
    });
    $("btnExportArchives").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state.archives, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cyber-rpg-archives-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("📤 档案 JSON 已导出！");
    });
    $("btnClearArchives").addEventListener("click", () => {
      state.archives = [];
      saveJSON(STORAGE_KEYS.archives, state.archives);
      updateArchiveBadge();
      renderArchives();
      showToast("已清空本地档案库。");
    });

    $("btnOpenPoster").addEventListener("click", async () => {
      if (!state.currentResult) {
        showToast("先提炼一张勇者状态卡再生成海报吧！");
        return;
      }
      await renderPosterCanvas(state.currentResult);
      openModal("modalPoster");
    });
    $("btnPosterCopyText").addEventListener("click", copyReport);
    $("btnDownloadPoster").addEventListener("click", () => {
      const canvas = $("posterCanvas");
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `cyber-rpg-hero-${Date.now()}.png`;
      a.click();
      playSound("click");
      showToast("⬇️ SSR 勇者海报 PNG 已下载！");
    });
  }

  /* ---- Init ---- */
  function init() {
    const savedApi = loadJSON(STORAGE_KEYS.api, null);
    if (savedApi) state.apiConfig = { ...state.apiConfig, ...savedApi };

    const savedProfile = loadJSON(STORAGE_KEYS.profile, null);
    if (savedProfile) state.profile = { ...state.profile, ...savedProfile };

    const savedArchives = loadJSON(STORAGE_KEYS.archives, []);
    if (Array.isArray(savedArchives)) state.archives = savedArchives;

    const savedSound = loadJSON(STORAGE_KEYS.sound, { on: true });
    state.soundOn = savedSound.on !== false;
    $("btnSoundToggle").textContent = state.soundOn ? "🔊 音效" : "🔇 静音";

    $("heroNameInput").value = state.profile.heroName || "无名冒险者";
    $("npcPortrait").innerHTML = renderNpcAvatarSVG("mia");
    renderProfile();
    updateArchiveBadge();
    bindEvents();

    const savedSession = loadJSON(STORAGE_KEYS.session, null);
    if (savedSession && savedSession.result) {
      state.currentRawText = savedSession.rawText || "";
      state.npcId = savedSession.npcId || state.npcId;
      state.moodId = savedSession.moodId || state.moodId;
      if (state.currentRawText) {
        $("rawInput").value = state.currentRawText;
        updateCharCount();
      }
      renderResult(savedSession.result);
    }

    loadStatus();
  }

  init();
})();
