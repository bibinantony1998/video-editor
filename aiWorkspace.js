import {
  classifyMediaFile,
  encodePcmChunksToWav,
  formatFileSize,
  formatTime,
  inspectAudioFile,
  inspectVideoFile,
} from './mediaUtils.js';
import {
  cancelFFmpeg,
  convertWavBlobToMp3,
  decodeMediaTo16kPcmViaFFmpeg,
  extractAudioFromVideoFile,
} from './videoProcessor.js';

const WHISPER_MODELS = [
  { id: 'onnx-community/whisper-tiny', label: 'Whisper Tiny (~39 MB cached once) — Fastest' },
  { id: 'onnx-community/whisper-base', label: 'Whisper Base (~73 MB cached once) — Balanced' },
  { id: 'onnx-community/whisper-small', label: 'Whisper Small (~237 MB cached once) — Best Multilingual' },
];

const WHISPER_LANGUAGES = [
  { value: 'auto', label: 'Auto-Detect Language' },
  { value: 'english', label: 'English' },
  { value: 'hindi', label: 'Hindi (हिन्दी)' },
  { value: 'malayalam', label: 'Malayalam (മലയാളം)' },
  { value: 'tamil', label: 'Tamil (தமிழ்)' },
  { value: 'telugu', label: 'Telugu (తెలుగు)' },
  { value: 'kannada', label: 'Kannada (ಕನ್ನಡ)' },
  { value: 'bengali', label: 'Bengali (বাংলা)' },
  { value: 'marathi', label: 'Marathi (मराठी)' },
  { value: 'urdu', label: 'Urdu (اردو)' },
  { value: 'arabic', label: 'Arabic (العربية)' },
  { value: 'spanish', label: 'Spanish (Español)' },
  { value: 'french', label: 'French (Français)' },
  { value: 'german', label: 'German (Deutsch)' },
  { value: 'italian', label: 'Italian (Italiano)' },
  { value: 'portuguese', label: 'Portuguese (Português)' },
  { value: 'russian', label: 'Russian (Русский)' },
  { value: 'japanese', label: 'Japanese (日本語)' },
  { value: 'korean', label: 'Korean (한국어)' },
  { value: 'chinese', label: 'Chinese (中文)' },
  { value: 'indonesian', label: 'Indonesian' },
  { value: 'vietnamese', label: 'Vietnamese (Tiếng Việt)' },
  { value: 'turkish', label: 'Turkish (Türkçe)' },
];

const KOKORO_VOICES = [
  { id: 'af_heart', label: 'Heart — US Female (Warm Studio)' },
  { id: 'af_bella', label: 'Bella — US Female (Expressive)' },
  { id: 'af_nicole', label: 'Nicole — US Female (Soft)' },
  { id: 'af_nova', label: 'Nova — US Female (Clear)' },
  { id: 'af_sarah', label: 'Sarah — US Female (News)' },
  { id: 'af_sky', label: 'Sky — US Female (Bright)' },
  { id: 'af_jessica', label: 'Jessica — US Female' },
  { id: 'af_kore', label: 'Kore — US Female' },
  { id: 'af_alloy', label: 'Alloy — US Female' },
  { id: 'af_aoede', label: 'Aoede — US Female' },
  { id: 'af_river', label: 'River — US Female' },
  { id: 'am_michael', label: 'Michael — US Male (Rich Studio)' },
  { id: 'am_fenrir', label: 'Fenrir — US Male (Deep)' },
  { id: 'am_puck', label: 'Puck — US Male (Energetic)' },
  { id: 'am_adam', label: 'Adam — US Male' },
  { id: 'am_eric', label: 'Eric — US Male' },
  { id: 'am_liam', label: 'Liam — US Male' },
  { id: 'am_onyx', label: 'Onyx — US Male' },
  { id: 'am_echo', label: 'Echo — US Male' },
  { id: 'am_santa', label: 'Santa — US Male' },
  { id: 'bf_emma', label: 'Emma — UK Female (Storyteller)' },
  { id: 'bf_isabella', label: 'Isabella — UK Female' },
  { id: 'bf_alice', label: 'Alice — UK Female' },
  { id: 'bf_lily', label: 'Lily — UK Female' },
  { id: 'bm_george', label: 'George — UK Male (Documentary)' },
  { id: 'bm_lewis', label: 'Lewis — UK Male' },
  { id: 'bm_daniel', label: 'Daniel — UK Male' },
  { id: 'bm_fable', label: 'Fable — UK Male' },
];

const TTS_ENGINES = [
  { id: 'kokoro-en', engine: 'kokoro', modelId: 'onnx-community/Kokoro-82M-v1.0-ONNX', label: 'English — Kokoro Neural Voices (~88 MB cached once)' },
  { id: 'mms-hin', engine: 'mms', modelId: 'Xenova/mms-tts-hin', label: 'Hindi (हिन्दी) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-spa', engine: 'mms', modelId: 'Xenova/mms-tts-spa', label: 'Spanish (Español) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-fra', engine: 'mms', modelId: 'Xenova/mms-tts-fra', label: 'French (Français) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-deu', engine: 'mms', modelId: 'Xenova/mms-tts-deu', label: 'German (Deutsch) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-ara', engine: 'mms', modelId: 'Xenova/mms-tts-ara', label: 'Arabic (العربية) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-por', engine: 'mms', modelId: 'Xenova/mms-tts-por', label: 'Portuguese (Português) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-rus', engine: 'mms', modelId: 'Xenova/mms-tts-rus', label: 'Russian (Русский) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-kor', engine: 'mms', modelId: 'Xenova/mms-tts-kor', label: 'Korean (한국어) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-vie', engine: 'mms', modelId: 'Xenova/mms-tts-vie', label: 'Vietnamese (Tiếng Việt) — Meta MMS VITS (~37 MB cached)' },
  { id: 'mms-eng', engine: 'mms', modelId: 'Xenova/mms-tts-eng', label: 'English (VITS Fast Lightweight ~37 MB cached)' },
];

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function pad3(n) {
  return String(Math.floor(n)).padStart(3, '0');
}

function formatSubTimestamp(sec, sep = ',') {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000) % 1000;
  return `${pad2(h)}:${pad2(m)}:${pad2(secs)}${sep}${pad3(ms)}`;
}

function chunksToSrt(chunks = []) {
  return chunks
    .map((c, idx) => {
      const s = formatSubTimestamp(c.timestamp?.[0] ?? 0, ',');
      const e = formatSubTimestamp(c.timestamp?.[1] ?? (c.timestamp?.[0] ?? 0) + 2, ',');
      return `${idx + 1}\n${s} --> ${e}\n${c.text.trim()}`;
    })
    .join('\n\n');
}

