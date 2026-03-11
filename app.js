// ============================================================
// TRU Cards - Verse Memorizer
// SM-2 Algorithm + Infinite Feed for replacing social media
// ============================================================

(function () {
  'use strict';

  // --- Constants ---
  const STORAGE_KEY = 'tru-cards-data';
  const NEW_CARDS_PER_SESSION = 10;
  const MAX_REVIEW_SESSION = 50;
  const DAY_MS = 86400000;

  // --- State ---
  let allCards = [];
  let truCards = [];
  let srsData = {};
  let sessionQueue = [];
  let sessionIndex = 0;
  let sessionStats = { reviewed: 0, correct: 0 };
  let currentMode = 'review';
  let revealPhase = 0; // 0=front only, 1=verse revealed (tru) or citation revealed (verse), 2=all revealed (tru)
  let activeCardType = 'verse'; // 'verse' or 'tru'
  let activeBook = null;
  let activeTranslation = null;
  let feedCards = [];
  let feedIndex = 0;

  // --- SM-2 Algorithm ---
  const SM2 = {
    defaultCard() {
      return { interval: 0, ease: 2.5, reps: 0, due: 0, lastReview: 0 };
    },

    review(card, quality) {
      const now = Date.now();
      let { interval, ease, reps } = card;

      if (quality < 2) {
        reps = 0;
        interval = quality === 0 ? 1 : Math.max(1, Math.round(interval * 0.5));
        ease = Math.max(1.3, ease - 0.2);
      } else {
        reps++;
        if (reps === 1) interval = 1;
        else if (reps === 2) interval = 6;
        else interval = Math.round(interval * ease);

        if (quality === 3) {
          ease = Math.min(3.0, ease + 0.15);
          interval = Math.round(interval * 1.3);
        }
        ease = Math.max(1.3, ease + (0.1 - (3 - quality) * (0.08 + (3 - quality) * 0.02)));
      }

      return {
        interval,
        ease: Math.round(ease * 100) / 100,
        reps,
        due: now + interval * DAY_MS,
        lastReview: now
      };
    },

    nextIntervalText(card, quality) {
      const result = this.review({ ...card }, quality);
      return this.formatInterval(result.interval);
    },

    formatInterval(days) {
      if (days < 1) return '<1d';
      if (days === 1) return '1d';
      if (days < 7) return days + 'd';
      if (days < 30) return Math.round(days / 7) + 'w';
      if (days < 365) return Math.round(days / 30) + 'mo';
      return (days / 365).toFixed(1) + 'y';
    }
  };

  // --- Storage ---
  function loadSRS() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        srsData = parsed.cards || {};
        return parsed;
      }
    } catch (e) { console.error('Failed to load SRS data:', e); }
    srsData = {};
    return {};
  }

  function saveSRS() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        cards: srsData, lastSession: Date.now(), version: 2
      }));
    } catch (e) { console.error('Failed to save SRS data:', e); }
  }

  // --- Streak ---
  function getStreak() {
    try {
      const raw = localStorage.getItem('tru-cards-streak');
      return raw ? JSON.parse(raw) : { count: 0, lastDate: null };
    } catch { return { count: 0, lastDate: null }; }
  }

  function updateStreak() {
    const streak = getStreak();
    const today = new Date().toDateString();
    if (streak.lastDate === today) return streak.count;
    const yesterday = new Date(Date.now() - DAY_MS).toDateString();
    streak.count = (streak.lastDate === yesterday) ? streak.count + 1 : 1;
    streak.lastDate = today;
    localStorage.setItem('tru-cards-streak', JSON.stringify(streak));
    return streak.count;
  }

  // --- Card queries ---
  function getCardSRS(cardId) {
    return srsData[cardId] || SM2.defaultCard();
  }

  function getDueCards(pool) {
    pool = pool || allCards;
    const now = Date.now();
    return pool.filter(c => {
      const srs = srsData[c.id];
      return srs && srs.due <= now && srs.reps > 0;
    });
  }

  function getNewCards(pool) {
    pool = pool || allCards;
    return pool.filter(c => !srsData[c.id] || srsData[c.id].reps === 0);
  }

  function getMasteredCount(pool) {
    pool = pool || allCards;
    return pool.filter(c => srsData[c.id] && srsData[c.id].interval >= 21).length;
  }

  function getReviewedCount(pool) {
    pool = pool || allCards;
    return pool.filter(c => srsData[c.id] && srsData[c.id].reps > 0).length;
  }

  function getCardStatus(cardId) {
    const srs = srsData[cardId];
    if (!srs || srs.reps === 0) return 'new';
    if (srs.interval >= 21) return 'memorized';
    if (srs.interval >= 3) return 'review';
    return 'learning';
  }

  // --- Screen management ---
  function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  // --- Format citation with translation ---
  function formatCitation(card) {
    if (card.translation) return card.citation + ' — ' + card.translation;
    return card.citation;
  }

  // --- Format verse text as HTML ---
  function formatVerseText(text) {
    if (!text) return '<em style="color:var(--text-dim)">No verse text available</em>';
    return text.split(/\n+/)
      .filter(l => l.trim())
      .map(l => '<p>' + escHtml(l.trim()) + '</p>')
      .join('');
  }

  // --- Home ---
  function updateHome() {
    const due = getDueCards();
    const streak = getStreak();

    document.getElementById('stat-streak').textContent = streak.count;
    document.getElementById('stat-reviewed').textContent = getReviewedCount();
    document.getElementById('stat-mastered').textContent = getMasteredCount();
    document.getElementById('stat-total').textContent = allCards.length + truCards.length;
    document.getElementById('due-count').textContent = due.length + ' cards due';

    const reviewBtn = document.getElementById('btn-review');
    reviewBtn.classList.toggle('primary', due.length > 0);

    // TRU stats
    const truDue = getDueCards(truCards);
    const truDueEl = document.getElementById('tru-due-count');
    if (truDueEl) truDueEl.textContent = truDue.length + ' truths due';

    // Daily verse
    const dailyEl = document.getElementById('daily-verse');
    const seed = Math.floor(Date.now() / DAY_MS);
    const dailyCard = allCards[seed % allCards.length];
    if (dailyCard) {
      dailyEl.style.display = 'block';
      document.getElementById('daily-verse-text').textContent =
        dailyCard.text.length > 120 ? dailyCard.text.slice(0, 120) + '...' : dailyCard.text;
      document.getElementById('btn-daily-detail').onclick = () => showDetail(dailyCard);
    }
  }

  // --- Review session ---
  function startSession(mode) {
    currentMode = mode;
    sessionIndex = 0;
    sessionStats = { reviewed: 0, correct: 0 };

    const isTru = mode === 'truReview' || mode === 'truNew';
    activeCardType = isTru ? 'tru' : 'verse';
    const pool = isTru ? truCards : allCards;

    if (mode === 'review' || mode === 'truReview') {
      const due = getDueCards(pool);
      sessionQueue = shuffle(due).slice(0, MAX_REVIEW_SESSION);
      if (sessionQueue.length === 0) {
        startSession(isTru ? 'truNew' : 'new');
        return;
      }
    } else if (mode === 'new' || mode === 'truNew') {
      const nc = getNewCards(pool);
      sessionQueue = shuffle(nc).slice(0, NEW_CARDS_PER_SESSION);
      if (sessionQueue.length === 0) {
        alert(isTru ? 'No new truths available!' : 'No new cards available! All verses have been started.');
        return;
      }
    }

    showScreen('review');
    showCard();
  }

  function showCard() {
    if (sessionIndex >= sessionQueue.length) {
      finishSession();
      return;
    }

    const card = sessionQueue[sessionIndex];
    const srs = getCardSRS(card.id);
    revealPhase = 0;

    // Progress
    document.getElementById('review-progress').textContent =
      (sessionIndex + 1) + '/' + sessionQueue.length;
    document.getElementById('review-progress-bar').style.width =
      ((sessionIndex + 1) / sessionQueue.length * 100) + '%';

    // Reset all elements
    document.getElementById('card-reveal').style.display = 'none';
    document.getElementById('rating-buttons').style.display = 'none';
    document.getElementById('flashcard').classList.remove('revealing');
    document.getElementById('card-tru-details').style.display = 'none';
    document.getElementById('card-truth-section').style.display = 'none';
    document.getElementById('card-kp-section').style.display = 'none';

    if (activeCardType === 'tru') {
      // TRU MODE - Phase 1: Show truth title only
      document.getElementById('card-tru-title').textContent = card.title;
      document.getElementById('card-tru-title').style.display = 'block';
      document.getElementById('card-verse-text').innerHTML = '';
      document.getElementById('card-verse-text').style.display = 'none';
      document.getElementById('tap-hint').textContent = 'Tap to reveal verse';
      document.getElementById('tap-hint').style.display = 'block';
    } else {
      // VERSE MODE - existing behavior
      document.getElementById('card-tru-title').style.display = 'none';
      document.getElementById('card-verse-text').style.display = 'block';
      document.getElementById('card-verse-text').innerHTML = formatVerseText(card.text);
      document.getElementById('card-citation').textContent = formatCitation(card);
      document.getElementById('tap-hint').textContent = 'Tap to reveal citation';
      document.getElementById('tap-hint').style.display = 'block';
    }

    // Interval hints
    document.getElementById('rate-hard-time').textContent = SM2.nextIntervalText(srs, 1);
    document.getElementById('rate-good-time').textContent = SM2.nextIntervalText(srs, 2);
    document.getElementById('rate-easy-time').textContent = SM2.nextIntervalText(srs, 3);

    document.getElementById('card-container').scrollTop = 0;
  }

  function advanceCard() {
    const maxPhase = activeCardType === 'tru' ? 2 : 1;
    if (revealPhase >= maxPhase) return;

    if (activeCardType === 'tru') {
      const card = sessionQueue[sessionIndex];
      if (revealPhase === 0) {
        // Phase 0 -> 1: Reveal verse content
        revealPhase = 1;
        document.getElementById('card-verse-text').innerHTML = formatVerseText(card.verseText);
        document.getElementById('card-verse-text').style.display = 'block';
        document.getElementById('card-verse-text').style.animation = 'slideUp 0.3s ease';
        document.getElementById('tap-hint').textContent = 'Tap to reveal citation & key points';
      } else if (revealPhase === 1) {
        // Phase 1 -> 2: Reveal citation + key points + rating
        revealPhase = 2;
        document.getElementById('tap-hint').style.display = 'none';
        document.getElementById('flashcard').classList.add('revealing');

        document.getElementById('card-citation').textContent = formatCitation(card);
        document.getElementById('card-reveal').style.display = 'block';
        document.getElementById('card-reveal').style.animation = 'slideUp 0.3s ease';

        // Show TRU details
        const detailsEl = document.getElementById('card-tru-details');
        detailsEl.style.display = 'block';
        detailsEl.style.animation = 'slideUp 0.3s ease';

        if (card.truth) {
          document.getElementById('card-truth').textContent = card.truth;
          document.getElementById('card-truth-section').style.display = 'block';
        }
        if (card.keyPoints && card.keyPoints.length > 0) {
          document.getElementById('card-keypoints').innerHTML =
            card.keyPoints.map(kp => '<li>' + escHtml(kp) + '</li>').join('');
          document.getElementById('card-kp-section').style.display = 'block';
        }

        document.getElementById('rating-buttons').style.display = 'flex';
      }
    } else {
      // Verse mode - single reveal
      revealPhase = 1;
      document.getElementById('tap-hint').style.display = 'none';
      document.getElementById('flashcard').classList.add('revealing');
      document.getElementById('card-reveal').style.display = 'block';
      document.getElementById('card-reveal').style.animation = 'slideUp 0.3s ease';
      document.getElementById('rating-buttons').style.display = 'flex';
    }
  }

  function rateCard(quality) {
    const card = sessionQueue[sessionIndex];
    const srs = getCardSRS(card.id);
    const newSRS = SM2.review(srs, quality);
    srsData[card.id] = newSRS;
    saveSRS();

    sessionStats.reviewed++;
    if (quality >= 2) sessionStats.correct++;

    // If "Again", re-add card later in queue
    if (quality === 0 && sessionIndex < sessionQueue.length - 1) {
      const reinsertAt = Math.min(
        sessionIndex + 3 + Math.floor(Math.random() * 3),
        sessionQueue.length
      );
      sessionQueue.splice(reinsertAt, 0, card);
    }

    sessionIndex++;
    showCard();
  }

  function finishSession() {
    updateStreak();
    saveSRS();

    document.getElementById('session-reviewed').textContent = sessionStats.reviewed;
    document.getElementById('session-correct').textContent = sessionStats.correct;

    const pct = sessionStats.reviewed > 0
      ? Math.round(sessionStats.correct / sessionStats.reviewed * 100) : 0;
    document.getElementById('session-summary').textContent =
      activeCardType === 'tru'
        ? 'You recalled ' + pct + '% of the truths correctly. Keep going!'
        : 'You remembered ' + pct + '% of the verses. Keep going!';

    showScreen('session-complete');
  }

  // ============================================================
  // FEED MODE - Infinite scroll to replace social media
  // ============================================================
  function startFeed() {
    feedCards = shuffle([...allCards]);
    feedIndex = 0;
    showScreen('feed');

    const container = document.getElementById('feed-list');
    container.innerHTML = '';
    loadMoreFeedCards(15);
  }

  function loadMoreFeedCards(count) {
    const container = document.getElementById('feed-list');
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count && feedIndex < feedCards.length; i++, feedIndex++) {
      const card = feedCards[feedIndex];
      const el = createFeedCard(card);
      fragment.appendChild(el);
    }

    // If we've gone through all cards, reshuffle
    if (feedIndex >= feedCards.length) {
      feedCards = shuffle([...allCards]);
      feedIndex = 0;
    }

    container.appendChild(fragment);
  }

  function createFeedCard(card) {
    const el = document.createElement('div');
    el.className = 'feed-card';
    el.dataset.id = card.id;

    const status = getCardStatus(card.id);
    const statusColors = {
      new: '#64748b', learning: '#f59e0b', review: '#3b82f6', memorized: '#22c55e'
    };

    el.innerHTML =
      '<div class="feed-card-header">' +
        '<span class="feed-tag">' + escHtml(card.book) + '</span>' +
        '<span class="feed-status" style="color:' + statusColors[status] + '">' + status + '</span>' +
      '</div>' +
      '<div class="feed-verse-text">' + formatVerseText(card.text) + '</div>' +
      '<div class="feed-card-reveal" data-state="hidden">' +
        '<button class="feed-reveal-btn">Tap to reveal citation</button>' +
        '<div class="feed-card-content" style="display:none">' +
          '<div class="feed-verse-ref">' + escHtml(formatCitation(card)) + '</div>' +
          '<div class="feed-card-actions">' +
            '<button class="feed-action-btn feed-knew" data-quality="2">I knew this</button>' +
            '<button class="feed-action-btn feed-didnt" data-quality="0">Didn\'t know</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    // Reveal handler
    const revealBtn = el.querySelector('.feed-reveal-btn');
    const content = el.querySelector('.feed-card-content');
    const revealContainer = el.querySelector('.feed-card-reveal');

    revealBtn.addEventListener('click', () => {
      revealContainer.dataset.state = 'shown';
      revealBtn.style.display = 'none';
      content.style.display = 'block';
      content.style.animation = 'slideUp 0.3s ease';
    });

    // Action handlers
    el.querySelector('.feed-knew').addEventListener('click', () => {
      const srs = getCardSRS(card.id);
      srsData[card.id] = SM2.review(srs, 2);
      saveSRS();
      showFeedToast('Marked as known!');
      el.style.borderColor = '#22c55e33';
      el.querySelector('.feed-knew').disabled = true;
      el.querySelector('.feed-didnt').disabled = true;
    });

    el.querySelector('.feed-didnt').addEventListener('click', () => {
      const srs = getCardSRS(card.id);
      srsData[card.id] = SM2.review(srs, 0);
      saveSRS();
      showFeedToast('Added to review queue');
      el.style.borderColor = '#f59e0b33';
      el.querySelector('.feed-knew').disabled = true;
      el.querySelector('.feed-didnt').disabled = true;
    });

    return el;
  }

  function showFeedToast(msg) {
    let toast = document.getElementById('feed-toast');
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 1500);
  }

  // --- Browse ---
  function showBrowse() {
    showScreen('browse');
    document.getElementById('search-input').value = '';
    activeBook = null;
    activeTranslation = null;
    buildBookFilter();
    buildTranslationFilter();
    renderBrowseList(allCards);
  }

  function buildBookFilter() {
    const bookCounts = {};
    allCards.forEach(c => {
      bookCounts[c.book] = (bookCounts[c.book] || 0) + 1;
    });

    // Sort by canonical order (cards are already sorted by book order, so use first-seen order)
    const seen = [];
    allCards.forEach(c => {
      if (!seen.includes(c.book)) seen.push(c.book);
    });

    const container = document.getElementById('book-filter');
    container.innerHTML = '<button class="tag-chip active" data-book="">All Books</button>' +
      seen.map(book =>
        '<button class="tag-chip" data-book="' + escHtml(book) + '">' +
        escHtml(book) + ' (' + bookCounts[book] + ')</button>'
      ).join('');

    container.addEventListener('click', e => {
      const chip = e.target.closest('.tag-chip');
      if (!chip) return;
      container.querySelectorAll('.tag-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      activeBook = chip.dataset.book || null;
      filterBrowse();
    });
  }

  function buildTranslationFilter() {
    const transCounts = {};
    allCards.forEach(c => {
      if (c.translation) transCounts[c.translation] = (transCounts[c.translation] || 0) + 1;
    });

    const sorted = Object.entries(transCounts)
      .sort((a, b) => b[1] - a[1]);

    const container = document.getElementById('translation-filter');
    container.innerHTML = '<button class="tag-chip active" data-trans="">All Translations</button>' +
      sorted.map(([trans, count]) =>
        '<button class="tag-chip" data-trans="' + escHtml(trans) + '">' +
        escHtml(trans) + ' (' + count + ')</button>'
      ).join('');

    container.addEventListener('click', e => {
      const chip = e.target.closest('.tag-chip');
      if (!chip) return;
      container.querySelectorAll('.tag-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      activeTranslation = chip.dataset.trans || null;
      filterBrowse();
    });
  }

  function filterBrowse() {
    const query = document.getElementById('search-input').value.toLowerCase().trim();
    let filtered = allCards;
    if (activeBook) filtered = filtered.filter(c => c.book === activeBook);
    if (activeTranslation) filtered = filtered.filter(c => c.translation === activeTranslation);
    if (query) {
      filtered = filtered.filter(c =>
        c.text.toLowerCase().includes(query) ||
        c.citation.toLowerCase().includes(query) ||
        c.book.toLowerCase().includes(query)
      );
    }
    renderBrowseList(filtered);
  }

  function renderBrowseList(cards) {
    const container = document.getElementById('browse-list');
    const limit = 100;
    const showing = cards.slice(0, limit);

    container.innerHTML = showing.map(c => {
      const status = getCardStatus(c.id);
      const preview = c.text.length > 80 ? c.text.slice(0, 80) + '...' : c.text;
      return '<button class="browse-item" data-id="' + escHtml(c.id) + '">' +
        '<div class="browse-item-title">' +
        '<span class="browse-item-status status-' + status + '"></span>' +
        escHtml(c.citation) + '</div>' +
        '<div class="browse-item-meta">' + escHtml(preview) +
        (c.translation ? ' &middot; ' + escHtml(c.translation) : '') + '</div>' +
        '</button>';
    }).join('') +
    (cards.length > limit ? '<p style="text-align:center;padding:16px;color:var(--text-dim);font-size:13px">' +
      'Showing ' + limit + ' of ' + cards.length + '. Refine your search.</p>' : '');
  }

  // --- Detail ---
  function showDetail(card) {
    showScreen('detail');
    const srs = getCardSRS(card.id);
    const status = getCardStatus(card.id);

    const container = document.getElementById('detail-content');
    container.innerHTML =
      '<h2>' + escHtml(card.citation) + '</h2>' +
      (card.translation ? '<div class="detail-verse-ref">' + escHtml(card.translation) + '</div>' : '') +
      '<div class="detail-section"><h3>Verse</h3>' +
      '<div class="verse-block">' + formatVerseText(card.text) + '</div></div>' +
      '<div class="detail-tags">' +
      '<span class="tag" style="font-size:11px;padding:4px 10px;background:var(--surface);border-radius:12px;color:var(--text-secondary)">' + escHtml(card.book) + '</span>' +
      (card.translation ? ' <span class="tag" style="font-size:11px;padding:4px 10px;background:var(--surface);border-radius:12px;color:var(--text-secondary)">' + escHtml(card.translation) + '</span>' : '') +
      '</div>' +
      '<div style="margin-top:20px;padding:12px;background:var(--bg-card);border-radius:var(--radius-sm);font-size:12px;color:var(--text-dim)">' +
      'Status: <strong style="color:var(--text-secondary)">' + status + '</strong>' +
      (srs.reps > 0 ? ' &middot; Interval: ' + SM2.formatInterval(srs.interval) +
        ' &middot; Ease: ' + srs.ease.toFixed(2) + ' &middot; Reviews: ' + srs.reps : '') +
      '</div>';

    container.scrollTop = 0;
  }

  // --- Search ---
  function showSearchOverlay() {
    document.getElementById('search-overlay').style.display = 'flex';
    const input = document.getElementById('global-search');
    input.value = '';
    input.focus();
    document.getElementById('search-results').innerHTML =
      '<p style="text-align:center;padding:40px;color:var(--text-dim)">Type to search verses</p>';
  }

  function hideSearchOverlay() {
    document.getElementById('search-overlay').style.display = 'none';
  }

  function doGlobalSearch(query) {
    const results = document.getElementById('search-results');
    if (!query.trim()) {
      results.innerHTML = '<p style="text-align:center;padding:40px;color:var(--text-dim)">Type to search verses</p>';
      return;
    }
    const q = query.toLowerCase();
    const matches = allCards.filter(c =>
      c.text.toLowerCase().includes(q) ||
      c.citation.toLowerCase().includes(q) ||
      c.book.toLowerCase().includes(q) ||
      c.translation.toLowerCase().includes(q)
    ).slice(0, 50);

    results.innerHTML = matches.length === 0
      ? '<p style="text-align:center;padding:40px;color:var(--text-dim)">No results found</p>'
      : matches.map(c =>
          '<button class="browse-item" data-id="' + escHtml(c.id) + '">' +
          '<div class="browse-item-title">' + highlightMatch(c.citation, q) + '</div>' +
          '<div class="browse-item-meta">' + highlightMatch(
            c.text.length > 80 ? c.text.slice(0, 80) + '...' : c.text, q
          ) + '</div>' +
          '</button>'
        ).join('');
  }

  // --- Utilities ---
  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function escHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;');
  }

  function highlightMatch(text, query) {
    const idx = text.toLowerCase().indexOf(query);
    if (idx === -1) return escHtml(text);
    return escHtml(text.slice(0, idx)) +
      '<mark style="background:var(--accent-glow);color:var(--accent)">' +
      escHtml(text.slice(idx, idx + query.length)) + '</mark>' +
      escHtml(text.slice(idx + query.length));
  }

  // --- Event Binding ---
  function bindEvents() {
    // Home buttons
    document.getElementById('btn-review').addEventListener('click', () => startSession('review'));
    document.getElementById('btn-new').addEventListener('click', () => startSession('new'));
    document.getElementById('btn-feed').addEventListener('click', startFeed);
    document.getElementById('btn-browse').addEventListener('click', showBrowse);
    document.getElementById('btn-tru-review').addEventListener('click', () => startSession('truReview'));
    document.getElementById('btn-tru-new').addEventListener('click', () => startSession('truNew'));

    // Back buttons
    document.getElementById('btn-back-review').addEventListener('click', () => {
      showScreen('home'); updateHome();
    });
    document.getElementById('btn-back-browse').addEventListener('click', () => {
      showScreen('home'); updateHome();
    });
    document.getElementById('btn-back-detail').addEventListener('click', () => {
      if (document.getElementById('browse').dataset.wasActive) showScreen('browse');
      else { showScreen('home'); updateHome(); }
    });
    document.getElementById('btn-back-feed').addEventListener('click', () => {
      showScreen('home'); updateHome();
    });

    // Card tap to reveal
    document.getElementById('flashcard').addEventListener('click', (e) => {
      if (e.target.closest('.rating-buttons')) return;
      advanceCard();
    });

    // Rating buttons
    document.querySelectorAll('.rate-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        rateCard(parseInt(btn.dataset.rating));
      });
    });

    // Session complete
    document.getElementById('btn-continue').addEventListener('click', () => startSession(currentMode));
    document.getElementById('btn-go-home').addEventListener('click', () => {
      showScreen('home'); updateHome();
    });

    // Search
    document.getElementById('btn-search').addEventListener('click', showSearchOverlay);
    document.getElementById('btn-close-search').addEventListener('click', hideSearchOverlay);

    let searchDebounce;
    document.getElementById('global-search').addEventListener('input', (e) => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => doGlobalSearch(e.target.value), 200);
    });
    document.getElementById('search-input').addEventListener('input', () => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(filterBrowse, 200);
    });

    // Browse/search item clicks
    document.addEventListener('click', (e) => {
      const item = e.target.closest('.browse-item');
      if (!item) return;
      const card = allCards.find(c => c.id === item.dataset.id);
      if (card) {
        document.getElementById('browse').dataset.wasActive =
          document.getElementById('browse').classList.contains('active') ? '1' : '';
        showDetail(card);
      }
    });

    // Keyboard shortcuts for review
    document.addEventListener('keydown', (e) => {
      if (!document.getElementById('review').classList.contains('active')) return;
      const maxPhase = activeCardType === 'tru' ? 2 : 1;
      if (e.code === 'Space' && revealPhase < maxPhase) { e.preventDefault(); advanceCard(); }
      else if (revealPhase >= maxPhase) {
        if (e.key === '1') rateCard(0);
        else if (e.key === '2') rateCard(1);
        else if (e.key === '3') rateCard(2);
        else if (e.key === '4') rateCard(3);
      }
    });

    // Swipe up to reveal
    let touchStartY = 0;
    const cardEl = document.getElementById('card-container');
    cardEl.addEventListener('touchstart', (e) => {
      touchStartY = e.touches[0].clientY;
    }, { passive: true });
    cardEl.addEventListener('touchend', (e) => {
      const diff = touchStartY - e.changedTouches[0].clientY;
      const maxPhase = activeCardType === 'tru' ? 2 : 1;
      if (diff > 60 && revealPhase < maxPhase) advanceCard();
    }, { passive: true });

    // Feed infinite scroll
    document.getElementById('feed').addEventListener('scroll', function () {
      if (this.scrollTop + this.clientHeight >= this.scrollHeight - 400) {
        loadMoreFeedCards(8);
      }
    });
  }

  // --- Init ---
  async function init() {
    loadSRS();

    try {
      const resp = await fetch('data.json');
      const data = await resp.json();
      if (Array.isArray(data)) {
        allCards = data;
        truCards = [];
      } else {
        allCards = data.verseCards || [];
        truCards = data.truCards || [];
      }
    } catch (e) {
      console.error('Failed to load card data:', e);
      document.querySelector('.splash-content p').textContent = 'Failed to load data. Run build.js first.';
      document.querySelector('.loader').style.display = 'none';
      return;
    }

    bindEvents();
    updateHome();

    setTimeout(() => showScreen('home'), 800);
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  init();
})();
