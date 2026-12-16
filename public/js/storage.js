(function (global) {
  "use strict";

  const STORAGE_KEY = "toeic_parker_state_v1";
  const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
  const MAX_ANSWER_COUNT = 1000000;
  const VALID_WORD_ID = /^u\d{2}_\d{2}$/;
  const VALID_TABS = new Set(["quiz", "unseen", "favorites", "wrongbook", "wordlist"]);
  const VALID_MODES = new Set(["en-to-zh", "zh-to-en", "mixed"]);
  const VALID_ORDERS = new Set(["sequential", "random"]);

  function clampInt(val, maxVal) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.min(maxVal, Math.max(0, Math.floor(n)));
  }

  function createDefaultState() {
    return {
      version: 1,
      records: {},
      favorites: [],
      session: {
        activeTab: "quiz",
        quizMode: "en-to-zh",
        unitFilter: "all",
        onlyWrong: false,
        unseenOrder: "sequential",
        autoSpeak: false,
        recentIds: [],
        currentQuizQuestion: null,
        currentUnseenQuestion: null,
        currentFavoritesQuestion: null,
        currentWrongBookQuestion: null
      }
    };
  }

  function sanitizeQuestion(q) {
    if (!q || typeof q !== "object" || Array.isArray(q)) return null;
    if (typeof q.wordId !== "string" || !VALID_WORD_ID.test(q.wordId)) return null;
    if (q.direction !== "en-to-zh" && q.direction !== "zh-to-en") return null;
    if (!Array.isArray(q.options) || q.options.length !== 4) return null;

    const seenOptIds = new Set();
    let correctMatches = 0;
    const cleanOptions = [];
    for (let i = 0; i < q.options.length; i++) {
      const opt = q.options[i];
      if (!opt || typeof opt !== "object" || typeof opt.id !== "string" || !VALID_WORD_ID.test(opt.id)) {
        return null;
      }
      if (seenOptIds.has(opt.id)) return null;
      seenOptIds.add(opt.id);
      const isCorrect = opt.id === q.wordId;
      if (isCorrect) correctMatches++;
      cleanOptions.push({
        id: opt.id,
        text: String(opt.text || "").slice(0, 120),
        isCorrect: isCorrect
      });
    }
    if (correctMatches !== 1) return null;

    return {
      wordId: q.wordId,
      direction: q.direction,
      prompt: String(q.prompt || "").slice(0, 120),
      promptPos: String(q.promptPos || "").slice(0, 32),
      options: cleanOptions,
      answerId: q.wordId
    };
  }

  function sanitizeState(raw) {
    const base = createDefaultState();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;

    if (raw.records && typeof raw.records === "object" && !Array.isArray(raw.records)) {
      const keys = Object.keys(raw.records);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!VALID_WORD_ID.test(key)) continue;
        const entry = raw.records[key];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const correct = clampInt(entry.correct, MAX_ANSWER_COUNT);
        const wrong = clampInt(entry.wrong, MAX_ANSWER_COUNT);
        const seen = entry.seen === true || correct > 0 || wrong > 0;
        const lastAnsweredAt = clampInt(entry.lastAnsweredAt, Number.MAX_SAFE_INTEGER);
        base.records[key] = {
          seen: seen,
          correct: correct,
          wrong: wrong,
          lastAnsweredAt: lastAnsweredAt
        };
      }
    }

    if (Array.isArray(raw.favorites)) {
      const seenFavs = new Set();
      for (let i = 0; i < raw.favorites.length; i++) {
        const fid = raw.favorites[i];
        if (typeof fid === "string" && VALID_WORD_ID.test(fid) && !seenFavs.has(fid)) {
          seenFavs.add(fid);
          base.favorites.push(fid);
        }
      }
    }

    if (raw.session && typeof raw.session === "object") {
      const s = raw.session;
      if (VALID_TABS.has(s.activeTab)) base.session.activeTab = s.activeTab;
      if (VALID_MODES.has(s.quizMode)) base.session.quizMode = s.quizMode;
      if (VALID_ORDERS.has(s.unseenOrder)) base.session.unseenOrder = s.unseenOrder;
      if (s.unitFilter === "all") {
        base.session.unitFilter = "all";
      } else {
        const uNum = Math.floor(Number(s.unitFilter));
        if (Number.isFinite(uNum) && uNum >= 1 && uNum <= 999) {
          base.session.unitFilter = String(uNum);
        }
      }
      base.session.onlyWrong = s.onlyWrong === true;
      base.session.autoSpeak = s.autoSpeak === true;
      if (Array.isArray(s.recentIds)) {
        base.session.recentIds = s.recentIds
          .filter(function (id) { return typeof id === "string" && VALID_WORD_ID.test(id); })
          .slice(-5);
      }
      base.session.currentQuizQuestion = sanitizeQuestion(s.currentQuizQuestion);
      base.session.currentUnseenQuestion = sanitizeQuestion(s.currentUnseenQuestion);
      base.session.currentFavoritesQuestion = sanitizeQuestion(s.currentFavoritesQuestion);
      base.session.currentWrongBookQuestion = sanitizeQuestion(s.currentWrongBookQuestion);
    }

    return base;
  }

  function getDefaultStorage() {
    try {
      return global.localStorage;
    } catch (_) {
      return null;
    }
  }

  function loadState(storage) {
    const store = storage || getDefaultStorage();
    if (!store) return createDefaultState();
    try {
      const rawText = store.getItem(STORAGE_KEY);
      if (!rawText) return createDefaultState();
      return sanitizeState(JSON.parse(rawText));
    } catch (_) {
      return createDefaultState();
    }
  }

  function saveState(state, storage) {
    const store = storage || getDefaultStorage();
    if (!store) return false;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(sanitizeState(state)));
      return true;
    } catch (_) {
      return false;
    }
  }

  function exportProgressPayload(state) {
    const clean = sanitizeState(state);
    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      records: clean.records,
      favorites: clean.favorites,
      session: {
        activeTab: clean.session.activeTab,
        quizMode: clean.session.quizMode,
        unitFilter: clean.session.unitFilter,
        onlyWrong: clean.session.onlyWrong,
        unseenOrder: clean.session.unseenOrder,
        autoSpeak: clean.session.autoSpeak
      }
    });
  }

  function importProgressPayload(rawText) {
    if (typeof rawText !== "string" || !rawText.trim()) {
      return { ok: false, error: "備份內容為空" };
    }
    if (rawText.length > MAX_IMPORT_BYTES) {
      return { ok: false, error: "備份檔超過 2 MB 大小上限" };
    }
    let parsed;
    try {
      parsed = JSON.parse(rawText.trim());
    } catch (_) {
      return { ok: false, error: "JSON 格式錯誤，請確認複製完整內容" };
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      !parsed.records ||
      typeof parsed.records !== "object" ||
      Array.isArray(parsed.records)
    ) {
      return { ok: false, error: "缺少有效的進度紀錄欄位 (records)" };
    }
    const clean = sanitizeState(parsed);
    clean.session.currentQuizQuestion = null;
    clean.session.currentUnseenQuestion = null;
    clean.session.currentFavoritesQuestion = null;
    clean.session.currentWrongBookQuestion = null;
    return { ok: true, state: clean };
  }

  global.ToeicStorage = {
    STORAGE_KEY: STORAGE_KEY,
    createDefaultState: createDefaultState,
    sanitizeState: sanitizeState,
    loadState: loadState,
    saveState: saveState,
    exportProgressPayload: exportProgressPayload,
    importProgressPayload: importProgressPayload
  };
})(typeof window !== "undefined" ? window : globalThis);
