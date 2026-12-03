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

        const SpeechRecognitionCtor =
          window.SpeechRecognition || window.webkitSpeechRecognition || null;

        if (!SpeechRecognitionCtor) {
          grantBtn.textContent = 'Microphone Enabled';
          setStatus(
            'Mic permission granted, but SpeechRecognition is disabled in this Firefox version. Enable media.webspeech.recognition.enable & force_enable in about:config (or use Firefox 160+).',
            'is-error'
          );
          return;
        }

        if (
          typeof SpeechRecognitionCtor.available === 'function' &&
          typeof SpeechRecognitionCtor.install === 'function'
        ) {
          let targetLang = 'en-US';
          let availability = await SpeechRecognitionCtor.available({
            langs: ['en-US'],
            processLocally: true
          });

          if (availability === 'unavailable') {
            const fallbackAvailability = await SpeechRecognitionCtor.available({
              langs: ['en'],
              processLocally: true
            });
            if (fallbackAvailability !== 'unavailable') {
              availability = fallbackAvailability;
              targetLang = 'en';
            }
          }

          if (availability === 'downloadable' || availability === 'downloading') {
            setStatus(`Downloading Firefox on-device ${targetLang} speech model...`, '');
            const installed = await SpeechRecognitionCtor.install({
              langs: [targetLang],
              processLocally: true
            });
            if (!installed) {
              grantBtn.disabled = false;
              setStatus(
                `Microphone enabled, but the ${targetLang} speech model was not installed. Check Firefox Settings → AI Controls → Speech recognition.`,
                'is-error'
              );
              return;
            }
          } else if (availability === 'unavailable') {
            grantBtn.disabled = false;
            setStatus(
              'Microphone enabled, but on-device SpeechRecognition returned "unavailable". Open Firefox Settings → AI Controls, make sure On-Device AI / Speech recognition is Enabled (and check about:addons → On-Device AI Models), then click Allow Microphone Access again.',
              'is-error'
            );
            return;
          }
        }

        grantBtn.textContent = 'Microphone & Speech Ready';
        setStatus(
          'Permission granted! You can close this tab and click Write in the Firefox Voice Pad popup.',
          'is-success'
        );
      } catch (err) {
        grantBtn.disabled = false;
        const errName = err && err.name ? err.name : 'Error';

        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setStatus(
            'Microphone access was denied. Please allow microphone permission in Firefox site/add-on settings and try again.',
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
