(function (global) {
  "use strict";

  function clamp(min, max, val) {
    return Math.min(max, Math.max(min, val));
  }

  function normEn(text) {
    return String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function normZh(text) {
    return String(text || "").trim().replace(/\s+/g, "");
  }

  function shuffleCopy(items, rng) {
    const arr = items.slice();
    const rand = typeof rng === "function" ? rng : Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function computeWeight(record) {
    const correct = record && Number.isFinite(record.correct) ? Math.max(0, Math.floor(record.correct)) : 0;
    const wrong = record && Number.isFinite(record.wrong) ? Math.max(0, Math.floor(record.wrong)) : 0;
    const raw = Math.pow(0.5, correct) * (1 + Math.min(wrong, 4) * 0.25);
    return clamp(0.05, 2.0, raw);
  }

  function recordAnswer(records, wordId, isCorrect, nowMs) {
    const next = Object.assign({}, records || {});
    const prev = next[wordId] || { seen: false, correct: 0, wrong: 0, lastAnsweredAt: 0 };
    const ts = typeof nowMs === "number" ? nowMs : Date.now();
    next[wordId] = {
      seen: true,
      correct: (prev.correct || 0) + (isCorrect ? 1 : 0),
      wrong: (prev.wrong || 0) + (isCorrect ? 0 : 1),
      lastAnsweredAt: ts
    };
    return next;
  }

  function toggleFavorite(favorites, wordId) {
    const list = Array.isArray(favorites) ? favorites.slice() : [];
    const idx = list.indexOf(wordId);
    if (idx !== -1) {
      return list.filter(function (id) { return id !== wordId; });
    }
    if (typeof wordId === "string" && wordId) {
      list.push(wordId);
    }
    return list;
  }

  function clearWrongRecord(records, wordId) {
    const next = Object.assign({}, records || {});
    if (!next[wordId]) return next;
    next[wordId] = Object.assign({}, next[wordId], { wrong: 0 });
    return next;
  }

  function pickWeightedWord(pool, records, recentIds, rng) {
    if (!Array.isArray(pool) || pool.length === 0) return null;
    const rand = typeof rng === "function" ? rng : Math.random;
    const recentSlice = Array.isArray(recentIds) ? recentIds.slice(-3) : [];
    const recentSet = new Set(recentSlice);

    let candidates = pool;
    if (pool.length > 3 && recentSet.size > 0) {
      const filtered = pool.filter(function (w) { return !recentSet.has(w.id); });
      if (filtered.length > 0) candidates = filtered;
    } else if (pool.length > 1 && recentSlice.length > 0) {
      const lastId = recentSlice[recentSlice.length - 1];
      const filtered = pool.filter(function (w) { return w.id !== lastId; });
      if (filtered.length > 0) candidates = filtered;
    }

    const weights = candidates.map(function (w) {
      return computeWeight(records ? records[w.id] : undefined);
    });
    const total = weights.reduce(function (acc, val) { return acc + val; }, 0);
    if (total <= 0) return candidates[0];

    let target = rand() * total;
    for (let i = 0; i < candidates.length; i++) {
      target -= weights[i];
      if (target <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  function pickUnseenWord(pool, records, orderMode, rng) {
    if (!Array.isArray(pool) || pool.length === 0) return null;
    const recs = records || {};
    const unseen = pool.filter(function (w) {
      return !recs[w.id] || !recs[w.id].seen;
    });
    if (unseen.length === 0) return null;
    if (orderMode === "random") {
      const rand = typeof rng === "function" ? rng : Math.random;
      return unseen[Math.floor(rand() * unseen.length)];
    }
    return unseen[0];
  }

  function pickRandomRound(pool, count, rng) {
    if (!Array.isArray(pool) || pool.length === 0) return [];
    const shuffled = shuffleCopy(pool, rng);
    if (!count || count <= 0 || count >= shuffled.length) return shuffled;
    return shuffled.slice(0, count);
  }

  function computeWordSimilarity(aRaw, bRaw) {
    const a = normEn(aRaw);
    const b = normEn(bRaw);
    if (!a || !b) return 0;

    const lenDiff = Math.abs(a.length - b.length);
    let score = Math.max(0, 6 - lenDiff * 2.5) - Math.max(0, lenDiff - 3) * 0.8;

    // Common prefix
    const minLen = Math.min(a.length, b.length);
    let pre = 0;
    while (pre < minLen && a[pre] === b[pre]) pre++;
    score += pre >= 2 ? pre * 3.5 : pre * 1.5;

    // Common suffix
    let suf = 0;
    while (suf < minLen - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
    score += suf >= 2 ? suf * 2.5 : suf * 0.8;

    // Bigram Dice similarity
    if (a.length >= 2 && b.length >= 2) {
      const counts = Object.create(null);
      const totalA = a.length - 1;
      const totalB = b.length - 1;
      for (let i = 0; i < totalA; i++) {
        const bg = a.slice(i, i + 2);
        counts[bg] = (counts[bg] || 0) + 1;
      }
      let sharedBg = 0;
      for (let i = 0; i < totalB; i++) {
        const bg = b.slice(i, i + 2);
        if (counts[bg] > 0) {
          sharedBg++;
          counts[bg]--;
        }
      }
      score += ((2 * sharedBg) / (totalA + totalB)) * 14;
    }

    // Shared letter multiset ratio
    const charCounts = Object.create(null);
    for (let i = 0; i < a.length; i++) {
      const ch = a[i];
      if (ch === " ") continue;
      charCounts[ch] = (charCounts[ch] || 0) + 1;
    }
    let sharedCh = 0;
    for (let i = 0; i < b.length; i++) {
      const ch = b[i];
      if (ch !== " " && charCounts[ch] > 0) {
        sharedCh++;
        charCounts[ch]--;
      }
    }
    score += (sharedCh / Math.max(a.length, b.length)) * 5;

    // Match single-word vs multi-word phrase shape
    if ((a.indexOf(" ") !== -1) === (b.indexOf(" ") !== -1)) {
      score += 2;
    }
    return score;
  }

  function buildQuestion(targetWord, allWords, mode, rng) {
    if (!targetWord || !Array.isArray(allWords)) {
      throw new Error("Invalid arguments to buildQuestion");
    }
    const rand = typeof rng === "function" ? rng : Math.random;
    let direction = mode || "en-to-zh";
    if (direction === "mixed") {
      direction = rand() < 0.5 ? "en-to-zh" : "zh-to-en";
    }

    const targetEn = normEn(targetWord.en);
    const targetZh = normZh(targetWord.zh);
    const scored = [];
    for (let i = 0; i < allWords.length; i++) {
      const w = allWords[i];
      if (!w || w.id === targetWord.id) continue;
      const eKey = normEn(w.en);
      const zKey = normZh(w.zh);
      if (eKey === targetEn || zKey === targetZh) continue;
      scored.push({
        word: w,
        enKey: eKey,
        zhKey: zKey,
        score: computeWordSimilarity(targetEn, eKey)
      });
    }

    scored.sort(function (x, y) {
      return y.score - x.score;
    });

    const usedEn = new Set([targetEn]);
    const usedZh = new Set([targetZh]);
    const distractors = [];

    function pickFrom(list) {
      for (let i = 0; i < list.length && distractors.length < 3; i++) {
        const item = list[i];
        if (usedEn.has(item.enKey) || usedZh.has(item.zhKey)) continue;
        usedEn.add(item.enKey);
        usedZh.add(item.zhKey);
        distractors.push(item.word);
      }
    }

    const topK = scored.length >= 20 ? 8 : 3;
    pickFrom(shuffleCopy(scored.slice(0, topK), rand));
    if (distractors.length < 3) {
      pickFrom(scored.slice(topK));
    }

    const rawOptions = [targetWord].concat(distractors).map(function (w) {
      return {
        id: w.id,
        text: direction === "en-to-zh" ? w.zh : w.en,
        isCorrect: w.id === targetWord.id
      };
    });

    const options = shuffleCopy(rawOptions, rand);
    return {
      wordId: targetWord.id,
      direction: direction,
      prompt: direction === "en-to-zh" ? targetWord.en : targetWord.zh,
      promptPos: targetWord.pos || "",
      options: options,
      answerId: targetWord.id
    };
  }

  function filterAndSortWords(words, records, opts) {
    const recs = records || {};
    const options = opts || {};
    const q = String(options.query || "").trim().toLowerCase();
    const unit = options.unit;
    const status = options.status || "all";
    const sortBy = options.sortBy || "playlist";
    const favSet = status === "favorite"
      ? new Set(Array.isArray(options.favorites) ? options.favorites : [])
      : null;

    const filtered = (words || []).filter(function (w) {
      if (unit !== undefined && unit !== "all" && Number(unit) !== w.unit) {
        return false;
      }
      const r = recs[w.id];
      if (status === "unseen" && r && r.seen) return false;
      if (status === "seen" && (!r || !r.seen)) return false;
      if (status === "wrong" && (!r || !r.wrong)) return false;
      if (status === "favorite" && !favSet.has(w.id)) return false;

      if (q) {
        const matchEn = w.en.toLowerCase().indexOf(q) !== -1;
        const matchZh = w.zh.toLowerCase().indexOf(q) !== -1;
        if (!matchEn && !matchZh) return false;
      }
      return true;
    });

    if (sortBy === "weight-desc") {
      filtered.sort(function (a, b) {
        const diff = computeWeight(recs[b.id]) - computeWeight(recs[a.id]);
        return diff !== 0 ? diff : (a.unit - b.unit) || (a.order - b.order);
      });
    } else if (sortBy === "correct-asc") {
      filtered.sort(function (a, b) {
        const ca = recs[a.id] ? recs[a.id].correct : 0;
        const cb = recs[b.id] ? recs[b.id].correct : 0;
        return (ca - cb) || (a.unit - b.unit) || (a.order - b.order);
      });
    } else if (sortBy === "correct-desc") {
      filtered.sort(function (a, b) {
        const ca = recs[a.id] ? recs[a.id].correct : 0;
        const cb = recs[b.id] ? recs[b.id].correct : 0;
        return (cb - ca) || (a.unit - b.unit) || (a.order - b.order);
      });
    }

    return filtered;
  }

  function computeStats(words, records) {
    const list = words || [];
    const recs = records || {};
    let seen = 0;
    let mastered = 0;
    let totalCorrect = 0;
    let totalWrong = 0;

    for (let i = 0; i < list.length; i++) {
      const r = recs[list[i].id];
      if (!r) continue;
      if (r.seen) seen++;
      if ((r.correct || 0) >= 3) mastered++;
      totalCorrect += r.correct || 0;
      totalWrong += r.wrong || 0;
    }

    const total = list.length;
    const attempts = totalCorrect + totalWrong;
    return {
      total: total,
      seen: seen,
      unseen: Math.max(0, total - seen),
      mastered: mastered,
      totalCorrect: totalCorrect,
      totalWrong: totalWrong,
      accuracy: attempts > 0 ? Math.round((totalCorrect / attempts) * 100) : 0
    };
  }

  global.ToeicEngine = {
    computeWeight: computeWeight,
    computeWordSimilarity: computeWordSimilarity,
    recordAnswer: recordAnswer,
    toggleFavorite: toggleFavorite,
    clearWrongRecord: clearWrongRecord,
    pickWeightedWord: pickWeightedWord,
    pickUnseenWord: pickUnseenWord,
    pickRandomRound: pickRandomRound,
    buildQuestion: buildQuestion,
    filterAndSortWords: filterAndSortWords,
    computeStats: computeStats
  };
})(typeof window !== "undefined" ? window : globalThis);
