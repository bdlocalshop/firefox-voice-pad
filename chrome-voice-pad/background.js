(() => {
  'use strict';

  const POPUP_PATH = 'popup/popup.html';
  const WINDOW_WIDTH = 396;
  const WINDOW_HEIGHT = 298;
  const RAISE_DELAY_MS = 60;
  const RAISE_COOLDOWN_MS = 200;

  let popupWindowId = null;
  let raiseTimer = null;
  let lastRaiseAt = 0;
  let pageInputActive = false;
  let pageInputResetTimer = null;

  function getApi() {
    if (typeof browser !== 'undefined') {
      return { api: browser, isPromiseBased: true };
    }
    if (typeof chrome !== 'undefined') {
      return { api: chrome, isPromiseBased: false };
    }
    return null;
  }

  async function getWindowSafe(ext, windowId) {
    if (ext.isPromiseBased) {
      return ext.api.windows.get(windowId);
    }
    return new Promise((resolve, reject) => {
      ext.api.windows.get(windowId, (win) => {
        if (ext.api.runtime && ext.api.runtime.lastError) {
          reject(new Error(ext.api.runtime.lastError.message));
        } else {
          resolve(win);
        }
      });
    });
  }

  async function updateWindowSafe(ext, windowId, updateInfo) {
    if (ext.isPromiseBased) {
      return ext.api.windows.update(windowId, updateInfo);
    }
    return new Promise((resolve, reject) => {
      ext.api.windows.update(windowId, updateInfo, (win) => {
        if (ext.api.runtime && ext.api.runtime.lastError) {
          reject(new Error(ext.api.runtime.lastError.message));
        } else {
          resolve(win);
        }
      });
    });
  }

  async function findExistingPopupWindow(ext) {
    const popupUrl = ext.api.runtime.getURL(POPUP_PATH);

    if (popupWindowId !== null) {
      try {
        const existing = await getWindowSafe(ext, popupWindowId);
        if (existing && typeof existing.id === 'number') {
          return existing;
        }
      } catch (_) {
        popupWindowId = null;
      }
    }

    if (ext.api.tabs && typeof ext.api.tabs.query === 'function') {
      try {
        const tabs = ext.isPromiseBased
          ? await ext.api.tabs.query({ url: popupUrl })
          : await new Promise((resolve) => {
              ext.api.tabs.query({ url: popupUrl }, (res) => resolve(res || []));
            });
        if (tabs && tabs.length > 0 && typeof tabs[0].windowId === 'number') {
          popupWindowId = tabs[0].windowId;
          return await getWindowSafe(ext, popupWindowId);
        }
      } catch (_) {
        popupWindowId = null;
      }
    }

    return null;
  }

  async function openOrFocusPopupWindow() {
    const ext = getApi();
    if (!ext || !ext.api.windows || !ext.api.runtime) {
      return;
    }

    const existing = await findExistingPopupWindow(ext);
    if (existing && typeof existing.id === 'number') {
      try {
        const updateOpts = { focused: true };
        if (existing.state === 'minimized') {
          updateOpts.state = 'normal';
        }
        await updateWindowSafe(ext, existing.id, updateOpts);
        return;
      } catch (_) {
        popupWindowId = null;
      }
    }

    const popupUrl = ext.api.runtime.getURL(POPUP_PATH);
    const createOpts = {
      url: popupUrl,
      type: 'popup',
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT
    };

    try {
      const created = ext.isPromiseBased
        ? await ext.api.windows.create(createOpts)
        : await new Promise((resolve) => {
            ext.api.windows.create(createOpts, (win) => resolve(win));
          });
      if (created && typeof created.id === 'number') {
        popupWindowId = created.id;
      }
    } catch (err) {
      console.error('Failed to open Voice Pad window:', err);
    }
  }

  function scheduleRaisePopupWindow() {
    if (raiseTimer !== null) {
      clearTimeout(raiseTimer);
    }

    raiseTimer = setTimeout(async () => {
      raiseTimer = null;
      if (pageInputActive) {
        return;
      }
      if (Date.now() - lastRaiseAt < RAISE_COOLDOWN_MS) {
        return;
      }

      const ext = getApi();
      if (!ext || !ext.api.windows) {
        return;
      }

      const existing = await findExistingPopupWindow(ext);
      if (!existing || typeof existing.id !== 'number') {
        return;
      }

      // Keep minimized or already-focused state respected.
      if (existing.state === 'minimized' || existing.focused) {
        return;
      }

      try {
        lastRaiseAt = Date.now();
        await updateWindowSafe(ext, existing.id, { focused: true });
      } catch (_) {
        // Ignore transient focus errors if window closed mid-flight.
      }
    }, RAISE_DELAY_MS);
  }

  const ext = getApi();
  if (!ext) {
    return;
  }

  if (ext.api.action && ext.api.action.onClicked) {
    ext.api.action.onClicked.addListener(() => {
      void openOrFocusPopupWindow();
    });
  }

  if (ext.api.windows && ext.api.windows.onFocusChanged) {
    const windowIdNone =
      typeof ext.api.windows.WINDOW_ID_NONE === 'number'
        ? ext.api.windows.WINDOW_ID_NONE
        : -1;

    ext.api.windows.onFocusChanged.addListener((focusedWindowId) => {
      if (focusedWindowId === windowIdNone || focusedWindowId === popupWindowId) {
        return;
      }
      if (Date.now() - lastRaiseAt < RAISE_COOLDOWN_MS) {
        return;
      }
      scheduleRaisePopupWindow();
    });
  }

  if (ext.api.tabs && ext.api.tabs.onActivated) {
    ext.api.tabs.onActivated.addListener((activeInfo) => {
      if (activeInfo && activeInfo.windowId !== popupWindowId) {
        pageInputActive = false;
        scheduleRaisePopupWindow();
      }
    });
  }

  if (ext.api.runtime && ext.api.runtime.onMessage) {
    ext.api.runtime.onMessage.addListener((message) => {
      if (!message || typeof message.type !== 'string') {
        return;
      }

      if (message.type === 'CLIP_SELECTED') {
        if (!pageInputActive) {
          scheduleRaisePopupWindow();
        }
        return;
      }

      if (message.type !== 'PAGE_INPUT_FOCUS') {
        return;
      }

      pageInputActive = Boolean(message.active);
      if (pageInputResetTimer !== null) {
        clearTimeout(pageInputResetTimer);
        pageInputResetTimer = null;
      }

      if (pageInputActive) {
        // Failsafe reset in case tab closes or navigates while an input was focused.
        pageInputResetTimer = setTimeout(() => {
          pageInputActive = false;
          pageInputResetTimer = null;
        }, 15000);
      } else {
        scheduleRaisePopupWindow();
      }
    });
  }

  if (ext.api.windows && ext.api.windows.onRemoved) {
    ext.api.windows.onRemoved.addListener((closedWindowId) => {
      if (closedWindowId === popupWindowId) {
        popupWindowId = null;
        pageInputActive = false;
      }
    });
  }
})();
