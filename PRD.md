# Product Requirements Document (PRD): Firefox Voice Pad Add-on

## 1. Overview
A lightweight, offline-capable Firefox browser extension (Manifest V3 / WebExtensions) that opens as a toolbar popup (`Option A`). It enables users to dictate English speech directly into an editable textarea using Firefox's built-in Web Speech API (`SpeechRecognition`) and listen back to full or selected text using built-in Text-to-Speech (`speechSynthesis`), with automatic local text persistence.

## 2. Visual Layout & UI Reference
Reference mockup: `docs/ui-reference/inicial-design.png`
- **Window Type:** Firefox Toolbar Popup (`action.default_popup`), fixed compact dimensions (`380px` width × `420px` height), clean modern styling (`shadcn/ui`-inspired crisp borders, subtle shadows, clear active/inactive states).
- **Top Bar:**
  1. **`play` button** (Left): Placeholder UI button. Visible, styled, clickable, **no functionality** in v1.
  2. **`submit` button** (Center-Left): Placeholder UI button. Visible, styled, clickable, **no functionality** in v1.
  3. **Settings Icon (`pentagon` SVG)** (Right-adjacent): Clean pentagon icon button. Visible, styled, **no functionality** in v1.
  4. **Close Button (`X`)** (Far Right): Closes the popup window immediately via `window.close()` and stops any active speech recognition or synthesis.
- **Middle Section:**
  - **Editable `<textarea>`**: Takes up the central majority of the popup. Supports full standard keyboard typing, mouse selection, copy/paste, and cursor positioning.
- **Bottom Bar:**
  1. **`delete` button** (Left): Deletes selected text if a selection exists; otherwise clears all text in the textarea.
  2. **`read` button** (Center): Reads selected text aloud if a selection exists; otherwise reads all text in the textarea.
  3. **`Write` button** (Right): Toggle button (`ON` / `OFF`) controlling live English speech-to-text dictation into the textarea.

## 3. Functional Specifications

### 3.1 Text Persistence (`browser.storage.local`)
- Every change to the textarea (typing, dictation insertion, or deletion) automatically debounces/saves to `browser.storage.local` under key `saved_text`.
- When the popup opens, it restores `saved_text` into the textarea and places the cursor at the end of the text.

### 3.2 `delete` Button Behavior
- **Case A (Text is selected, `selectionStart !== selectionEnd`):**
  - Remove only the selected substring (`text.slice(0, selectionStart) + text.slice(selectionEnd)`).
  - Keep cursor collapsed at `selectionStart`.
  - Refocus the textarea and persist updated text.
- **Case B (No text selected):**
  - Clear the entire textarea (`value = ""`).
  - Refocus the textarea and persist empty string.

### 3.3 `read` Button Behavior (Web Speech Synthesis)
- Uses native `window.speechSynthesis` with an English voice (`en-US` / `en-GB` fallback).
- **Case A (Text is selected, `selectionStart !== selectionEnd`):**
  - Speak only the selected substring.
- **Case B (No text selected):**
  - Speak the entire contents of the textarea (if non-empty).
- Clicking `read` cancels any currently ongoing speech utterance before starting the new utterance, and visually indicates speaking state on the `read` button until finished.

### 3.4 `Write` Button Behavior (Web Speech Recognition — Toggle & Cursor Insertion)
- **Engine:** Native `window.SpeechRecognition || window.webkitSpeechRecognition` configured with `lang = 'en-US'`, `continuous = true`, `interimResults = true`.
- **Toggle & Auto-Off State Machine:**
  - **Initial state:** `OFF`.
  - **Clicking `Write` when `OFF`:** Switches to `ON` (visual active red/pulse recording indicator) and starts microphone listening.
  - **Clicking `Write` when `ON`:** Switches to `OFF` and stops microphone listening.
  - **Clicking anywhere else in the popup UI while `ON`:**
    - If the click target is **inside the `<textarea>`** (or its scrollbar): **Keep `Write` `ON`**. Allow the user to move the cursor or highlight text while continuing to dictate.
    - If the click target is **any other area of the interface** (`play`, `submit`, pentagon settings icon, `delete`, `read`, header/footer background): **Automatically switch `Write` to `OFF`** and stop listening.
- **Cursor-Aware & Selection-Replacing Text Insertion:**
  - **Default / End Cursor:** If cursor is at the end of the text, append recognized final speech (automatically inserting a leading space if the preceding character is not whitespace/newline and textarea is non-empty).
  - **Custom Cursor Position:** If the user placed the cursor anywhere inside existing text (`selectionStart === selectionEnd`), insert recognized speech at that exact `selectionStart` index and advance the cursor immediately after the newly inserted text.
  - **Text Selected When Starting or During Dictation:** If text is highlighted (`selectionStart !== selectionEnd`), replace/remove the selected range with the newly recognized text and collapse the cursor to the end of the inserted phrase.
  - **User Repositioning Cursor While `Write` is `ON`:** Always read live `textarea.selectionStart` and `textarea.selectionEnd` at the moment text is committed so moving the cursor mid-session immediately directs subsequent speech to the new cursor spot.
  - Persist updated text to `browser.storage.local` after every finalized phrase.

### 3.5 Microphone Permission Helper (Firefox Popup Safeguard)
- If `SpeechRecognition` fails with `not-allowed` or `service-not-allowed` inside the popup, display a subtle status message and open a lightweight extension tab (`permission.html`) where the user can click once to grant persistent microphone permission (`navigator.mediaDevices.getUserMedia({ audio: true })`) for the add-on's origin.

## 4. Technical Stack & Constraints
- **Platform:** Firefox WebExtensions API (`manifest_version: 3`, `browser_specific_settings.gecko.id`).
- **Languages:** Vanilla HTML5, CSS3, and modular ES6+ JavaScript (zero external frameworks, zero build step required, instant loading in `about:debugging`).
- **Permissions:** `["storage"]` in `manifest.json` (Web Speech API uses standard web media permissions without requiring special manifest host permissions).
