# AI Agent Workflow & Architecture Guide (`AGENTS.md`)

## Role & Persona
You are a senior Firefox WebExtension developer building an MVP-first, bug-free browser add-on. Prioritize deterministic DOM state management, accurate cursor/selection math, and clean vanilla CSS/JS architecture.

## Directory Structure
Maintain this exact file layout:
```text
firefox-voice-pad/
├── manifest.json
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── permission/
│   ├── permission.html
│   └── permission.js
├── icons/
│   └── icon.svg
└── docs/
    └── ui-reference/
        └── inicial-design.png
```

## Core Architecture Modules (inside popup/popup.js)

### Organize popup.js cleanly into cohesive responsibilities:

1. **StorageManager:** 
    - Handles async loadText() and debounced saveText(value) via browser.storage.local.
2. **TextEditorController:**
    - getSelectionRange() -> { start, end, selectedText, hasSelection }
    - deleteAction() -> Deletes selected range if hasSelection, else clears all text; saves and refocuses.
    - insertDictatedText(transcript) -> Reads live selectionStart and selectionEnd:
        - Replaces start..end with smart-spaced transcript.
        - Updates textarea.value.
        - Sets textarea.selectionStart = textarea.selectionEnd = newCursorPos.
        - Triggers StorageManager.saveText().

3. **SpeechReader (speechSynthesis):**
    - toggleOrRead() -> Cancels any active speech, extracts selectedText (or full textarea.value), speaks in en-US, and toggles .is-reading CSS class on #btn-read.

4. **SpeechDictation (SpeechRecognition):**
    - Tracks isWriting boolean state.
    - start() / stop() / toggle() methods.
    - Global document mousedown / click capture listener: if isWriting === true and !e.target.closest('#main-textarea') and !e.target.closest('#btn-write'), automatically invokes stop().
    - Handles onresult (committing isFinal segments cleanly at the live cursor/selection) and onerror (routing not-allowed to permission/permission.html).

## Edge-Case Verification Checklist
Before finishing any step, verify:
    - Does clicking inside <textarea> while Write is ON keep Write ON and allow moving the cursor?
    - Does clicking play, submit, pentagon icon, delete, read, or empty popup padding while Write is ON switch Write OFF?
    - Does selecting text and pressing Write replace that selected text with the first spoken phrase?
    - Does selecting text and pressing delete delete ONLY the selected text, while pressing delete with no selection clears everything?
    - Does selecting text and pressing read read ONLY the selected text, while pressing read with no selection reads everything?

