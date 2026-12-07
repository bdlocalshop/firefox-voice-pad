(() => {
  'use strict';

  if (window.__voicePadClipBridgeInstalled) {
    return;
  }
  window.__voicePadClipBridgeInstalled = true;

  const CLIP_CARD_SELECTOR = '.action-card';
  const CAPTION_TEXTAREA_SELECTOR =
    'textarea.action-caption-textarea, textarea.phonetic-textarea, .action-body textarea, textarea';
  const PAGE_INPUT_SELECTOR =
    'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [contenteditable="true"], .meta-caret:not(:disabled)';
  const INTERACTIVE_SELECTOR = 'button, textarea, input, select, option, a, [role="button"]';

  let activeCardEl = null;
  let activeClipMeta = null;
  let isDispatchingReplay = false;
  let lastReportedInputActive = false;

  function isEditableElementActive(target) {
    if (!target || typeof target.closest !== 'function') {
      return false;
    }
    const metaBox = target.closest('.meta-input-box');
    if (metaBox) {
      const boxInput = metaBox.querySelector('input, select');
      return Boolean(boxInput && !boxInput.disabled && !boxInput.readOnly);
    }
    const matched = target.closest(PAGE_INPUT_SELECTOR);
    if (!matched) {
      return false;
    }
    if ('disabled' in matched && matched.disabled) {
      return false;
    }
    if ('readOnly' in matched && matched.readOnly) {
      return false;
    }
    return true;
  }

  function notifyPageInputFocus(active) {
    if (lastReportedInputActive === active) {
      return;
    }
    lastReportedInputActive = active;

    const api = getApi();
    if (api && api.runtime && typeof api.runtime.sendMessage === 'function') {
      try {
        const res = api.runtime.sendMessage({ type: 'PAGE_INPUT_FOCUS', active });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch (_) {}
    }
  }

  function getApi() {
    if (typeof browser !== 'undefined') {
      return browser;
    }
    if (typeof chrome !== 'undefined') {
      return chrome;
    }
    return null;
  }

  function findCaptionTextarea(card) {
    if (!card || !(card instanceof Element)) {
      return null;
    }
    return card.querySelector(CAPTION_TEXTAREA_SELECTOR);
  }

  function readCaptionText(card) {
    const textarea = findCaptionTextarea(card);
    if (!textarea) {
      return '';
    }
    if (typeof textarea.value === 'string' && textarea.value.length > 0) {
      return textarea.value;
    }
    return textarea.getAttribute('value') || '';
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
      index,
      captionText: readCaptionText(card)
    };
  }

  function setActiveCard(card, interactionTarget = null) {
    if (!card || !(card instanceof Element)) {
      return null;
    }

    activeCardEl = card;
    activeClipMeta = extractClipMeta(card);

    const clickedActionControl = Boolean(
      interactionTarget &&
        typeof interactionTarget.closest === 'function' &&
        interactionTarget.closest('button, textarea, input, select, .action-card-actions')
    );

    const api = getApi();
    if (api && api.runtime && typeof api.runtime.sendMessage === 'function') {
      try {
        const result = api.runtime.sendMessage({
          type: 'CLIP_SELECTED',
          clip: activeClipMeta,
          clickedActionControl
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

  function submitTextToActiveClip(text) {
    const card = resolveActiveCard();
    if (!card) {
      return {
        ok: false,
        error: 'No clip selected — click any clip on the page first.'
      };
    }

    const captionTextarea = findCaptionTextarea(card);
    if (!captionTextarea) {
      return {
        ok: false,
        error: 'Could not find the caption box inside the selected clip (expand the clip if collapsed).'
      };
    }

    if (captionTextarea.disabled || captionTextarea.readOnly) {
      return {
        ok: false,
        error: 'Clip is locked — click "Cancel Confirm" on the clip first.'
      };
    }

    const nextText = typeof text === 'string' ? text : '';
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set;

    if (nativeSetter) {
      nativeSetter.call(captionTextarea, nextText);
    } else {
      captionTextarea.value = nextText;
    }

    captionTextarea.setAttribute('value', nextText);
    captionTextarea.dispatchEvent(new Event('input', { bubbles: true }));
    captionTextarea.dispatchEvent(new Event('change', { bubbles: true }));

    const meta = extractClipMeta(card);
    activeClipMeta = meta;
    return { ok: true, clip: meta };
  }

  // Track whichever clip card the user clicks inside on the page, and hold auto-raise
  // while typing into a page input/textarea or interacting with the Scene dropdown.
  const handlePageInteraction = (event) => {
    if (isDispatchingReplay) {
      return;
    }
    const target = event.target;
    if (!target || typeof target.closest !== 'function') {
      return;
    }

    if (event.type === 'pointerdown') {
      notifyPageInputFocus(isEditableElementActive(target));
    }

    const card = target.closest(CLIP_CARD_SELECTOR);
    if (card) {
      setActiveCard(card, target);
    }
  };

  document.addEventListener('pointerdown', handlePageInteraction, true);
  document.addEventListener('click', handlePageInteraction, true);

  document.addEventListener(
    'focusin',
    (event) => {
      notifyPageInputFocus(isEditableElementActive(event.target));
    },
    true
  );

  document.addEventListener(
    'focusout',
    () => {
      setTimeout(() => {
        notifyPageInputFocus(isEditableElementActive(document.activeElement));
      }, 100);
    },
    true
  );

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

      if (message.type === 'SUBMIT_TO_ACTIVE_CLIP') {
        sendResponse(submitTextToActiveClip(message.text));
        return false;
      }

      return false;
    });
  }
})();
