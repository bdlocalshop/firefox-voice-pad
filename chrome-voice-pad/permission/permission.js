(() => {
  'use strict';

  document.addEventListener('DOMContentLoaded', () => {
    const grantBtn = document.getElementById('btn-grant-mic');
    const statusEl = document.getElementById('status-message');

    if (!grantBtn || !statusEl) {
      return;
    }

    const setStatus = (message, stateClass) => {
      statusEl.textContent = message;
      statusEl.className = stateClass ? `status ${stateClass}` : 'status';
    };

    grantBtn.addEventListener('click', async () => {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setStatus('Microphone access API is unavailable in this browser.', 'is-error');
        return;
      }

      grantBtn.disabled = true;
      setStatus('Requesting microphone permission...', '');

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());

        grantBtn.textContent = 'Microphone Enabled';
        setStatus(
          'Permission granted! You can close this tab and click Write in the Chrome Voice Pad window.',
          'is-success'
        );
      } catch (err) {
        grantBtn.disabled = false;
        const errName = err && err.name ? err.name : 'Error';

        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setStatus(
            'Microphone access was denied. Click the lock/site-settings icon in the address bar, allow Microphone, and try again.',
            'is-error'
          );
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setStatus('No microphone device was found on this system.', 'is-error');
        } else {
          setStatus(`Unable to access microphone (${errName}).`, 'is-error');
        }
      }
    });
  });
})();
