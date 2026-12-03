(() => {
  'use strict';

  const POPUP_PATH = 'popup/popup.html';
  const WINDOW_WIDTH = 396;
  const WINDOW_HEIGHT = 346;

  let popupWindowId = null;

  function getApi() {
    if (typeof browser !== 'undefined') {
      return { api: browser, isPromiseBased: true };
    }
    if (typeof chrome !== 'undefined') {
      return { api: chrome, isPromiseBased: false };
    }
    return null;
  }

  async function findExistingPopupWindow(ext) {
    const popupUrl = ext.api.runtime.getURL(POPUP_PATH);

    if (popupWindowId !== null) {
      try {
        const existing = ext.isPromiseBased
          ? await ext.api.windows.get(popupWindowId)
          : await new Promise((resolve, reject) => {
              ext.api.windows.get(popupWindowId, (win) => {
                if (ext.api.runtime.lastError) {
                  reject(ext.api.runtime.lastError);
                } else {
                  resolve(win);
                }
              });
            });
        if (existing && typeof existing.id === 'number') {
          return existing.id;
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
          return popupWindowId;
        }
      } catch (_) {
        // Ignore query error and create a new window below.
      }
    }

    return null;
  }

  async function openOrFocusPopupWindow() {
    const ext = getApi();
    if (!ext || !ext.api.windows || !ext.api.runtime) {
      return;
    }

    const existingId = await findExistingPopupWindow(ext);
    if (existingId !== null) {
      try {
        if (ext.isPromiseBased) {
          await ext.api.windows.update(existingId, { focused: true });
        } else {
          ext.api.windows.update(existingId, { focused: true });
        }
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

  const ext = getApi();
  if (!ext) {
    return;
  }

  if (ext.api.action && ext.api.action.onClicked) {
    ext.api.action.onClicked.addListener(() => {
      void openOrFocusPopupWindow();
    });
  }

  if (ext.api.windows && ext.api.windows.onRemoved) {
    ext.api.windows.onRemoved.addListener((closedWindowId) => {
      if (closedWindowId === popupWindowId) {
        popupWindowId = null;
      }
    });
  }
})();
