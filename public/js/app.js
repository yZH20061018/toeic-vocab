(function () {
  "use strict";

  const E = window.ToeicEngine;
  const S = window.ToeicStorage;
  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
  const PAGE_SIZE = 50;
  const OPTION_KEYS = ["A", "B", "C", "D"];

  let vocab = null;
  let wordMap = Object.create(null);
  let unitMap = Object.create(null);
  let state = S.loadState();

  // Ephemeral UI state for active answered card feedback
  let quizAnswerFeedback = null;
  let unseenAnswerFeedback = null;
  let favoritesAnswerFeedback = null;
  let wrongbookAnswerFeedback = null;
  let favoritesPracticing = false;
  let wrongbookPracticing = false;
  let favoritesRoundSize = 10;
  let favoritesRound = null;
  const MAX_HISTORY = 50;
  const zoneHistory = { quiz: [], unseen: [], favorites: [], wrongbook: [] };
  const zoneHistoryIndex = { quiz: -1, unseen: -1, favorites: -1, wrongbook: -1 };
  let wordlistFiltered = [];
  let wordlistLimit = PAGE_SIZE;

  const dom = {
    headerProgressText: document.getElementById("header-progress-text"),
    globalProgressBar: document.getElementById("global-progress-bar"),
    globalProgressFill: document.getElementById("global-progress-fill"),
    unseenBadge: document.getElementById("unseen-badge"),
    favoritesBadge: document.getElementById("favorites-badge"),
    wrongbookBadge: document.getElementById("wrongbook-badge"),
    tabBtns: Array.from(document.querySelectorAll(".tab-btn")),
    views: {
      quiz: document.getElementById("view-quiz"),
      unseen: document.getElementById("view-unseen"),
      favorites: document.getElementById("view-favorites"),
      wrongbook: document.getElementById("view-wrongbook"),
      wordlist: document.getElementById("view-wordlist")
    },
    quizUnitSelect: document.getElementById("quiz-unit-select"),
    onlyWrongBtn: document.getElementById("only-wrong-btn"),
    openWrongbookBtn: document.getElementById("open-wrongbook-btn"),
    wrongCountPill: document.getElementById("wrong-count-pill"),
    quizStage: document.getElementById("quiz-stage"),
    unseenUnitSelect: document.getElementById("unseen-unit-select"),
    unseenScopeHint: document.getElementById("unseen-scope-hint"),
    unseenStage: document.getElementById("unseen-stage"),
    favoritesUnitSelect: document.getElementById("favorites-unit-select"),
    favoritesPracticeBtn: document.getElementById("favorites-practice-btn"),
    favoritesScopeHint: document.getElementById("favorites-scope-hint"),
    favoritesListContainer: document.getElementById("favorites-list-container"),
    favoritesStage: document.getElementById("favorites-stage"),
    wrongbookUnitSelect: document.getElementById("wrongbook-unit-select"),
    wrongbookPracticeBtn: document.getElementById("wrongbook-practice-btn"),
    wrongbookScopeHint: document.getElementById("wrongbook-scope-hint"),
    wrongbookListContainer: document.getElementById("wrongbook-list-container"),
    wrongbookStage: document.getElementById("wrongbook-stage"),
    modeBtns: Array.from(document.querySelectorAll(".mode-btn")),
    orderBtns: Array.from(document.querySelectorAll(".order-btn")),
    roundSizeBtns: Array.from(document.querySelectorAll(".round-size-btn")),
    wordlistSearch: document.getElementById("wordlist-search"),
    wordlistUnitSelect: document.getElementById("wordlist-unit-select"),
    wordlistStatusSelect: document.getElementById("wordlist-status-select"),
    wordlistSortSelect: document.getElementById("wordlist-sort-select"),
    wordlistSummary: document.getElementById("wordlist-summary"),
    wordlistContainer: document.getElementById("wordlist-container"),
    loadMoreWrap: document.getElementById("load-more-wrap"),
    loadMoreBtn: document.getElementById("load-more-btn"),
    openSettingsBtn: document.getElementById("open-settings-btn"),
    closeSettingsBtn: document.getElementById("close-settings-btn"),
    settingsModal: document.getElementById("settings-modal"),
    statSeen: document.getElementById("stat-seen"),
    statUnseen: document.getElementById("stat-unseen"),
    statMastered: document.getElementById("stat-mastered"),
    statAccuracy: document.getElementById("stat-accuracy"),
    autoSpeakCheckbox: document.getElementById("auto-speak-checkbox"),
    copyBackupBtn: document.getElementById("copy-backup-btn"),
    downloadBackupBtn: document.getElementById("download-backup-btn"),
    uploadBackupInput: document.getElementById("upload-backup-input"),
    importTextarea: document.getElementById("import-textarea"),
    pasteRestoreBtn: document.getElementById("paste-restore-btn"),
    backupFeedback: document.getElementById("backup-feedback"),
    resetInitialWrap: document.getElementById("reset-initial-wrap"),
    resetProgressBtn: document.getElementById("reset-progress-btn"),
    resetConfirmWrap: document.getElementById("reset-confirm-wrap"),
    confirmResetBtn: document.getElementById("confirm-reset-btn"),
    cancelResetBtn: document.getElementById("cancel-reset-btn")
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function buildYoutubeUrl(word) {
    if (!word || !VIDEO_ID_RE.test(String(word.videoId || ""))) return null;
    const sec = Math.max(0, Math.floor(Number(word.seconds) || 0));
    return "https://youtu.be/" + word.videoId + "?t=" + sec;
  }

  let activeTtsAudio = null;
  const MAX_TTS_CACHE = 40;
  const ttsAudioCache = new Map();

  function buildTtsUrl(text) {
    return "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=en&q=" + encodeURIComponent(text);
  }

  function getOrCreateTtsAudio(text) {
    const key = String(text || "").trim().toLowerCase();
    if (!key) return null;
    const cached = ttsAudioCache.get(key);
    if (cached && !cached.error) {
      return cached;
    }
    const audio = new Audio(buildTtsUrl(text));
    audio.preload = "auto";
    ttsAudioCache.set(key, audio);
    if (ttsAudioCache.size > MAX_TTS_CACHE) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey && ttsAudioCache.get(oldestKey) !== activeTtsAudio) {
        ttsAudioCache.delete(oldestKey);
      }
    }
    return audio;
  }

  function preloadEnglish(text) {
    if (!text) return;
    try {
      const audio = getOrCreateTtsAudio(text);
      if (audio && audio.readyState === 0) {
        audio.load();
      }
    } catch (_) {
      // Ignore preload errors
    }
  }

  function speakWithSpeechSynthesis(text) {
    if (!("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-US";
      utter.rate = 0.92;
      const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      const preferred = voices.find(function (v) {
        return /google/i.test(v.name) && /^en[-_]?US/i.test(v.lang);
      }) || voices.find(function (v) {
        return /^en[-_]?US/i.test(v.lang);
      });
      if (preferred) utter.voice = preferred;
      window.speechSynthesis.speak(utter);
    } catch (_) {
      // Speech synthesis may be unavailable on some mobile browsers
    }
  }

  function speakEnglish(text) {
    if (!text) return;
    if (activeTtsAudio) {
      try { activeTtsAudio.pause(); } catch (_) {}
      activeTtsAudio = null;
    }
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    try {
      const audio = getOrCreateTtsAudio(text);
      if (!audio) return;
      activeTtsAudio = audio;
      try { audio.currentTime = 0; } catch (_) {}
      let fellBack = false;
      const fallback = function () {
        if (fellBack || activeTtsAudio !== audio) return;
        fellBack = true;
        activeTtsAudio = null;
        ttsAudioCache.delete(String(text).trim().toLowerCase());
        speakWithSpeechSynthesis(text);
      };
      audio.addEventListener("error", fallback, { once: true });
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(fallback);
      }
    } catch (_) {
      speakWithSpeechSynthesis(text);
    }
  }

  function persist() {
    S.saveState(state);
  }

  function getScopedWords(unitFilter) {
    if (!vocab) return [];
    if (unitFilter === "all") return vocab.words;
    const uNum = Number(unitFilter);
    return vocab.words.filter(function (w) { return w.unit === uNum; });
  }

  function isFavorite(wordId) {
    return Array.isArray(state.favorites) && state.favorites.indexOf(wordId) !== -1;
  }

  function handleToggleFavorite(wordId) {
    state.favorites = E.toggleFavorite(state.favorites, wordId);
    persist();
    syncHeaderAndBadges();
    const tab = state.session.activeTab;
    if (tab === "quiz" || tab === "unseen") renderQuestionStage(tab);
    else if (tab === "favorites") renderFavoritesView();
    else if (tab === "wrongbook") renderWrongBookView();
    else if (tab === "wordlist") renderWordlist(false);
  }

  function getFavoritesPool(unitVal) {
    const favSet = new Set(state.favorites || []);
    return getScopedWords(unitVal || "all").filter(function (w) {
      return favSet.has(w.id);
    });
  }

  function getWrongBookPool(unitVal) {
    return getScopedWords(unitVal || "all").filter(function (w) {
      const r = state.records[w.id];
      return r && r.wrong > 0;
    });
  }

  function getQuizPool() {
    let pool = getScopedWords(state.session.unitFilter);
    if (state.session.onlyWrong) {
      pool = pool.filter(function (w) {
        const r = state.records[w.id];
        return r && r.wrong > 0;
      });
    }
    return pool;
  }

  function populateUnitSelects() {
    const selects = [
      dom.quizUnitSelect,
      dom.unseenUnitSelect,
      dom.favoritesUnitSelect,
      dom.wrongbookUnitSelect,
      dom.wordlistUnitSelect
    ];
    selects.forEach(function (sel) {
      sel.textContent = "";
      const allOpt = document.createElement("option");
      allOpt.value = "all";
      allOpt.textContent = "全部 " + vocab.units.length + " 單元（" + vocab.words.length + " 字）";
      sel.appendChild(allOpt);
      vocab.units.forEach(function (u) {
        const opt = document.createElement("option");
        opt.value = String(u.unit);
        opt.textContent = u.title + "（" + u.wordCount + "）";
        sel.appendChild(opt);
      });
      sel.value = (sel === dom.quizUnitSelect || sel === dom.unseenUnitSelect)
        ? state.session.unitFilter
        : "all";
    });
  }

  function syncHeaderAndBadges() {
    const stats = E.computeStats(vocab.words, state.records);
    const pct = stats.total > 0 ? Math.round((stats.seen / stats.total) * 100) : 0;
    dom.headerProgressText.textContent =
      "已刷 " + stats.seen + " / " + stats.total + "（" + pct + "%）· 熟記 " + stats.mastered;
    dom.globalProgressFill.style.width = pct + "%";
    dom.globalProgressBar.setAttribute("aria-valuenow", String(pct));
    dom.unseenBadge.textContent = String(stats.unseen);
    dom.favoritesBadge.textContent = String((state.favorites || []).length);

    const allWrongCount = getWrongBookPool("all").length;
    dom.wrongbookBadge.textContent = String(allWrongCount);

    const scoped = getScopedWords(state.session.unitFilter);
    const wrongCount = scoped.filter(function (w) {
      const r = state.records[w.id];
      return r && r.wrong > 0;
    }).length;
    dom.wrongCountPill.textContent = String(wrongCount);
    dom.onlyWrongBtn.setAttribute("aria-pressed", String(state.session.onlyWrong));

    const scopedUnseen = scoped.filter(function (w) {
      const r = state.records[w.id];
      return !r || !r.seen;
    }).length;
    dom.unseenScopeHint.textContent = "本範圍未刷：" + scopedUnseen + " / " + scoped.length + " 字";

    dom.statSeen.textContent = String(stats.seen);
    dom.statUnseen.textContent = String(stats.unseen);
    dom.statMastered.textContent = String(stats.mastered);
    dom.statAccuracy.textContent = stats.accuracy + "%";
  }

  function syncModeAndOrderControls() {
    dom.modeBtns.forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.mode === state.session.quizMode);
    });
    dom.orderBtns.forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.order === state.session.unseenOrder);
    });
    dom.quizUnitSelect.value = state.session.unitFilter;
    dom.unseenUnitSelect.value = state.session.unitFilter;
    dom.autoSpeakCheckbox.checked = state.session.autoSpeak;
  }

  function normalizeUnitFilter() {
    if (state.session.unitFilter !== "all" && !unitMap[Number(state.session.unitFilter)]) {
      state.session.unitFilter = "all";
    }
  }

  function hydrateQuestionFromVocab(q) {
    if (!q || !wordMap[q.wordId] || !Array.isArray(q.options) || q.options.length !== 4) {
      return null;
    }
    const target = wordMap[q.wordId];
    const hydratedOptions = [];
    for (let i = 0; i < q.options.length; i++) {
      const optWord = wordMap[q.options[i].id];
      if (!optWord) return null;
      hydratedOptions.push({
        id: optWord.id,
        text: q.direction === "en-to-zh" ? optWord.zh : optWord.en,
        isCorrect: optWord.id === target.id
      });
    }
    return {
      wordId: target.id,
      direction: q.direction,
      prompt: q.direction === "en-to-zh" ? target.en : target.zh,
      promptPos: target.pos || "",
      options: hydratedOptions,
      answerId: target.id
    };
  }

  function isQuestionValidForPool(q, pool, requireUnseen) {
    if (!q || !wordMap[q.wordId]) return false;
    const inPool = pool.some(function (w) { return w.id === q.wordId; });
    if (!inPool) return false;
    if (requireUnseen && state.records[q.wordId] && state.records[q.wordId].seen) return false;
    if (state.session.quizMode !== "mixed" && q.direction !== state.session.quizMode) return false;
    return hydrateQuestionFromVocab(q) !== null;
  }

  function ensureQuizQuestion(forceNew) {
    const pool = getQuizPool();
    if (pool.length === 0) {
      state.session.currentQuizQuestion = null;
      persist();
      return null;
    }
    if (!forceNew && isQuestionValidForPool(state.session.currentQuizQuestion, pool, false)) {
      const hydrated = hydrateQuestionFromVocab(state.session.currentQuizQuestion);
      if (hydrated) {
        state.session.currentQuizQuestion = hydrated;
        return hydrated;
      }
    }
    const word = E.pickWeightedWord(pool, state.records, state.session.recentIds);
    const q = E.buildQuestion(word, vocab.words, state.session.quizMode);
    state.session.currentQuizQuestion = q;
    persist();
    if (state.session.autoSpeak && q.direction === "en-to-zh") {
      speakEnglish(word.en);
    }
    return q;
  }

  function ensureUnseenQuestion(forceNew, skipWordId) {
    const pool = getScopedWords(state.session.unitFilter);
    if (!forceNew && isQuestionValidForPool(state.session.currentUnseenQuestion, pool, true)) {
      const hydrated = hydrateQuestionFromVocab(state.session.currentUnseenQuestion);
      if (hydrated) {
        state.session.currentUnseenQuestion = hydrated;
        return hydrated;
      }
    }
    let word = null;
    if (skipWordId) {
      const unseenList = pool.filter(function (w) {
        return !state.records[w.id] || !state.records[w.id].seen;
      });
      if (unseenList.length > 1) {
        if (state.session.unseenOrder === "random") {
          const others = unseenList.filter(function (w) { return w.id !== skipWordId; });
          word = others[Math.floor(Math.random() * others.length)];
        } else {
          const idx = unseenList.findIndex(function (w) { return w.id === skipWordId; });
          word = unseenList[(idx + 1) % unseenList.length];
        }
      } else if (unseenList.length === 1) {
        word = unseenList[0];
      }
    } else {
      word = E.pickUnseenWord(pool, state.records, state.session.unseenOrder);
    }
    if (!word) {
      state.session.currentUnseenQuestion = null;
      persist();
      return null;
    }
    const q = E.buildQuestion(word, vocab.words, state.session.quizMode);
    state.session.currentUnseenQuestion = q;
    persist();
    if (state.session.autoSpeak && q.direction === "en-to-zh") {
      speakEnglish(word.en);
    }
    return q;
  }

  function startFavoritesRound(customWordIds) {
    let words = [];
    if (Array.isArray(customWordIds) && customWordIds.length > 0) {
      words = customWordIds.map(function (id) { return wordMap[id]; }).filter(Boolean);
      words = E.pickRandomRound(words, 0);
    } else {
      const pool = getFavoritesPool(dom.favoritesUnitSelect.value);
      words = E.pickRandomRound(pool, favoritesRoundSize);
    }
    if (words.length === 0) {
      favoritesRound = null;
      favoritesPracticing = false;
      state.session.currentFavoritesQuestion = null;
      renderFavoritesView();
      return;
    }
    favoritesRound = {
      queue: words.map(function (w) { return w.id; }),
      index: 0,
      results: Object.create(null),
      done: false
    };
    favoritesPracticing = true;
    favoritesAnswerFeedback = null;
    resetZoneHistory("favorites");
    const firstWord = wordMap[favoritesRound.queue[0]];
    const q = E.buildQuestion(firstWord, vocab.words, state.session.quizMode);
    state.session.currentFavoritesQuestion = q;
    persist();
    renderFavoritesView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function ensureCollectionQuestion(zone, forceNew) {
    const isFav = zone === "favorites";
    if (isFav) {
      if (!favoritesRound || !Array.isArray(favoritesRound.queue) || favoritesRound.queue.length === 0) {
        return null;
      }
      if (favoritesRound.done || favoritesRound.index >= favoritesRound.queue.length) {
        return null;
      }
      const targetId = favoritesRound.queue[favoritesRound.index];
      const targetWord = wordMap[targetId];
      if (!targetWord) return null;
      if (
        !forceNew &&
        state.session.currentFavoritesQuestion &&
        state.session.currentFavoritesQuestion.wordId === targetId &&
        (state.session.quizMode === "mixed" || state.session.currentFavoritesQuestion.direction === state.session.quizMode)
      ) {
        const hydrated = hydrateQuestionFromVocab(state.session.currentFavoritesQuestion);
        if (hydrated) {
          state.session.currentFavoritesQuestion = hydrated;
          return hydrated;
        }
      }
      const fq = E.buildQuestion(targetWord, vocab.words, state.session.quizMode);
      state.session.currentFavoritesQuestion = fq;
      persist();
      if (state.session.autoSpeak && fq.direction === "en-to-zh") {
        speakEnglish(targetWord.en);
      }
      return fq;
    }
    const pool = getWrongBookPool(dom.wrongbookUnitSelect.value);
    const sessionKey = "currentWrongBookQuestion";
    if (pool.length === 0) {
      state.session[sessionKey] = null;
      persist();
      return null;
    }
    if (!forceNew && isQuestionValidForPool(state.session[sessionKey], pool, false)) {
      const hydrated = hydrateQuestionFromVocab(state.session[sessionKey]);
      if (hydrated) {
        state.session[sessionKey] = hydrated;
        return hydrated;
      }
    }
    const word = E.pickWeightedWord(pool, state.records, state.session.recentIds);
    const q = E.buildQuestion(word, vocab.words, state.session.quizMode);
    state.session[sessionKey] = q;
    persist();
    if (state.session.autoSpeak && q.direction === "en-to-zh") {
      speakEnglish(word.en);
    }
    return q;
  }

  function getZoneStage(zone) {
    if (zone === "unseen") return dom.unseenStage;
    if (zone === "favorites") return dom.favoritesStage;
    if (zone === "wrongbook") return dom.wrongbookStage;
    return dom.quizStage;
  }

  function getZoneFeedback(zone) {
    if (zone === "unseen") return unseenAnswerFeedback;
    if (zone === "favorites") return favoritesAnswerFeedback;
    if (zone === "wrongbook") return wrongbookAnswerFeedback;
    return quizAnswerFeedback;
  }

  function setZoneFeedback(zone, val) {
    if (zone === "unseen") unseenAnswerFeedback = val;
    else if (zone === "favorites") favoritesAnswerFeedback = val;
    else if (zone === "wrongbook") wrongbookAnswerFeedback = val;
    else quizAnswerFeedback = val;
  }

  function getSessionQuestionKey(zone) {
    if (zone === "unseen") return "currentUnseenQuestion";
    if (zone === "favorites") return "currentFavoritesQuestion";
    if (zone === "wrongbook") return "currentWrongBookQuestion";
    return "currentQuizQuestion";
  }

  function resetZoneHistory(zone) {
    if (zone) {
      zoneHistory[zone] = [];
      zoneHistoryIndex[zone] = -1;
      return;
    }
    ["quiz", "unseen", "favorites", "wrongbook"].forEach(function (z) {
      zoneHistory[z] = [];
      zoneHistoryIndex[z] = -1;
    });
  }

  function syncHistoryWithQuestion(zone, question) {
    if (!question) return;
    const list = zoneHistory[zone];
    const idx = zoneHistoryIndex[zone];
    if (
      idx >= 0 &&
      list[idx] &&
      list[idx].question &&
      list[idx].question.wordId === question.wordId &&
      list[idx].question.direction === question.direction
    ) {
      list[idx].question = question;
      return;
    }
    if (idx >= 0 && idx < list.length - 1) {
      list.splice(idx + 1);
    }
    list.push({ question: question, feedback: getZoneFeedback(zone) });
    if (list.length > MAX_HISTORY) {
      list.shift();
    }
    zoneHistoryIndex[zone] = list.length - 1;
  }

  function goPrevQuestion(zone) {
    const idx = zoneHistoryIndex[zone];
    if (idx <= 0) return;
    const prevIdx = idx - 1;
    const entry = zoneHistory[zone][prevIdx];
    if (!entry) return;
    zoneHistoryIndex[zone] = prevIdx;
    if (zone === "favorites" && favoritesRound) {
      favoritesRound.index = Math.max(0, prevIdx);
      favoritesRound.done = false;
    }
    state.session[getSessionQuestionKey(zone)] = entry.feedback ? null : entry.question;
    setZoneFeedback(zone, entry.feedback || null);
    syncHeaderAndBadges();
    renderQuestionStage(zone);
  }

  function renderFavoritesRoundSummary(container) {
    const queue = favoritesRound ? favoritesRound.queue : [];
    const results = favoritesRound ? favoritesRound.results : {};
    const wrongWords = [];
    let correctCount = 0;
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      if (results[id] === true) {
        correctCount++;
      } else if (wordMap[id]) {
        wrongWords.push(wordMap[id]);
      }
    }

    container.textContent = "";
    const card = el("article", "quiz-card round-summary-card");
    const allCorrect = wrongWords.length === 0;
    card.appendChild(el("h2", "empty-title", allCorrect ? "🎉 本輪全部答對！" : "📊 本輪練習結算"));

    const statsGrid = el("div", "stats-grid");
    const boxTotal = el("div", "stat-box");
    boxTotal.appendChild(el("span", "stat-val", String(queue.length)));
    boxTotal.appendChild(el("span", "stat-lbl", "本輪題數"));
    statsGrid.appendChild(boxTotal);

    const boxCorrect = el("div", "stat-box");
    boxCorrect.appendChild(el("span", "stat-val", String(correctCount)));
    boxCorrect.appendChild(el("span", "stat-lbl", "答對題數"));
    statsGrid.appendChild(boxCorrect);

    const boxWrong = el("div", "stat-box");
    boxWrong.appendChild(el("span", "stat-val", String(wrongWords.length)));
    boxWrong.appendChild(el("span", "stat-lbl", "答錯題數"));
    statsGrid.appendChild(boxWrong);
    card.appendChild(statsGrid);

    const actions = el("div", "round-summary-actions");
    if (!allCorrect) {
      const retryWrongBtn = el("button", "primary-btn", "🔁 重練錯題 (" + wrongWords.length + " 題)");
      retryWrongBtn.type = "button";
      retryWrongBtn.id = "favorites-retry-wrong-btn";
      retryWrongBtn.addEventListener("click", function () {
        startFavoritesRound(wrongWords.map(function (w) { return w.id; }));
      });
      actions.appendChild(retryWrongBtn);
    }

    const newRoundBtn = el("button", allCorrect ? "primary-btn" : "secondary-btn", "🔄 再練一輪");
    newRoundBtn.type = "button";
    newRoundBtn.addEventListener("click", function () {
      startFavoritesRound();
    });
    actions.appendChild(newRoundBtn);

    const backBtn = el("button", "secondary-btn", "← 返回列表");
    backBtn.type = "button";
    backBtn.addEventListener("click", function () {
      favoritesPracticing = false;
      favoritesRound = null;
      renderFavoritesView();
    });
    actions.appendChild(backBtn);
    card.appendChild(actions);

    if (wrongWords.length > 0) {
      const listWrap = el("div", "wordlist-container");
      for (let i = 0; i < wrongWords.length; i++) {
        listWrap.appendChild(buildWordRow(wrongWords[i], null, { hideWeight: true }));
      }
      card.appendChild(listWrap);
    }

    container.appendChild(card);
  }

  function renderEmptyState(container, icon, title, desc, btnLabel, onClick) {
    container.textContent = "";
    const card = el("div", "empty-card");
    card.appendChild(el("div", "empty-icon", icon));
    card.appendChild(el("h2", "empty-title", title));
    card.appendChild(el("p", "empty-desc", desc));
    if (btnLabel && onClick) {
      const btn = el("button", "primary-btn", btnLabel);
      btn.type = "button";
      btn.addEventListener("click", onClick);
      card.appendChild(btn);
    }
    container.appendChild(card);
  }

  function renderQuestionStage(zone) {
    const isUnseenZone = zone === "unseen";
    const container = getZoneStage(zone);
    const feedback = getZoneFeedback(zone);

    if (zone === "favorites" && favoritesRound && favoritesRound.done) {
      renderFavoritesRoundSummary(container);
      return;
    }

    let question = null;
    if (feedback) {
      question = feedback.question;
    } else if (zone === "unseen") {
      question = ensureUnseenQuestion(false);
    } else if (zone === "favorites" || zone === "wrongbook") {
      question = ensureCollectionQuestion(zone, false);
    } else {
      question = ensureQuizQuestion(false);
    }

    if (!question) {
      if (isUnseenZone) {
        renderEmptyState(
          container,
          "🎉",
          "這個範圍的未刷單字都刷完啦！",
          "太棒了！你可以切換其他單元繼續探索新字，或前往「智慧刷題」用權重複習。",
          "前往智慧權重刷題",
          function () { switchTab("quiz"); }
        );
      } else if (zone === "favorites") {
        renderEmptyState(
          container,
          "⭐",
          "我的最愛目前沒有符合的單字",
          "在題目前點擊「☆ 加入最愛」即可收藏到這裡。",
          "返回我的最愛列表",
          function () {
            favoritesPracticing = false;
            renderFavoritesView();
          }
        );
      } else if (zone === "wrongbook") {
        renderEmptyState(
          container,
          "📕",
          "錯題本目前沒有符合的單字",
          "答錯的單字會自動收錄到錯題本中。",
          "返回錯題本列表",
          function () {
            wrongbookPracticing = false;
            renderWrongBookView();
          }
        );
      } else if (state.session.onlyWrong) {
        renderEmptyState(
          container,
          "✨",
          "目前範圍內沒有錯題紀錄",
          "關閉「僅刷錯題」即可繼續進行智慧權重刷題。",
          "關閉僅刷錯題",
          function () {
            state.session.onlyWrong = false;
            quizAnswerFeedback = null;
            persist();
            renderAll();
          }
        );
      } else {
        renderEmptyState(container, "📭", "沒有符合條件的單字", "請切換單元篩選條件。");
      }
      return;
    }

    const word = wordMap[question.wordId];
    syncHistoryWithQuestion(zone, question);
    preloadEnglish(word.en);
    const unitInfo = unitMap[word.unit];
    const rec = state.records[word.id] || { seen: false, correct: 0, wrong: 0 };
    const weight = E.computeWeight(rec);

    container.textContent = "";
    const card = el("article", "quiz-card");

    // Top meta bar
    const meta = el("div", "card-meta");
    const tags = el("div", "meta-tags");
    tags.appendChild(el("span", "pill pill-unit", unitInfo ? unitInfo.title : "Unit " + word.unit));
    if (zone === "favorites" && favoritesRound) {
      tags.appendChild(el("span", "pill pill-seen", "第 " + (favoritesRound.index + 1) + " / " + favoritesRound.queue.length + " 題"));
    } else {
      tags.appendChild(el("span", "pill pill-weight", "權重 " + weight.toFixed(2)));
    }
    tags.appendChild(el("span", "pill", "對 " + rec.correct + " · 錯 " + rec.wrong));
    meta.appendChild(tags);

    const tools = el("div", "card-tools");
    const favActive = isFavorite(word.id);
    const favBtn = el("button", "tool-btn tool-btn-fav" + (favActive ? " is-active" : ""), favActive ? "★ 已收藏" : "☆ 加入最愛");
    favBtn.type = "button";
    favBtn.setAttribute("aria-pressed", String(favActive));
    favBtn.addEventListener("click", function () { handleToggleFavorite(word.id); });
    tools.appendChild(favBtn);

    const openFavBtn = el("button", "tool-btn", "📁 最愛 (" + (state.favorites || []).length + ")");
    openFavBtn.type = "button";
    openFavBtn.title = "打開我的最愛資料夾";
    openFavBtn.addEventListener("click", function () { switchTab("favorites"); });
    tools.appendChild(openFavBtn);

    const speakBtn = el("button", "tool-btn", "🔊 發音");
    speakBtn.type = "button";
    speakBtn.addEventListener("click", function () { speakEnglish(word.en); });
    tools.appendChild(speakBtn);
    meta.appendChild(tools);
    card.appendChild(meta);

    // Prompt box
    const promptBox = el("div", "prompt-box");
    const dirLabel = question.direction === "en-to-zh"
      ? "英 → 中｜請選出正確的中文釋義"
      : "中 → 英｜請選出對應的英文單字";
    promptBox.appendChild(el("div", "prompt-direction", dirLabel));
    promptBox.appendChild(el("div", "prompt-main", question.prompt));
    if (question.direction === "en-to-zh" && word.ipa) {
      promptBox.appendChild(el("div", "prompt-ipa", word.ipa));
    }
    if (question.direction === "zh-to-en" && question.promptPos) {
      promptBox.appendChild(el("span", "prompt-pos", question.promptPos));
    }
    card.appendChild(promptBox);

    // 4 Options
    const optionsGrid = el("div", "options-grid");
    const showOptionExplain = Boolean(feedback);
    question.options.forEach(function (opt, idx) {
      const optWord = wordMap[opt.id];
      const btn = el("button", "option-btn");
      btn.type = "button";
      btn.dataset.optionIndex = String(idx);
      btn.appendChild(el("span", "option-key", OPTION_KEYS[idx] || String(idx + 1)));

      const body = el("span", "option-body");
      const mainLine = el("span", "option-main-line");
      mainLine.appendChild(el("span", "option-text", opt.text));
      if (question.direction === "zh-to-en" && optWord && optWord.ipa) {
        mainLine.appendChild(el("span", "option-ipa", optWord.ipa));
      }
      body.appendChild(mainLine);

      if (showOptionExplain && optWord) {
        const explainText = question.direction === "zh-to-en"
          ? "[" + optWord.pos + "] " + optWord.zh
          : optWord.en + (optWord.ipa ? " " + optWord.ipa : "") + " [" + optWord.pos + "]";
        body.appendChild(el("span", "option-explain", explainText));
      }
      btn.appendChild(body);

      if (feedback) {
        btn.disabled = true;
        if (opt.isCorrect) {
          btn.classList.add("correct");
        } else if (opt.id === feedback.selectedId) {
          btn.classList.add("wrong");
        } else {
          btn.classList.add("dimmed");
          if (showOptionExplain) btn.classList.add("has-explain");
        }
      } else {
        btn.addEventListener("click", function () {
          handleAnswer(zone, question, opt);
        });
      }
      optionsGrid.appendChild(btn);
    });
    card.appendChild(optionsGrid);

    // Answer Feedback + Next Button
    if (feedback) {
      const fb = el("div", "feedback-box " + (feedback.isCorrect ? "is-correct" : "is-wrong"));
      const weightSuffix = zone === "favorites"
        ? ""
        : "（權重 " + feedback.prevWeight.toFixed(2) + " → " + feedback.nextWeight.toFixed(2) + "）";
      fb.appendChild(
        el(
          "div",
          "feedback-title",
          (feedback.isCorrect ? "✅ 答對了！" : "❌ 答錯了，再多記一次！") + weightSuffix
        )
      );
      fb.appendChild(
        el(
          "div",
          "feedback-detail",
          word.en + (word.ipa ? "  " + word.ipa : "") + "  [" + word.pos + "]  " + word.zh
        )
      );
      const isLastFav = zone === "favorites" && favoritesRound && favoritesRound.index >= favoritesRound.queue.length - 1;
      const nextBtn = el("button", "primary-btn full-width", isLastFav ? "查看結算 →" : "下一題 →");
      nextBtn.type = "button";
      nextBtn.id = zone + "-next-btn";
      nextBtn.addEventListener("click", function () {
        advanceNextQuestion(zone);
      });
      fb.appendChild(nextBtn);
      card.appendChild(fb);
    }

    // Prev / Next navigation row
    const navRow = el("div", "card-nav-row");
    const prevBtn = el("button", "secondary-btn", "← 上一題");
    prevBtn.type = "button";
    prevBtn.disabled = zoneHistoryIndex[zone] <= 0;
    prevBtn.addEventListener("click", function () {
      goPrevQuestion(zone);
    });
    navRow.appendChild(prevBtn);

    const skipNextBtn = el("button", "secondary-btn", "下一題 →");
    skipNextBtn.type = "button";
    skipNextBtn.addEventListener("click", function () {
      advanceNextQuestion(zone);
    });
    navRow.appendChild(skipNextBtn);
    card.appendChild(navRow);

    container.appendChild(card);
  }

  function handleAnswer(zone, question, selectedOpt) {
    const prevRec = state.records[question.wordId];
    const prevWeight = E.computeWeight(prevRec);
    const isCorrect = Boolean(selectedOpt.isCorrect);

    state.records = E.recordAnswer(state.records, question.wordId, isCorrect, Date.now());
    const nextWeight = E.computeWeight(state.records[question.wordId]);

    state.session.recentIds = state.session.recentIds.concat([question.wordId]).slice(-5);
    state.session[getSessionQuestionKey(zone)] = null;

    if (zone === "favorites" && favoritesRound) {
      favoritesRound.results[question.wordId] = isCorrect;
    }

    const fbObj = {
      question: question,
      selectedId: selectedOpt.id,
      isCorrect: isCorrect,
      prevWeight: prevWeight,
      nextWeight: nextWeight
    };
    setZoneFeedback(zone, fbObj);
    const curIdx = zoneHistoryIndex[zone];
    if (curIdx >= 0 && zoneHistory[zone][curIdx]) {
      zoneHistory[zone][curIdx].feedback = fbObj;
    }
    persist();
    syncHeaderAndBadges();
    renderQuestionStage(zone);
  }

  function advanceNextQuestion(zone) {
    const list = zoneHistory[zone];
    const idx = zoneHistoryIndex[zone];
    if (idx >= 0 && idx < list.length - 1) {
      const nextEntry = list[idx + 1];
      zoneHistoryIndex[zone] = idx + 1;
      if (zone === "favorites" && favoritesRound) {
        favoritesRound.index = idx + 1;
        favoritesRound.done = false;
      }
      state.session[getSessionQuestionKey(zone)] = nextEntry.feedback ? null : nextEntry.question;
      setZoneFeedback(zone, nextEntry.feedback || null);
      syncHeaderAndBadges();
      renderQuestionStage(zone);
      return;
    }

    if (zone === "favorites" && favoritesRound) {
      favoritesAnswerFeedback = null;
      favoritesRound.index++;
      if (favoritesRound.index >= favoritesRound.queue.length) {
        favoritesRound.done = true;
        state.session.currentFavoritesQuestion = null;
        persist();
        renderQuestionStage("favorites");
        return;
      }
      ensureCollectionQuestion("favorites", true);
      syncHeaderAndBadges();
      renderQuestionStage("favorites");
      return;
    }

    const activeFb = getZoneFeedback(zone);
    const currentQ = activeFb ? activeFb.question : state.session[getSessionQuestionKey(zone)];
    const skipId = (!activeFb && currentQ) ? currentQ.wordId : null;
    if (skipId) {
      state.session.recentIds = state.session.recentIds.concat([skipId]).slice(-5);
    }

    setZoneFeedback(zone, null);
    if (zone === "unseen") ensureUnseenQuestion(true, skipId);
    else if (zone === "favorites" || zone === "wrongbook") ensureCollectionQuestion(zone, true);
    else ensureQuizQuestion(true);
    syncHeaderAndBadges();
    renderQuestionStage(zone);
  }

  function buildWordRow(w, extraActionBtn, opts) {
    const rec = state.records[w.id];
    const weight = E.computeWeight(rec);
    const u = unitMap[w.unit];
    const hideWeight = Boolean(opts && opts.hideWeight);

    const row = el("article", "word-row");

    const top = el("div", "word-row-top");
    const enGroup = el("div", "word-en-group");
    enGroup.appendChild(el("span", "word-en", w.en));
    enGroup.appendChild(el("span", "word-pos", w.pos));
    if (w.ipa) enGroup.appendChild(el("span", "word-ipa", w.ipa));
    top.appendChild(enGroup);

    const statusPill = rec && rec.seen
      ? (rec.correct >= 3 ? el("span", "pill pill-seen", "熟記") : el("span", "pill pill-unit", "已刷"))
      : el("span", "pill", "未刷");
    top.appendChild(statusPill);
    row.appendChild(top);

    row.appendChild(el("div", "word-zh", w.zh));

    const bottom = el("div", "word-row-bottom");
    const metaTags = el("div", "meta-tags");
    metaTags.appendChild(el("span", "pill", u ? u.title : "U" + w.unit));
    if (!hideWeight) {
      metaTags.appendChild(el("span", "pill pill-weight", "權重 " + weight.toFixed(2)));
    }
    const c = rec ? rec.correct : 0;
    const wr = rec ? rec.wrong : 0;
    metaTags.appendChild(el("span", wr > 0 ? "pill pill-wrong" : "pill", "對 " + c + " · 錯 " + wr));
    bottom.appendChild(metaTags);

    const tools = el("div", "card-tools");
    if (extraActionBtn) tools.appendChild(extraActionBtn);

    const spk = el("button", "tool-btn", "🔊");
    spk.type = "button";
    spk.ariaLabel = "朗讀 " + w.en;
    spk.addEventListener("click", function () { speakEnglish(w.en); });
    tools.appendChild(spk);
    bottom.appendChild(tools);
    row.appendChild(bottom);

    return row;
  }

  function renderCollectionView(opts) {
    const isPracticing = opts.practicing;
    const pool = opts.pool;
    opts.scopeHint.textContent = opts.hintPrefix + pool.length + " 個單字";
    opts.practiceBtn.textContent = isPracticing ? (opts.stopLabel || "← 返回列表") : opts.startLabel;
    opts.practiceBtn.disabled = !isPracticing && pool.length === 0;

    opts.listContainer.hidden = isPracticing;
    opts.stage.hidden = !isPracticing;

    if (isPracticing) {
      renderQuestionStage(opts.zone);
      return;
    }

    opts.listContainer.textContent = "";
    if (pool.length === 0) {
      renderEmptyState(opts.listContainer, opts.emptyIcon, opts.emptyTitle, opts.emptyDesc);
      return;
    }
    const frag = document.createDocumentFragment();
    for (let i = 0; i < pool.length; i++) {
      const w = pool[i];
      frag.appendChild(buildWordRow(w, opts.makeActionBtn(w), { hideWeight: Boolean(opts.hideWeight) }));
    }
    opts.listContainer.appendChild(frag);
  }

  function renderFavoritesView() {
    const pool = getFavoritesPool(dom.favoritesUnitSelect.value);
    renderCollectionView({
      zone: "favorites",
      practicing: favoritesPracticing,
      pool: pool,
      scopeHint: dom.favoritesScopeHint,
      practiceBtn: dom.favoritesPracticeBtn,
      listContainer: dom.favoritesListContainer,
      stage: dom.favoritesStage,
      hintPrefix: "共收藏 ",
      startLabel: "▶ 練習我的最愛",
      stopLabel: "結束練習",
      hideWeight: true,
      emptyIcon: "⭐",
      emptyTitle: "尚未收藏任何單字",
      emptyDesc: "在每題題目前點擊「☆ 加入最愛」，就能把題目存進這個資料夾。",
      makeActionBtn: function (w) {
        const btn = el("button", "tool-btn tool-btn-fav is-active", "★ 移出最愛");
        btn.type = "button";
        btn.addEventListener("click", function () { handleToggleFavorite(w.id); });
        return btn;
      }
    });
  }

  function renderWrongBookView() {
    const pool = getWrongBookPool(dom.wrongbookUnitSelect.value);
    renderCollectionView({
      zone: "wrongbook",
      practicing: wrongbookPracticing,
      pool: pool,
      scopeHint: dom.wrongbookScopeHint,
      practiceBtn: dom.wrongbookPracticeBtn,
      listContainer: dom.wrongbookListContainer,
      stage: dom.wrongbookStage,
      hintPrefix: "共收集 ",
      startLabel: "▶ 開始錯題練習",
      emptyIcon: "📕",
      emptyTitle: "目前沒有錯題紀錄",
      emptyDesc: "答錯的單字會自動跨單元整理到這裡，方便你集中複習。",
      makeActionBtn: function (w) {
        const btn = el("button", "tool-btn", "✓ 移出錯題本");
        btn.type = "button";
        btn.addEventListener("click", function () {
          state.records = E.clearWrongRecord(state.records, w.id);
          persist();
          syncHeaderAndBadges();
          renderWrongBookView();
        });
        return btn;
      }
    });
  }

  function renderWordlist(resetLimit) {
    if (resetLimit) wordlistLimit = PAGE_SIZE;
    wordlistFiltered = E.filterAndSortWords(vocab.words, state.records, {
      query: dom.wordlistSearch.value,
      unit: dom.wordlistUnitSelect.value,
      status: dom.wordlistStatusSelect.value,
      sortBy: dom.wordlistSortSelect.value,
      favorites: state.favorites
    });

    const showing = Math.min(wordlistLimit, wordlistFiltered.length);
    dom.wordlistSummary.textContent = "符合 " + wordlistFiltered.length + " 筆（已顯示 " + showing + " 筆）";
    dom.wordlistContainer.textContent = "";

    if (wordlistFiltered.length === 0) {
      renderEmptyState(dom.wordlistContainer, "🔍", "找不到符合的單字", "試試看調整搜尋關鍵字或篩選條件。");
      dom.loadMoreWrap.hidden = true;
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < showing; i++) {
      const w = wordlistFiltered[i];
      const favActive = isFavorite(w.id);
      const favBtn = el("button", "tool-btn tool-btn-fav" + (favActive ? " is-active" : ""), favActive ? "★" : "☆");
      favBtn.type = "button";
      favBtn.ariaLabel = favActive ? "移出我的最愛" : "加入我的最愛";
      favBtn.addEventListener("click", function () { handleToggleFavorite(w.id); });
      frag.appendChild(buildWordRow(w, favBtn));
    }

    dom.wordlistContainer.appendChild(frag);
    dom.loadMoreWrap.hidden = showing >= wordlistFiltered.length;
  }

  function switchTab(tabName) {
    state.session.activeTab = tabName;
    persist();

    dom.tabBtns.forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    Object.keys(dom.views).forEach(function (key) {
      const active = key === tabName;
      dom.views[key].hidden = !active;
      dom.views[key].classList.toggle("active", active);
    });

    if (tabName === "quiz") renderQuestionStage("quiz");
    if (tabName === "unseen") renderQuestionStage("unseen");
    if (tabName === "favorites") renderFavoritesView();
    if (tabName === "wrongbook") renderWrongBookView();
    if (tabName === "wordlist") renderWordlist(true);
  }

  function renderAll() {
    syncHeaderAndBadges();
    syncModeAndOrderControls();
    switchTab(state.session.activeTab);
  }

  function setBackupFeedback(msg, isError) {
    dom.backupFeedback.textContent = msg;
    dom.backupFeedback.style.color = isError ? "var(--danger)" : "var(--success)";
  }

  function bindEvents() {
    dom.tabBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.dataset.tab);
      });
    });

    function onUnitChange(newVal) {
      state.session.unitFilter = newVal;
      state.session.currentQuizQuestion = null;
      state.session.currentUnseenQuestion = null;
      quizAnswerFeedback = null;
      unseenAnswerFeedback = null;
      resetZoneHistory("quiz");
      resetZoneHistory("unseen");
      persist();
      syncHeaderAndBadges();
      syncModeAndOrderControls();
      if (state.session.activeTab === "quiz") renderQuestionStage("quiz");
      if (state.session.activeTab === "unseen") renderQuestionStage("unseen");
    }

    dom.quizUnitSelect.addEventListener("change", function () {
      onUnitChange(dom.quizUnitSelect.value);
    });
    dom.unseenUnitSelect.addEventListener("change", function () {
      onUnitChange(dom.unseenUnitSelect.value);
    });

    dom.onlyWrongBtn.addEventListener("click", function () {
      state.session.onlyWrong = !state.session.onlyWrong;
      state.session.currentQuizQuestion = null;
      quizAnswerFeedback = null;
      persist();
      syncHeaderAndBadges();
      renderQuestionStage("quiz");
    });

    dom.openWrongbookBtn.addEventListener("click", function () {
      switchTab("wrongbook");
    });

    dom.favoritesUnitSelect.addEventListener("change", function () {
      state.session.currentFavoritesQuestion = null;
      favoritesAnswerFeedback = null;
      favoritesPracticing = false;
      favoritesRound = null;
      resetZoneHistory("favorites");
      renderFavoritesView();
    });

    dom.roundSizeBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const size = Number(btn.dataset.size) || 0;
        favoritesRoundSize = size;
        dom.roundSizeBtns.forEach(function (b) {
          b.classList.toggle("active", b === btn);
        });
        if (favoritesPracticing) {
          startFavoritesRound();
        }
      });
    });

    dom.favoritesPracticeBtn.addEventListener("click", function () {
      if (favoritesPracticing) {
        favoritesPracticing = false;
        favoritesRound = null;
        favoritesAnswerFeedback = null;
        state.session.currentFavoritesQuestion = null;
        resetZoneHistory("favorites");
        renderFavoritesView();
        return;
      }
      startFavoritesRound();
    });

    dom.wrongbookUnitSelect.addEventListener("change", function () {
      state.session.currentWrongBookQuestion = null;
      wrongbookAnswerFeedback = null;
      resetZoneHistory("wrongbook");
      renderWrongBookView();
    });

    dom.wrongbookPracticeBtn.addEventListener("click", function () {
      wrongbookPracticing = !wrongbookPracticing;
      wrongbookAnswerFeedback = null;
      if (wrongbookPracticing) {
        state.session.currentWrongBookQuestion = null;
        resetZoneHistory("wrongbook");
      }
      renderWrongBookView();
      if (wrongbookPracticing) window.scrollTo({ top: 0, behavior: "smooth" });
    });

    dom.modeBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const mode = btn.dataset.mode;
        if (state.session.quizMode === mode) return;
        state.session.quizMode = mode;
        state.session.currentQuizQuestion = null;
        state.session.currentUnseenQuestion = null;
        state.session.currentFavoritesQuestion = null;
        state.session.currentWrongBookQuestion = null;
        quizAnswerFeedback = null;
        unseenAnswerFeedback = null;
        favoritesAnswerFeedback = null;
        wrongbookAnswerFeedback = null;
        resetZoneHistory();
        persist();
        syncModeAndOrderControls();
        if (state.session.activeTab === "quiz") renderQuestionStage("quiz");
        if (state.session.activeTab === "unseen") renderQuestionStage("unseen");
        if (state.session.activeTab === "favorites" && favoritesPracticing) renderQuestionStage("favorites");
        if (state.session.activeTab === "wrongbook" && wrongbookPracticing) renderQuestionStage("wrongbook");
      });
    });

    dom.orderBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        const ord = btn.dataset.order;
        if (state.session.unseenOrder === ord) return;
        state.session.unseenOrder = ord;
        state.session.currentUnseenQuestion = null;
        unseenAnswerFeedback = null;
        persist();
        syncModeAndOrderControls();
        renderQuestionStage("unseen");
      });
    });

    let searchTimer = null;
    dom.wordlistSearch.addEventListener("input", function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { renderWordlist(true); }, 120);
    });
    dom.wordlistUnitSelect.addEventListener("change", function () { renderWordlist(true); });
    dom.wordlistStatusSelect.addEventListener("change", function () { renderWordlist(true); });
    dom.wordlistSortSelect.addEventListener("change", function () { renderWordlist(true); });
    dom.loadMoreBtn.addEventListener("click", function () {
      wordlistLimit += PAGE_SIZE;
      renderWordlist(false);
    });

    // Settings & Backup Modal
    dom.openSettingsBtn.addEventListener("click", function () {
      syncHeaderAndBadges();
      dom.backupFeedback.textContent = "";
      dom.resetInitialWrap.hidden = false;
      dom.resetConfirmWrap.hidden = true;
      dom.settingsModal.hidden = false;
    });
    dom.closeSettingsBtn.addEventListener("click", function () {
      dom.settingsModal.hidden = true;
    });
    dom.settingsModal.addEventListener("click", function (ev) {
      if (ev.target === dom.settingsModal) dom.settingsModal.hidden = true;
    });

    dom.autoSpeakCheckbox.addEventListener("change", function () {
      state.session.autoSpeak = dom.autoSpeakCheckbox.checked;
      persist();
    });

    dom.copyBackupBtn.addEventListener("click", function () {
      const payload = S.exportProgressPayload(state);
      dom.importTextarea.value = payload;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(payload).then(
          function () { setBackupFeedback("已複製進度碼到剪貼簿！", false); },
          function () { setBackupFeedback("已產生進度碼於下方文字框，請手動全選複製。", false); }
        );
      } else {
        dom.importTextarea.select();
        setBackupFeedback("已產生進度碼於下方文字框，請手動複製。", false);
      }
    });

    dom.downloadBackupBtn.addEventListener("click", function () {
      const payload = S.exportProgressPayload(state);
      const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "toeic-progress-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      setBackupFeedback("已下載 JSON 進度備份檔！", false);
    });

    dom.uploadBackupInput.addEventListener("change", function () {
      const file = dom.uploadBackupInput.files && dom.uploadBackupInput.files[0];
      if (!file) return;
      if (file.size > MAX_UPLOAD_BYTES) {
        dom.uploadBackupInput.value = "";
        setBackupFeedback("備份檔超過 2 MB 大小上限，請確認檔案正確。", true);
        return;
      }
      const reader = new FileReader();
      reader.onload = function () {
        applyImport(String(reader.result || ""));
        dom.uploadBackupInput.value = "";
      };
      reader.onerror = function () {
        dom.uploadBackupInput.value = "";
        setBackupFeedback("讀取檔案失敗，請重試或改用貼上進度碼還原。", true);
      };
      reader.readAsText(file, "utf-8");
    });

    dom.pasteRestoreBtn.addEventListener("click", function () {
      applyImport(dom.importTextarea.value);
    });

    dom.resetProgressBtn.addEventListener("click", function () {
      dom.resetInitialWrap.hidden = true;
      dom.resetConfirmWrap.hidden = false;
    });
    dom.cancelResetBtn.addEventListener("click", function () {
      dom.resetInitialWrap.hidden = false;
      dom.resetConfirmWrap.hidden = true;
    });
    dom.confirmResetBtn.addEventListener("click", function () {
      state = S.createDefaultState();
      quizAnswerFeedback = null;
      unseenAnswerFeedback = null;
      favoritesAnswerFeedback = null;
      wrongbookAnswerFeedback = null;
      favoritesPracticing = false;
      wrongbookPracticing = false;
      resetZoneHistory();
      persist();
      dom.resetInitialWrap.hidden = false;
      dom.resetConfirmWrap.hidden = true;
      setBackupFeedback("已清除全部刷題紀錄。", false);
      renderAll();
    });

    // Desktop keyboard shortcuts
    document.addEventListener("keydown", function (ev) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (!dom.settingsModal.hidden) {
        if (ev.key === "Escape") dom.settingsModal.hidden = true;
        return;
      }
      const targetEl = ev.target;
      const tag = targetEl && targetEl.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const tab = state.session.activeTab;
      const isQuizStageActive =
        tab === "quiz" ||
        tab === "unseen" ||
        (tab === "favorites" && favoritesPracticing) ||
        (tab === "wrongbook" && wrongbookPracticing);
      if (!isQuizStageActive) return;

      const stage = getZoneStage(tab);
      const feedback = getZoneFeedback(tab);

      if (!feedback && ["1", "2", "3", "4"].indexOf(ev.key) !== -1) {
        const idx = Number(ev.key) - 1;
        const btn = stage.querySelector('.option-btn[data-option-index="' + idx + '"]');
        if (btn && !btn.disabled) btn.click();
      } else if (feedback && (ev.key === "Enter" || ev.key === " ")) {
        const isNextBtn = targetEl && targetEl.id === tab + "-next-btn";
        if ((tag === "BUTTON" || tag === "A") && !isNextBtn) return;
        ev.preventDefault();
        advanceNextQuestion(tab);
      } else if (ev.key === "r" || ev.key === "R") {
        const sessionKey = tab === "unseen"
          ? "currentUnseenQuestion"
          : (tab === "favorites"
            ? "currentFavoritesQuestion"
            : (tab === "wrongbook" ? "currentWrongBookQuestion" : "currentQuizQuestion"));
        const q = feedback ? feedback.question : state.session[sessionKey];
        if (q && wordMap[q.wordId]) speakEnglish(wordMap[q.wordId].en);
      }
    });
  }

  function applyImport(rawText) {
    const res = S.importProgressPayload(rawText);
    if (!res.ok) {
      setBackupFeedback(res.error || "還原失敗", true);
      return;
    }
    state = res.state;
    normalizeUnitFilter();
    quizAnswerFeedback = null;
    unseenAnswerFeedback = null;
    favoritesAnswerFeedback = null;
    wrongbookAnswerFeedback = null;
    favoritesPracticing = false;
    wrongbookPracticing = false;
    persist();
    const count = Object.keys(state.records).length;
    setBackupFeedback("還原成功！已恢復 " + count + " 筆單字學習紀錄。", false);
    renderAll();
  }

  function loadVocabFallbackScript() {
    if (window.TOEIC_VOCAB) return Promise.resolve(window.TOEIC_VOCAB);
    return new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      script.src = "./data/vocab.js";
      script.onload = function () {
        if (window.TOEIC_VOCAB) resolve(window.TOEIC_VOCAB);
        else reject(new Error("vocab.js 載入完成但缺少資料內容。"));
      };
      script.onerror = function () {
        reject(new Error("無法載入詞庫資料，請確認 data/vocab.json 或 data/vocab.js 存在。"));
      };
      document.head.appendChild(script);
    });
  }

  async function loadVocabData() {
    if (window.location.protocol !== "file:") {
      try {
        const resp = await fetch("./data/vocab.json", { cache: "no-cache" });
        if (resp.ok) {
          return await resp.json();
        }
      } catch (_) {
        // Fallback to local script
      }
    }
    return await loadVocabFallbackScript();
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    const isSecure =
      window.location.protocol === "https:" ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (!isSecure) return;
    navigator.serviceWorker.register("./sw.js").catch(function () {
      // Ignore SW registration failure in restricted contexts
    });
  }

  async function init() {
    try {
      vocab = await loadVocabData();
      vocab.words.forEach(function (w) { wordMap[w.id] = w; });
      vocab.units.forEach(function (u) { unitMap[u.unit] = u; });
      normalizeUnitFilter();
      populateUnitSelects();
      bindEvents();
      renderAll();
      registerServiceWorker();
    } catch (err) {
      dom.headerProgressText.textContent = "載入失敗";
      renderEmptyState(
        dom.quizStage,
        "⚠️",
        "詞庫載入失敗",
        err && err.message ? err.message : "請重新整理頁面。"
      );
    }
  }

  init();
})();
