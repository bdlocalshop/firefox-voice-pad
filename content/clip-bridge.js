(() => {
  'use strict';

  if (window.__voicePadClipBridgeInstalled) {
    return;
  }
  window.__voicePadClipBridgeInstalled = true;

  const CLIP_CARD_SELECTOR = '.action-card';
  const INTERACTIVE_SELECTOR = 'button, textarea, input, select, option, a, [role="button"]';

  let activeCardEl = null;
  let activeClipMeta = null;
  let isDispatchingReplay = false;

  function getApi() {
    if (typeof browser !== 'undefined') {
      return browser;
    }
    if (typeof chrome !== 'undefined') {
      return chrome;
    }
    return null;
  }

  function extractClipMeta(card) {
    if (!card || !(card instanceof Element)) {
      return null;
    }

    const cards = Array.from(document.querySelectorAll(CLIP_CARD_SELECTOR));
    const index = cards.indexOf(card);
    const detailsEl = card.querySelector('.action-body[id]');
    const titleEl = card.querySelector('.action-title');
    const timeEl = card.querySelector('.action-time');

    return {
      detailsId: detailsEl ? detailsEl.id : null,
      title: titleEl ? titleEl.textContent.trim() : index >= 0 ? `Clip #${index + 1}` : 'Clip',
      time: timeEl ? timeEl.textContent.trim() : '',
      index
    };
  }

  function setActiveCard(card) {
    if (!card || !(card instanceof Element)) {
      return null;
    }

    activeCardEl = card;
    activeClipMeta = extractClipMeta(card);

    const api = getApi();
    if (api && api.runtime && typeof api.runtime.sendMessage === 'function') {
      try {
        const result = api.runtime.sendMessage({
          type: 'CLIP_SELECTED',
          clip: activeClipMeta
        });
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            // Popup may not be open yet; ignore.
          });
        }
      } catch (_) {
        // Ignore if runtime is unavailable.
      }
    }

    return activeClipMeta;
  }

  function resolveActiveCard() {
    if (activeCardEl && activeCardEl.isConnected) {
      return activeCardEl;
    }

    if (activeClipMeta) {
      if (activeClipMeta.detailsId) {
        const detailsEl = document.getElementById(activeClipMeta.detailsId);
        const cardById = detailsEl ? detailsEl.closest(CLIP_CARD_SELECTOR) : null;
        if (cardById) {
          activeCardEl = cardById;
          return cardById;
        }
      }

      const cards = Array.from(document.querySelectorAll(CLIP_CARD_SELECTOR));
      if (activeClipMeta.title) {
        const matched = cards.find((card) => {
          const title = card.querySelector('.action-title')?.textContent.trim() || '';
          const time = card.querySelector('.action-time')?.textContent.trim() || '';
          return title === activeClipMeta.title && time === activeClipMeta.time;
        });
        if (matched) {
          activeCardEl = matched;
          return matched;
        }
      }

      if (activeClipMeta.index >= 0 && cards[activeClipMeta.index]) {
        activeCardEl = cards[activeClipMeta.index];
        return activeCardEl;
      }
    }

    // Fallback to the page's currently selected clip card if user clicked it before bridge loaded.
    const selectedCard = document.querySelector(`${CLIP_CARD_SELECTOR}.selected`);
    if (selectedCard) {
      activeCardEl = selectedCard;
      activeClipMeta = extractClipMeta(selectedCard);
      return selectedCard;
    }

    return null;
  }

  function findSafeBodyClickTarget(card) {
    if (!card) {
      return null;
    }

    // Prefer the non-interactive header title/meta area (works whether expanded or collapsed),
    // then top row, header, or card container—never buttons, textareas, or inputs.
    const candidates = [
      card.querySelector('.action-card-meta'),
      card.querySelector('.action-title-row'),
      card.querySelector('.action-card-row-top'),
      card.querySelector('.action-card-header'),
      card
    ];

    for (const candidate of candidates) {
      if (candidate && !candidate.matches(INTERACTIVE_SELECTOR)) {
        return candidate;
      }
    }

    return card;
  }

  function triggerReplayOnActiveClip() {
    const card = resolveActiveCard();
    if (!card) {
      return {
        ok: false,
        error: 'No clip selected — click any clip on the page first.'
      };
    }

    const clickTarget = findSafeBodyClickTarget(card);
    if (!clickTarget) {
      return {
        ok: false,
        error: 'Could not find a clickable area inside the selected clip.'
      };
    }

    if (typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }

    isDispatchingReplay = true;
    try {
      clickTarget.click();
    } finally {
      isDispatchingReplay = false;
    }

    const meta = extractClipMeta(card);
    activeClipMeta = meta;
    return { ok: true, clip: meta };
  }

  // Track whichever clip card the user clicks inside on the page.
  const handlePageInteraction = (event) => {
    if (isDispatchingReplay) {
      return;
    }
    const target = event.target;
    if (!target || typeof target.closest !== 'function') {
      return;
    }
    const card = target.closest(CLIP_CARD_SELECTOR);
    if (card) {
      setActiveCard(card);
    }
  };

  document.addEventListener('pointerdown', handlePageInteraction, true);
  document.addEventListener('click', handlePageInteraction, true);

  const api = getApi();
  if (api && api.runtime && api.runtime.onMessage) {
    api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') {
        return false;
      }

      if (message.type === 'GET_ACTIVE_CLIP') {
        const card = resolveActiveCard();
        sendResponse({
          ok: Boolean(card),
          clip: card ? extractClipMeta(card) : null
        });
        return false;
      }

      if (message.type === 'REPLAY_ACTIVE_CLIP') {
        sendResponse(triggerReplayOnActiveClip());
        return false;
      }

      return false;
    });
  }
})();