function chunksToVtt(chunks = []) {
  const body = chunks
    .map((c) => {
      const s = formatSubTimestamp(c.timestamp?.[0] ?? 0, '.');
      const e = formatSubTimestamp(c.timestamp?.[1] ?? (c.timestamp?.[0] ?? 0) + 2, '.');
      return `${s} --> ${e}\n${c.text.trim()}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
}

function parseClockToSec(ts = '') {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function parseSubtitleCues(rawText = '') {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const lines = normalized.split('\n');
  const cues = [];
  const timeRe = /^(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].trim().match(timeRe);
    if (!match) continue;
    const startSec = parseClockToSec(match[1]);
    const endSec = Math.max(startSec + 0.2, parseClockToSec(match[2]));
    const textLines = [];
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== '' && !timeRe.test(lines[j].trim())) {
      textLines.push(lines[j].replace(/<[^>]+>/g, '').trim());
      j++;
    }
    const cueText = textLines.join(' ').trim();
    if (cueText) cues.push({ startSec, endSec, text: cueText });
    i = j;
  }
  return cues;
}

/**
 * Separates dense/continuous text or transcript into readable paragraphs.
 * Uses Whisper inter-chunk pauses when chunks match raw text, plus sentence length grouping.
 */
export function formatTextIntoParagraphs(rawText = '', chunks = null) {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return '';

  // Flatten single line wraps inside existing blocks while collapsing multiple blank lines cleanly
  const flat = cleaned.replace(/[ \t]*\n+[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim();

  if (Array.isArray(chunks) && chunks.length > 1) {
    const chunkJoined = chunks.map((c) => String(c.text || '').trim()).filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim();
    if (chunkJoined && flat === chunkJoined) {
      const paragraphs = [];
      let current = '';
      let prevEnd = Number(chunks[0]?.timestamp?.[0]) || 0;
      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        const piece = String(ch.text || '').trim();
        if (!piece) continue;
        const start = Number(ch.timestamp?.[0]) || prevEnd;
        const end = Number(ch.timestamp?.[1]) || start + 1;
        const pauseGap = i > 0 ? start - prevEnd : 0;
        const endsSentence = /[.!?।؟。！？]["'”’)]*$/.test(current);

        if (current && (pauseGap >= 0.45 || (current.length >= 140 && endsSentence))) {
          paragraphs.push(current.trim());
          current = piece;
        } else {
          current = current ? `${current} ${piece}` : piece;
        }
        prevEnd = end;
      }
      if (current.trim()) paragraphs.push(current.trim());
      if (paragraphs.length > 1) return paragraphs.join('\n\n');
    }
  }

  // Sentence-aware paragraph grouping for plain or already-edited text
  const sentences = flat.match(/[^.!?।؟。！？]+(?:[.!?।؟。！？]+["'”’)]*(?=\s|$)|$)/g);
  if (sentences && sentences.length > 1) {
    const paragraphs = [];
    let current = '';
    let sentCount = 0;
    for (const rawSent of sentences) {
      const sent = rawSent.trim();
      if (!sent) continue;
      if (current && (sentCount >= 2 || current.length >= 140)) {
        paragraphs.push(current.trim());
        current = sent;
        sentCount = 1;
      } else {
        current = current ? `${current} ${sent}` : sent;
        sentCount += 1;
      }
    }
    if (current.trim()) paragraphs.push(current.trim());
    if (paragraphs.length > 1) return paragraphs.join('\n\n');
  }

  // Clause-aware splitting when Whisper joins multiple thoughts with commas/semicolons
  const words = flat.split(/\s+/);
  if (words.length >= 14 || flat.length >= 100) {
    const clauses = flat.match(/[^,;]+(?:[,;]+(?=\s|$)|$)/g);
    if (clauses && clauses.length > 1) {
      const paragraphs = [];
      let current = '';
      for (const rawCl of clauses) {
        const cl = rawCl.trim();
        if (!cl) continue;
        if (current && (current.length >= 55 || current.split(/\s+/).length >= 9)) {
          paragraphs.push(current.trim());
          current = cl;
        } else {
          current = current ? `${current} ${cl}` : cl;
        }
      }
      if (current.trim()) paragraphs.push(current.trim());
      if (paragraphs.length > 1) return paragraphs.join('\n\n');
    }
  }

  // Fallback for long unpunctuated streams: break neatly every ~20 words
  if (words.length <= 22) return cleaned;
  const blocks = [];
  for (let i = 0; i < words.length; i += 20) {
    blocks.push(words.slice(i, i + 20).join(' '));
  }
  return blocks.join('\n\n');
}

async function decodeAudioTo16kMonoWeb(file) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Web Audio API unavailable');
  const ctx = new AudioCtx();
  try {
    const arrBuf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrBuf);
    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, targetLength, targetRate);
    const src = offline.createBufferSource();
    // Mix down multi-channel into buffer played through OfflineAudioContext(1, ...)
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return {
      pcm: new Float32Array(rendered.getChannelData(0)),
      duration: decoded.duration,
    };
  } finally {
    try { await ctx.close(); } catch {}
  }
}

async function prepare16kMonoAudio(file, onProgress, onStatus) {
  onStatus?.('Decoding audio at 16kHz mono...');
  try {
    return await decodeAudioTo16kMonoWeb(file);
  } catch {
    onStatus?.('Using FFmpeg WASM audio decoder...');
    return await decodeMediaTo16kPcmViaFFmpeg(file, onProgress, onStatus);
  }
}

function downloadBlobFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch {}
  }, 5000);
}

let singletonController = null;

export function initAiWorkspace({
  showToast,
  onSendAudioToStudio,
  onSendVideoAndAudioToStudio,
}) {
  if (singletonController) return singletonController;

  const root = document.getElementById('ai-workspace');
  if (!root) return null;

  const state = {
    activeTab: 'extract',
    extractFile: null,
    extractMeta: null,
    extractOutput: null, // { file, blob, url, filename, duration }
    extractRunFileKey: null,
    extractRunSig: null,
    transcribeFile: null,
    transcribeSourceUrl: null,
    transcribeMeta: null,
    trRunFileKey: null,
    trRunSig: null,
    rawTranscriptText: '',
    transcriptText: '',
    transcriptChunks: [],
    ttsCues: [],
    ttsOutput: null, // { file, blob, url, filename, duration, sampleRate }
    ttsRunSig: null,
    sourceVideoForStudio: null,
    worker: null,
    activeJobId: 0,
    isBusy: false,
    busySource: null, // 'ffmpeg' | 'ai'
  };

  // Populate select controls cleanly once
  const populateSelect = (el, items, getVal, getLabel, defaultVal) => {
    if (!el) return;
    el.innerHTML = '';
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = getVal(item);
      opt.textContent = getLabel(item);
      el.appendChild(opt);
    }
    if (defaultVal != null) el.value = defaultVal;
  };

  const tabBtns = Array.from(root.querySelectorAll('.ai-tab-btn'));
  const tabPanels = Array.from(root.querySelectorAll('.ai-tab-panel'));

  // Progress / Status Banner
  const statusBar = document.getElementById('ai-status-bar');
  const statusText = document.getElementById('ai-status-text');
  const statusPct = document.getElementById('ai-status-pct');
  const statusFill = document.getElementById('ai-status-fill');
  const cancelJobBtn = document.getElementById('ai-cancel-job-btn');

  // Extract Tab Elements
  const extractDropZone = document.getElementById('ai-extract-drop');
  const extractSelectedBadge = document.getElementById('ai-extract-selected-badge');
  const extractDropTitleEl = document.getElementById('ai-extract-drop-title');
  const extractFileInput = document.getElementById('ai-extract-file-input');
  const extractFileMetaEl = document.getElementById('ai-extract-file-meta');
  const extractDropActions = document.getElementById('ai-extract-drop-actions');
  const extractReplaceBtn = document.getElementById('ai-extract-replace-btn');
  const extractClearBtn = document.getElementById('ai-extract-clear-btn');
  const extractFormatSel = document.getElementById('ai-extract-format');
  const extractBitrateSel = document.getElementById('ai-extract-bitrate');
  const extractStartInput = document.getElementById('ai-extract-start');
  const extractEndInput = document.getElementById('ai-extract-end');
  const extractNormCheck = document.getElementById('ai-extract-normalize');
  const extractRunBtn = document.getElementById('ai-extract-run-btn');
  const extractRunHint = document.getElementById('ai-extract-run-hint');
  const extractSourceStatus = document.getElementById('ai-extract-source-status');
  const extractReadyBadge = document.getElementById('ai-extract-ready-badge');
  const extractResultCard = document.getElementById('ai-extract-result');
  const extractResultMeta = document.getElementById('ai-extract-result-meta');
  const extractAudioPreview = document.getElementById('ai-extract-preview');
  const extractDownloadBtn = document.getElementById('ai-extract-download-btn');
  const extractToTranscribeBtn = document.getElementById('ai-extract-to-transcribe-btn');
  const extractToStudioBtn = document.getElementById('ai-extract-to-studio-btn');
  const extractPanel = root.querySelector('.ai-tab-panel[data-panel="extract"]');

  // Transcribe Tab Elements
  const trDropZone = document.getElementById('ai-tr-drop');
  const trSelectedBadge = document.getElementById('ai-tr-selected-badge');
  const trDropTitleEl = document.getElementById('ai-tr-drop-title');
  const trFileInput = document.getElementById('ai-tr-file-input');
  const trFileMetaEl = document.getElementById('ai-tr-file-meta');
  const trDropActions = document.getElementById('ai-tr-drop-actions');
  const trReplaceBtn = document.getElementById('ai-tr-replace-btn');
  const trSourceBar = document.getElementById('ai-tr-source-bar');
  const trSourcePreview = document.getElementById('ai-tr-source-preview');
  const trClearBtn = document.getElementById('ai-tr-clear-btn');
  const trLangSel = document.getElementById('ai-tr-language');
  const trTaskSel = document.getElementById('ai-tr-task');
  const trModelSel = document.getElementById('ai-tr-model');
  const trRunBtn = document.getElementById('ai-tr-run-btn');
  const trRunHint = document.getElementById('ai-tr-run-hint');
  const trSourceStatus = document.getElementById('ai-tr-source-status');
  const trReadyBadge = document.getElementById('ai-tr-ready-badge');
  const trResultCard = document.getElementById('ai-tr-result');
  const trPanel = root.querySelector('.ai-tab-panel[data-panel="transcribe"]');
  const trEditedBadge = document.getElementById('ai-tr-edited-badge');
  const trParagraphBtn = document.getElementById('ai-tr-paragraph-btn');
  const trResetBtn = document.getElementById('ai-tr-reset-btn');
  const trTextArea = document.getElementById('ai-tr-output-text');
  const trChunksSection = document.getElementById('ai-tr-chunks-section');
  const trChunksList = document.getElementById('ai-tr-chunks-list');
  const trCopyBtn = document.getElementById('ai-tr-copy-btn');
  const trDlTxtBtn = document.getElementById('ai-tr-dl-txt');
  const trDlSrtBtn = document.getElementById('ai-tr-dl-srt');
  const trDlVttBtn = document.getElementById('ai-tr-dl-vtt');
  const trToTtsBtn = document.getElementById('ai-tr-to-tts-btn');
  const trToTtsTimedBtn = document.getElementById('ai-tr-to-tts-timed-btn');

  // AI Voice TTS Tab Elements
  const ttsEngineSel = document.getElementById('ai-tts-engine');
  const ttsVoiceGroup = document.getElementById('ai-tts-voice-group');
  const ttsVoiceSel = document.getElementById('ai-tts-voice');
  const ttsSpeedGroup = document.getElementById('ai-tts-speed-group');
  const ttsSpeedInput = document.getElementById('ai-tts-speed');
  const ttsSpeedLabel = document.getElementById('ai-tts-speed-val');
  const ttsFormatSel = document.getElementById('ai-tts-format');
  const ttsTextUploadInput = document.getElementById('ai-tts-file-input');
  const ttsParagraphBtn = document.getElementById('ai-tts-paragraph-btn');
  const ttsUploadBtn = document.getElementById('ai-tts-upload-btn');
  const ttsTimedWrap = document.getElementById('ai-tts-timed-wrap');
  const ttsTimedCheck = document.getElementById('ai-tts-timed-check');
  const ttsTimedInfo = document.getElementById('ai-tts-timed-info');
  const ttsScriptInput = document.getElementById('ai-tts-script');
  const ttsHintEl = document.getElementById('ai-tts-script-hint');
  const ttsRunBtn = document.getElementById('ai-tts-run-btn');
  const ttsRunHint = document.getElementById('ai-tts-run-hint');
  const ttsSourceStatus = document.getElementById('ai-tts-source-status');
  const ttsReadyBadge = document.getElementById('ai-tts-ready-badge');
  const ttsResultCard = document.getElementById('ai-tts-result');
  const ttsPanel = root.querySelector('.ai-tab-panel[data-panel="tts"]');
  const ttsResultMeta = document.getElementById('ai-tts-result-meta');
  const ttsAudioPreview = document.getElementById('ai-tts-preview');
  const ttsDownloadBtn = document.getElementById('ai-tts-download-btn');
  const ttsToStudioBtn = document.getElementById('ai-tts-to-studio-btn');
  const ttsMergeVideoBtn = document.getElementById('ai-tts-merge-video-btn');

  populateSelect(trLangSel, WHISPER_LANGUAGES, (i) => i.value, (i) => i.label, 'auto');
  populateSelect(trModelSel, WHISPER_MODELS, (i) => i.id, (i) => i.label, 'onnx-community/whisper-tiny');
  populateSelect(ttsEngineSel, TTS_ENGINES, (i) => i.id, (i) => i.label, 'kokoro-en');
  populateSelect(ttsVoiceSel, KOKORO_VOICES, (i) => i.id, (i) => i.label, 'af_heart');

  function switchTab(tabName) {
    state.activeTab = tabName;
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    tabPanels.forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tabName));
  }

  function getFileKey(file) {
    if (!file) return null;
    return `${file.name}::${file.size}::${file.lastModified || 0}`;
  }

  function getExtractSig() {
    return JSON.stringify([
      getFileKey(state.extractFile),
      extractFormatSel?.value || '',
      extractBitrateSel?.value || '',
      extractStartInput?.value || '0',
      (extractEndInput?.value || '').trim(),
      Boolean(extractNormCheck?.checked),
    ]);
  }

  function getTrSig() {
    const sourceFile = state.transcribeFile || state.extractFile;
    return JSON.stringify([
      getFileKey(sourceFile),
      trLangSel?.value || '',
      trTaskSel?.value || '',
      trModelSel?.value || '',
    ]);
  }

  function getTtsSig() {
    return JSON.stringify([
      (ttsScriptInput?.value || '').trim(),
      ttsEngineSel?.value || '',
      ttsVoiceSel?.value || '',
      ttsSpeedInput?.value || '1',
      ttsFormatSel?.value || '',
      Boolean(ttsTimedCheck?.checked),
      state.ttsCues.length,
    ]);
  }

  function applyTabUiState({
    tabName,
    panelEl,
    resultCardEl,
    runBtnEl,
    runHintEl,
    sourceStatusEl,
    readyBadgeEl,
    hasResult,
    isNewFile,
    isDirty,
    labels,
  }) {
    const tabBtn = tabBtns.find((b) => b.dataset.tab === tabName);
    tabBtn?.classList.toggle('is-done', hasResult && !isNewFile);
    panelEl?.classList.toggle('has-result', hasResult);
    resultCardEl?.classList.toggle('hidden', !hasResult);
    resultCardEl?.classList.toggle('is-stale', hasResult && isNewFile);

    if (!runBtnEl) return;
    runBtnEl.classList.remove('primary-btn', 'ai-run-btn--done', 'ai-run-btn--dirty');

    if (sourceStatusEl) {
      sourceStatusEl.classList.toggle('hidden', !hasResult);
      sourceStatusEl.classList.remove('is-dirty', 'is-new-file');
    }
    if (readyBadgeEl) {
      readyBadgeEl.classList.toggle('is-stale', hasResult && isNewFile);
    }
    if (runHintEl) {
      runHintEl.classList.toggle('hidden', !hasResult);
      runHintEl.classList.remove('is-dirty', 'is-new-file');
    }

    if (!hasResult) {
      runBtnEl.classList.add('primary-btn');
      runBtnEl.textContent = labels.fresh;
      return;
    }

    if (isNewFile) {
      runBtnEl.classList.add('primary-btn');
      runBtnEl.textContent = labels.newFile;
      if (sourceStatusEl) {
        sourceStatusEl.textContent = 'New file';
        sourceStatusEl.classList.add('is-new-file');
      }
      if (readyBadgeEl) readyBadgeEl.textContent = 'Previous Output';
      if (runHintEl) {
        runHintEl.textContent = labels.newFileHint;
        runHintEl.classList.add('is-new-file');
      }
      return;
    }

    if (isDirty) {
      runBtnEl.classList.add('ai-run-btn--dirty');
      runBtnEl.textContent = labels.dirty;
      if (sourceStatusEl) {
        sourceStatusEl.textContent = 'Settings changed';
        sourceStatusEl.classList.add('is-dirty');
      }
      if (readyBadgeEl) readyBadgeEl.textContent = '✓ Ready';
      if (runHintEl) {
        runHintEl.textContent = labels.dirtyHint;
        runHintEl.classList.add('is-dirty');
      }
      return;
    }

    runBtnEl.classList.add('ai-run-btn--done');
    runBtnEl.textContent = labels.done;
    if (sourceStatusEl) sourceStatusEl.textContent = labels.doneBadge;
    if (readyBadgeEl) readyBadgeEl.textContent = '✓ Ready';
    if (runHintEl) runHintEl.textContent = labels.doneHint;
  }

  function refreshExtractStateUi() {
    const hasResult = Boolean(state.extractOutput);
    const currentKey = getFileKey(state.extractFile);
    const isNewFile = hasResult && Boolean(state.extractRunFileKey && currentKey !== state.extractRunFileKey);
    const isDirty = hasResult && !isNewFile && getExtractSig() !== state.extractRunSig;

    applyTabUiState({
      tabName: 'extract',
      panelEl: extractPanel,
      resultCardEl: extractResultCard,
      runBtnEl: extractRunBtn,
      runHintEl: extractRunHint,
      sourceStatusEl: extractSourceStatus,
      readyBadgeEl: extractReadyBadge,
      hasResult,
      isNewFile,
      isDirty,
      labels: {
        fresh: 'Extract Audio Offline (No AI Download Needed)',
        done: '↻ Re-extract Audio',
        dirty: '↻ Re-extract with New Settings',
        newFile: currentKey ? 'Extract Audio for New File' : 'Extract Audio Offline (No AI Download Needed)',
        doneBadge: '✓ Extracted',
        doneHint: 'Already extracted — use Download or Next: Transcript on the right.',
        dirtyHint: 'Settings changed — click above to re-extract.',
        newFileHint: currentKey
          ? 'New source selected — previous result stays available until you re-extract.'
          : 'Upload a new video or audio above — previous result stays available on the right.',
      },
    });
  }

  function refreshTrStateUi() {
    const hasResult = Boolean(state.trRunSig);
    const currentKey = getFileKey(state.transcribeFile || state.extractFile);
    const isNewFile = hasResult && Boolean(state.trRunFileKey && currentKey !== state.trRunFileKey);
    const isDirty = hasResult && !isNewFile && getTrSig() !== state.trRunSig;

    applyTabUiState({
      tabName: 'transcribe',
      panelEl: trPanel,
      resultCardEl: trResultCard,
      runBtnEl: trRunBtn,
      runHintEl: trRunHint,
      sourceStatusEl: trSourceStatus,
      readyBadgeEl: trReadyBadge,
      hasResult,
      isNewFile,
      isDirty,
      labels: {
        fresh: 'Extract Transcript Offline',
        done: '↻ Re-run Transcription',
        dirty: '↻ Re-run with New Settings',
        newFile: currentKey ? 'Extract Transcript for New File' : 'Extract Transcript Offline',
        doneBadge: '✓ Transcribed',
        doneHint: 'Transcript ready — copy, download, or send to AI Voice on the right.',
        dirtyHint: 'Settings changed — click above to re-run transcription.',
        newFileHint: currentKey
          ? 'New media loaded — previous transcript stays visible until you re-run.'
          : 'Upload a new video or audio above — previous transcript stays visible on the right.',
      },
    });
  }

  function refreshTtsStateUi() {
    const hasResult = Boolean(state.ttsOutput);
    const isDirty = hasResult && getTtsSig() !== state.ttsRunSig;

    applyTabUiState({
      tabName: 'tts',
      panelEl: ttsPanel,
      resultCardEl: ttsResultCard,
      runBtnEl: ttsRunBtn,
      runHintEl: ttsRunHint,
      sourceStatusEl: ttsSourceStatus,
      readyBadgeEl: ttsReadyBadge,
      hasResult,
      isNewFile: false,
      isDirty,
      labels: {
        fresh: 'Generate AI Audio Offline',
        done: '↻ Regenerate Audio',
        dirty: '↻ Regenerate with New Settings',
        newFile: 'Generate AI Audio Offline',
        doneBadge: '✓ Generated',
        doneHint: 'Audio ready — download or add to Timeline Studio on the right.',
        dirtyHint: 'Script or voice changed — click above to regenerate.',
        newFileHint: '',
      },
    });
  }

  function revealResultOnSmallScreen(cardEl) {
    if (!cardEl || window.innerWidth > 900) return;
    requestAnimationFrame(() => {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  // Keep button states reactive to setting changes
  [extractFormatSel, extractBitrateSel, extractStartInput, extractEndInput, extractNormCheck].forEach((el) => {
    el?.addEventListener('change', refreshExtractStateUi);
    el?.addEventListener('input', refreshExtractStateUi);
  });
  [trLangSel, trTaskSel, trModelSel].forEach((el) => {
    el?.addEventListener('change', refreshTrStateUi);
  });
  [ttsEngineSel, ttsVoiceSel, ttsSpeedInput, ttsFormatSel, ttsTimedCheck].forEach((el) => {
    el?.addEventListener('change', refreshTtsStateUi);
    el?.addEventListener('input', refreshTtsStateUi);
  });

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  function setStatus(visible, message = '', percent = null) {
    if (!statusBar) return;
    statusBar.classList.toggle('hidden', !visible);
    if (!visible) return;
    statusText.textContent = message;
    if (percent != null && Number.isFinite(percent)) {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      statusPct.textContent = `${clamped}%`;
      statusFill.style.width = `${clamped}%`;
    } else {
      statusPct.textContent = '...';
      statusFill.style.width = '18%';
    }
  }

  function setBusy(busy, source = null) {
    state.isBusy = busy;
    state.busySource = busy ? source : null;
    extractRunBtn.disabled = busy;
    trRunBtn.disabled = busy;
    ttsRunBtn.disabled = busy;
    if (!busy) setStatus(false);
  }

  cancelJobBtn?.addEventListener('click', () => {
    if (!state.isBusy) return;
    state.activeJobId++;
    if (state.busySource === 'ffmpeg') {
      cancelFFmpeg();
    } else if (state.worker) {
      try { state.worker.terminate(); } catch {}
      state.worker = null;
    }
    setBusy(false);
    showToast('Task cancelled.', 'info');
  });

  function ensureWorker() {
    if (!state.worker) {
      state.worker = new Worker(new URL('./aiWorker.js', import.meta.url), { type: 'module' });
    }
    return state.worker;
  }

  function runAiWorkerTask(action, payload, transfer = [], onPartial = null) {
    return new Promise((resolve, reject) => {
      const worker = ensureWorker();
      const jobId = ++state.activeJobId;

      const cleanup = () => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };

      const onMsg = (ev) => {
        const msg = ev.data || {};
        if (msg.jobId !== jobId) return;
        if (msg.type === 'progress') {
          setStatus(true, msg.status || 'Processing...', msg.percent);
        } else if (msg.type === 'partial-transcript') {
          onPartial?.(msg);
        } else if (msg.type === 'result') {
          cleanup();
          resolve(msg);
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.error || 'Offline AI processing error'));
        }
      };

      const onErr = (err) => {
        cleanup();
        reject(new Error(err?.message || 'Offline AI worker crashed'));
      };

      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage({ action, payload, jobId }, transfer);
    });
  }

  // --- Drop helper ---
  function bindDropZone(zoneEl, inputEl, onFiles) {
    if (!zoneEl || !inputEl) return;
    zoneEl.addEventListener('click', (e) => {
      if (!e.target.closest('button')) inputEl.click();
    });
    zoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      zoneEl.classList.add('dragover');
    });
    zoneEl.addEventListener('dragleave', () => zoneEl.classList.remove('dragover'));
    zoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      zoneEl.classList.remove('dragover');
      if (e.dataTransfer?.files?.length) onFiles(Array.from(e.dataTransfer.files));
    });
    inputEl.addEventListener('change', (e) => {
      if (e.target.files?.length) {
        onFiles(Array.from(e.target.files));
        inputEl.value = '';
      }
    });
  }

  function clearExtractMedia() {
    state.extractFile = null;
    state.extractMeta = null;
    extractDropZone?.classList.remove('is-selected');
    extractSelectedBadge?.classList.add('hidden');
    extractDropActions?.classList.add('hidden');
    if (extractDropTitleEl) extractDropTitleEl.textContent = 'Drop a video here or click to browse';
    extractFileMetaEl.textContent = 'Supports MP4, MOV, MKV, WebM, AVI — extracted directly in browser via FFmpeg WASM.';
    extractStartInput.value = '0';
    extractEndInput.value = '';
    refreshExtractStateUi();
  }

  async function loadExtractMedia(files) {
    const file = files?.[0];
    if (!file) return;
    const kind = classifyMediaFile(file);
    if (kind !== 'video' && kind !== 'audio') {
      showToast(`Unsupported file: ${file.name}. Select a video or audio file.`, 'error');
      return;
    }
    state.extractFile = file;
    if (kind === 'video') state.sourceVideoForStudio = file;

    extractDropZone?.classList.add('is-selected');
    extractSelectedBadge?.classList.remove('hidden');
    extractDropActions?.classList.remove('hidden');
    if (extractDropTitleEl) extractDropTitleEl.textContent = file.name;
    extractFileMetaEl.textContent = `${formatFileSize(file.size)} — click or drop another file to replace`;
    updateMergeVideoBtn();

    try {
      const meta = kind === 'video' ? await inspectVideoFile(file) : await inspectAudioFile(file);
      state.extractMeta = meta;
      if (state.extractFile === file) {
        extractFileMetaEl.textContent = `${formatFileSize(file.size)} • ${formatTime(meta.duration || 0)} — ready to extract`;
        extractStartInput.value = '0';
        extractEndInput.value = meta.duration ? meta.duration.toFixed(1) : '';
      }
    } catch {
      state.extractMeta = { duration: 0 };
      if (state.extractFile === file) {
        extractStartInput.value = '0';
        extractEndInput.value = '';
      }
    } finally {
      refreshExtractStateUi();
    }
  }

  function clearTranscribeMedia() {
    state.transcribeFile = null;
    state.transcribeMeta = null;
    if (state.transcribeSourceUrl) {
      try { URL.revokeObjectURL(state.transcribeSourceUrl); } catch {}
      state.transcribeSourceUrl = null;
    }
    trDropZone?.classList.remove('is-selected');
    trSelectedBadge?.classList.add('hidden');
    trDropActions?.classList.add('hidden');
    if (trDropTitleEl) trDropTitleEl.textContent = 'Drop any video or audio file, or click to browse';
    trFileMetaEl.textContent = 'No audio uploaded yet. Or load a video in Tab 1 and click Next: Transcript.';
    if (trSourcePreview) {
      trSourcePreview.pause();
      trSourcePreview.src = '';
    }
    trSourceBar?.classList.add('hidden');
    refreshTrStateUi();
  }

  async function loadTranscribeMedia(files) {
    const file = files?.[0];
    if (!file) return;
    const kind = classifyMediaFile(file);
    if (kind !== 'video' && kind !== 'audio') {
      showToast(`Unsupported file: ${file.name}. Select a video or audio file.`, 'error');
      return;
    }
    state.transcribeFile = file;
    if (kind === 'video') state.sourceVideoForStudio = file;

    // Immediately show selected state so shipping from Tab 1 gives instant visual feedback
    trDropZone?.classList.add('is-selected');
    trSelectedBadge?.classList.remove('hidden');
    trDropActions?.classList.remove('hidden');
    if (trDropTitleEl) trDropTitleEl.textContent = file.name;
    trFileMetaEl.textContent = `${formatFileSize(file.size)} — selected for offline transcription`;

    if (state.transcribeSourceUrl) {
      try { URL.revokeObjectURL(state.transcribeSourceUrl); } catch {}
      state.transcribeSourceUrl = null;
    }
    if (kind === 'audio' && trSourcePreview && trSourceBar) {
      state.transcribeSourceUrl = URL.createObjectURL(file);
      trSourcePreview.src = state.transcribeSourceUrl;
      trSourceBar.classList.remove('hidden');
    } else {
      trSourceBar?.classList.add('hidden');
    }
    updateMergeVideoBtn();
    refreshTrStateUi();

    try {
      const meta = kind === 'video' ? await inspectVideoFile(file) : await inspectAudioFile(file);
      state.transcribeMeta = meta;
      if (state.transcribeFile === file) {
        trFileMetaEl.textContent = `${formatFileSize(file.size)} • ${formatTime(meta.duration || 0)} — ready to transcribe`;
      }
    } catch {
      state.transcribeMeta = { duration: 0 };
    }
  }

  extractReplaceBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    extractFileInput?.click();
  });
  extractClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    clearExtractMedia();
  });
  trReplaceBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    trFileInput?.click();
  });
  trClearBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    clearTranscribeMedia();
  });

  bindDropZone(extractDropZone, extractFileInput, loadExtractMedia);
  bindDropZone(trDropZone, trFileInput, loadTranscribeMedia);

  // --- TAB 1: EXTRACT AUDIO ---
  extractRunBtn?.addEventListener('click', async () => {
    if (state.isBusy) return;
    if (!state.extractFile) {
      showToast('Select or drop a video file first.', 'warning');
      return;
    }
    const format = extractFormatSel.value;
    const bitrate = extractBitrateSel.value;
    const startSec = Math.max(0, Number(extractStartInput.value) || 0);
    const endRaw = extractEndInput.value.trim();
    const endSec = endRaw ? Number(endRaw) : null;

    if (endSec != null && (!Number.isFinite(endSec) || endSec <= startSec)) {
      showToast('End time must be greater than start time.', 'warning');
      return;
    }

    setBusy(true, 'ffmpeg');
    setStatus(true, 'Preparing FFmpeg audio extractor...', 8);
    try {
      const res = await extractAudioFromVideoFile(
        state.extractFile,
        {
          format: format === 'wav16k' ? 'wav' : format,
          mono16k: format === 'wav16k',
          startTime: startSec,
          endTime: endSec,
          bitrate,
          normalize: Boolean(extractNormCheck?.checked),
        },
        (pct) => setStatus(true, `Extracting ${format.toUpperCase()} locally...`, pct),
        (msg) => setStatus(true, msg, null)
      );

      if (state.extractOutput?.url) {
        try { URL.revokeObjectURL(state.extractOutput.url); } catch {}
      }
      const outFile = new File([res.blob], res.filename, { type: res.mime });
      const url = URL.createObjectURL(res.blob);
      state.extractOutput = { file: outFile, blob: res.blob, url, filename: res.filename, duration: res.duration };
      state.extractRunFileKey = getFileKey(state.extractFile);
      state.extractRunSig = getExtractSig();

      extractAudioPreview.src = url;
      extractResultMeta.textContent = `${res.filename} • ${formatTime(res.duration || 0)} • ${formatFileSize(res.blob.size)}`;
      refreshExtractStateUi();
      revealResultOnSmallScreen(extractResultCard);
      showToast('Audio extracted offline cleanly.', 'info');
    } catch (err) {
      showToast(err?.message || 'Failed to extract audio.', 'error');
    } finally {
      setBusy(false);
    }
  });

  extractDownloadBtn?.addEventListener('click', () => {
    if (!state.extractOutput) return;
    downloadBlobFile(state.extractOutput.blob, state.extractOutput.filename);
  });

  extractToTranscribeBtn?.addEventListener('click', () => {
    const file = state.extractOutput?.file || state.extractFile;
    if (!file) {
      showToast('Extract or select an audio/video file first.', 'warning');
      return;
    }
    switchTab('transcribe');
    loadTranscribeMedia([file]);
    showToast(`Sent ${file.name} to Extract Transcript tab.`, 'info');
  });

  extractToStudioBtn?.addEventListener('click', async () => {
    if (!state.extractOutput?.file) return;
    await onSendAudioToStudio?.(state.extractOutput.file);
  });

  // --- TAB 2: EXTRACT TRANSCRIPT ---
  function renderTranscriptChunks(chunks = []) {
    if (!trChunksList) return;
    trChunksSection?.classList.toggle('hidden', !chunks.length);
    if (!chunks.length) {
      trChunksList.innerHTML = '';
      return;
    }
    trChunksList.innerHTML = chunks
      .map((c) => {
        const s = formatTime(c.timestamp?.[0] ?? 0, true);
        const e = formatTime(c.timestamp?.[1] ?? 0, true);
        return `<div class="ai-chunk-row"><span class="ai-chunk-time">${s} – ${e}</span><span class="ai-chunk-txt"></span></div>`;
      })
      .join('');
    const rows = trChunksList.querySelectorAll('.ai-chunk-txt');
    chunks.forEach((c, idx) => {
      if (rows[idx]) rows[idx].textContent = c.text;
    });
  }

  trRunBtn?.addEventListener('click', async () => {
    if (state.isBusy) return;
    const sourceFile = state.transcribeFile || state.extractFile;
    if (!sourceFile) {
      showToast('Drop or select a video or audio file first.', 'warning');
      return;
    }
    if (!state.transcribeFile) {
      await loadTranscribeMedia([sourceFile]);
    }

    setBusy(true, 'ffmpeg');
    setStatus(true, 'Decoding audio track to 16kHz mono...', 5);
    try {
      const { pcm, duration } = await prepare16kMonoAudio(
        sourceFile,
        (pct) => setStatus(true, 'Decoding media audio...', pct),
        (msg) => setStatus(true, msg, null)
      );

      state.busySource = 'ai';
      setStatus(true, 'Loading Whisper AI model locally (cached offline after first download)...', 12);

      const res = await runAiWorkerTask(
        'transcribe',
        {
          audio: pcm,
          modelId: trModelSel.value,
          language: trLangSel.value,
          translateToEnglish: trTaskSel.value === 'translate',
        },
        [pcm.buffer],
        (partial) => {
          state.transcriptChunks = partial.chunks || [];
          state.transcriptText = partial.text || '';
          trTextArea.value = state.transcriptText;
          renderTranscriptChunks(state.transcriptChunks);
          trPanel?.classList.add('has-result');
          trResultCard.classList.remove('hidden');
        }
      );

      state.rawTranscriptText = res.text || '';
      state.transcriptText = res.text || '';
      state.transcriptChunks = res.chunks || [];
      state.trRunFileKey = getFileKey(sourceFile);
      state.trRunSig = getTrSig();
      trTextArea.value = state.transcriptText;
      renderTranscriptChunks(state.transcriptChunks);
      refreshTranscriptEditUi();
      refreshTrStateUi();
      revealResultOnSmallScreen(trResultCard);
      showToast(
        state.transcriptText
          ? `Transcript extracted (${formatTime(duration || res.duration || 0)}).`
          : 'Completed, but no spoken words were detected.',
        state.transcriptText ? 'info' : 'warning'
      );
    } catch (err) {
      showToast(err?.message || 'Transcription failed.', 'error');
    } finally {
      setBusy(false);
    }
  });

  function refreshTranscriptEditUi() {
    const current = (trTextArea?.value || '').trim();
    const raw = (state.rawTranscriptText || '').trim();
    const isModified = Boolean(raw && current !== raw);
    trEditedBadge?.classList.toggle('hidden', !isModified);
    trResetBtn?.classList.toggle('hidden', !isModified);
    trToTtsTimedBtn?.classList.toggle('hidden', !(state.transcriptChunks && state.transcriptChunks.length > 0));
  }

  trTextArea?.addEventListener('input', () => {
    state.transcriptText = trTextArea.value;
    refreshTranscriptEditUi();
  });

  trParagraphBtn?.addEventListener('click', () => {
    const txt = (trTextArea?.value || '').trim();
    if (!txt) {
      showToast('No transcript text to format yet.', 'warning');
      return;
    }
    const formatted = formatTextIntoParagraphs(txt, state.transcriptChunks);
    const paraCount = formatted.split(/\n\s*\n/).filter(Boolean).length;
    trTextArea.value = formatted;
    state.transcriptText = formatted;
    refreshTranscriptEditUi();
    showToast(
      paraCount > 1 ? `Separated into ${paraCount} readable paragraphs.` : 'Text is already concise.',
      'info'
    );
  });

  trResetBtn?.addEventListener('click', () => {
    if (!state.rawTranscriptText) return;
    trTextArea.value = state.rawTranscriptText;
    state.transcriptText = state.rawTranscriptText;
    refreshTranscriptEditUi();
    showToast('Restored original transcript.', 'info');
  });

  trCopyBtn?.addEventListener('click', async () => {
    const txt = (trTextArea.value || '').trim();
    if (!txt) {
      showToast('Nothing to copy yet.', 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(txt);
      showToast('Transcript copied to clipboard.', 'info');
    } catch {
      showToast('Clipboard permission blocked.', 'warning');
    }
  });

  function downloadTranscript(ext) {
    const txt = (trTextArea.value || '').trim();
    if (!txt && !state.transcriptChunks.length) {
      showToast('Generate a transcript first.', 'warning');
      return;
    }
    const base = (state.transcribeFile?.name || 'transcript').replace(/\.[^.]+$/, '');
    let content = txt;
    let mime = 'text/plain;charset=utf-8';
    const chunks = state.transcriptChunks.length
      ? state.transcriptChunks
      : [{ timestamp: [0, 5], text: txt }];
    if (ext === 'srt') {
      content = chunksToSrt(chunks);
    } else if (ext === 'vtt') {
      content = chunksToVtt(chunks);
      mime = 'text/vtt;charset=utf-8';
    }
    downloadBlobFile(new Blob([content], { type: mime }), `${base}.${ext}`);
  }

  trDlTxtBtn?.addEventListener('click', () => downloadTranscript('txt'));
  trDlSrtBtn?.addEventListener('click', () => downloadTranscript('srt'));
  trDlVttBtn?.addEventListener('click', () => downloadTranscript('vtt'));

  trToTtsBtn?.addEventListener('click', () => {
    const txt = (trTextArea.value || '').trim();
    if (!txt) {
      showToast('No transcript text available to send.', 'warning');
      return;
    }
    // Always ship current editor text (preserving any edits or paragraph breaks without stale chunk override)
    ttsScriptInput.value = txt;
    state.ttsCues = [];
    if (ttsTimedCheck) ttsTimedCheck.checked = false;
    refreshTimedTtsUi();
    refreshTtsStateUi();
    switchTab('tts');
    showToast('Sent transcript text to AI Voice Studio.', 'info');
  });

  trToTtsTimedBtn?.addEventListener('click', () => {
    const rawTxt = (state.rawTranscriptText || trTextArea.value || '').trim();
    if (!rawTxt || !state.transcriptChunks.length) {
      showToast('No timestamped transcript cues available.', 'warning');
      return;
    }
    ttsScriptInput.value = rawTxt;
    state.ttsCues = state.transcriptChunks.map((c) => ({
      startSec: Number(c.timestamp?.[0]) || 0,
      endSec: Number(c.timestamp?.[1]) || (Number(c.timestamp?.[0]) || 0) + 2,
      text: c.text,
    }));
    if (ttsTimedCheck) ttsTimedCheck.checked = true;
    refreshTimedTtsUi();
    refreshTtsStateUi();
    switchTab('tts');
    showToast('Sent timestamped transcript (.SRT sync) to AI Voice Studio.', 'info');
  });

  // --- TAB 3: AI AUDIO GENERATOR (TEXT / SRT -> AUDIO) ---
  function refreshTtsEngineUi() {
    const cfg = TTS_ENGINES.find((e) => e.id === ttsEngineSel.value) || TTS_ENGINES[0];
    const isKokoro = cfg.engine === 'kokoro';
    ttsVoiceGroup?.classList.toggle('hidden', !isKokoro);
    ttsSpeedGroup?.classList.toggle('hidden', !isKokoro);
    if (ttsHintEl) {
      ttsHintEl.textContent = isKokoro
        ? 'Studio English neural voices powered offline by Kokoro-82M. Paste text, load .txt, or import .srt/.vtt subtitles.'
        : 'Regional voice powered offline by Meta MMS VITS (~37 MB). Enter text in its native script (e.g. हिन्दी, العربية, Español, Français) for natural pronunciation.';
    }
  }

  function refreshTimedTtsUi() {
    const hasCues = state.ttsCues.length > 0;
    ttsTimedWrap?.classList.toggle('hidden', !hasCues);
    if (hasCues && ttsTimedInfo) {
      ttsTimedInfo.textContent = `Detected ${state.ttsCues.length} timestamped subtitle cues (places voice at original timing).`;
    }
  }

  function updateMergeVideoBtn() {
    ttsMergeVideoBtn?.classList.toggle('hidden', !state.sourceVideoForStudio);
  }

  ttsEngineSel?.addEventListener('change', refreshTtsEngineUi);
  ttsSpeedInput?.addEventListener('input', () => {
    if (ttsSpeedLabel) ttsSpeedLabel.textContent = `${Number(ttsSpeedInput.value).toFixed(2)}x`;
  });
  refreshTtsEngineUi();

  ttsParagraphBtn?.addEventListener('click', () => {
    const txt = (ttsScriptInput?.value || '').trim();
    if (!txt) {
      showToast('Enter or upload text first.', 'warning');
      return;
    }
    const formatted = formatTextIntoParagraphs(txt);
    const paraCount = formatted.split(/\n\s*\n/).filter(Boolean).length;
    ttsScriptInput.value = formatted;
    refreshTtsStateUi();
    showToast(
      paraCount > 1 ? `Separated into ${paraCount} readable paragraphs.` : 'Text is already concise.',
      'info'
    );
  });

  ttsUploadBtn?.addEventListener('click', () => ttsTextUploadInput?.click());
  ttsTextUploadInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    ttsTextUploadInput.value = '';
    try {
      const content = await file.text();
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.srt') || lower.endsWith('.vtt')) {
        const cues = parseSubtitleCues(content);
        if (cues.length) {
          state.ttsCues = cues;
          ttsScriptInput.value = cues.map((c) => c.text).join('\n');
          ttsTimedCheck.checked = true;
          refreshTimedTtsUi();
          refreshTtsStateUi();
          showToast(`Loaded ${cues.length} subtitle cues from ${file.name}.`, 'info');
          return;
        }
      }
      state.ttsCues = [];
      ttsScriptInput.value = content;
      refreshTimedTtsUi();
      refreshTtsStateUi();
      showToast(`Loaded text from ${file.name}.`, 'info');
    } catch {
      showToast(`Could not read ${file.name}.`, 'error');
    }
  });

  ttsScriptInput?.addEventListener('input', () => {
    const cues = parseSubtitleCues(ttsScriptInput.value);
    if (cues.length) {
      state.ttsCues = cues;
      refreshTimedTtsUi();
    } else if (state.ttsCues.length) {
      // User modified plain script after loading cues; clear stale cue timings so edits are spoken
      state.ttsCues = [];
      if (ttsTimedCheck) ttsTimedCheck.checked = false;
      refreshTimedTtsUi();
    }
    refreshTtsStateUi();
  });

  ttsRunBtn?.addEventListener('click', async () => {
    if (state.isBusy) return;
    const rawInput = (ttsScriptInput.value || '').trim();
    if (!rawInput) {
      showToast('Paste text, upload a .txt/.srt file, or send a transcript first.', 'warning');
      return;
    }

    const parsedInlineCues = parseSubtitleCues(rawInput);
    const activeCues =
      parsedInlineCues.length > 0 ? parsedInlineCues : state.ttsCues.length > 0 ? state.ttsCues : [];
    const useTimedCues = Boolean(ttsTimedCheck?.checked && activeCues.length > 0);
    const plainText = parsedInlineCues.length
      ? parsedInlineCues.map((c) => c.text).join('\n')
      : rawInput;

    const cfg = TTS_ENGINES.find((e) => e.id === ttsEngineSel.value) || TTS_ENGINES[0];

    setBusy(true, 'ai');
    setStatus(true, `Initializing ${cfg.engine === 'kokoro' ? 'Kokoro Voice AI' : 'Meta MMS Voice AI'} offline...`, 8);
    try {
      const res = await runAiWorkerTask('tts', {
        engine: cfg.engine,
        modelId: cfg.modelId,
        voice: ttsVoiceSel.value,
        speed: Number(ttsSpeedInput.value) || 1,
        text: plainText,
        timedCues: useTimedCues ? activeCues : null,
      });

      const wav = encodePcmChunksToWav([res.audio], res.sampleRate, 'ai-voiceover.wav');
      let finalBlob = wav.file;
      let finalFilename = `ai-voice-${cfg.engine}-${Date.now()}.wav`;

      if (ttsFormatSel.value === 'mp3') {
        state.busySource = 'ffmpeg';
        setStatus(true, 'Encoding AI voice to MP3 locally...', 85);
        finalBlob = await convertWavBlobToMp3(wav.file, '192k', (pct) => {
          setStatus(true, 'Encoding AI voice to MP3...', pct);
        });
        finalFilename = `ai-voice-${cfg.engine}-${Date.now()}.mp3`;
      }

      if (state.ttsOutput?.url) {
        try { URL.revokeObjectURL(state.ttsOutput.url); } catch {}
      }
      const mime = ttsFormatSel.value === 'mp3' ? 'audio/mpeg' : 'audio/wav';
      const outFile = new File([finalBlob], finalFilename, { type: mime });
      const url = URL.createObjectURL(finalBlob);
      state.ttsOutput = {
        file: outFile,
        blob: finalBlob,
        url,
        filename: finalFilename,
        duration: wav.duration,
        sampleRate: res.sampleRate,
      };
      state.ttsRunSig = getTtsSig();

      ttsAudioPreview.src = url;
      ttsResultMeta.textContent = `${finalFilename} • ${formatTime(wav.duration || 0)} • ${res.sampleRate} Hz • ${formatFileSize(finalBlob.size)}`;
      refreshTtsStateUi();
      revealResultOnSmallScreen(ttsResultCard);
      updateMergeVideoBtn();
      showToast('AI voice generated 100% offline.', 'info');
    } catch (err) {
      showToast(err?.message || 'AI voice generation failed.', 'error');
    } finally {
      setBusy(false);
    }
  });

  ttsDownloadBtn?.addEventListener('click', () => {
    if (!state.ttsOutput) return;
    downloadBlobFile(state.ttsOutput.blob, state.ttsOutput.filename);
  });

  ttsToStudioBtn?.addEventListener('click', async () => {
    if (!state.ttsOutput?.file) return;
    await onSendAudioToStudio?.(state.ttsOutput.file);
  });

  ttsMergeVideoBtn?.addEventListener('click', async () => {
    if (!state.ttsOutput?.file || !state.sourceVideoForStudio) return;
    await onSendVideoAndAudioToStudio?.(state.sourceVideoForStudio, state.ttsOutput.file);
  });

  singletonController = {
    openWithFiles(files = []) {
      const list = Array.from(files || []);
      if (!list.length) return;
      const first = list[0];
      const lower = first.name.toLowerCase();
      if (lower.endsWith('.txt') || lower.endsWith('.srt') || lower.endsWith('.vtt')) {
        switchTab('tts');
        first.text().then((content) => {
          if (lower.endsWith('.srt') || lower.endsWith('.vtt')) {
            const cues = parseSubtitleCues(content);
            if (cues.length) {
              state.ttsCues = cues;
              ttsScriptInput.value = cues.map((c) => c.text).join('\n');
              ttsTimedCheck.checked = true;
              refreshTimedTtsUi();
              refreshTtsStateUi();
              return;
            }
          }
          state.ttsCues = [];
          ttsScriptInput.value = content;
          refreshTimedTtsUi();
          refreshTtsStateUi();
        });
        return;
      }
      const kind = classifyMediaFile(first);
      if (kind === 'audio') {
        loadTranscribeMedia([first]);
        switchTab('transcribe');
      } else if (kind === 'video') {
        loadExtractMedia([first]);
        loadTranscribeMedia([first]);
        switchTab('extract');
      } else {
        showToast(`Unsupported file: ${first.name}`, 'error');
      }
    },
    reset() {
      if (state.isBusy) {
        state.activeJobId++;
        if (state.busySource === 'ffmpeg') cancelFFmpeg();
      }
      setBusy(false);
      extractAudioPreview?.pause();
      trSourcePreview?.pause();
      ttsAudioPreview?.pause();
    },
  };

  return singletonController;
}
