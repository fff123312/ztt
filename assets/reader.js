(function () {
  "use strict";

  const dataEl = document.getElementById("notes-data");
  const articleWrap = document.getElementById("article");
  const dateList = document.getElementById("dateList");
  const libraryStats = document.getElementById("libraryStats");
  const listHeading = document.getElementById("listHeading");
  const listCount = document.getElementById("listCount");
  const latestSummary = document.getElementById("latestSummary");
  const importBtn = document.getElementById("importBtn");
  const mdLink = document.getElementById("mdLink");
  const exportBtn = document.getElementById("exportBtn");
  const refreshBtn = document.getElementById("refreshBtn");
  const selectionToolbar = document.getElementById("selectionToolbar");
  const importModal = document.getElementById("importModal");
  const importForm = document.getElementById("importForm");
  const importFile = document.getElementById("importFile");
  const importError = document.getElementById("importError");
  const markModal = document.getElementById("markModal");
  const markForm = document.getElementById("markForm");
  const markSelected = document.getElementById("markSelected");
  const markNote = document.getElementById("markNote");
  const markExam = document.getElementById("markExam");
  const markError = document.getElementById("markError");
  const toastEl = document.getElementById("toast");

  if (!dataEl || !articleWrap || !dateList) {
    return;
  }

  const LS_MARKS = "rmrb_user_marks_v1";
  const LS_CUSTOM = "rmrb_custom_articles_v1";
  const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const ESCAPE = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const reducedMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isHttp = /^https?:$/.test(window.location.protocol);

  let initial = {};
  try {
    initial = JSON.parse(dataEl.textContent) || {};
  } catch (error) {
    articleWrap.innerHTML =
      '<div class="empty-state">文章数据读取失败，请重新运行 build.py。</div>';
    return;
  }

  const state = {
    daily: sortDaily(Array.isArray(initial.notes) ? initial.notes : []),
    generatedAt: typeof initial.generated_at === "string" ? initial.generated_at : "",
    custom: normalizeCustom(loadStore(LS_CUSTOM, [])),
    marks: normalizeMarks(loadStore(LS_MARKS, {})),
    mode: "daily",
    selected: { daily: null, my: null },
    activeTab: null,
  };

  let scrollObserver = null;
  let pendingSelection = null;
  let selectionTimer = null;
  let toastTimer = null;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return ESCAPE[char];
    });
  }

  function pad2(number) {
    return String(number).padStart(2, "0");
  }

  function dateParts(dateString) {
    const parts = String(dateString || "").split("-").map(Number);
    return { year: parts[0], month: parts[1], day: parts[2] };
  }

  function dateLabel(dateString) {
    const parts = dateParts(dateString);
    if (!parts.year || !parts.month || !parts.day) {
      return String(dateString || "");
    }
    return parts.year + "年" + parts.month + "月" + parts.day + "日";
  }

  function weekdayFor(dateString) {
    const parts = dateParts(dateString);
    if (!parts.year || !parts.month || !parts.day) {
      return "";
    }
    return WEEKDAYS[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()];
  }

  function todayISO() {
    const now = new Date();
    return now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
  }

  function smoothBehavior() {
    return reducedMotion ? "auto" : "smooth";
  }

  function jumpTo(y) {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, y);
    root.style.scrollBehavior = previous;
  }

  function uid(prefix) {
    return (
      prefix +
      "-" +
      Date.now().toString(36) +
      "-" +
      Math.random().toString(36).slice(2, 7)
    );
  }

  function loadStore(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function saveStore(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      toast("本地保存失败：浏览器可能禁用了存储空间。");
      return false;
    }
  }

  function normalizeCustom(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter(function (item) {
      return item && item.id && item.title && Array.isArray(item.paragraphs);
    });
  }

  function normalizeMarks(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {};
    }
    const result = {};
    Object.keys(value).forEach(function (key) {
      if (Array.isArray(value[key])) {
        result[key] = value[key].filter(function (mark) {
          return mark && mark.id && mark.type && Number.isFinite(mark.paragraph);
        });
      }
    });
    return result;
  }

  function sortDaily(list) {
    return list.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      const ao = Number.isFinite(a.order) ? a.order : 0;
      const bo = Number.isFinite(b.order) ? b.order : 0;
      if (ao !== bo) return ao - bo;
      return String(a.id).localeCompare(String(b.id));
    });
  }

  function sortCustom(list) {
    return list.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      const at = Date.parse(a.importedAt || 0) || 0;
      const bt = Date.parse(b.importedAt || 0) || 0;
      return bt - at;
    });
  }

  function currentList() {
    return state.mode === "daily" ? sortDaily(state.daily) : sortCustom(state.custom);
  }

  function ensureSelection() {
    const list = currentList();
    const selected = state.selected[state.mode];
    if (!selected || !list.some(function (item) {
      return item.id === selected;
    })) {
      state.selected[state.mode] = list.length ? list[0].id : null;
    }
  }

  function currentArticle() {
    const list = currentList();
    const selected = state.selected[state.mode];
    return (
      list.find(function (item) {
        return item.id === selected;
      }) ||
      list[0] ||
      null
    );
  }

  function marksFor(articleId) {
    const list = state.marks[articleId];
    return Array.isArray(list) ? list : [];
  }

  function saveMarks(articleId, list) {
    if (list.length) {
      state.marks[articleId] = list;
    } else {
      delete state.marks[articleId];
    }
    saveStore(LS_MARKS, state.marks);
  }

  function countChars(paragraphs) {
    return (paragraphs || []).join("").replace(/\s+/g, "").length;
  }

  function statsFor(note, userMarkCount) {
    const stats = note.stats || {};
    const charCount = Number.isFinite(stats.char_count)
      ? stats.char_count
      : countChars(note.paragraphs);
    const readingMinutes = Number.isFinite(stats.reading_minutes)
      ? stats.reading_minutes
      : Math.max(1, Math.ceil(charCount / 500));
    return {
      chars: charCount,
      minutes: readingMinutes,
      words: (note.vocabulary || []).length,
      sentences: (note.sentences || []).length,
      paragraphs: (note.paragraphs || []).length,
      marks: userMarkCount,
    };
  }

  function optionText(option) {
    return String(option).replace(/^[A-D][.．、]\s*/, "");
  }

  function safeUrl(value) {
    return /^https?:\/\//i.test(String(value || "")) ? String(value) : "";
  }

  function toast(message, duration) {
    if (!toastEl) return;
    window.clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.hidden = false;
    toastTimer = window.setTimeout(function () {
      toastEl.hidden = true;
    }, duration || 2400);
  }

  /* ---------- sidebar ---------- */

  function groupByDate(items) {
    const groups = [];
    items.forEach(function (item) {
      const last = groups[groups.length - 1];
      if (last && last.date === item.date) {
        last.items.push(item);
      } else {
        groups.push({ date: item.date, items: [item] });
      }
    });
    return groups;
  }

  function renderSidebar() {
    ensureSelection();
    const list = currentList();
    const activeId = state.selected[state.mode];

    document.querySelectorAll(".side-mode-btn").forEach(function (button) {
      const active = button.dataset.mode === state.mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });

    if (listHeading) {
      listHeading.textContent = state.mode === "daily" ? "每日推荐" : "我的文章";
    }
    if (listCount) {
      listCount.textContent = "共 " + list.length + " 篇";
    }
    if (importBtn) {
      importBtn.hidden = state.mode !== "my";
    }
    if (latestSummary) {
      if (!list.length) {
        latestSummary.textContent =
          state.mode === "daily" ? "今天还没有文章。" : "还没有导入自己的文章。";
      } else if (state.mode === "daily") {
        const latestDate = list[0].date;
        const count = list.filter(function (item) {
          return item.date === latestDate;
        }).length;
        latestSummary.textContent =
          "最近更新 " + dateLabel(latestDate) + " · " + count + " 篇";
      } else {
        latestSummary.textContent = "已导入 " + list.length + " 篇，保存在本机浏览器。";
      }
    }

    if (!list.length) {
      dateList.innerHTML =
        '<p class="list-empty">' +
        (state.mode === "daily"
          ? "每日文章还在路上，稍后再打开看看。"
          : "切换到“我的文章”后，点下方按钮导入文章。") +
        "</p>";
    } else {
      dateList.innerHTML = groupByDate(list)
        .map(function (group) {
          const parts = dateParts(group.date);
          const weekday = group.items[0].weekday || weekdayFor(group.date);
          const rows = group.items
            .map(function (item) {
              const active = item.id === activeId;
              return (
                '<button type="button" class="article-item' +
                (active ? " active" : "") +
                '" data-id="' +
                esc(item.id) +
                '" aria-current="' +
                (active ? "true" : "false") +
                '">' +
                '<span class="article-field">' +
                esc(item.field || (item.custom ? "自选" : "文章")) +
                "</span>" +
                '<span class="article-item-title">' +
                esc(item.title) +
                "</span>" +
                "</button>"
              );
            })
            .join("");
          return (
            '<section class="date-group">' +
            '<div class="date-group-head">' +
            '<span class="date-group-day">' +
            pad2(parts.day || 0) +
            "</span>" +
            '<span class="date-group-meta">' +
            esc((parts.year || "") + "." + pad2(parts.month || 0) + " · " + weekday) +
            "</span>" +
            '<span class="date-group-count">' +
            group.items.length +
            " 篇</span>" +
            "</div>" +
            '<div class="date-group-items">' +
            rows +
            "</div>" +
            "</section>"
          );
        })
        .join("");
    }

    if (libraryStats) {
      const all = state.daily.concat(state.custom);
      const fields = new Set();
      all.forEach(function (item) {
        if (item.field) fields.add(item.field);
      });
      const markCount = Object.keys(state.marks).reduce(function (sum, key) {
        return sum + state.marks[key].length;
      }, 0);
      libraryStats.innerHTML =
        '<div class="lib-stat"><strong>' +
        all.length +
        "</strong><span>累计文章</span></div>" +
        '<div class="lib-stat"><strong>' +
        fields.size +
        "</strong><span>覆盖领域</span></div>" +
        '<div class="lib-stat"><strong>' +
        markCount +
        "</strong><span>我的标记</span></div>";
    }
  }

  /* ---------- marks in the text ---------- */

  function segmentsForParagraph(note, paraIndex, userMarks) {
    const text = String((note.paragraphs || [])[paraIndex] || "");
    const marks = [];

    (note.vocabulary || []).forEach(function (item) {
      const word = String(item.word || "");
      if (!word) return;
      let from = 0;
      while (from <= text.length) {
        const index = text.indexOf(word, from);
        if (index < 0) break;
        marks.push({
          start: index,
          end: index + word.length,
          type: "word",
          kind: "ai",
          id: item.id,
        });
        from = index + Math.max(1, word.length);
      }
    });

    (note.sentences || []).forEach(function (item) {
      const sentence = String(item.text || "");
      const index = text.indexOf(sentence);
      if (sentence && index >= 0) {
        marks.push({
          start: index,
          end: index + sentence.length,
          type: "sentence",
          kind: "ai",
          id: item.id,
        });
      }
    });

    (userMarks || [])
      .filter(function (mark) {
        return Number(mark.paragraph) === paraIndex;
      })
      .forEach(function (mark) {
        const start = Math.max(0, Math.min(text.length, Number(mark.start) || 0));
        const end = Math.max(0, Math.min(text.length, Number(mark.end) || 0));
        if (end > start) {
          marks.push({
            start: start,
            end: end,
            type: mark.type,
            kind: "user",
            id: mark.id,
          });
        }
      });

    const boundaries = new Set([0, text.length]);
    marks.forEach(function (mark) {
      boundaries.add(mark.start);
      boundaries.add(mark.end);
    });
    const points = Array.from(boundaries).sort(function (a, b) {
      return a - b;
    });

    const segments = [];
    for (let i = 0; i < points.length - 1; i += 1) {
      const start = points[i];
      const end = points[i + 1];
      if (end <= start) continue;
      const active = marks.filter(function (mark) {
        return mark.start <= start && mark.end >= end;
      });
      const aiWord = active.find(function (mark) {
        return mark.type === "word" && mark.kind === "ai";
      });
      const aiSentence = active.find(function (mark) {
        return mark.type === "sentence" && mark.kind === "ai";
      });
      const userWord = active.find(function (mark) {
        return mark.type === "word" && mark.kind === "user";
      });
      const userSentence = active.find(function (mark) {
        return mark.type === "sentence" && mark.kind === "user";
      });
      segments.push({
        text: text.slice(start, end),
        word: Boolean(aiWord),
        sentence: Boolean(aiSentence),
        userWord: Boolean(userWord),
        userSentence: Boolean(userSentence),
        wordId: aiWord ? aiWord.id : "",
        sentenceId: aiSentence ? aiSentence.id : "",
        userMarkId: userWord ? userWord.id : userSentence ? userSentence.id : "",
      });
    }
    return segments;
  }

  function paragraphHtml(note, paraIndex, userMarks) {
    const segments = segmentsForParagraph(note, paraIndex, userMarks);
    return segments
      .map(function (segment) {
        const classes = [];
        if (segment.userWord) {
          classes.push("mark-word", "user-word");
        } else if (segment.userSentence) {
          classes.push("mark-sentence", "user-sentence");
        } else if (segment.word) {
          classes.push("mark-word");
        } else if (segment.sentence) {
          classes.push("mark-sentence");
        }
        if (!classes.length) {
          return esc(segment.text);
        }
        const attrs = [];
        if (segment.wordId) attrs.push('data-vid="' + esc(segment.wordId) + '"');
        if (segment.sentenceId) attrs.push('data-sid="' + esc(segment.sentenceId) + '"');
        if (segment.userMarkId) {
          attrs.push('data-user-mark="' + esc(segment.userMarkId) + '"');
        }
        return (
          '<span class="' +
          classes.join(" ") +
          '" tabindex="0" role="button" ' +
          attrs.join(" ") +
          ">" +
          esc(segment.text) +
          "</span>"
        );
      })
      .join("");
  }

  /* ---------- article rendering ---------- */

  function tabsFor(note, userMarks) {
    const tabs = [];
    if (!note.custom) tabs.push({ key: "guide", label: "导读" });
    tabs.push({ key: "text", label: "原文" });
    if (!note.custom) {
      if ((note.vocabulary || []).length) tabs.push({ key: "words", label: "词语" });
      if ((note.sentences || []).length) tabs.push({ key: "sentences", label: "关键句" });
      if ((note.questions || []).length) tabs.push({ key: "questions", label: "题目" });
    }
    tabs.push({
      key: "marks",
      label: "我的标记" + (userMarks.length ? " " + userMarks.length : ""),
    });
    return tabs;
  }

  function sectionHead(index, title, count) {
    return (
      '<div class="section-heading"><span class="section-index">' +
      pad2(index) +
      "</span><h2>" +
      title +
      "</h2>" +
      (count ? '<span class="section-count">' + count + "</span>" : "") +
      "</div>"
    );
  }

  function renderStructure(note) {
    return (
      '<ol class="structure-list">' +
      (note.structure || [])
        .map(function (item) {
          return (
            '<li class="structure-item">' +
            '<div class="structure-head">' +
            '<span class="structure-part">' +
            esc(item.part) +
            "</span>" +
            '<span class="structure-range">' +
            esc(item.paragraphs) +
            "</span>" +
            "</div>" +
            '<p class="structure-point">' +
            esc(item.point) +
            "</p>" +
            "</li>"
          );
        })
        .join("") +
      "</ol>"
    );
  }

  function renderWordCards(note) {
    return (note.vocabulary || [])
      .map(function (item) {
        return (
          '<article class="card word-card" id="card-word-' +
          esc(item.id) +
          '">' +
          '<div class="card-top">' +
          '<div class="word-heading">' +
          '<h3 class="word-title">' +
          esc(item.word) +
          "</h3>" +
          '<span class="pinyin">' +
          esc(item.pinyin) +
          "</span>" +
          "</div>" +
          '<span class="kind">' +
          esc(item.kind) +
          "</span>" +
          "</div>" +
          '<dl class="note-list">' +
          "<div><dt>文中义</dt><dd>" +
          esc(item.sense) +
          "</dd></div>" +
          "<div><dt>在文中</dt><dd>" +
          esc(item.in_text) +
          "</dd></div>" +
          "<div><dt>考查点</dt><dd>" +
          esc(item.exam) +
          "</dd></div>" +
          "<div><dt>近义 · 搭配</dt><dd>" +
          esc(item.near) +
          " ｜ " +
          esc(item.collocation) +
          "</dd></div>" +
          "</dl>" +
          '<div class="card-actions"><button type="button" class="locate-btn" data-goto="word" data-id="' +
          esc(item.id) +
          '">定位原文 ↑</button></div>' +
          "</article>"
        );
      })
      .join("");
  }

  function renderSentenceCards(note) {
    return (note.sentences || [])
      .map(function (item) {
        return (
          '<article class="card sentence-card" id="card-sentence-' +
          esc(item.id) +
          '">' +
          '<div class="card-top">' +
          '<span class="sentence-role">' +
          esc(item.role) +
          "</span>" +
          '<span class="sentence-id">' +
          esc(String(item.id).toUpperCase()) +
          "</span>" +
          "</div>" +
          '<blockquote class="sentence-text">' +
          esc(item.text) +
          "</blockquote>" +
          '<dl class="note-list">' +
          "<div><dt>解析</dt><dd>" +
          esc(item.analysis) +
          "</dd></div>" +
          "<div><dt>考场提示</dt><dd>" +
          esc(item.exam) +
          "</dd></div>" +
          "</dl>" +
          '<div class="card-actions"><button type="button" class="locate-btn" data-goto="sentence" data-id="' +
          esc(item.id) +
          '">定位原文 ↑</button></div>' +
          "</article>"
        );
      })
      .join("");
  }

  function renderQuestions(note) {
    return (note.questions || [])
      .map(function (item, index) {
        const options = (item.options || [])
          .map(function (option, optionIndex) {
            const key = "ABCD"[optionIndex];
            return (
              '<li class="option" data-key="' +
              key +
              '"><span class="option-key">' +
              key +
              "</span>" +
              '<span class="option-text">' +
              esc(optionText(option)) +
              "</span></li>"
            );
          })
          .join("");
        return (
          '<details class="question">' +
          '<summary class="q-summary">' +
          '<span class="q-index">Q' +
          (index + 1) +
          "</span>" +
          '<span class="q-type">' +
          esc(item.type) +
          "</span>" +
          '<span class="q-stem">' +
          esc(item.stem) +
          "</span>" +
          "</summary>" +
          '<ol class="options">' +
          options +
          "</ol>" +
          '<details class="answer-details">' +
          '<summary class="answer-summary">答案与解析</summary>' +
          '<div class="answer-body">' +
          '<span class="answer-badge">答案 ' +
          esc(item.answer) +
          "</span>" +
          '<p class="explanation">' +
          esc(item.explanation) +
          "</p>" +
          "</div>" +
          "</details>" +
          "</details>"
        );
      })
      .join("");
  }

  function renderMarksSection(note, userMarks) {
    if (!userMarks.length) {
      return (
        '<div class="marks-empty">' +
        "<p>在原文中选中一段文字，点“标为词语”或“标为关键句”，你的标记会出现在这里。</p>" +
        '<button type="button" class="btn btn-ghost" data-goto="text">去原文标记</button>' +
        "</div>"
      );
    }
    return (
      '<div class="user-mark-list">' +
      userMarks
        .slice()
        .sort(function (a, b) {
          return (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0);
        })
        .map(function (mark) {
          return (
            '<article class="card user-mark-card ' +
            esc(mark.type) +
            '" id="card-mark-' +
            esc(mark.id) +
            '">' +
            '<div class="user-mark-top">' +
            '<span class="user-mark-badge ' +
            esc(mark.type) +
            '">' +
            (mark.type === "word" ? "我的词语" : "我的关键句") +
            "</span>" +
            "</div>" +
            '<blockquote class="user-mark-text">' +
            esc(mark.text) +
            "</blockquote>" +
            (mark.note
              ? '<p class="user-mark-note"><strong>备注</strong> ' + esc(mark.note) + "</p>"
              : "") +
            (mark.exam
              ? '<p class="user-mark-note"><strong>考查点</strong> ' + esc(mark.exam) + "</p>"
              : "") +
            '<div class="card-actions">' +
            '<button type="button" class="locate-btn" data-goto="mark" data-id="' +
            esc(mark.id) +
            '">定位原文 ↑</button>' +
            '<button type="button" class="mark-delete-btn" data-delete-mark="' +
            esc(mark.id) +
            '">删除</button>' +
            "</div>" +
            "</article>"
          );
        })
        .join("") +
      "</div>"
    );
  }

  function renderHeader(note, userMarks) {
    const stats = statsFor(note, userMarks.length);
    const pageNumber = note.page ? pad2(Number.parseInt(note.page, 10) || 0) : "";
    const sourceUrl = safeUrl(note.url);
    const field = note.field || (note.custom ? "自选" : "文章");
    const metaParts = [];

    metaParts.push('<span class="meta-pill meta-field">' + esc(field) + "</span>");
    if (!note.custom) {
      if (pageNumber) {
        metaParts.push(
          '<span class="meta-pill">' +
            esc(pageNumber) +
            "版" +
            (note.page_name ? " · " + esc(note.page_name) : "") +
            "</span>"
        );
      }
      if (note.column) {
        metaParts.push('<span class="meta-pill">' + esc(note.column) + "</span>");
      }
      metaParts.push("<span>作者：" + esc(note.author || "未署名") + "</span>");
    } else {
      if (note.source) {
        metaParts.push('<span class="meta-pill">' + esc(note.source) + "</span>");
      }
      metaParts.push("<span>作者：" + esc(note.author || "未署名") + "</span>");
    }
    if (sourceUrl) {
      metaParts.push(
        '<a class="source-link" href="' +
          esc(sourceUrl) +
          '" target="_blank" rel="noopener noreferrer">查看原文 ↗</a>'
      );
    }

    const tags = (note.tags || [])
      .map(function (tag) {
        return '<span class="tag">' + esc(tag) + "</span>";
      })
      .join("");

    const statHtml = note.custom
      ? '<div class="stat"><span class="stat-num">' +
        stats.chars +
        '</span><span class="stat-unit">字</span><span class="stat-label">全文</span></div>' +
        '<div class="stat"><span class="stat-num">' +
        stats.minutes +
        '</span><span class="stat-unit">分钟</span><span class="stat-label">预计阅读</span></div>' +
        '<div class="stat"><span class="stat-num">' +
        stats.marks +
        '</span><span class="stat-unit">条</span><span class="stat-label">我的标记</span></div>' +
        '<div class="stat"><span class="stat-num">' +
        stats.paragraphs +
        '</span><span class="stat-unit">段</span><span class="stat-label">段落</span></div>'
      : '<div class="stat"><span class="stat-num">' +
        stats.chars +
        '</span><span class="stat-unit">字</span><span class="stat-label">全文</span></div>' +
        '<div class="stat"><span class="stat-num">' +
        stats.minutes +
        '</span><span class="stat-unit">分钟</span><span class="stat-label">预计阅读</span></div>' +
        '<div class="stat"><span class="stat-num">' +
        stats.words +
        '</span><span class="stat-unit">个</span><span class="stat-label">常考词语</span></div>' +
        '<div class="stat"><span class="stat-num">' +
        stats.sentences +
        '</span><span class="stat-unit">句</span><span class="stat-label">关键句</span></div>';

    return (
      '<header class="article-header">' +
      '<div class="kicker"><span class="kicker-rule"></span>' +
      (note.custom ? "我的文章" : "人民日报精读") +
      " · " +
      esc(dateLabel(note.date)) +
      " " +
      esc(note.weekday || weekdayFor(note.date)) +
      "</div>" +
      '<h1 class="article-title">' +
      esc(note.title) +
      "</h1>" +
      (note.subtitle ? '<p class="subtitle">' + esc(note.subtitle) + "</p>" : "") +
      (note.lead ? '<p class="lead">' + esc(note.lead) + "</p>" : "") +
      '<div class="meta-row">' +
      metaParts.join("") +
      "</div>" +
      (tags ? '<div class="tag-row">' + tags + "</div>" : "") +
      '<div class="stat-row">' +
      statHtml +
      "</div>" +
      (note.custom
        ? '<div class="article-tools"><button type="button" class="article-delete-btn" data-delete-article>删除这篇文章</button></div>'
        : "") +
      "</header>"
    );
  }

  function renderSections(note, userMarks, tabs) {
    const indexes = {};
    tabs.forEach(function (tab, index) {
      indexes[tab.key] = index + 1;
    });
    const sections = [];

    if (indexes.guide) {
      sections.push(
        '<section class="panel" id="sec-guide">' +
          sectionHead(indexes.guide, "导读") +
          '<div class="overview-grid">' +
          '<div class="card summary-card">' +
          '<h3 class="card-title">主旨概括</h3><p>' +
          esc(note.summary) +
          "</p>" +
          '<h3 class="card-title">作者态度</h3><p>' +
          esc(note.attitude) +
          "</p>" +
          '<h3 class="card-title">一句话抓手</h3><p class="key-quote">' +
          esc(note.main_idea) +
          "</p>" +
          "</div>" +
          '<div class="card structure-card"><h3 class="card-title">行文脉络</h3>' +
          renderStructure(note) +
          "</div>" +
          "</div>" +
          "</section>"
      );
    }

    const paragraphs = (note.paragraphs || [])
      .map(function (_, index) {
        return (
          '<div class="para"><span class="para-no">' +
          pad2(index + 1) +
          '</span><p class="para-text" data-para-index="' +
          index +
          '">' +
          paragraphHtml(note, index, userMarks) +
          "</p></div>"
        );
      })
      .join("");

    const legend = note.custom
      ? '<span class="legend-item"><span class="legend-swatch user-word"></span>我的词语</span>' +
        '<span class="legend-item"><span class="legend-swatch user-sentence"></span>我的关键句</span>'
      : '<span class="legend-item"><span class="legend-swatch word"></span>常考词语</span>' +
        '<span class="legend-item"><span class="legend-swatch sentence"></span>关键句</span>' +
        '<span class="legend-item"><span class="legend-swatch user-word"></span>我的词语</span>' +
        '<span class="legend-item"><span class="legend-swatch user-sentence"></span>我的关键句</span>';

    sections.push(
      '<section class="panel" id="sec-text">' +
        sectionHead(indexes.text, "原文") +
        '<div class="reading-hint">' +
        legend +
        "<span>" +
        (note.custom
          ? "选中文字即可添加自己的标记，标记保存在本机浏览器中。"
          : "点击标记可跳到对应解析；选中文字即可添加自己的标记。") +
        "</span></div>" +
        '<div class="article-body">' +
        paragraphs +
        "</div>" +
        "</section>"
    );

    if (indexes.words) {
      sections.push(
        '<section class="panel" id="sec-words">' +
          sectionHead(indexes.words, "常考词语", (note.vocabulary || []).length + " 个") +
          '<div class="word-grid">' +
          renderWordCards(note) +
          "</div>" +
          "</section>"
      );
    }

    if (indexes.sentences) {
      sections.push(
        '<section class="panel" id="sec-sentences">' +
          sectionHead(indexes.sentences, "关键句", (note.sentences || []).length + " 句") +
          '<div class="sentence-list">' +
          renderSentenceCards(note) +
          "</div>" +
          "</section>"
      );
    }

    if (indexes.questions) {
      sections.push(
        '<section class="panel" id="sec-questions">' +
          sectionHead(indexes.questions, "模拟题", (note.questions || []).length + " 道") +
          '<div class="question-list">' +
          renderQuestions(note) +
          "</div>" +
          "</section>"
      );
    }

    sections.push(
      '<section class="panel" id="sec-marks">' +
        sectionHead(indexes.marks, "我的标记", userMarks.length + " 条") +
        renderMarksSection(note, userMarks) +
        "</section>"
    );

    return sections.join("");
  }

  function renderArticle() {
    if (scrollObserver) {
      scrollObserver.disconnect();
      scrollObserver = null;
    }

    const note = currentArticle();
    if (!note) {
      articleWrap.innerHTML =
        '<div class="empty-state">' +
        (state.mode === "my"
          ? '<p>还没有导入自己的文章。</p><button type="button" class="btn btn-primary" data-action="open-import">导入第一篇文章</button>'
          : "<p>今天的文章还在路上。</p>") +
        "</div>";
      if (mdLink) mdLink.hidden = true;
      if (exportBtn) exportBtn.disabled = true;
      document.title = "人民日报精读";
      return;
    }

    const userMarks = marksFor(note.id);
    const tabs = tabsFor(note, userMarks);
    const activeTab =
      state.activeTab &&
      tabs.some(function (tab) {
        return tab.key === state.activeTab;
      })
        ? state.activeTab
        : tabs[0].key;
    state.activeTab = activeTab;

    const tabsHtml =
      '<nav class="tabs" aria-label="本页导航">' +
      tabs
        .map(function (tab) {
          return (
            '<button type="button" class="tab' +
            (tab.key === activeTab ? " active" : "") +
            '" data-target="sec-' +
            tab.key +
            '" data-tab="' +
            tab.key +
            '">' +
            esc(tab.label) +
            "</button>"
          );
        })
        .join("") +
      "</nav>";

    articleWrap.innerHTML =
      renderHeader(note, userMarks) +
      tabsHtml +
      renderSections(note, userMarks, tabs);

    if (mdLink) {
      if (note.custom) {
        mdLink.hidden = true;
      } else {
        mdLink.hidden = false;
        mdLink.href = note.md_path || "notes/" + encodeURIComponent(note.id) + ".md";
      }
    }
    if (exportBtn) exportBtn.disabled = false;
    document.title = note.title + " · 人民日报精读";
    setupScrollSpy();
  }

  function setupScrollSpy() {
    if (!("IntersectionObserver" in window)) {
      return;
    }
    const tabs = Array.from(articleWrap.querySelectorAll(".tab"));
    const sections = tabs
      .map(function (tab) {
        return document.getElementById(tab.dataset.target);
      })
      .filter(Boolean);
    if (!sections.length) {
      return;
    }
    scrollObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) {
            return;
          }
          tabs.forEach(function (tab) {
            const active = tab.dataset.target === entry.target.id;
            tab.classList.toggle("active", active);
            if (active) state.activeTab = tab.dataset.tab;
          });
        });
      },
      { rootMargin: "-20% 0px -70% 0px", threshold: 0 }
    );
    sections.forEach(function (section) {
      scrollObserver.observe(section);
    });
  }

  function focusCard(kind, id) {
    const prefix =
      kind === "word" ? "card-word-" : kind === "sentence" ? "card-sentence-" : "card-mark-";
    const card = document.getElementById(prefix + id);
    if (!card) {
      toast("没有找到对应的解析卡片。");
      return;
    }
    card.classList.remove("flash");
    void card.offsetWidth;
    card.classList.add("flash");
    card.scrollIntoView({ behavior: smoothBehavior(), block: "center" });
    window.setTimeout(function () {
      card.classList.remove("flash");
    }, 1600);
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(String(value));
    }
    return String(value).replace(/["\\]/g, "\\$&");
  }

  function locateMark(kind, id) {
    let selector = "";
    if (kind === "word") selector = '[data-vid="' + cssEscape(id) + '"]';
    else if (kind === "sentence") selector = '[data-sid="' + cssEscape(id) + '"]';
    else if (kind === "mark") selector = '[data-user-mark="' + cssEscape(id) + '"]';
    if (!selector) return;
    const mark = articleWrap.querySelector(selector);
    if (!mark) {
      toast("原文中暂时找不到这个标记。");
      return;
    }
    mark.classList.remove("pulse");
    void mark.offsetWidth;
    mark.classList.add("pulse");
    mark.scrollIntoView({ behavior: smoothBehavior(), block: "center" });
    window.setTimeout(function () {
      mark.classList.remove("pulse");
    }, 1400);
  }

  function scrollToSection(targetId) {
    const target = document.getElementById(targetId);
    if (target) {
      target.scrollIntoView({ behavior: smoothBehavior(), block: "start" });
    }
  }

  function renderPreservingScroll() {
    const y = window.scrollY;
    renderSidebar();
    renderArticle();
    jumpTo(y);
  }

  function selectArticle(id) {
    if (!id) return;
    state.selected[state.mode] = id;
    state.activeTab = null;
    renderSidebar();
    renderArticle();
    jumpTo(0);
  }

  function setMode(mode) {
    if (mode !== "daily" && mode !== "my") return;
    if (state.mode === mode) return;
    state.mode = mode;
    state.activeTab = null;
    ensureSelection();
    renderSidebar();
    renderArticle();
    jumpTo(0);
  }

  /* ---------- selection toolbar and user marks ---------- */

  function modalOpen() {
    return Array.from(document.querySelectorAll(".modal-backdrop")).some(function (modal) {
      return !modal.hidden;
    });
  }

  function hideSelectionToolbar() {
    if (selectionToolbar) selectionToolbar.hidden = true;
  }

  function containerElement(node) {
    return node && node.nodeType === 3 ? node.parentElement : node;
  }

  function rangeLengthTo(paragraphEl, container, offset) {
    const range = document.createRange();
    range.setStart(paragraphEl, 0);
    range.setEnd(container, offset);
    return range.toString().length;
  }

  function rangeOffsets(paragraphEl, range) {
    const start = rangeLengthTo(paragraphEl, range.startContainer, range.startOffset);
    const end = rangeLengthTo(paragraphEl, range.endContainer, range.endOffset);
    return { start: start, end: end };
  }

  function updateSelectionToolbar() {
    if (!selectionToolbar) return;
    if (modalOpen()) {
      hideSelectionToolbar();
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      hideSelectionToolbar();
      return;
    }
    const range = selection.getRangeAt(0);
    const startEl = containerElement(range.startContainer);
    const endEl = containerElement(range.endContainer);
    if (!startEl || !endEl) {
      hideSelectionToolbar();
      return;
    }
    const paragraphEl = startEl.closest ? startEl.closest(".para-text") : null;
    const endParagraph = endEl.closest ? endEl.closest(".para-text") : null;
    if (!paragraphEl || !endParagraph || paragraphEl !== endParagraph) {
      hideSelectionToolbar();
      return;
    }
    const paraIndex = Number(paragraphEl.dataset.paraIndex);
    if (!Number.isInteger(paraIndex)) {
      hideSelectionToolbar();
      return;
    }
    const text = paragraphEl.textContent || "";
    const offsets = rangeOffsets(paragraphEl, range);
    const raw = text.slice(offsets.start, offsets.end);
    if (!raw.trim()) {
      hideSelectionToolbar();
      return;
    }
    const leading = (raw.match(/^\s*/) || [""])[0].length;
    const trailing = (raw.match(/\s*$/) || [""])[0].length;
    const start = offsets.start + leading;
    const end = offsets.end - trailing;
    if (end <= start) {
      hideSelectionToolbar();
      return;
    }
    pendingSelection = {
      paragraph: paraIndex,
      start: start,
      end: end,
      text: text.slice(start, end),
    };

    const rect = range.getBoundingClientRect();
    selectionToolbar.hidden = false;
    const toolbarWidth = selectionToolbar.offsetWidth || 220;
    const toolbarHeight = selectionToolbar.offsetHeight || 38;
    let left = rect.left + rect.width / 2;
    left = Math.min(
      window.innerWidth - toolbarWidth / 2 - 12,
      Math.max(toolbarWidth / 2 + 12, left)
    );
    let top = rect.bottom + 10;
    if (top + toolbarHeight > window.innerHeight - 12) {
      top = Math.max(12, rect.top - toolbarHeight - 10);
    }
    selectionToolbar.style.left = left + "px";
    selectionToolbar.style.top = top + "px";
  }

  function scheduleSelectionUpdate() {
    window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(updateSelectionToolbar, 140);
  }

  function openMarkModal(type) {
    if (!pendingSelection) {
      toast("请先在原文中选中一段文字。");
      return;
    }
    state.activeTab = "text";
    markSelected.textContent = pendingSelection.text;
    const radio = markForm.querySelector('input[name="markType"][value="' + type + '"]');
    if (radio) radio.checked = true;
    markNote.value = "";
    markExam.value = "";
    markError.hidden = true;
    hideSelectionToolbar();
    openModal("markModal");
    window.setTimeout(function () {
      markNote.focus();
    }, 60);
  }

  function saveUserMark(event) {
    event.preventDefault();
    if (!pendingSelection) {
      markError.textContent = "没有选中的文字，请重新选择。";
      markError.hidden = false;
      return;
    }
    const note = currentArticle();
    if (!note) return;
    const typeInput = markForm.querySelector('input[name="markType"]:checked');
    const type = typeInput ? typeInput.value : "word";
    const marks = marksFor(note.id);
    const duplicate = marks.some(function (mark) {
      return (
        mark.type === type &&
        Number(mark.paragraph) === pendingSelection.paragraph &&
        Number(mark.start) === pendingSelection.start &&
        Number(mark.end) === pendingSelection.end
      );
    });
    if (duplicate) {
      markError.textContent = "这段文字已经这样标记过了，可在“我的标记”里删除后重标。";
      markError.hidden = false;
      return;
    }
    const mark = {
      id: uid("mark"),
      paragraph: pendingSelection.paragraph,
      start: pendingSelection.start,
      end: pendingSelection.end,
      text: pendingSelection.text,
      type: type,
      note: markNote.value.trim(),
      exam: markExam.value.trim(),
      createdAt: new Date().toISOString(),
    };
    marks.push(mark);
    saveMarks(note.id, marks);
    closeModal("markModal");
    pendingSelection = null;
    renderPreservingScroll();
    toast(type === "word" ? "已添加我的词语标记。" : "已添加我的关键句标记。");
  }

  function deleteUserMark(id) {
    const note = currentArticle();
    if (!note) return;
    const marks = marksFor(note.id).filter(function (mark) {
      return mark.id !== id;
    });
    saveMarks(note.id, marks);
    renderPreservingScroll();
    toast("已删除这个标记。");
  }

  /* ---------- import ---------- */

  function parseParagraphs(text) {
    const normalized = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (!normalized) return [];
    if (/\n\s*\n+/.test(normalized)) {
      return normalized
        .split(/\n\s*\n+/)
        .map(function (chunk) {
          return chunk.replace(/\n+/g, "").trim();
        })
        .filter(Boolean);
    }
    return normalized
      .split("\n")
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean);
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add("modal-open");
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = true;
    if (id === "markModal") pendingSelection = null;
    if (!modalOpen()) {
      document.body.classList.remove("modal-open");
    }
  }

  function closeAllModals() {
    ["importModal", "markModal"].forEach(function (id) {
      const modal = document.getElementById(id);
      if (modal) modal.hidden = true;
    });
    pendingSelection = null;
    document.body.classList.remove("modal-open");
  }

  function openImportModal() {
    importForm.reset();
    const dateInput = document.getElementById("importDate");
    const fieldInput = document.getElementById("importField");
    const sourceInput = document.getElementById("importSource");
    if (dateInput) dateInput.value = todayISO();
    if (fieldInput) fieldInput.value = "自选";
    if (sourceInput) sourceInput.value = "自选文章";
    if (importError) importError.hidden = true;
    if (importFile) importFile.value = "";
    openModal("importModal");
    const titleInput = document.getElementById("importTitleInput");
    if (titleInput) {
      window.setTimeout(function () {
        titleInput.focus();
      }, 60);
    }
  }

  function saveImportedArticle(event) {
    event.preventDefault();
    const title = (document.getElementById("importTitleInput").value || "").trim();
    const author = (document.getElementById("importAuthor").value || "").trim() || "未署名";
    const source = (document.getElementById("importSource").value || "").trim() || "自选文章";
    const date = (document.getElementById("importDate").value || "").trim() || todayISO();
    const field = (document.getElementById("importField").value || "").trim() || "自选";
    const url = (document.getElementById("importUrl").value || "").trim();
    const text = document.getElementById("importText").value || "";
    const paragraphs = parseParagraphs(text);

    if (!title) {
      showImportError("请填写标题。");
      return;
    }
    if (!paragraphs.length) {
      showImportError("请粘贴正文，或从文本文件读取。");
      return;
    }

    const now = new Date();
    const id = "my-" + now.getTime().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
    const charCount = countChars(paragraphs);
    const article = {
      id: id,
      custom: true,
      date: date,
      weekday: weekdayFor(date),
      title: title,
      subtitle: "",
      author: author,
      source: source,
      field: field,
      page: "",
      page_name: "",
      column: "",
      url: url,
      tags: [],
      lead: "",
      summary: "",
      main_idea: "",
      attitude: "",
      structure: [],
      paragraphs: paragraphs,
      vocabulary: [],
      sentences: [],
      questions: [],
      stats: {
        char_count: charCount,
        reading_minutes: Math.max(1, Math.ceil(charCount / 500)),
        vocab_count: 0,
        sentence_count: 0,
        question_count: 0,
      },
      md_path: null,
      importedAt: now.toISOString(),
    };

    state.custom.push(article);
    saveStore(LS_CUSTOM, state.custom);
    closeModal("importModal");
    state.mode = "my";
    state.selected.my = id;
    state.activeTab = null;
    renderSidebar();
    renderArticle();
    jumpTo(0);
    toast("文章已导入，保存在本机浏览器中。");
  }

  function showImportError(message) {
    if (!importError) return;
    importError.textContent = message || "";
    importError.hidden = !message;
  }

  function deleteCurrentCustomArticle() {
    const note = currentArticle();
    if (!note || !note.custom) return;
    if (!window.confirm("确定删除《" + note.title + "》吗？这篇文章和它的标记都会从本机删除。")) {
      return;
    }
    state.custom = state.custom.filter(function (item) {
      return item.id !== note.id;
    });
    delete state.marks[note.id];
    saveStore(LS_CUSTOM, state.custom);
    saveStore(LS_MARKS, state.marks);
    state.selected.my = null;
    state.activeTab = null;
    ensureSelection();
    renderSidebar();
    renderArticle();
    jumpTo(0);
    toast("已删除文章。");
  }

  function loadImportFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      const textArea = document.getElementById("importText");
      if (textArea) textArea.value = String(reader.result || "");
      const titleInput = document.getElementById("importTitleInput");
      if (titleInput && !titleInput.value.trim()) {
        titleInput.value = file.name.replace(/\.[^.]+$/, "");
      }
      showImportError("");
      toast("已读取文件：" + file.name);
    };
    reader.onerror = function () {
      showImportError("文件读取失败，请换一个 UTF-8 文本文件试试。");
    };
    reader.readAsText(file, "utf-8");
  }

  /* ---------- Word export ---------- */

  function wordBlocks(note) {
    const marks = marksFor(note.id);
    const blocks = [];
    const meta = [dateLabel(note.date), note.weekday || weekdayFor(note.date), note.field || ""];
    if (!note.custom) {
      if (note.page) meta.push(pad2(Number.parseInt(note.page, 10) || 0) + "版");
      if (note.column) meta.push(note.column);
      meta.push("作者：" + (note.author || "未署名"));
    } else {
      if (note.source) meta.push(note.source);
      meta.push("作者：" + (note.author || "未署名"));
    }
    if (note.url) meta.push(note.url);

    blocks.push({ type: "title", text: note.title });
    blocks.push({ type: "meta", text: meta.filter(Boolean).join(" · ") });
    if (note.lead) blocks.push({ type: "lead", text: note.lead });

    if (!note.custom) {
      blocks.push({ type: "h1", text: "导读" });
      blocks.push({ type: "label", text: "主旨概括" });
      blocks.push({ type: "p", text: note.summary || "" });
      blocks.push({ type: "label", text: "作者态度" });
      blocks.push({ type: "p", text: note.attitude || "" });
      blocks.push({ type: "label", text: "一句话抓手" });
      blocks.push({ type: "p", text: note.main_idea || "" });
      blocks.push({ type: "h2", text: "行文脉络" });
      (note.structure || []).forEach(function (item) {
        blocks.push({
          type: "bullet",
          text: (item.part || "") + "（" + (item.paragraphs || "") + "）：" + (item.point || ""),
        });
      });
    }

    blocks.push({ type: "h1", text: "原文" });
    (note.paragraphs || []).forEach(function (_, index) {
      const segments = segmentsForParagraph(note, index, marks);
      blocks.push({
        type: "rich",
        prefix: pad2(index + 1) + "　",
        runs: segments.map(function (segment) {
          return {
            text: segment.text,
            word: segment.word,
            sentence: segment.sentence,
            userWord: segment.userWord,
            userSentence: segment.userSentence,
          };
        }),
      });
    });

    if (!note.custom) {
      blocks.push({ type: "h1", text: "常考词语" });
      (note.vocabulary || []).forEach(function (item) {
        blocks.push({ type: "h2", text: item.word + "（" + (item.pinyin || "") + "）" });
        blocks.push({ type: "label", text: item.kind || "" });
        blocks.push({ type: "p", text: "文中义：" + (item.sense || "") });
        blocks.push({ type: "p", text: "在文中：" + (item.in_text || "") });
        blocks.push({ type: "p", text: "考查点：" + (item.exam || "") });
        blocks.push({
          type: "p",
          text: "近义：" + (item.near || "") + " ｜ 搭配：" + (item.collocation || ""),
        });
      });

      blocks.push({ type: "h1", text: "关键句" });
      (note.sentences || []).forEach(function (item, index) {
        blocks.push({ type: "h2", text: "关键句 " + (index + 1) });
        blocks.push({ type: "p", text: item.text || "" });
        blocks.push({ type: "p", text: "作用：" + (item.role || "") });
        blocks.push({ type: "p", text: "解析：" + (item.analysis || "") });
        blocks.push({ type: "p", text: "考场提示：" + (item.exam || "") });
      });

      blocks.push({ type: "h1", text: "模拟题" });
      (note.questions || []).forEach(function (item, index) {
        blocks.push({
          type: "h2",
          text: "Q" + (index + 1) + "（" + (item.type || "") + "）",
        });
        blocks.push({ type: "p", text: item.stem || "" });
        (item.options || []).forEach(function (option) {
          blocks.push({ type: "bullet", text: optionText(option) });
        });
        blocks.push({ type: "label", text: "答案：" + (item.answer || "") });
        blocks.push({ type: "p", text: item.explanation || "" });
      });
    }

    blocks.push({ type: "h1", text: "我的标记" });
    if (!marks.length) {
      blocks.push({ type: "p", text: "（还没有自己的标记）" });
    } else {
      marks.forEach(function (mark, index) {
        blocks.push({
          type: "h2",
          text: (mark.type === "word" ? "我的词语 " : "我的关键句 ") + (index + 1),
        });
        blocks.push({ type: "p", text: mark.text || "" });
        if (mark.note) blocks.push({ type: "p", text: "备注：" + mark.note });
        if (mark.exam) blocks.push({ type: "p", text: "考查点：" + mark.exam });
      });
    }

    return blocks;
  }

  function exportWord() {
    const note = currentArticle();
    if (!note) {
      toast("当前没有可以导出的文章。");
      return;
    }
    if (!window.RMRBWord || typeof window.RMRBWord.download !== "function") {
      toast("Word 导出模块没有加载成功。");
      return;
    }
    const safeName = String(note.title || "人民日报精读")
      .replace(/[\\/:*?"<>|]/g, "_")
      .slice(0, 80);
    window.RMRBWord.download(
      (note.date || "未定日期") + "-" + safeName + ".docx",
      wordBlocks(note),
      { title: note.title }
    );
    toast("正在生成 Word 文档…");
  }

  /* ---------- refresh from a hosted copy ---------- */

  async function refreshLatest(silent) {
    if (!isHttp) {
      if (!silent) toast("当前是本地 HTML 文件，无法在线更新。");
      return;
    }
    try {
      const response = await fetch("data/library.json?t=" + Date.now(), {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload = await response.json();
      if (!Array.isArray(payload.notes)) throw new Error("数据格式不正确");
      const newTime = Date.parse(payload.generated_at || "") || 0;
      const oldTime = Date.parse(state.generatedAt || "") || 0;
      if (newTime > oldTime) {
        state.daily = sortDaily(payload.notes);
        state.generatedAt = payload.generated_at || new Date().toISOString();
        ensureSelection();
        renderPreservingScroll();
        toast("已更新到最新版本。");
      } else if (!silent) {
        toast("已经是最新版本。");
      }
    } catch (error) {
      if (!silent) {
        toast("检查更新失败：" + error.message);
      }
    }
  }

  /* ---------- event wiring ---------- */

  dateList.addEventListener("click", function (event) {
    const button = event.target.closest(".article-item");
    if (button && button.dataset.id) {
      selectArticle(button.dataset.id);
    }
  });

  document.querySelectorAll(".side-mode-btn").forEach(function (button) {
    button.addEventListener("click", function () {
      setMode(button.dataset.mode);
    });
  });

  if (importBtn) {
    importBtn.addEventListener("click", openImportModal);
  }

  articleWrap.addEventListener("click", function (event) {
    const action = event.target.closest("[data-action]");
    if (action && action.dataset.action === "open-import") {
      openImportModal();
      return;
    }

    const tab = event.target.closest(".tab");
    if (tab) {
      event.preventDefault();
      state.activeTab = tab.dataset.tab;
      articleWrap.querySelectorAll(".tab").forEach(function (item) {
        item.classList.toggle("active", item === tab);
      });
      scrollToSection(tab.dataset.target);
      return;
    }

    const deleteMark = event.target.closest("[data-delete-mark]");
    if (deleteMark) {
      event.preventDefault();
      deleteUserMark(deleteMark.dataset.deleteMark);
      return;
    }

    const deleteArticle = event.target.closest("[data-delete-article]");
    if (deleteArticle) {
      event.preventDefault();
      deleteCurrentCustomArticle();
      return;
    }

    const goto = event.target.closest("[data-goto]");
    if (goto) {
      event.preventDefault();
      if (goto.dataset.goto === "text") {
        state.activeTab = "text";
        scrollToSection("sec-text");
      } else {
        locateMark(goto.dataset.goto, goto.dataset.id);
      }
      return;
    }

    const currentSelection = window.getSelection();
    if (currentSelection && !currentSelection.isCollapsed && currentSelection.toString().trim()) {
      return;
    }

    const userMark = event.target.closest("[data-user-mark]");
    if (userMark) {
      focusCard("mark", userMark.dataset.userMark);
      return;
    }

    const word = event.target.closest(".mark-word");
    if (word && word.dataset.vid) {
      focusCard("word", word.dataset.vid);
      return;
    }

    const sentence = event.target.closest(".mark-sentence");
    if (sentence && sentence.dataset.sid) {
      focusCard("sentence", sentence.dataset.sid);
    }
  });

  articleWrap.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    const target = event.target.closest("[data-user-mark], .mark-word, .mark-sentence");
    if (!target) return;
    event.preventDefault();
    if (target.dataset.userMark) {
      focusCard("mark", target.dataset.userMark);
    } else if (target.dataset.vid) {
      focusCard("word", target.dataset.vid);
    } else if (target.dataset.sid) {
      focusCard("sentence", target.dataset.sid);
    }
  });

  document.addEventListener(
    "toggle",
    function (event) {
      if (
        event.target &&
        event.target.classList &&
        event.target.classList.contains("answer-details")
      ) {
        const question = event.target.closest(".question");
        if (!question) return;
        const badge = event.target.querySelector(".answer-badge");
        const key = badge ? badge.textContent.replace(/^答案\s*/, "").trim() : "";
        question.querySelectorAll(".option").forEach(function (option) {
          option.classList.toggle(
            "correct",
            event.target.open && option.dataset.key === key
          );
        });
      }
    },
    true
  );

  if (selectionToolbar) {
    selectionToolbar.addEventListener("mousedown", function (event) {
      event.preventDefault();
    });
    selectionToolbar.querySelectorAll("[data-mark-type]").forEach(function (button) {
      button.addEventListener("click", function () {
        openMarkModal(button.dataset.markType);
      });
    });
  }

  document.addEventListener("selectionchange", scheduleSelectionUpdate);
  window.addEventListener("scroll", hideSelectionToolbar, { passive: true });
  window.addEventListener("resize", hideSelectionToolbar);

  markForm.addEventListener("submit", saveUserMark);

  importForm.addEventListener("submit", saveImportedArticle);
  if (importFile) {
    importFile.addEventListener("change", loadImportFile);
  }

  document.querySelectorAll("[data-close]").forEach(function (button) {
    button.addEventListener("click", function () {
      closeModal(button.dataset.close);
    });
  });

  document.querySelectorAll(".modal-backdrop").forEach(function (backdrop) {
    backdrop.addEventListener("click", function (event) {
      if (event.target === backdrop) {
        closeModal(backdrop.id);
      }
    });
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      closeAllModals();
      hideSelectionToolbar();
    }
  });

  if (exportBtn) {
    exportBtn.addEventListener("click", exportWord);
  }

  if (refreshBtn) {
    refreshBtn.hidden = !isHttp;
    refreshBtn.addEventListener("click", function () {
      refreshLatest(false);
    });
  }

  window.addEventListener("beforeprint", function () {
    articleWrap.querySelectorAll("details").forEach(function (details) {
      details.open = true;
    });
  });

  state.selected.daily = state.daily.length ? state.daily[0].id : null;
  state.selected.my = state.custom.length ? state.custom[0].id : null;
  renderSidebar();
  renderArticle();
  if (isHttp) {
    refreshLatest(true);
  }
})();
