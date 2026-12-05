(() => {
  'use strict';

  const STORAGE_KEY = 'saved_text';
  const PREVIOUS_STORAGE_KEY = 'previous_text';
  const VOCAB_STORAGE_KEY = 'vocab_list';
  const DEFAULT_VOCAB_PATH = 'data/default-vocab.csv';
  const SAVE_DEBOUNCE_MS = 250;
  const TYPING_PAUSE_MS = 3000;
  const MAX_NORMAL_CHARS = 300;

  /**
   * Resolves the WebExtension storage.local API using Firefox's `browser` namespace
   * with a `chrome` fallback.
   */
  function getStorageArea() {
    if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
      return { area: browser.storage.local, isPromiseBased: true };
    }
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return { area: chrome.storage.local, isPromiseBased: false };
    }
    return null;
  }

  /**
   * 1. StorageManager
   * Handles async loadText() and debounced/immediate saveText(value) via browser.storage.local.
   */
  const StorageManager = {
    _debounceTimer: null,
    _pendingValue: null,

    async _readKey(key) {
      const storage = getStorageArea();
      if (!storage) {
        return undefined;
      }

      try {
        if (storage.isPromiseBased) {
          const result = await storage.area.get(key);
          return result ? result[key] : undefined;
        }

        return await new Promise((resolve) => {
          storage.area.get([key], (result) => {
            resolve(result ? result[key] : undefined);
          });
        });
      } catch (err) {
        console.error(`Failed to load "${key}" from storage:`, err);
        return undefined;
      }
    },

    async _writeKey(key, value) {
      const storage = getStorageArea();
      if (!storage) {
        return;
      }

      const payload = { [key]: value };
      try {
        if (storage.isPromiseBased) {
          await storage.area.set(payload);
        } else {
          await new Promise((resolve) => {
            storage.area.set(payload, () => resolve());
          });
        }
      } catch (err) {
        console.error(`Failed to save "${key}" to storage:`, err);
      }
    },

    async loadText() {
      const value = await this._readKey(STORAGE_KEY);
      return typeof value === 'string' ? value : '';
    },

    async loadPreviousText() {
      const value = await this._readKey(PREVIOUS_STORAGE_KEY);
      return typeof value === 'string' ? value : null;
    },

    async savePreviousTextNow(value) {
      await this._writeKey(PREVIOUS_STORAGE_KEY, typeof value === 'string' ? value : null);
    },

    saveText(value) {
      this._pendingValue = value;
      if (this._debounceTimer !== null) {
        clearTimeout(this._debounceTimer);
      }

      this._debounceTimer = setTimeout(() => {
        this._debounceTimer = null;
        const valueToPersist = this._pendingValue;
        this._pendingValue = null;
        void this._writeNow(valueToPersist);
      }, SAVE_DEBOUNCE_MS);
    },

    async saveTextNow(value) {
      if (this._debounceTimer !== null) {
        clearTimeout(this._debounceTimer);
        this._debounceTimer = null;
      }
      this._pendingValue = null;
      await this._writeNow(value);
    },

    async flush() {
      if (this._debounceTimer !== null) {
        clearTimeout(this._debounceTimer);
        this._debounceTimer = null;
      }
      if (this._pendingValue !== null) {
        const valueToPersist = this._pendingValue;
        this._pendingValue = null;
        await this._writeNow(valueToPersist);
      }
    },

    async _writeNow(value) {
      await this._writeKey(STORAGE_KEY, value);
    },

    async loadVocabRaw() {
      return this._readKey(VOCAB_STORAGE_KEY);
    },

    async saveVocabList(items) {
      await this._writeKey(VOCAB_STORAGE_KEY, items);
    }
  };

  /**
   * 2. TextEditorController
   * Manages textarea selection reading, deletion, focus/cursor restoration, and persistence.
   */
  class TextEditorController {
    constructor(textarea) {
      this.textarea = textarea;
      this.onUserChange = null;
      this._lastKnownValue = '';
      this._previousState = null;
      this._lastTypingBurstAt = 0;
    }

    initHistory(currentValue, savedPreviousValue) {
      this._lastKnownValue = typeof currentValue === 'string' ? currentValue : '';
      this._previousState = typeof savedPreviousValue === 'string' ? savedPreviousValue : null;
      this._lastTypingBurstAt = 0;
    }

    _recordPreviousState(value) {
      this._previousState = value;
      void StorageManager.savePreviousTextNow(value);
    }

    handleUserInput(inputType = '') {
      const nextValue = this.textarea.value;
      if (nextValue === this._lastKnownValue) {
        return;
      }

      const now = Date.now();
      const isContinuousTyping =
        inputType === 'insertText' ||
        inputType === 'deleteContentBackward' ||
        inputType === 'deleteContentForward';

      if (
        !isContinuousTyping ||
        now - this._lastTypingBurstAt > TYPING_PAUSE_MS ||
        this._previousState === null
      ) {
        this._recordPreviousState(this._lastKnownValue);
      }

      this._lastTypingBurstAt = isContinuousTyping ? now : 0;
      this._lastKnownValue = nextValue;
    }

    getSelectionRange() {
      const start = this.textarea.selectionStart ?? 0;
      const end = this.textarea.selectionEnd ?? 0;
      const hasSelection = start !== end;
      const selectedText = hasSelection ? this.textarea.value.slice(start, end) : '';
      return { start, end, selectedText, hasSelection };
    }

    focusAtEnd() {
      const len = this.textarea.value.length;
      this.textarea.focus();
      this.textarea.setSelectionRange(len, len);
    }

    focusPreservingSelection(start, end) {
      this.textarea.focus();
      this.textarea.setSelectionRange(start, end);
    }

    updateLengthState() {
      const isOverLimit = this.textarea.value.length > MAX_NORMAL_CHARS;
      this.textarea.classList.toggle('is-over-limit', isOverLimit);
    }

    setTextAndPersist(nextText, { focus = true, recordUndo = true } = {}) {
      const safeText = typeof nextText === 'string' ? nextText : '';
      if (recordUndo && safeText !== this._lastKnownValue) {
        this._recordPreviousState(this._lastKnownValue);
      }
      this.textarea.value = safeText;
      this._lastKnownValue = safeText;
      this._lastTypingBurstAt = 0;
      this.updateLengthState();
      if (focus) {
        this.focusAtEnd();
      }
      void StorageManager.saveTextNow(safeText);
    }

    clearAll() {
      this.setTextAndPersist('');
    }

    resetAction() {
      if (this._previousState === null || this._previousState === this.textarea.value) {
        this.focusAtEnd();
        return false;
      }

      const restoredValue = this._previousState;
      this._previousState = null;
      this._lastKnownValue = restoredValue;
      this._lastTypingBurstAt = 0;
      this.textarea.value = restoredValue;
      this.updateLengthState();
      this.focusAtEnd();
      if (typeof this.onUserChange === 'function') {
        this.onUserChange();
      }
      void StorageManager.savePreviousTextNow(null);
      void StorageManager.saveTextNow(restoredValue);
      return true;
    }

    insertDictatedText(transcript) {
      const cleanTranscript = (transcript || '').trim();
      if (!cleanTranscript) {
        return;
      }

      const { start, end } = this.getSelectionRange();
      const current = this.textarea.value;
      const before = current.slice(0, start);
      const after = current.slice(end);

      const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
      const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
      const inserted =
        (needsLeadingSpace ? ' ' : '') +
        cleanTranscript +
        (needsTrailingSpace ? ' ' : '');

      const nextValue = before + inserted + after;
      const newCursorPos = before.length + inserted.length - (needsTrailingSpace ? 1 : 0);

      if (nextValue !== current) {
        this._recordPreviousState(current);
      }

      this.textarea.value = nextValue;
      this._lastKnownValue = nextValue;
      this._lastTypingBurstAt = 0;
      this.updateLengthState();
      this.textarea.focus();
      this.textarea.setSelectionRange(newCursorPos, newCursorPos);
      if (typeof this.onUserChange === 'function') {
        this.onUserChange();
      }
      void StorageManager.saveTextNow(nextValue);
    }
  }

  /**
   * 3. SpeechReader (window.speechSynthesis)
   * Reads selected text or full textarea content in en-US and manages .is-reading state.
   */
  class SpeechReader {
    constructor(editor, readButton) {
      this.editor = editor;
      this.readButton = readButton;
      this.activeUtterance = null;
    }

    _setReadingState(isReading) {
      this.readButton.classList.toggle('is-reading', isReading);
      this.readButton.setAttribute('aria-pressed', String(isReading));
    }

    _pickEnglishVoice() {
      if (!('speechSynthesis' in window)) {
        return null;
      }
      const voices = window.speechSynthesis.getVoices();
      if (!voices || voices.length === 0) {
        return null;
      }
      return (
        voices.find((v) => v.lang && v.lang.toLowerCase() === 'en-us') ||
        voices.find((v) => v.lang && v.lang.toLowerCase() === 'en-gb') ||
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('en')) ||
        null
      );
    }

    stop() {
      this.activeUtterance = null;
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      this._setReadingState(false);
    }

    toggleOrRead() {
      const { start, end, selectedText, hasSelection } = this.editor.getSelectionRange();
      const textToRead = hasSelection ? selectedText : this.editor.textarea.value;

      // Cancel any currently ongoing speech before starting or when nothing to read.
      this.stop();

      if (!textToRead.trim() || !('speechSynthesis' in window)) {
        this.editor.focusPreservingSelection(start, end);
        return;
      }

      const utterance = new SpeechSynthesisUtterance(textToRead);
      utterance.lang = 'en-US';

      const voice = this._pickEnglishVoice();
      if (voice) {
        utterance.voice = voice;
      }

      this.activeUtterance = utterance;
      this._setReadingState(true);

      const finishIfCurrent = () => {
        if (this.activeUtterance === utterance) {
          this.activeUtterance = null;
          this._setReadingState(false);
        }
      };

      utterance.onend = finishIfCurrent;
      utterance.onerror = finishIfCurrent;

      window.speechSynthesis.speak(utterance);
      this.editor.focusPreservingSelection(start, end);
    }
  }

  /**
   * Resolves extension runtime URL and tab opening across browser.* / chrome.* APIs.
   */
  function getExtensionApi() {
    if (typeof browser !== 'undefined') {
      return { api: browser, isPromiseBased: true };
    }
    if (typeof chrome !== 'undefined') {
      return { api: chrome, isPromiseBased: false };
    }
    return null;
  }

  function openPermissionPage() {
    const ext = getExtensionApi();
    if (!ext || !ext.api.runtime || typeof ext.api.runtime.getURL !== 'function') {
      return;
    }

    const url = ext.api.runtime.getURL('permission/permission.html');
    if (ext.api.tabs && typeof ext.api.tabs.create === 'function') {
      if (ext.isPromiseBased) {
        void ext.api.tabs.create({ url }).catch((err) => {
          console.error('Failed to open permission tab:', err);
        });
      } else {
        ext.api.tabs.create({ url });
      }
      return;
    }

    window.open(url, '_blank', 'noopener');
  }

  /**
   * 4. SpeechDictation (SpeechRecognition)
   * Manages Write toggle, global click-outside auto-off, cursor-aware final transcript
   * insertion, and Firefox microphone permission redirect on not-allowed errors.
   */
  class SpeechDictation {
    constructor(editor, writeButton, speechReader, statusHintEl) {
      this.editor = editor;
      this.writeButton = writeButton;
      this.speechReader = speechReader;
      this.statusHintEl = statusHintEl;
      this.isWriting = false;
      this.recognition = null;
      this._stoppingRecognition = null;
      this._discardTrailingOnStop = false;
      this._hadFatalError = false;
      this._finalizedIndices = new Set();
      this._sessionAudioStarted = false;
      this._consecutiveEmptyEnds = 0;
      this._audioWatchdogTimer = null;
      this._resolvedLang = 'en-US';
      this._cachedAvailability = null;

      this._handleGlobalPointer = this._handleGlobalPointer.bind(this);
      void this.checkAvailability();
    }

    _clearAudioWatchdog() {
      if (this._audioWatchdogTimer !== null) {
        clearTimeout(this._audioWatchdogTimer);
        this._audioWatchdogTimer = null;
      }
    }

    _setStatusHint(message, isWarning = false) {
      if (!this.statusHintEl) {
        return;
      }
      this.statusHintEl.textContent = message;
      this.statusHintEl.title = message;
      this.statusHintEl.classList.toggle('is-warning', Boolean(message && isWarning));
    }

    async checkAvailability() {
      const SpeechRecognitionCtor = this._getRecognitionConstructor();
      if (!SpeechRecognitionCtor) {
        this._setStatusHint(
          'SpeechRecognition disabled — enable media.webspeech.recognition.* in about:config',
          false
        );
        return false;
      }

      if (typeof SpeechRecognitionCtor.available === 'function') {
        try {
          let availability = await SpeechRecognitionCtor.available({
            langs: ['en-US'],
            processLocally: true
          });
          let lang = 'en-US';

          if (availability === 'unavailable') {
            const fallback = await SpeechRecognitionCtor.available({
              langs: ['en'],
              processLocally: true
            });
            if (fallback !== 'unavailable') {
              availability = fallback;
              lang = 'en';
            }
          }

          this._cachedAvailability = availability;
          this._resolvedLang = lang;

          if (!this.isWriting) {
            if (availability === 'available') {
              if (this.statusHintEl && this.statusHintEl.classList.contains('is-warning')) {
                this._setStatusHint('', false);
              }
            } else if (availability === 'downloadable' || availability === 'downloading') {
              this._setStatusHint('Click Write to download en-US speech model.', false);
            } else if (availability === 'unavailable') {
              this._setStatusHint(
                'Speech recognition unavailable — check Firefox Settings → AI Controls.',
                true
              );
            }
          }
        } catch (err) {
          console.warn('Pre-check SpeechRecognition.available failed:', err);
        }
      }

      return true;
    }

    _getRecognitionConstructor() {
      return window.SpeechRecognition || window.webkitSpeechRecognition || null;
    }

    _setWritingState(active) {
      this.isWriting = active;
      this.writeButton.classList.toggle('is-writing', active);
      this.writeButton.setAttribute('aria-pressed', String(active));
    }

    _handleGlobalPointer(event) {
      if (!this.isWriting) {
        return;
      }

      // Ignore mouseup-derived click after drag-selecting text inside the textarea;
      // pointerdown already handles all pointer clicks, while detail === 0 handles keyboard clicks.
      if (event.type === 'click' && event.detail !== 0) {
        return;
      }

      const target = event.target;
      let discardTrailing = false;
      if (target && typeof target.closest === 'function') {
        if (target.closest('#main-textarea') || target.closest('#btn-write')) {
          return;
        }
        discardTrailing = Boolean(target.closest('#btn-reset'));
      }

      this.stop({ discardTrailing });
    }

    attachGlobalAutoOffListeners() {
      document.addEventListener('pointerdown', this._handleGlobalPointer, true);
      document.addEventListener('click', this._handleGlobalPointer, true);
    }

    start() {
      if (this.isWriting) {
        return;
      }

      const SpeechRecognitionCtor = this._getRecognitionConstructor();
      if (!SpeechRecognitionCtor) {
        console.warn('Web Speech API SpeechRecognition is unavailable in this browser.');
        this._setStatusHint(
          'Enable media.webspeech.recognition.enable & force_enable in about:config',
          true
        );
        return;
      }

      if (this._cachedAvailability === 'unavailable') {
        this._setStatusHint(
          'Speech unavailable — enable Speech recognition in Firefox Settings → AI Controls (opening setup).',
          true
        );
        openPermissionPage();
        return;
      }

      if (
        this._cachedAvailability === 'downloadable' ||
        this._cachedAvailability === 'downloading'
      ) {
        this._setStatusHint('Speech model needs download — opening setup tab...', true);
        openPermissionPage();
        return;
      }

      // Prevent TTS playback from feeding back into the microphone.
      if (this.speechReader) {
        this.speechReader.stop();
      }

      const { start, end } = this.editor.getSelectionRange();
      this._hadFatalError = false;
      this._consecutiveEmptyEnds = 0;
      this._discardTrailingOnStop = false;
      this._setWritingState(true);
      this._setStatusHint('Starting microphone...', false);
      this.editor.focusPreservingSelection(start, end);

      // Start synchronously inside the click gesture so Firefox preserves user activation.
      this._startRecognitionSession(SpeechRecognitionCtor, this._resolvedLang);
    }

    _startRecognitionSession(SpeechRecognitionCtor, lang = 'en-US') {
      if (!this.isWriting) {
        return;
      }

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;
      if ('processLocally' in recognition) {
        recognition.processLocally = true;
      }

      this._finalizedIndices = new Set();
      this._sessionAudioStarted = false;
      this.recognition = recognition;

      recognition.onstart = () => {
        console.debug('[VoicePad] SpeechRecognition onstart', { lang });
      };

      recognition.onaudiostart = () => {
        console.debug('[VoicePad] SpeechRecognition onaudiostart');
        if (this.recognition !== recognition || !this.isWriting) {
          return;
        }
        this._sessionAudioStarted = true;
        this._consecutiveEmptyEnds = 0;
        this._setStatusHint(`Listening (${lang})...`, false);

        this._clearAudioWatchdog();
        this._audioWatchdogTimer = setTimeout(() => {
          if (this.recognition === recognition && this.isWriting) {
            this._setStatusHint(
              `Listening (${lang}) — no audio input yet; check mic volume/mute.`,
              false
            );
          }
        }, 10000);
      };

      recognition.onsoundstart = () => {
        console.debug('[VoicePad] SpeechRecognition onsoundstart');
        if (this.recognition !== recognition || !this.isWriting) {
          return;
        }
        this._clearAudioWatchdog();
        this._setStatusHint('Sound detected...', false);
        this._audioWatchdogTimer = setTimeout(() => {
          if (this.recognition === recognition && this.isWriting) {
            this._setStatusHint(
              'Sound detected — speak clearly and pause briefly to insert text.',
              false
            );
          }
        }, 10000);
      };

      recognition.onspeechstart = () => {
        console.debug('[VoicePad] SpeechRecognition onspeechstart');
        if (this.recognition !== recognition || !this.isWriting) {
          return;
        }
        this._clearAudioWatchdog();
        this._setStatusHint('Hearing speech...', false);
      };

      recognition.onspeechend = () => {
        console.debug('[VoicePad] SpeechRecognition onspeechend');
        if (this.recognition !== recognition || !this.isWriting) {
          return;
        }
        this._setStatusHint('Processing speech...', false);
      };

      recognition.onsoundend = () => {
        console.debug('[VoicePad] SpeechRecognition onsoundend');
      };

      recognition.onaudioend = () => {
        console.debug('[VoicePad] SpeechRecognition onaudioend');
      };

      recognition.onnomatch = () => {
        console.debug('[VoicePad] SpeechRecognition onnomatch');
        if (this.recognition !== recognition || !this.isWriting) {
          return;
        }
        this._setStatusHint('Could not recognize phrase — try speaking clearly.', false);
      };

      recognition.onresult = (event) => {
        console.debug('[VoicePad] SpeechRecognition onresult', {
          resultIndex: event.resultIndex,
          length: event.results ? event.results.length : 0
        });
        const isCurrentActive = this.isWriting && this.recognition === recognition;
        const isAllowedTrailing =
          !this._discardTrailingOnStop && this._stoppingRecognition === recognition;

        if (!isCurrentActive && !isAllowedTrailing) {
          return;
        }

        if (isCurrentActive) {
          this._clearAudioWatchdog();
        }

        let finalTranscript = '';
        let interimTranscript = '';
        const startIndex = Number.isInteger(event.resultIndex) ? event.resultIndex : 0;

        for (let i = startIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (!result || !result[0]) {
            continue;
          }

          const transcriptPart = result[0].transcript ? result[0].transcript.trim() : '';
          if (!transcriptPart) {
            continue;
          }

          if (result.isFinal) {
            if (!this._finalizedIndices.has(i)) {
              this._finalizedIndices.add(i);
              finalTranscript += (finalTranscript ? ' ' : '') + transcriptPart;
            }
          } else {
            interimTranscript += (interimTranscript ? ' ' : '') + transcriptPart;
          }
        }

        if (finalTranscript) {
          this.editor.insertDictatedText(finalTranscript);
          if (isCurrentActive) {
            this._setStatusHint('Listening (en-US)...', false);
          }
        } else if (interimTranscript && isCurrentActive) {
          this._setStatusHint(`Hearing: "${interimTranscript}"`, false);
        }
      };

      recognition.onerror = (event) => {
        console.debug('[VoicePad] SpeechRecognition onerror', event && event.error);
        if (this.recognition !== recognition) {
          return;
        }

        const errorCode = event && event.error ? event.error : 'unknown';

        if (errorCode === 'not-allowed' || errorCode === 'service-not-allowed') {
          this._hadFatalError = true;
          this.stop({ preserveHint: true, discardTrailing: true });
          this._setStatusHint('Mic permission needed — grant access in the opened tab.', true);
          openPermissionPage();
          return;
        }

        if (errorCode === 'language-not-supported') {
          this._hadFatalError = true;
          this.stop({ preserveHint: true, discardTrailing: true });
          this._setStatusHint('en-US speech model not ready — opening setup tab.', true);
          openPermissionPage();
          return;
        }

        if (errorCode === 'audio-capture') {
          this._hadFatalError = true;
          this.stop({ preserveHint: true, discardTrailing: true });
          this._setStatusHint('No working microphone found or mic is blocked.', true);
          return;
        }

        if (errorCode === 'network') {
          this._hadFatalError = true;
          this.stop({ preserveHint: true, discardTrailing: true });
          this._setStatusHint(
            'Speech service network error (Firefox <160 lacks cloud server; use Firefox 160+).',
            true
          );
          return;
        }

        if (errorCode === 'no-speech') {
          this._setStatusHint('No speech detected — speak into your microphone.', false);
          return;
        }

        if (errorCode === 'aborted') {
          this._hadFatalError = true;
          return;
        }

        this._hadFatalError = true;
        this.stop({ preserveHint: true, discardTrailing: true });
        this._setStatusHint(`Speech recognition error: ${errorCode}`, true);
        console.error('Speech recognition error:', errorCode);
      };

      recognition.onend = () => {
        console.debug('[VoicePad] SpeechRecognition onend');
        if (this._stoppingRecognition === recognition) {
          this._stoppingRecognition = null;
          return;
        }

        if (this.recognition !== recognition) {
          return;
        }
        this.recognition = null;

        if (!this._sessionAudioStarted) {
          this._consecutiveEmptyEnds += 1;
          if (this._consecutiveEmptyEnds >= 3) {
            this._hadFatalError = true;
            this.stop({ preserveHint: true, discardTrailing: true });
            this._setStatusHint(
              'Speech engine did not start — check mic permission & Firefox AI Controls.',
              true
            );
            return;
          }
        }

        // Keep continuous dictation active if the engine ended on silence while Write is still ON.
        if (this.isWriting && !this._hadFatalError) {
          setTimeout(() => {
            if (this.isWriting && !this._hadFatalError && !this.recognition) {
              this._startRecognitionSession(SpeechRecognitionCtor, lang);
            }
          }, 50);
        } else if (this.isWriting) {
          this.stop();
        }
      };

      try {
        recognition.start();
      } catch (err) {
        console.error('Failed to start SpeechRecognition:', err);
        this._hadFatalError = true;
        this.stop({ preserveHint: true, discardTrailing: true });
        this._setStatusHint(`Failed to start dictation: ${err.message || err.name}`, true);
      }
    }

    stop(options = {}) {
      const { preserveHint = false, discardTrailing = false } = options;
      this._clearAudioWatchdog();
      const activeRecognition = this.recognition;
      this.recognition = null;
      this._discardTrailingOnStop = discardTrailing;
      if (activeRecognition) {
        this._stoppingRecognition = activeRecognition;
      }
      this._setWritingState(false);

      if (!preserveHint) {
        this._setStatusHint('', false);
      }

      if (activeRecognition) {
        try {
          activeRecognition.stop();
        } catch (_) {
          if (this._stoppingRecognition === activeRecognition) {
            this._stoppingRecognition = null;
          }
        }
      }
    }

    toggle() {
      if (this.isWriting) {
        this.stop();
      } else {
        this.start();
      }
    }
  }

  const TARGET_URL_PATTERN = 'http://120.79.192.226/*';

  function formatClipLabel(clip) {
    if (!clip || !clip.title) {
      return 'selected clip';
    }
    return clip.time ? `${clip.title} (${clip.time})` : clip.title;
  }

  async function findTargetClipTab() {
    const ext = getExtensionApi();
    if (!ext || !ext.api.tabs || typeof ext.api.tabs.query !== 'function') {
      return null;
    }

    const queryTabs = async (queryInfo) => {
      if (ext.isPromiseBased) {
        return ext.api.tabs.query(queryInfo);
      }
      return new Promise((resolve) => {
        ext.api.tabs.query(queryInfo, (tabs) => resolve(tabs || []));
      });
    };

    const tabs = await queryTabs({ url: TARGET_URL_PATTERN });
    if (!tabs || tabs.length === 0) {
      return null;
    }

    return tabs.find((tab) => tab.active) || tabs[0];
  }

  async function sendMessageToTab(tabId, payload) {
    const ext = getExtensionApi();
    if (!ext || !ext.api.tabs || typeof ext.api.tabs.sendMessage !== 'function') {
      throw new Error('Tabs API unavailable.');
    }

    if (ext.isPromiseBased) {
      return ext.api.tabs.sendMessage(tabId, payload);
    }

    return new Promise((resolve, reject) => {
      ext.api.tabs.sendMessage(tabId, payload, (response) => {
        if (ext.api.runtime && ext.api.runtime.lastError) {
          reject(new Error(ext.api.runtime.lastError.message));
        } else {
          resolve(response);
        }
      });
    });
  }

  async function ensureClipBridgeInjected(tabId) {
    const ext = getExtensionApi();
    if (!ext || !ext.api.scripting || typeof ext.api.scripting.executeScript !== 'function') {
      return false;
    }

    const target = { tabId };
    const files = ['content/clip-bridge.js'];
    if (ext.isPromiseBased) {
      await ext.api.scripting.executeScript({ target, files });
    } else {
      await new Promise((resolve, reject) => {
        ext.api.scripting.executeScript({ target, files }, () => {
          if (ext.api.runtime && ext.api.runtime.lastError) {
            reject(new Error(ext.api.runtime.lastError.message));
          } else {
            resolve();
          }
        });
      });
    }
    return true;
  }

  /**
   * 5. ClipBridgeController
   * Coordinates active clip tracking and the "replay" button against http://120.79.192.226/*.
   */
  class ClipBridgeController {
    constructor(replayButton, submitButton, editor, statusHintEl, dictation) {
      this.replayButton = replayButton;
      this.submitButton = submitButton;
      this.editor = editor;
      this.statusHintEl = statusHintEl;
      this.dictation = dictation;
      this.activeClip = null;
      this._lastLoadedClipKey = null;
      this._hasUnsavedLocalEdits = false;
      this._hintTimer = null;
    }

    markLocalEdit() {
      this._hasUnsavedLocalEdits = true;
    }

    _getClipKey(clip) {
      if (!clip) {
        return null;
      }
      if (clip.detailsId) {
        return clip.detailsId;
      }
      return `${clip.title || ''}|${clip.time || ''}|${clip.index ?? ''}`;
    }

    _showTransientHint(message, isWarning = false) {
      if (!this.statusHintEl || (this.dictation && this.dictation.isWriting)) {
        return;
      }

      if (this._hintTimer !== null) {
        clearTimeout(this._hintTimer);
        this._hintTimer = null;
      }

      this.statusHintEl.textContent = message;
      this.statusHintEl.title = message;
      this.statusHintEl.classList.toggle('is-warning', isWarning);

      this._hintTimer = setTimeout(() => {
        this._hintTimer = null;
        if (!this.dictation || !this.dictation.isWriting) {
          this.statusHintEl.textContent = '';
          this.statusHintEl.title = '';
          this.statusHintEl.classList.remove('is-warning');
        }
      }, 2400);
    }

    setActiveClip(clip) {
      this.activeClip = clip || null;
      const label = formatClipLabel(clip);
      if (clip && clip.title) {
        const titleLabel = clip.time ? `${clip.title} ${clip.time}` : clip.title;
        document.title = `${titleLabel} - Firefox Voice Pad`;
      } else {
        document.title = 'Firefox Voice Pad';
      }
      if (this.replayButton) {
        this.replayButton.title = clip ? `Replay ${label}` : 'Replay selected clip';
      }
      if (this.submitButton) {
        this.submitButton.title = clip
          ? `Submit text to ${label}`
          : 'Submit text to selected clip';
      }
    }

    _loadClipCaptionIntoEditor(clip, { showHint = true } = {}) {
      if (!clip) {
        return;
      }
      const nextText = typeof clip.captionText === 'string' ? clip.captionText : '';
      this.editor.setTextAndPersist(nextText, { focus: false });
      this._lastLoadedClipKey = this._getClipKey(clip);
      this._hasUnsavedLocalEdits = false;
      if (showHint) {
        this._showTransientHint(`Loaded ${formatClipLabel(clip)}`, false);
      }
    }

    async _sendActionToClipTab(payload, { allowPermissionPrompt = false } = {}) {
      const tab = await findTargetClipTab();
      if (!tab) {
        this._showTransientHint('Open http://120.79.192.226/ in the browser first.', true);
        return null;
      }

      try {
        return await sendMessageToTab(tab.id, payload);
      } catch (_) {
        let injected = false;
        try {
          injected = await ensureClipBridgeInjected(tab.id);
        } catch (_) {
          if (allowPermissionPrompt) {
            const ext = getExtensionApi();
            if (ext && ext.api.permissions && typeof ext.api.permissions.request === 'function') {
              const granted = ext.isPromiseBased
                ? await ext.api.permissions.request({ origins: [TARGET_URL_PATTERN] })
                : await new Promise((resolve) =>
                    ext.api.permissions.request({ origins: [TARGET_URL_PATTERN] }, resolve)
                  );
              if (granted) {
                injected = await ensureClipBridgeInjected(tab.id);
              }
            }
          }
        }

        if (!injected) {
          throw new Error('Could not connect to the labeling page.');
        }

        return sendMessageToTab(tab.id, payload);
      }
    }

    async syncActiveClip() {
      try {
        const tab = await findTargetClipTab();
        if (!tab) {
          return;
        }
        let response = null;
        try {
          response = await sendMessageToTab(tab.id, { type: 'GET_ACTIVE_CLIP' });
        } catch (_) {
          if (await ensureClipBridgeInjected(tab.id)) {
            response = await sendMessageToTab(tab.id, { type: 'GET_ACTIVE_CLIP' });
          }
        }
        if (response && response.ok && response.clip) {
          this.setActiveClip(response.clip);
          if (
            this._lastLoadedClipKey === null &&
            this.editor.textarea.value.length === 0 &&
            response.clip.captionText
          ) {
            this._loadClipCaptionIntoEditor(response.clip, { showHint: false });
          }
        }
      } catch (_) {
        // Ignore if page is not ready or permission not yet granted.
      }
    }

    async replayActiveClip() {
      try {
        const response = await this._sendActionToClipTab(
          { type: 'REPLAY_ACTIVE_CLIP' },
          { allowPermissionPrompt: true }
        );
        if (!response) {
          return;
        }

        if (response.ok) {
          this.setActiveClip(response.clip);
          this._showTransientHint(`Replayed ${formatClipLabel(response.clip)}`, false);
        } else {
          this._showTransientHint(
            response.error || 'Click a clip on the page first.',
            true
          );
        }
      } catch (err) {
        console.error('Replay click failed:', err);
        this._showTransientHint(
          'Allow site access for 120.79.192.226 or refresh the page.',
          true
        );
      }
    }

    async submitToActiveClip() {
      const textToSubmit = this.editor.textarea.value;
      if (textToSubmit.length === 0) {
        this._showTransientHint('Textarea is empty — nothing to submit.', true);
        return;
      }

      try {
        const response = await this._sendActionToClipTab(
          { type: 'SUBMIT_TO_ACTIVE_CLIP', text: textToSubmit },
          { allowPermissionPrompt: true }
        );
        if (!response) {
          return;
        }

        if (response.ok) {
          this.editor.clearAll();
          this._hasUnsavedLocalEdits = false;
          this.setActiveClip(response.clip);
          this._showTransientHint(`Submitted to ${formatClipLabel(response.clip)}`, false);
        } else {
          this._showTransientHint(
            response.error || 'Click a clip on the page first.',
            true
          );
        }
      } catch (err) {
        console.error('Submit to clip failed:', err);
        this._showTransientHint(
          'Allow site access for 120.79.192.226 or refresh the page.',
          true
        );
      }
    }

    listenForSelectionUpdates() {
      const ext = getExtensionApi();
      if (!ext || !ext.api.runtime || !ext.api.runtime.onMessage) {
        return;
      }

      ext.api.runtime.onMessage.addListener((message) => {
        if (!message || message.type !== 'CLIP_SELECTED' || !message.clip) {
          return;
        }

        this.setActiveClip(message.clip);
        const nextKey = this._getClipKey(message.clip);
        const isSameClip = nextKey === this._lastLoadedClipKey;
        const editorIsEmpty = this.editor.textarea.value.length === 0;

        if (!isSameClip) {
          this._loadClipCaptionIntoEditor(message.clip, { showHint: true });
        } else if (!message.clickedActionControl && (!this._hasUnsavedLocalEdits || editorIsEmpty)) {
          this._loadClipCaptionIntoEditor(message.clip, { showHint: false });
        }
      });
    }
  }

  /**
   * Parses a 3-column CSV (word1, word2, bangla) supporting BOM and quoted fields.
   */
  function parseCsvRow(line) {
    const fields = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        fields.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    fields.push(current.trim());
    return fields;
  }

  function parseVocabCsv(csvText) {
    const cleanText = (csvText || '').replace(/^\uFEFF/, '');
    const lines = cleanText.split(/\r?\n/);
    const entries = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        continue;
      }

      const cols = parseCsvRow(line);
      const word1 = (cols[0] || '').trim();
      const word2 = (cols[1] || '').trim();
      const bangla = cols.length > 2 ? cols.slice(2).join(', ').trim() : '';

      if (!word1 && !word2) {
        continue;
      }

      entries.push({ word1, word2, bangla });
    }

    return entries;
  }

  /**
   * 6. VocabManager
   * Manages saved CSV word list persistence, search dropdown, cursor-aware insertion,
   * and Settings modal CSV upload / remove-all actions.
   */
  class VocabManager {
    constructor(editor, elements) {
      this.editor = editor;
      this.el = elements;
      this.items = [];
    }

    async init() {
      const stored = await StorageManager.loadVocabRaw();
      if (Array.isArray(stored)) {
        this.items = stored;
      } else {
        this.items = await this._loadBundledDefaultList();
        await StorageManager.saveVocabList(this.items);
      }

      this._updateCountLabel();
      this._bindEvents();
    }

    async _loadBundledDefaultList() {
      const ext = getExtensionApi();
      if (!ext || !ext.api.runtime || typeof ext.api.runtime.getURL !== 'function') {
        return [];
      }

      try {
        const res = await fetch(ext.api.runtime.getURL(DEFAULT_VOCAB_PATH));
        if (!res.ok) {
          return [];
        }
        const text = await res.text();
        return parseVocabCsv(text);
      } catch (err) {
        console.warn('Could not load default vocab CSV:', err);
        return [];
      }
    }

    _updateCountLabel() {
      if (this.el.countLabel) {
        this.el.countLabel.textContent = String(this.items.length);
      }
    }

    _setSettingsStatus(message, stateClass = '') {
      if (!this.el.settingsStatusEl) {
        return;
      }
      this.el.settingsStatusEl.textContent = message;
      this.el.settingsStatusEl.className = stateClass
        ? `settings-status ${stateClass}`
        : 'settings-status';
    }

    _closeDropdown() {
      this.el.dropdownEl.hidden = true;
      this.el.dropdownEl.textContent = '';
      this.el.searchInput.setAttribute('aria-expanded', 'false');
    }

    _searchMatches(rawQuery) {
      const q = rawQuery.trim().toLowerCase();
      if (!q) {
        return [];
      }

      const prefixMatches = [];
      const substringMatches = [];

      for (const item of this.items) {
        const w1 = (item.word1 || '').toLowerCase();
        const w2 = (item.word2 || '').toLowerCase();
        const bn = (item.bangla || '').toLowerCase();

        if (w1.startsWith(q) || w2.startsWith(q) || bn.startsWith(q)) {
          prefixMatches.push(item);
        } else if (w1.includes(q) || w2.includes(q) || bn.includes(q)) {
          substringMatches.push(item);
        }
      }

      return prefixMatches.concat(substringMatches).slice(0, 40);
    }

    _renderDropdown() {
      const query = this.el.searchInput.value;
      if (!query.trim()) {
        this._closeDropdown();
        return;
      }

      const matches = this._searchMatches(query);
      this.el.dropdownEl.textContent = '';

      if (matches.length === 0) {
        const emptyEl = document.createElement('div');
        emptyEl.className = 'vocab-empty';
        emptyEl.textContent =
          this.items.length === 0
            ? 'No saved words. Upload a CSV in Settings.'
            : 'No matching words found.';
        this.el.dropdownEl.appendChild(emptyEl);
      } else {
        for (const item of matches) {
          const row = document.createElement('div');
          row.className = 'vocab-row';
          row.setAttribute('role', 'option');

          if (item.word1) {
            const btn1 = document.createElement('button');
            btn1.type = 'button';
            btn1.className = 'vocab-word-btn';
            btn1.textContent = item.word1;
            btn1.title = `Insert "${item.word1}"`;
            btn1.addEventListener('click', () => this._insertWord(item.word1));
            row.appendChild(btn1);
          }

          if (item.word2) {
            const btn2 = document.createElement('button');
            btn2.type = 'button';
            btn2.className = 'vocab-word-btn';
            btn2.textContent = item.word2;
            btn2.title = `Insert "${item.word2}"`;
            btn2.addEventListener('click', () => this._insertWord(item.word2));
            row.appendChild(btn2);
          }

          const banglaEl = document.createElement('span');
          banglaEl.className = 'vocab-bangla';
          banglaEl.textContent = item.bangla || '';
          banglaEl.title = item.bangla || '';
          row.appendChild(banglaEl);

          this.el.dropdownEl.appendChild(row);
        }
      }

      this.el.dropdownEl.hidden = false;
      this.el.searchInput.setAttribute('aria-expanded', 'true');
    }

    _insertWord(word) {
      this.editor.insertDictatedText(word);
      this.el.searchInput.value = '';
      this._closeDropdown();
    }

    openSettings() {
      this._closeDropdown();
      this._updateCountLabel();
      this._setSettingsStatus('', '');
      this.el.settingsModal.hidden = false;
    }

    closeSettings() {
      this.el.settingsModal.hidden = true;
    }

    async _handleFileUpload(file) {
      if (!file) {
        return;
      }

      try {
        const text = await file.text();
        const parsed = parseVocabCsv(text);
        if (parsed.length === 0) {
          this._setSettingsStatus('No valid 3-column rows found in CSV file.', 'is-error');
          return;
        }

        const existingKeys = new Set(
          this.items.map((item) => `${item.word1}\u0000${item.word2}\u0000${item.bangla}`)
        );

        let addedCount = 0;
        const merged = this.items.slice();
        for (const entry of parsed) {
          const key = `${entry.word1}\u0000${entry.word2}\u0000${entry.bangla}`;
          if (!existingKeys.has(key)) {
            existingKeys.add(key);
            merged.push(entry);
            addedCount += 1;
          }
        }

        this.items = merged;
        await StorageManager.saveVocabList(this.items);
        this._updateCountLabel();
        this._setSettingsStatus(
          `Added ${addedCount} new items from "${file.name}" (${this.items.length} total saved).`,
          'is-success'
        );
      } catch (err) {
        console.error('Failed to import CSV file:', err);
        this._setSettingsStatus('Could not read the selected CSV file.', 'is-error');
      } finally {
        this.el.fileInput.value = '';
      }
    }

    async _clearAllAndPromptNew() {
      this.items = [];
      await StorageManager.saveVocabList([]);
      this._updateCountLabel();
      this._closeDropdown();
      this._setSettingsStatus('All items removed. Select a CSV file to upload a new list.', '');
      this.el.fileInput.click();
    }

    _bindEvents() {
      this.el.searchInput.addEventListener('input', () => {
        this._renderDropdown();
      });

      this.el.searchInput.addEventListener('focus', () => {
        if (this.el.searchInput.value.trim()) {
          this._renderDropdown();
        }
      });

      this.el.searchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          this._closeDropdown();
          this.el.searchInput.blur();
        }
      });

      document.addEventListener('pointerdown', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) {
          return;
        }
        if (!target.closest('#vocab-search-wrap')) {
          this._closeDropdown();
        }
      });

      this.el.settingsBtn.addEventListener('click', () => {
        this.openSettings();
      });

      this.el.closeSettingsBtn.addEventListener('click', () => {
        this.closeSettings();
      });

      this.el.settingsModal.addEventListener('click', (event) => {
        if (event.target === this.el.settingsModal) {
          this.closeSettings();
        }
      });

      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !this.el.settingsModal.hidden) {
          this.closeSettings();
        }
      });

      this.el.uploadBtn.addEventListener('click', () => {
        this.el.fileInput.click();
      });

      this.el.fileInput.addEventListener('change', () => {
        const file = this.el.fileInput.files && this.el.fileInput.files[0];
        void this._handleFileUpload(file);
      });

      this.el.clearBtn.addEventListener('click', () => {
        void this._clearAllAndPromptNew();
      });
    }
  }

  /**
   * Bootstrap popup DOM wiring.
   */
  document.addEventListener('DOMContentLoaded', async () => {
    const textarea = document.getElementById('main-textarea');
    const btnPlay = document.getElementById('btn-play');
    const btnSubmit = document.getElementById('btn-submit');
    const btnSettings = document.getElementById('btn-settings');
    const btnReset = document.getElementById('btn-reset');
    const btnRead = document.getElementById('btn-read');
    const btnWrite = document.getElementById('btn-write');
    const btnClose = document.getElementById('btn-close');
    const statusHintEl = document.getElementById('status-hint');

    const searchInput = document.getElementById('vocab-search-input');
    const dropdownEl = document.getElementById('vocab-dropdown');
    const settingsModal = document.getElementById('settings-modal');
    const closeSettingsBtn = document.getElementById('btn-close-settings');
    const countLabel = document.getElementById('vocab-count-label');
    const fileInput = document.getElementById('vocab-file-input');
    const uploadBtn = document.getElementById('btn-upload-csv');
    const clearBtn = document.getElementById('btn-clear-vocab');
    const settingsStatusEl = document.getElementById('settings-status');

    if (
      !textarea ||
      !btnPlay ||
      !btnSubmit ||
      !btnSettings ||
      !btnReset ||
      !btnRead ||
      !btnWrite ||
      !btnClose
    ) {
      return;
    }

    const editor = new TextEditorController(textarea);
    const reader = new SpeechReader(editor, btnRead);
    const dictation = new SpeechDictation(editor, btnWrite, reader, statusHintEl);
    const clipBridge = new ClipBridgeController(btnPlay, btnSubmit, editor, statusHintEl, dictation);
    editor.onUserChange = () => clipBridge.markLocalEdit();
    const vocabManager = new VocabManager(editor, {
      searchInput,
      dropdownEl,
      settingsBtn: btnSettings,
      settingsModal,
      closeSettingsBtn,
      countLabel,
      fileInput,
      uploadBtn,
      clearBtn,
      settingsStatusEl
    });

    dictation.attachGlobalAutoOffListeners();
    clipBridge.listenForSelectionUpdates();
    void clipBridge.syncActiveClip();
    void vocabManager.init();

    let userEditedBeforeLoad = false;
    const markEdited = () => {
      userEditedBeforeLoad = true;
    };
    textarea.addEventListener('input', markEdited, { once: true });

    const [savedText, savedPreviousText] = await Promise.all([
      StorageManager.loadText(),
      StorageManager.loadPreviousText()
    ]);
    if (!userEditedBeforeLoad && savedText) {
      textarea.value = savedText;
    }
    editor.initHistory(textarea.value, savedPreviousText);
    editor.updateLengthState();
    editor.focusAtEnd();

    textarea.addEventListener('input', (event) => {
      editor.handleUserInput(event.inputType || '');
      editor.updateLengthState();
      clipBridge.markLocalEdit();
      StorageManager.saveText(textarea.value);
    });

    btnPlay.addEventListener('click', () => {
      void clipBridge.replayActiveClip();
    });

    btnSubmit.addEventListener('click', () => {
      void clipBridge.submitToActiveClip();
    });

    btnReset.addEventListener('click', () => {
      const restored = editor.resetAction();
      clipBridge._showTransientHint(
        restored ? 'Restored previous text.' : 'No previous text state saved.',
        !restored
      );
    });

    btnRead.addEventListener('click', () => {
      reader.toggleOrRead();
    });

    btnWrite.addEventListener('click', () => {
      dictation.toggle();
    });

    btnClose.addEventListener('click', async () => {
      dictation.stop({ discardTrailing: true });
      reader.stop();
      await StorageManager.flush();
      window.close();

      const ext = getExtensionApi();
      if (ext && ext.api.windows && typeof ext.api.windows.getCurrent === 'function') {
        try {
          const currentWin = ext.isPromiseBased
            ? await ext.api.windows.getCurrent()
            : await new Promise((resolve) => ext.api.windows.getCurrent(resolve));
          if (currentWin && typeof currentWin.id === 'number') {
            if (ext.isPromiseBased) {
              await ext.api.windows.remove(currentWin.id);
            } else {
              ext.api.windows.remove(currentWin.id);
            }
          }
        } catch (_) {
          // Window already closed via window.close().
        }
      }
    });

    window.addEventListener('focus', () => {
      if (!dictation.isWriting) {
        void dictation.checkAvailability();
      }
      void clipBridge.syncActiveClip();
    });

    window.addEventListener('beforeunload', () => {
      dictation.stop();
      reader.stop();
      void StorageManager.flush();
    });
  });
})();
