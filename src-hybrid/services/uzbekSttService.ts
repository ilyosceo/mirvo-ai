interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface BrowserSpeechRecognitionEvent {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isUzbekSttSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

export interface SttHandle {
  stop: () => void;
}

export function startUzbekStt(callbacks: {
  onInterim: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (messageUz: string) => void;
  onEnd: () => void;
}): SttHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError(
      'Ushbu brauzerda uz-UZ ovozdan matnga o‘girish (SpeechRecognition) qo‘llab-quvvatlanmaydi — savolni yozib yuboring.'
    );
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = 'uz-UZ';
  recognition.continuous = false;
  recognition.interimResults = true;

  let finalTranscript = '';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = 0; i < event.results.length; i++) {
      const res = event.results[i];
      const txt = res[0]?.transcript || '';
      if (res.isFinal) {
        finalTranscript += ` ${txt}`;
      } else {
        interim += txt;
      }
    }
    const preview = `${finalTranscript} ${interim}`.trim();
    if (preview) {
      callbacks.onInterim(preview);
    }
  };

  recognition.onerror = (ev) => {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
      callbacks.onError('Mikrofonga ruxsat berilmadi. Brauzer sozlamasidan ruxsat bering.');
    } else if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
      callbacks.onError(`Ovozni aniqlash xatosi: ${ev.error || 'noma’lum'}.`);
    }
  };

  recognition.onend = () => {
    const clean = finalTranscript.trim();
    if (clean) {
      callbacks.onFinal(clean);
    }
    callbacks.onEnd();
  };

  try {
    recognition.start();
  } catch {
    callbacks.onError('Mikrofonni ishga tushirib bo‘lmadi.');
    callbacks.onEnd();
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    },
  };
}
