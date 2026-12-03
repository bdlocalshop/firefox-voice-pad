# Engineering & Coding Rules (`RULES.md`)

1. **Zero External Dependencies / No Build Step:**
   - Do NOT use npm packages, React, Vue, Tailwind CLI, or bundlers (Webpack/Vite).
   - Write pure, clean HTML5, CSS3, and modular vanilla JavaScript so the folder can be loaded directly into Firefox via `about:debugging#/runtime/this-firefox` -> "Load Temporary Add-on".
2. **Strict Firefox Manifest V3 Compliance:**
   - Always include `"browser_specific_settings": { "gecko": { "id": "voice-pad@bdlocalshop.com", "strict_min_version": "115.0" } }` in `manifest.json`.
   - Use `browser.*` namespace (with `chrome.*` fallback if needed) for WebExtension APIs like `browser.storage.local`.
3. **Content Security Policy (CSP) Strictness:**
   - Never use inline `<script>` tags or inline `onclick="..."` HTML attributes. All event listeners must live in external `.js` files.
4. **Exact UI Fidelity:**
   - Strictly preserve the layout in `docs/ui-reference/inicial-design.png`:
     - Top bar: `play`, `submit`, pentagon SVG icon, `X` close button.
     - Middle: large editable `<textarea>`.
     - Bottom bar: `delete`, `read`, `Write`.
   - Keep `play`, `submit`, and the pentagon icon strictly non-functional placeholders in v1 (do not attach mock alerts or unwanted side effects, other than turning `Write` OFF when clicked).
5. **Preserve Selection Before Button Clicks:**
   - Clicking `delete` or `read` shifts focus away from `<textarea>`. Ensure selection ranges (`selectionStart`, `selectionEnd`) are accurately read from the `<textarea>` element (which retains `selectionStart`/`selectionEnd` even when blurred in Firefox) and refocus `<textarea>` after the action completes.
6. **Clean Resource Cleanup:**
   - On `window.beforeunload` or clicking `X`, immediately call `recognition.stop()` and `window.speechSynthesis.cancel()` so audio/mic hardware is never left dangling.
