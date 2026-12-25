import './style.css';
import { initClassicLegacyMode } from './classicLegacy.js';
import {
  captureVideoFrameAt,
  classifyMediaFile,
  encodePcmChunksToWav,
  extractAudioWaveform,
  formatFileSize,
  formatTime,
  getClipEffectiveDuration,
  getStudioTimelineLayout,
  inspectAudioFile,
  inspectImageFile,
  inspectVideoFile,
  makeEven,
  parseTime,
} from './mediaUtils.js';
import { TimelinePreviewPlayer } from './previewPlayer.js';
import { StudioTimeline } from './studioTimeline.js';
import { cancelFFmpeg, exportAudioOnly, exportProject } from './videoProcessor.js';

document.addEventListener('DOMContentLoaded', () => {
  // --- Mode & Core DOM Refs ---
  const uploadZone = document.getElementById('upload-zone');
  const studioModeCard = document.getElementById('studio-mode-card');
  const classicModeCard = document.getElementById('classic-mode-card');
  const aiModeCard = document.getElementById('ai-mode-card');
  const studioUploadBtn = document.getElementById('studio-upload-btn');
  const openEmptyStudioBtn = document.getElementById('open-empty-studio-btn');
  const classicUploadBtn = document.getElementById('classic-upload-btn');
  const aiOpenBtn = document.getElementById('ai-open-btn');

  const studioFileInput = document.getElementById('studio-file-input');
  const fileInput = document.getElementById('file-input');

  const studioWorkspace = document.getElementById('studio-workspace');
  const workspace = document.getElementById('editor-workspace');
  const aiWorkspace = document.getElementById('ai-workspace');
  const resultWorkspace = document.getElementById('result-workspace');
  const topbarStudioActions = document.getElementById('topbar-studio-actions');
  const projectSummaryPill = document.getElementById('project-summary-pill');
  const editAgainBtn = document.getElementById('edit-again-btn');

  // Studio Stage & Transport
  const studioVideo = document.getElementById('studio-video');
  const studioImage = document.getElementById('studio-image');
  const studioMediaWrapper = document.getElementById('studio-media-wrapper');
  const studioCropFrame = document.getElementById('studio-crop-frame');
  const studioTransformLayer = document.getElementById('studio-transform-layer');
  const studioRedactBox = document.getElementById('studio-redact-box');
  const studioTextOverlay = document.getElementById('studio-text-overlay');
  const studioCropCanvas = document.getElementById('studio-crop-canvas');
  const studioCropDoneBar = document.getElementById('studio-crop-done-bar');
  const studioCropDonePillBtn = document.getElementById('st-crop-done-pill-btn');

  const studioRestartBtn = document.getElementById('studio-restart-btn');
  const studioBack5Btn = document.getElementById('studio-back5-btn');
  const studioPlayBtn = document.getElementById('studio-play-btn');
  const studioPlaySvg = document.getElementById('studio-play-svg');
  const studioPauseSvg = document.getElementById('studio-pause-svg');
  const studioFwd5Btn = document.getElementById('studio-fwd5-btn');
  const studioTimeReadout = document.getElementById('studio-time-readout');
  const studioActiveBadge = document.getElementById('studio-active-badge');
  const studioMuteOrigBtn = document.getElementById('studio-mute-orig-btn');
  const studioMuteOrigLabel = document.getElementById('studio-mute-orig-label');
  const studioEnableAudioBtn = document.getElementById('studio-enable-audio-btn');
  const studioRecordBtn = document.getElementById('studio-record-btn');
  const studioRecordLabel = document.getElementById('studio-record-label');
  const studioRecArmedHint = document.getElementById('studio-rec-armed-hint');
  const studioPauseVideoOnlyBtn = document.getElementById('studio-pause-video-only-btn');
  const studioPauseBothBtn = document.getElementById('studio-pause-both-btn');
  const studioCancelRecBtn = document.getElementById('studio-cancel-rec-btn');
  const studioRecordStatus = document.getElementById('studio-record-status');
  const studioBinRecordBtn = document.getElementById('studio-bin-record-btn');
  const studioVideoTrackMuteBtn = document.getElementById('studio-video-track-mute-btn');

  // Collapsible Drawer & Lightweight Context Menu
  const studioDrawerEl = document.getElementById('studio-context-popover');
  const studioPopoverCloseBtn = document.getElementById('studio-popover-close');
  const studioFxPopoverBtn = document.getElementById('studio-fx-popover-btn');
  const studioCtxMenuEl = document.getElementById('studio-ctx-menu');

  // Result & Processing Refs
  const resultVideo = document.getElementById('result-video');
  const resultAudio = document.getElementById('result-audio');
  const resultMeta = document.getElementById('result-meta');
  const downloadBtn = document.getElementById('download-btn');
  const backToEditorBtn = document.getElementById('back-to-editor-btn');
  const continueEditingBtn = document.getElementById('continue-editing-btn');

  const processingOverlay = document.getElementById('processing-overlay');
  const progressStatus = document.getElementById('progress-status');
  const progressBarFill = document.getElementById('progress-bar-fill');
  const progressText = document.getElementById('progress-text');
  const cancelProcessingBtn = document.getElementById('cancel-processing-btn');
  const toastContainer = document.getElementById('toast-container');

  function showToast(message, type = 'warning', durationMs = type === 'error' ? 5500 : 4200) {
    if (!toastContainer || !message) return;
    while (toastContainer.children.length >= 4) {
      toastContainer.firstElementChild?.remove();
    }
    const toast = document.createElement('div');
    toast.className = `toast-item toast-${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

    const icon = type === 'error' ? '❌' : type === 'info' ? 'ℹ️' : '⚠️';
    toast.innerHTML = `
      <span class="toast-icon" aria-hidden="true">${icon}</span>
      <span class="toast-msg"></span>
      <button type="button" class="toast-close" aria-label="Dismiss notification">✕</button>
    `;
    toast.querySelector('.toast-msg').textContent = String(message);

    let timerId = null;
    const dismiss = () => {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (!toast.isConnected || toast.classList.contains('is-closing')) return;
      toast.classList.add('is-closing');
      setTimeout(() => toast.remove(), 200);
    };

    toast.querySelector('.toast-close').addEventListener('click', dismiss);
    toastContainer.appendChild(toast);
    if (durationMs > 0) {
      timerId = setTimeout(dismiss, durationMs);
    }
  }

  // --- Shared Studio Project State ---
  let nextUid = 1;
  const uid = () => nextUid++;

  const createDefaultClipCrop = () => ({
    enabled: false,
    mode: 'keep',
    redactStyle: 'color',
    color: '#000000',
    aspect: 'free',
    boxNorm: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  });

  const ensureClipCrop = (clip) => {
    if (!clip) return createDefaultClipCrop();
    if (!clip.crop) clip.crop = createDefaultClipCrop();
    if (!clip.crop.boxNorm) clip.crop.boxNorm = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    return clip.crop;
  };

  const createInitialProject = () => ({
    useTimelinePositions: true,
    clips: [],
    audioTracks: [],
    audioLanes: [{ id: uid(), name: 'Audio 1', muted: false }],
    audio: {
      muteOriginalAudio: false,
      originalVolume: 1,
    },
    colorAdjust: {
      preset: 'none',
      brightness: 0,
      contrast: 1,
      saturation: 1,
    },
    textOverlay: {
      enabled: false,
      text: '',
      fontSize: 42,
      color: '#ffffff',
      bgColor: '#000000',
      bgOpacity: 0.55,
      xPercent: 50,
      yPercent: 85,
      bold: true,
      shadow: true,
    },
    settings: {
      resolution: 'auto',
      transition: 'none',
      transitionDuration: 0.5,
      crf: 18,
      fadeIn: 0,
      fadeOut: 0,
    },
  });

  let editorMode = null; // 'studio' | 'classic' | null
  let project = createInitialProject();
  let mediaBin = [];
  let selectedClipId = null;
  let selectedAudioTrackId = null;
  let selectedAudioLaneId = project.audioLanes[0]?.id || null;
  let studioCropEditActive = false;
  let studioInspectorTab = 'selection';

  // History (Undo/Redo) & Clipboard State (Director's Cut Studio Only)
  let undoStack = [];
  let redoStack = [];
  let pendingDragSnapshot = null;
  let lastUndoCoalesce = { key: null, ts: 0 };
  let studioClipboard = null; // { kind: 'video'|'audio', data }

  function cloneAudioTrack(t) {
    return {
      ...t,
      waveform: Array.isArray(t.waveform) ? [...t.waveform] : t.waveform || null,
    };
  }

  function cloneAudioTracks(tracks) {
    return (tracks || []).map(cloneAudioTrack);
  }

  function captureStudioSnapshot() {
    return {
      project: {
        useTimelinePositions: project.useTimelinePositions,
        clips: cloneClipsForSnapshot(project.clips),
        audioTracks: cloneAudioTracks(project.audioTracks),
        audioLanes: (project.audioLanes || []).map((l) => ({ ...l })),
        audio: { ...project.audio },
        colorAdjust: { ...project.colorAdjust },
        textOverlay: { ...project.textOverlay },
        settings: { ...project.settings },
      },
      selectedClipId,
      selectedAudioTrackId,
      selectedAudioLaneId,
    };
  }

  function getSnapshotSignature(snap) {
    if (!snap?.project) return '';
    return JSON.stringify({
      selectedClipId: snap.selectedClipId,
      selectedAudioTrackId: snap.selectedAudioTrackId,
      selectedAudioLaneId: snap.selectedAudioLaneId,
      clips: snap.project.clips.map((c) => ({
        id: c.id,
        type: c.type,
        timelineStart: c.timelineStart,
        trimStart: c.trimStart,
        trimEnd: c.trimEnd,
        duration: c.duration,
        muted: c.muted,
        volume: c.volume,
        speed: c.speed,
        rotation: c.rotation,
        flipH: c.flipH,
        flipV: c.flipV,
        fitMode: c.fitMode,
        locked: c.locked,
        cutRegions: c.cutRegions,
        crop: c.crop,
      })),
      audioTracks: snap.project.audioTracks.map((t) => ({
        id: t.id,
        laneId: t.laneId,
        startOffset: t.startOffset,
        trimStart: t.trimStart,
        trimEnd: t.trimEnd,
        duration: t.duration,
        enabled: t.enabled,
        volume: t.volume,
        fadeIn: t.fadeIn,
        fadeOut: t.fadeOut,
        loop: t.loop,
        fitToVideo: t.fitToVideo,
        locked: t.locked,
      })),
      audioLanes: snap.project.audioLanes,
      audio: snap.project.audio,
      colorAdjust: snap.project.colorAdjust,
      textOverlay: snap.project.textOverlay,
      settings: snap.project.settings,
    });
  }

  function pushSnapshotToUndo(snap) {
    undoStack.push(snap);
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function recordUndoCheckpoint(coalesceKey = null) {
    const now = performance.now();
    if (
      coalesceKey &&
      lastUndoCoalesce.key === coalesceKey &&
      now - lastUndoCoalesce.ts < 650 &&
      undoStack.length > 0
    ) {
      lastUndoCoalesce.ts = now;
      return;
    }
    lastUndoCoalesce = { key: coalesceKey, ts: now };
    pushSnapshotToUndo(captureStudioSnapshot());
  }

  function pushSnapshotIfChanged(beforeSnap) {
    if (!beforeSnap) return;
    if (getSnapshotSignature(beforeSnap) !== getSnapshotSignature(captureStudioSnapshot())) {
      lastUndoCoalesce = { key: null, ts: 0 };
      pushSnapshotToUndo(beforeSnap);
    }
  }

  function restoreStudioSnapshot(snap) {
    if (!snap?.project) return;
    project = {
      useTimelinePositions: snap.project.useTimelinePositions,
      clips: cloneClipsForSnapshot(snap.project.clips),
      audioTracks: cloneAudioTracks(snap.project.audioTracks),
      audioLanes: snap.project.audioLanes.map((l) => ({ ...l })),
      audio: { ...snap.project.audio },
      colorAdjust: { ...snap.project.colorAdjust },
      textOverlay: { ...snap.project.textOverlay },
      settings: { ...snap.project.settings },
    };
    selectedClipId = snap.selectedClipId;
    selectedAudioTrackId = snap.selectedAudioTrackId;
    selectedAudioLaneId = snap.selectedAudioLaneId;
    hideStudioContextMenu();
    setStudioCropEdit(false);
    refreshStudioUI();
  }

  function undoStudioAction() {
    if (!undoStack.length) {
      showToast('Nothing to undo.', 'info', 2000);
      return false;
    }
    const prev = undoStack.pop();
    redoStack.push(captureStudioSnapshot());
    restoreStudioSnapshot(prev);
    showToast('Undone.', 'info', 1600);
    return true;
  }

  function redoStudioAction() {
    if (!redoStack.length) {
      showToast('Nothing to redo.', 'info', 2000);
      return false;
    }
    const next = redoStack.pop();
    undoStack.push(captureStudioSnapshot());
    if (undoStack.length > 60) undoStack.shift();
    restoreStudioSnapshot(next);
    showToast('Redone.', 'info', 1600);
    return true;
  }

  function requireStudioSelection(need = 'any', actionDesc = 'perform this action') {
    const clip = getSelectedClip();
    const track = getSelectedAudioTrack();
    if (need === 'any') {
      if (!clip && !track) {
        showToast(`Please select a video or audio clip first to ${actionDesc}.`, 'warning');
        return null;
      }
      return { clip, track };
    }
    if (need === 'visual') {
      if (!clip) {
        showToast(`Please select a video or image clip first to ${actionDesc}.`, 'warning');
        return null;
      }
      return { clip, track: null };
    }
    if (need === 'video') {
      if (!clip) {
        showToast(`Please select a video clip first to ${actionDesc}.`, 'warning');
        return null;
      }
      if (clip.type !== 'video') {
        showToast(`Please select a video clip (not an image) to ${actionDesc}.`, 'warning');
        return null;
      }
      return { clip, track: null };
    }
    if (need === 'audio') {
      if (!track) {
        showToast(`Please select an audio clip first to ${actionDesc}.`, 'warning');
        return null;
      }
      return { clip: null, track };
    }
    if (need === 'audio-or-video-sound') {
      if (!clip && !track) {
        showToast(`Please select a video or audio clip first to ${actionDesc}.`, 'warning');
        return null;
      }
      if (clip && clip.type !== 'video' && !track) {
        showToast(`Images have no audio — select a video or audio clip to ${actionDesc}.`, 'warning');
        return null;
      }
      return { clip, track };
    }
    return { clip, track };
  }

  let currentResultBlob = null;
  let currentResultType = 'video';
  let currentResultUrl = '';

  // Synced Voiceover Recording State (Director's Cut Studio Only)
  let recordState = 'idle'; // 'idle' | 'armed' | 'recording' | 'paused'
  let recordingStream = null;
  let recAudioCtx = null;
  let recSourceNode = null;
  let recProcessorNode = null;
  let recSilentGain = null;
  let pcmChunks = [];
  let totalCapturedSamples = 0;
  let recordStartOffset = 0;
  let recordTimerId = null;
  let prevMuteBeforeRecord = null;
  let voiceoverCounter = 1;
  let recVideoHoldActive = false;
  let recVideoHoldStartSample = 0;
  let recVideoHoldTimelineTime = 0;
  let pendingHoldPromise = null;
  let ignoreNextPauseForRec = false;
  let recTakePreHoldSnapshot = null;

  // --- Classic Original Workspace Instance (100% pure v1 Crop & Trim) ---
  function setProgress(percent) {
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    progressBarFill.style.width = `${pct}%`;
    progressText.textContent = `${pct}%`;
  }
  function setStatus(msg) {
    if (msg) progressStatus.textContent = msg;
  }
  async function showProcessing(initialStatus = 'Processing...') {
    if (recordState !== 'idle') await cancelVoiceRecording();
    studioPlayer.pause();
    processingOverlay.classList.remove('hidden');
    setStatus(initialStatus);
    setProgress(0);
  }
  function hideProcessing() {
    processingOverlay.classList.add('hidden');
  }
  cancelProcessingBtn.addEventListener('click', () => {
    cancelFFmpeg();
    hideProcessing();
  });

  const classicLegacy = initClassicLegacyMode({
    onEntered: () => enterMode('classic'),
    onShowProcessing: () => showProcessing('Processing Video...'),
    onHideProcessing: hideProcessing,
    onProgress: setProgress,
    onShowResult: (blob) => showResult(blob, 'video'),
    onNotify: (msg, type) => showToast(msg, type),
  });

  // --- Studio Timeline Player ---
  const studioPlayer = new TimelinePreviewPlayer({
    videoEl: studioVideo,
    imageEl: studioImage,
    mediaWrapperEl: studioMediaWrapper,
    cropFrameEl: studioCropFrame,
    transformLayerEl: studioTransformLayer,
    redactBoxEl: studioRedactBox,
    textOverlayEl: studioTextOverlay,
    onTimeUpdate: (cur, total, activeItem) => {
      if (editorMode !== 'studio') return;
      studioTimeReadout.textContent = `${formatTime(cur, true)} / ${formatTime(total, true)}`;
      studioTimeline.setPlayheadTime(cur);
      studioActiveBadge.textContent = activeItem
        ? activeItem.clip.type === 'image'
          ? 'Image'
          : 'Video'
        : project.clips.length
        ? 'Empty Gap'
        : 'Empty';
    },
    onPlayStateChange: (playing) => {
      if (editorMode !== 'studio') return;
      studioPlaySvg.classList.toggle('hidden', playing);
      studioPauseSvg.classList.toggle('hidden', !playing);
      handlePlaybackStateForRecording(playing);
    },
    onClipChange: () => {
      if (editorMode !== 'studio') return;
      if (studioCropEditActive) {
        studioCropCtrl.syncFromClip();
        studioCropCtrl.draw();
      }
    },
    onPlaybackEnded: () => {
      if (editorMode === 'studio') handleRecordingPlaybackEnd();
    },
    onAudioBlocked: (blocked) => {
      studioEnableAudioBtn?.classList.toggle('hidden', !blocked);
    },
  });

  function getSelectedClip() {
    if (!project.clips.length || !selectedClipId) return null;
    return project.clips.find((c) => c.id === selectedClipId) || null;
  }

  function getSelectedAudioTrack() {
    if (!selectedAudioTrackId) return null;
    return project.audioTracks.find((t) => t.id === selectedAudioTrackId) || null;
  }

  // --- Interactive Crop Box Overlay Controller ---
  function createCropCanvasController({ canvasEl, wrapperEl, player, isEditingActive, onBoxUpdated }) {
    let box = { x: 60, y: 40, w: 200, h: 150 };
    let dragging = false;
    let resizing = false;
    let drawingNew = false;
    let handle = '';
    let startX = 0;
    let startY = 0;
    let newX = 0;
    let newY = 0;
    let initBox = null;

    const getFrame = () => {
      const clip = getSelectedClip();
      if (clip) player.layoutMediaFrame(clip);
      const fr = player.getFrameViewportRect();
      if (fr.w > 0 && fr.h > 0) return fr;
      return {
        x: 0,
        y: 0,
        w: canvasEl.width || 640,
        h: canvasEl.height || 360,
        orientedW: clip?.width || 1280,
        orientedH: clip?.height || 720,
      };
    };

    const syncFromClip = () => {
      const clip = getSelectedClip();
      if (!clip) return;
      const crop = ensureClipCrop(clip);
      const frame = getFrame();
      const b = crop.boxNorm;
      box = {
        x: frame.x + b.x * frame.w,
        y: frame.y + b.y * frame.h,
        w: Math.max(20, b.w * frame.w),
        h: Math.max(20, b.h * frame.h),
      };
    };

    const commitToClip = () => {
      const clip = getSelectedClip();
      if (!clip) return;
      const crop = ensureClipCrop(clip);
      const frame = getFrame();
      const nx = Math.max(0, Math.min(0.96, (box.x - frame.x) / frame.w));
      const ny = Math.max(0, Math.min(0.96, (box.y - frame.y) / frame.h));
      const nw = Math.max(0.04, Math.min(1 - nx, box.w / frame.w));
      const nh = Math.max(0.04, Math.min(1 - ny, box.h / frame.h));
      crop.boxNorm = { x: nx, y: ny, w: nw, h: nh };
      player.applyStageVisuals(clip);
    };

    const clear = () => {
      canvasEl.getContext('2d').clearRect(0, 0, canvasEl.width, canvasEl.height);
    };

    const draw = () => {
      if (!isEditingActive()) {
        clear();
        return;
      }
      const ctx = canvasEl.getContext('2d');
      ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
      ctx.fillStyle = 'rgba(0,0,0,0.58)';
      ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);
      ctx.clearRect(box.x, box.y, box.w, box.h);

      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(box.x + box.w / 3, box.y);
      ctx.lineTo(box.x + box.w / 3, box.y + box.h);
      ctx.moveTo(box.x + (box.w / 3) * 2, box.y);
      ctx.lineTo(box.x + (box.w / 3) * 2, box.y + box.h);
      ctx.moveTo(box.x, box.y + box.h / 3);
      ctx.lineTo(box.x + box.w, box.y + box.h / 3);
      ctx.moveTo(box.x, box.y + (box.h / 3) * 2);
      ctx.lineTo(box.x + box.w, box.y + (box.h / 3) * 2);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(box.x, box.y, box.w, box.h);

      ctx.fillStyle = '#06b6d4';
      const hs = 5;
      [
        { x: box.x - hs, y: box.y - hs },
        { x: box.x + box.w / 2 - hs, y: box.y - hs },
        { x: box.x + box.w - hs, y: box.y - hs },
        { x: box.x - hs, y: box.y + box.h / 2 - hs },
        { x: box.x + box.w - hs, y: box.y + box.h / 2 - hs },
        { x: box.x - hs, y: box.y + box.h - hs },
        { x: box.x + box.w / 2 - hs, y: box.y + box.h - hs },
        { x: box.x + box.w - hs, y: box.y + box.h - hs },
      ].forEach((h) => {
        ctx.fillRect(h.x, h.y, 10, 10);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.strokeRect(h.x, h.y, 10, 10);
      });
    };

    const updateSize = () => {
      if (!wrapperEl) return;
      const rect = wrapperEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      canvasEl.width = rect.width;
      canvasEl.height = rect.height;
      const clip = getSelectedClip();
      if (clip) player.layoutMediaFrame(clip);
      if (isEditingActive()) {
        syncFromClip();
        draw();
      } else {
        clear();
      }
    };

    const setAspect = (aspectStr) => {
      const clip = getSelectedClip();
      if (!clip) return;
      const crop = ensureClipCrop(clip);
      crop.aspect = aspectStr;
      crop.enabled = true;
      if (aspectStr !== 'free') {
        const [a, b] = aspectStr.split(':').map(Number);
        const ratio = a > 0 && b > 0 ? a / b : null;
        const frame = getFrame();
        if (ratio && frame.w > 20 && frame.h > 20) {
          let w = frame.w * 0.78;
          let h = w / ratio;
          if (h > frame.h * 0.88) {
            h = frame.h * 0.88;
            w = h * ratio;
          }
          box = { x: frame.x + (frame.w - w) / 2, y: frame.y + (frame.h - h) / 2, w, h };
          commitToClip();
        }
      }
      draw();
      onBoxUpdated?.(clip);
    };

    const hoverRegion = (mx, my) => {
      const hit = 14;
      const { x: cx, y: cy, w: cw, h: ch } = box;
      const near = (x, y) => Math.abs(x - mx) < hit && Math.abs(y - my) < hit;
      if (near(cx, cy)) return 'tl';
      if (near(cx + cw, cy)) return 'tr';
      if (near(cx, cy + ch)) return 'bl';
      if (near(cx + cw, cy + ch)) return 'br';
      if (near(cx + cw / 2, cy)) return 't';
      if (near(cx + cw / 2, cy + ch)) return 'b';
      if (near(cx, cy + ch / 2)) return 'l';
      if (near(cx + cw, cy + ch / 2)) return 'r';
      if (mx > cx && mx < cx + cw && my > cy && my < cy + ch) return 'inside';
      return null;
    };

    canvasEl.addEventListener('mousemove', (e) => {
      if (dragging || resizing || drawingNew) return;
      const rect = canvasEl.getBoundingClientRect();
      const reg = hoverRegion(e.clientX - rect.left, e.clientY - rect.top);
      canvasEl.style.cursor =
        reg === 'tl' || reg === 'br'
          ? 'nwse-resize'
          : reg === 'tr' || reg === 'bl'
          ? 'nesw-resize'
          : reg === 't' || reg === 'b'
          ? 'ns-resize'
          : reg === 'l' || reg === 'r'
          ? 'ew-resize'
          : reg === 'inside'
          ? 'move'
          : 'crosshair';
    });

    canvasEl.addEventListener('mousedown', (e) => {
      if (!isEditingActive()) return;
      const rect = canvasEl.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const reg = hoverRegion(mx, my);
      if (reg === 'inside') dragging = true;
      else if (reg) {
        resizing = true;
        handle = reg;
      } else {
        drawingNew = true;
        newX = mx;
        newY = my;
        box = { x: mx, y: my, w: 0, h: 0 };
      }
      startX = mx;
      startY = my;
      initBox = { ...box };
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging && !resizing && !drawingNew) return;
      const rect = canvasEl.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const frame = getFrame();
      const dx = mx - startX;
      const dy = my - startY;

      if (drawingNew) {
        box.w = Math.max(20, Math.abs(mx - newX));
        box.h = Math.max(20, Math.abs(my - newY));
        box.x = Math.max(frame.x, Math.min(mx, newX));
        box.y = Math.max(frame.y, Math.min(my, newY));
        box.w = Math.min(box.w, frame.x + frame.w - box.x);
        box.h = Math.min(box.h, frame.y + frame.h - box.y);
      } else if (dragging) {
        box.x = Math.max(frame.x, Math.min(initBox.x + dx, frame.x + frame.w - box.w));
        box.y = Math.max(frame.y, Math.min(initBox.y + dy, frame.y + frame.h - box.h));
      } else if (resizing) {
        const minX = frame.x;
        const maxX = frame.x + frame.w;
        const minY = frame.y;
        const maxY = frame.y + frame.h;
        if (handle.includes('l')) {
          const nx = Math.max(minX, Math.min(initBox.x + initBox.w - 20, initBox.x + dx));
          box.w = initBox.x + initBox.w - nx;
          box.x = nx;
        }
        if (handle.includes('r')) {
          box.w = Math.max(20, Math.min(maxX - box.x, initBox.w + dx));
        }
        if (handle.includes('t')) {
          const ny = Math.max(minY, Math.min(initBox.y + initBox.h - 20, initBox.y + dy));
          box.h = initBox.y + initBox.h - ny;
          box.y = ny;
        }
        if (handle.includes('b')) {
          box.h = Math.max(20, Math.min(maxY - box.y, initBox.h + dy));
        }
      }
      draw();
    });

    window.addEventListener('mouseup', () => {
      if (!dragging && !resizing && !drawingNew) return;
      dragging = false;
      resizing = false;
      drawingNew = false;
      handle = '';
      if (box.w < 20) box.w = 20;
      if (box.h < 20) box.h = 20;
      const clip = getSelectedClip();
      if (clip) ensureClipCrop(clip).enabled = true;
      commitToClip();
      draw();
      onBoxUpdated?.(clip);
    });

    return { syncFromClip, draw, clear, updateSize, setAspect };
  }

  const studioCropCtrl = createCropCanvasController({
    canvasEl: studioCropCanvas,
    wrapperEl: studioMediaWrapper,
    player: studioPlayer,
    isEditingActive: () => editorMode === 'studio' && studioCropEditActive,
    onBoxUpdated: () => {
      recordUndoCheckpoint('crop-box');
      renderStudioInspector();
      studioTimeline.render();
    },
  });

  window.addEventListener('resize', () => {
    if (editorMode === 'studio') {
      studioCropCtrl.updateSize();
      studioTimeline.render();
    }
  });

  // --- Lightweight Right-Click Context Menu & Collapsible Drawer ---
  function closeStudioDrawer() {
    studioDrawerEl?.classList.add('hidden');
  }

  function openStudioDrawer(tab = 'selection') {
    if (editorMode !== 'studio' || !studioDrawerEl) return;
    hideStudioContextMenu();
    studioInspectorTab = tab;
    syncStudioInspectorTabs();
    renderStudioInspector();
    renderStudioProjectPane();
    studioDrawerEl.classList.remove('hidden');
    setTimeout(() => studioCropCtrl.updateSize(), 30);
  }

  function hideStudioContextMenu() {
    studioCtxMenuEl?.classList.add('hidden');
  }

  function openStudioContextMenu(kind, id, clientX, clientY) {
    if (!studioCtxMenuEl || editorMode !== 'studio') return;
    const clip = kind === 'video' ? project.clips.find((c) => c.id === id) : null;
    const track = kind === 'audio' ? project.audioTracks.find((t) => t.id === id) : null;
    if (!clip && !track) return;

    const items = [];
    if (clip) {
      items.push({ action: 'copy', label: '⧉ Copy (Ctrl+C)' });
      items.push({ action: 'split', label: '✂ Split at Playhead' });
      items.push({ action: 'gap', label: '+ Insert 2s Empty Space' });
      if (clip.type === 'video') {
        items.push({
          action: 'freeze-audio',
          label: clip.muted ? '🔊 Unmute Clip Audio' : '❄ Freeze / Mute Clip Audio',
        });
        items.push({ action: 'freeze-frame', label: '❄ Freeze Frame Hold' });
      }
      items.push({ action: 'crop-box', label: '⛶ Draw Crop / Redact Box' });
      items.push({ action: 'lock', label: clip.locked ? '🔓 Unlock Clip' : '🔒 Lock Position' });
      items.push({ divider: true });
      items.push({
        action: 'open-details',
        label: '⚙ Start Point, Trim & Details…',
        primary: true,
      });
      items.push({ action: 'delete', label: '🗑 Delete Clip', danger: true });
    } else if (track) {
      items.push({ action: 'copy', label: '⧉ Copy Audio (Ctrl+C)' });
      items.push({ action: 'split', label: '✂ Split at Playhead' });
      items.push({ action: 'gap', label: '+ 2s Silence Gap After' });
      items.push({
        action: 'freeze-audio',
        label: track.enabled === false ? '🔊 Unfreeze / Unmute Audio' : '❄ Freeze / Mute Audio',
      });
      items.push({ action: 'lock', label: track.locked ? '🔓 Unlock Audio' : '🔒 Lock Position' });
      items.push({ divider: true });
      items.push({
        action: 'open-details',
        label: '⚙ Start Point, Trim & Volume…',
        primary: true,
      });
      items.push({ action: 'delete', label: '🗑 Remove Audio', danger: true });
    }

    studioCtxMenuEl.innerHTML = '';
    items.forEach((it) => {
      if (it.divider) {
        const div = document.createElement('div');
        div.className = 'ctx-divider';
        studioCtxMenuEl.appendChild(div);
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctx-item${it.primary ? ' ctx-item-primary' : ''}${it.danger ? ' ctx-item-danger' : ''}`;
      btn.dataset.ctx = it.action;
      btn.textContent = it.label;
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        hideStudioContextMenu();
        if (it.action === 'copy') {
          copyStudioSelection();
        } else if (it.action === 'split') {
          if (kind === 'audio') {
            if (!splitAudioAtPlayhead()) {
              showToast('Move the playhead inside the selected audio clip to split it.', 'warning');
            }
          } else {
            if (splitVideoAtPlayhead()) refreshStudioUI();
            else showToast('Move the playhead inside the selected clip to split it.', 'warning');
          }
        } else if (it.action === 'gap') {
          if (kind === 'audio') insertAudioSilenceGapAtPlayhead(2);
          else insertEmptySpaceAtPlayhead(2);
        } else if (it.action === 'freeze-audio') {
          recordUndoCheckpoint();
          if (track) track.enabled = track.enabled === false;
          else if (clip?.type === 'video') clip.muted = !clip.muted;
          refreshStudioUI();
        } else if (it.action === 'freeze-frame') {
          await freezeFrameAtPlayhead();
        } else if (it.action === 'crop-box') {
          setStudioCropEdit(true);
        } else if (it.action === 'lock') {
          recordUndoCheckpoint();
          if (clip) clip.locked = !clip.locked;
          if (track) track.locked = !track.locked;
          refreshStudioUI();
        } else if (it.action === 'open-details') {
          openStudioDrawer('selection');
        } else if (it.action === 'delete') {
          deleteStudioSelection();
        }
      });
      studioCtxMenuEl.appendChild(btn);
    });

    // Position right-top of the mouse click, clamping/flipping only at viewport edges
    studioCtxMenuEl.classList.remove('hidden');
    const mw = studioCtxMenuEl.offsetWidth || 222;
    const mh = studioCtxMenuEl.offsetHeight || 220;

    let left = clientX + 8;
    if (left + mw > window.innerWidth - 10) {
      left = Math.max(10, clientX - mw - 8);
    }
    let top = clientY - mh - 8;
    if (top < 10) {
      top = Math.min(window.innerHeight - mh - 10, Math.max(10, clientY + 8));
    }

    studioCtxMenuEl.style.left = `${Math.round(left)}px`;
    studioCtxMenuEl.style.top = `${Math.round(top)}px`;
  }

  studioPopoverCloseBtn.addEventListener('click', () => {
    closeStudioDrawer();
    setTimeout(() => studioCropCtrl.updateSize(), 30);
  });

  studioFxPopoverBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!studioDrawerEl.classList.contains('hidden') && studioInspectorTab === 'project') {
      closeStudioDrawer();
      setTimeout(() => studioCropCtrl.updateSize(), 30);
    } else {
      openStudioDrawer('project');
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (!studioCtxMenuEl.classList.contains('hidden') && !e.target.closest('#studio-ctx-menu')) {
      hideStudioContextMenu();
    }
  });

  // --- Studio Timeline Pad ---
  const studioTimeline = new StudioTimeline({
    scrollEl: document.getElementById('studio-timeline-scroll'),
    rulerEl: document.getElementById('studio-ruler'),
    tracksAreaEl: document.getElementById('studio-tracks-area'),
    videoLaneEl: document.getElementById('studio-video-lane'),
    audioHeadersEl: document.getElementById('studio-audio-headers-list'),
    audioLanesContainerEl: document.getElementById('studio-audio-lanes-container'),
    playheadEl: document.getElementById('studio-playhead'),
    tooltipEl: document.getElementById('studio-drag-tooltip'),
    onSelectClip: (clipId) => {
      selectedClipId = clipId;
      selectedAudioTrackId = null;
      studioInspectorTab = 'selection';
      syncStudioInspectorTabs();
      studioTimeline.setState({ project, selectedClipId, selectedAudioTrackId, selectedAudioLaneId });
      renderStudioInspector();
      if (studioCropEditActive) {
        studioCropCtrl.syncFromClip();
        studioCropCtrl.draw();
      }
    },
    onSelectAudio: (trackId) => {
      selectedAudioTrackId = trackId;
      selectedClipId = null;
      const tr = project.audioTracks.find((t) => t.id === trackId);
      if (tr?.laneId != null) selectedAudioLaneId = tr.laneId;
      setStudioCropEdit(false);
      studioInspectorTab = 'selection';
      syncStudioInspectorTabs();
      studioTimeline.setState({ project, selectedClipId, selectedAudioTrackId, selectedAudioLaneId });
      renderStudioInspector();
    },
    onSelectAudioLane: (laneId) => {
      selectedAudioLaneId = laneId;
      studioTimeline.setState({ project, selectedClipId, selectedAudioTrackId, selectedAudioLaneId });
    },
    onContextMenu: ({ kind, id, clientX, clientY }) => {
      if (kind === 'video') {
        selectedClipId = id;
        selectedAudioTrackId = null;
      } else {
        selectedAudioTrackId = id;
        selectedClipId = null;
        const tr = project.audioTracks.find((t) => t.id === id);
        if (tr?.laneId != null) selectedAudioLaneId = tr.laneId;
      }
      studioTimeline.setState({ project, selectedClipId, selectedAudioTrackId, selectedAudioLaneId });
      renderStudioInspector();
      openStudioContextMenu(kind, id, clientX, clientY);
    },
    onAddAudioLane: () => addAudioLane(),
    onRemoveAudioLane: (laneId) => removeAudioLane(laneId),
    onToggleAudioLaneMute: (laneId) => {
      const lane = (project.audioLanes || []).find((l) => l.id === laneId);
      if (!lane) return;
      recordUndoCheckpoint();
      lane.muted = !lane.muted;
      refreshStudioUI();
    },
    onScrub: (t) => {
      studioPlayer.seek(t);
      if ((recordState === 'recording' || recordState === 'paused') && t <= 0.05 && totalCapturedSamples > 0) {
        resetActiveTakeToZero();
      }
    },
    onDragStart: () => {
      pendingDragSnapshot = captureStudioSnapshot();
    },
    onClearSelection: () => {
      if (selectedClipId || selectedAudioTrackId) {
        selectedClipId = null;
        selectedAudioTrackId = null;
        setStudioCropEdit(false);
        studioTimeline.setState({ project, selectedClipId, selectedAudioTrackId, selectedAudioLaneId });
        renderStudioInspector();
      }
    },
    onLockedAttempt: () => {
      showToast('Selected item is locked — unlock it first to move or trim.', 'warning', 2500);
    },
    onChange: () => {
      if (pendingDragSnapshot) {
        pushSnapshotIfChanged(pendingDragSnapshot);
        pendingDragSnapshot = null;
      }
      refreshStudioUI();
    },
    onEdgePreview: (clip, sourceTime) => {
      studioPlayer.previewSourceFrame(clip, sourceTime);
      renderStudioInspector();
    },
    onMediaDropOnTrack: (mediaId, expectedTrack, dropTime, laneId) => {
      const item = mediaBin.find((m) => m.id === mediaId);
      if (item) addBinMediaToTimeline(item, dropTime, { expectedTrack, laneId });
    },
    onFileDropOnTrack: async (files, expectedTrack, dropTime, laneId) => {
      await handleStudioFiles(files, { dropTrack: expectedTrack, dropTime, dropLaneId: laneId });
    },
  });

  // --- Mode Entry & File Upload Routing ---
  studioUploadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    studioFileInput.click();
  });
  studioModeCard.addEventListener('click', (e) => {
    if (!e.target.closest('button')) studioFileInput.click();
  });
  openEmptyStudioBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    enterMode('studio');
    refreshStudioUI();
  });

  classicUploadBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  classicModeCard.addEventListener('click', (e) => {
    if (!e.target.closest('button')) fileInput.click();
  });

  // Lazy AI controller loaded ONLY when Option 3 is opened (zero AI downloads before then)
  let aiController = null;
  async function openAiStudio(files = []) {
    if (!aiController) {
      const { initAiWorkspace } = await import('./aiWorkspace.js');
      aiController = initAiWorkspace({
        showToast,
        onSendAudioToStudio: async (audioFile) => {
          enterMode('studio');
          await handleStudioFiles([audioFile], { dropTrack: 'audio' });
        },
        onSendVideoAndAudioToStudio: async (videoFile, audioFile) => {
          enterMode('studio');
          await handleStudioFiles([videoFile], { dropTrack: 'video' });
          await handleStudioFiles([audioFile], { dropTrack: 'audio' });
        },
      });
    }
    enterMode('ai');
    if (files?.length) aiController?.openWithFiles(files);
  }

  aiOpenBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openAiStudio();
  });
  aiModeCard?.addEventListener('click', (e) => {
    if (!e.target.closest('button')) openAiStudio();
  });
  aiModeCard?.addEventListener('dragover', (e) => {
    e.preventDefault();
    aiModeCard.classList.add('dragover');
  });
  aiModeCard?.addEventListener('dragleave', () => aiModeCard.classList.remove('dragover'));
  aiModeCard?.addEventListener('drop', (e) => {
    e.preventDefault();
    aiModeCard.classList.remove('dragover');
    openAiStudio(e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : []);
  });

  studioModeCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    studioModeCard.classList.add('dragover');
  });
  studioModeCard.addEventListener('dragleave', () => studioModeCard.classList.remove('dragover'));
  studioModeCard.addEventListener('drop', (e) => {
    e.preventDefault();
    studioModeCard.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) handleStudioFiles(Array.from(e.dataTransfer.files));
  });

  classicModeCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    classicModeCard.classList.add('dragover');
  });
  classicModeCard.addEventListener('dragleave', () => classicModeCard.classList.remove('dragover'));
  classicModeCard.addEventListener('drop', (e) => {
    e.preventDefault();
    classicModeCard.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) classicLegacy.loadFile(e.dataTransfer.files[0]);
  });

  studioFileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleStudioFiles(Array.from(e.target.files));
      studioFileInput.value = '';
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      classicLegacy.loadFile(e.target.files[0]);
      fileInput.value = '';
    }
  });

  document.getElementById('studio-import-media-btn').addEventListener('click', () => studioFileInput.click());

  function enterMode(mode) {
    if (editorMode && editorMode !== mode) {
      resetAllStates();
    }
    editorMode = mode;

    uploadZone.classList.add('hidden');
    resultWorkspace.classList.add('hidden');
    editAgainBtn.classList.remove('hidden');

    if (mode === 'studio') {
      editAgainBtn.textContent = 'Switch Mode / Home';
      projectSummaryPill.classList.remove('hidden');
      workspace.classList.add('hidden');
      aiWorkspace?.classList.add('hidden');
      studioWorkspace.classList.remove('hidden');
      topbarStudioActions.classList.remove('hidden');
      setTimeout(() => {
        studioCropCtrl.updateSize();
        studioTimeline.fitToWidth();
      }, 60);
    } else if (mode === 'ai') {
      editAgainBtn.textContent = '← Back';
      projectSummaryPill.classList.add('hidden');
      studioWorkspace.classList.add('hidden');
      workspace.classList.add('hidden');
      topbarStudioActions.classList.add('hidden');
      aiWorkspace?.classList.remove('hidden');
    } else {
      editAgainBtn.textContent = '← Back';
      projectSummaryPill.classList.add('hidden');
      studioWorkspace.classList.add('hidden');
      aiWorkspace?.classList.add('hidden');
      topbarStudioActions.classList.add('hidden');
      workspace.classList.remove('hidden');
    }
  }

  // --- Studio Model Helpers (Single-Line Audio Tracks & Video Clips) ---
  function ensureAudioLanes() {
    if (!project.audioLanes?.length) {
      project.audioLanes = [{ id: uid(), name: 'Audio 1', muted: false }];
    }
    if (!selectedAudioLaneId || !project.audioLanes.some((l) => l.id === selectedAudioLaneId)) {
      selectedAudioLaneId = project.audioLanes[0].id;
    }
    return project.audioLanes[0].id;
  }

  function addAudioLane(skipUndo = false) {
    ensureAudioLanes();
    if (!skipUndo) recordUndoCheckpoint();
    const lane = { id: uid(), name: `Audio ${project.audioLanes.length + 1}`, muted: false };
    project.audioLanes.push(lane);
    selectedAudioLaneId = lane.id;
    refreshStudioUI();
    return lane;
  }

  function removeAudioLane(laneId) {
    ensureAudioLanes();
    if (project.audioLanes.length <= 1) {
      showToast('At least one Audio Track lane is required.', 'warning');
      return;
    }
    recordUndoCheckpoint();
    const removed = project.audioTracks.filter((t) => t.laneId === laneId);
    project.audioTracks = project.audioTracks.filter((t) => t.laneId !== laneId);
    project.audioLanes = project.audioLanes.filter((l) => l.id !== laneId);
    if (selectedAudioTrackId && removed.some((t) => t.id === selectedAudioTrackId)) {
      selectedAudioTrackId = null;
    }
    if (selectedAudioLaneId === laneId) selectedAudioLaneId = project.audioLanes[0].id;
    refreshStudioUI();
  }

  function makeClipFromAsset(asset, timelineStart = 0) {
    if (asset.type === 'image') {
      return {
        id: uid(),
        type: 'image',
        file: asset.file,
        name: asset.name,
        url: asset.url,
        thumbnailUrl: asset.thumbnailUrl || asset.url,
        width: asset.width,
        height: asset.height,
        duration: asset.duration || 3,
        timelineStart,
        trimStart: 0,
        trimEnd: asset.duration || 3,
        cutRegions: [],
        muted: false,
        volume: 1,
        speed: 1,
        rotation: 0,
        flipH: false,
        flipV: false,
        fitMode: 'contain',
        bgColor: '#000000',
        locked: false,
        crop: createDefaultClipCrop(),
      };
    }
    return {
      id: uid(),
      type: 'video',
      file: asset.file,
      name: asset.name,
      url: asset.url,
      thumbnailUrl: asset.thumbnailUrl || '',
      width: asset.width,
      height: asset.height,
      duration: asset.duration,
      timelineStart,
      trimStart: 0,
      trimEnd: asset.duration,
      cutRegions: [],
      muted: false,
      volume: 1,
      speed: 1,
      rotation: 0,
      flipH: false,
      flipV: false,
      fitMode: 'contain',
      bgColor: '#000000',
      locked: false,
      crop: createDefaultClipCrop(),
    };
  }

  function makeAudioTrackFromAsset(asset, startOffset = 0, laneId = null) {
    const firstId = ensureAudioLanes();
    return {
      id: uid(),
      laneId: laneId ?? firstId,
      file: asset.file,
      name: asset.name,
      url: asset.url,
      duration: asset.duration,
      waveform: asset.waveform || null,
      enabled: true,
      volume: 1,
      startOffset,
      trimStart: 0,
      trimEnd: asset.duration,
      loop: false,
      fitToVideo: true,
      fadeIn: 0,
      fadeOut: 0,
      locked: false,
    };
  }

  function getNextVideoEnd() {
    let maxEnd = 0;
    for (const c of project.clips) {
      maxEnd = Math.max(maxEnd, (c.timelineStart || 0) + getClipEffectiveDuration(c));
    }
    return maxEnd;
  }

  function getNextAudioEndOnLane(laneId) {
    const firstId = ensureAudioLanes();
    const targetId = laneId ?? firstId;
    let maxEnd = 0;
    for (const t of project.audioTracks) {
      if ((t.laneId ?? firstId) !== targetId) continue;
      const dur = Math.max(0.1, (t.trimEnd ?? t.duration) - (t.trimStart || 0));
      maxEnd = Math.max(maxEnd, (t.startOffset || 0) + dur);
    }
    return maxEnd;
  }

  function findFreeSlotOnIntervals(intervals, desiredStart, dur) {
    const sorted = [...intervals].sort((a, b) => a.st - b.st);
    let start = Math.max(0, desiredStart);
    for (const seg of sorted) {
      if (start < seg.en - 0.02 && start + dur > seg.st + 0.02) {
        start = seg.en;
      }
    }
    return start;
  }

  function findFreeVideoSlot(desiredStart, dur) {
    return findFreeSlotOnIntervals(
      project.clips.map((c) => ({ st: c.timelineStart || 0, en: (c.timelineStart || 0) + getClipEffectiveDuration(c) })),
      desiredStart,
      dur
    );
  }

  function findFreeAudioSlot(laneId, desiredStart, dur, excludeId = null) {
    const firstId = ensureAudioLanes();
    const targetId = laneId ?? firstId;
    const intervals = project.audioTracks
      .filter((t) => t.id !== excludeId && (t.laneId ?? firstId) === targetId)
      .map((t) => {
        const st = t.startOffset || 0;
        const len = Math.max(0.1, (t.trimEnd ?? t.duration) - (t.trimStart || 0));
        return { st, en: st + len };
      });
    return findFreeSlotOnIntervals(intervals, desiredStart, dur);
  }

  function findAvailableAudioLaneForRange(startOffset, dur, preferredLaneId = null) {
    ensureAudioLanes();
    const order = [...project.audioLanes];
    if (preferredLaneId != null) {
      const idx = order.findIndex((l) => l.id === preferredLaneId);
      if (idx > 0) order.unshift(order.splice(idx, 1)[0]);
    }
    for (const lane of order) {
      const overlaps = project.audioTracks.some((t) => {
        if ((t.laneId ?? project.audioLanes[0].id) !== lane.id) return false;
        const st = t.startOffset || 0;
        const en = st + Math.max(0.1, (t.trimEnd ?? t.duration) - (t.trimStart || 0));
        return startOffset < en - 0.03 && startOffset + dur > st + 0.03;
      });
      if (!overlaps) return lane.id;
    }
    return addAudioLane(true).id;
  }

  async function addBinMediaToTimeline(asset, requestedStart = null, dropOpts = {}) {
    const expectedTrack = dropOpts.expectedTrack || (asset.type === 'audio' ? 'audio' : 'video');
    const firstLaneId = ensureAudioLanes();

    if (expectedTrack === 'audio' || asset.type === 'audio') {
      if (asset.type === 'image') {
        showToast('Images can only be placed on Video Track.', 'warning');
        return;
      }
      let audioAsset = asset;
      if (asset.type === 'video') {
        try {
          const wf = asset._extractedWaveform || (await extractAudioWaveform(asset.file, 140));
          asset._extractedWaveform = wf;
          if (Math.max(...wf) <= 0.002) {
            showToast(`"${asset.name}" has no audible sound stream — place it on Video Track.`, 'warning');
            return;
          }
          audioAsset = { ...asset, type: 'audio', waveform: wf };
        } catch {
          showToast(`"${asset.name}" has no audio stream — place it on Video Track.`, 'warning');
          return;
        }
      }
      const targetLaneId = dropOpts.laneId ?? selectedAudioLaneId ?? firstLaneId;
      selectedAudioLaneId = targetLaneId;
      const startOffset =
        typeof requestedStart === 'number'
          ? findFreeAudioSlot(targetLaneId, requestedStart, audioAsset.duration)
          : getNextAudioEndOnLane(targetLaneId);
      recordUndoCheckpoint();
      const track = makeAudioTrackFromAsset(audioAsset, startOffset, targetLaneId);
      project.audioTracks.push(track);
      selectedAudioTrackId = track.id;
      selectedClipId = null;
    } else {
      const tempDur = asset.type === 'image' ? 3 : asset.duration;
      const start =
        typeof requestedStart === 'number'
          ? findFreeVideoSlot(requestedStart, tempDur)
          : getNextVideoEnd();
      recordUndoCheckpoint();
      const clip = makeClipFromAsset(asset, start);
      project.clips.push(clip);
      selectedClipId = clip.id;
      selectedAudioTrackId = null;
    }
    refreshStudioUI();
  }

  async function handleStudioFiles(files, opts = {}) {
    const newAssets = [];
    const errors = [];

    for (const file of files) {
      const kind = classifyMediaFile(file);
      if (!kind) {
        errors.push(`Unsupported file: ${file.name}`);
        continue;
      }
      try {
        if (kind === 'video') {
          const meta = await inspectVideoFile(file);
          newAssets.push({ id: uid(), type: 'video', file, name: file.name, ...meta });
        } else if (kind === 'image') {
          const meta = await inspectImageFile(file);
          newAssets.push({ id: uid(), type: 'image', file, name: file.name, duration: 3, ...meta });
        } else if (kind === 'audio') {
          const meta = await inspectAudioFile(file);
          const waveform = await extractAudioWaveform(file, 140);
          newAssets.push({ id: uid(), type: 'audio', file, name: file.name, waveform, ...meta });
        }
      } catch (err) {
        errors.push(err.message || `Failed to load ${file.name}`);
      }
    }

    if (errors.length) showToast(errors.join('\n'), 'error');
    if (!newAssets.length) return;

    enterMode('studio');
    mediaBin.push(...newAssets);
    let nextDropT = typeof opts.dropTime === 'number' ? opts.dropTime : null;
    for (const asset of newAssets) {
      const expectedTrack = opts.dropTrack || (asset.type === 'audio' ? 'audio' : 'video');
      await addBinMediaToTimeline(asset, nextDropT, {
        expectedTrack,
        laneId: opts.dropLaneId,
      });
      if (nextDropT !== null) {
        nextDropT += asset.type === 'image' ? 3 : asset.duration;
      }
    }
  }

  // --- Synced Voiceover Recording (Director's Cut Studio Only) ---
  function getRecordedSeconds() {
    const sr = recAudioCtx?.sampleRate || 44100;
    return totalCapturedSamples / sr;
  }

  function cloneClipsForSnapshot(clips) {
    return (clips || []).map((c) => ({
      ...c,
      cutRegions: (c.cutRegions || []).map((r) => ({ ...r })),
      crop: c.crop
        ? { ...c.crop, boxNorm: c.crop.boxNorm ? { ...c.crop.boxNorm } : { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } }
        : createDefaultClipCrop(),
    }));
  }

  function restorePreTakeTimelineIfModified() {
    if (!recTakePreHoldSnapshot?.holdInserted) return;
    project.clips = cloneClipsForSnapshot(recTakePreHoldSnapshot.clips);
    if (recTakePreHoldSnapshot.createdBinIds?.length) {
      const rm = new Set(recTakePreHoldSnapshot.createdBinIds);
      mediaBin = mediaBin.filter((m) => !rm.has(m.id));
    }
    recTakePreHoldSnapshot = null;
    refreshStudioUI();
  }

  async function captureCurrentStageFreezeSpec(timelineTime) {
    studioPlayer.recalculateLayout?.();
    const active = studioPlayer.getActiveItemAt(timelineTime);
    if (!active) return { kind: 'gap-hold', timelineTime };

    const clip = active.clip;
    if (clip.type === 'image') {
      return { kind: 'extend-image', clipId: clip.id, timelineTime };
    }

    const srcTime = studioPlayer.mapClipTimeToVideoSourceTime(clip, Math.max(0, timelineTime - active.start));
    let pngFile = null;
    try {
      const v = studioPlayer.videoEl;
      if (v && v.videoWidth > 0 && v.readyState >= 2) {
        const canvas = document.createElement('canvas');
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (blob) pngFile = new File([blob], `pause-hold-${formatTime(timelineTime)}.png`, { type: 'image/png' });
      }
      if (!pngFile) {
        pngFile = await captureVideoFrameAt(clip.file, srcTime, `pause-hold-${formatTime(timelineTime)}.png`);
      }
      const meta = await inspectImageFile(pngFile);
      return { kind: 'insert-freeze', clipId: clip.id, timelineTime, srcTime, clip, pngFile, meta };
    } catch {
      return { kind: 'gap-hold', timelineTime };
    }
  }

  async function commitPendingVideoFreezeHold() {
    const sr = recAudioCtx?.sampleRate || 44100;
    const holdDur = Math.max(
      0.2,
      Math.round(((totalCapturedSamples - recVideoHoldStartSample) / sr) * 100) / 100
    );
    const spec = pendingHoldPromise ? await pendingHoldPromise : { kind: 'gap-hold', timelineTime: recVideoHoldTimelineTime };
    pendingHoldPromise = null;

    if (!recTakePreHoldSnapshot) {
      recTakePreHoldSnapshot = { clips: cloneClipsForSnapshot(project.clips), createdBinIds: [], holdInserted: false };
    }

    const t = spec.timelineTime;
    if (spec.kind === 'extend-image') {
      const imgClip = project.clips.find((c) => c.id === spec.clipId);
      if (imgClip) {
        const origEnd = (imgClip.timelineStart || 0) + (imgClip.duration || 3);
        imgClip.duration = (imgClip.duration || 3) + holdDur;
        for (const c of project.clips) {
          if (c.id !== imgClip.id && (c.timelineStart || 0) >= origEnd - 0.05) {
            c.timelineStart = (c.timelineStart || 0) + holdDur;
          }
        }
        recTakePreHoldSnapshot.holdInserted = true;
      }
    } else if (spec.kind === 'insert-freeze' && spec.pngFile) {
      const targetClip = project.clips.find((c) => c.id === spec.clipId);
      if (targetClip) {
        const st = targetClip.timelineStart || 0;
        const en = st + getClipEffectiveDuration(targetClip);
        if (t > st + 0.05 && t < en - 0.05) {
          selectedClipId = targetClip.id;
          const speed = Math.max(0.25, Math.min(4, Number(targetClip.speed) || 1));
          const splitSrc = Math.max(
            targetClip.trimStart + 0.05,
            Math.min((targetClip.trimStart || 0) + (t - st) * speed, (targetClip.trimEnd ?? targetClip.duration) - 0.05)
          );
          const rightClip = {
            ...targetClip,
            id: uid(),
            timelineStart: t,
            trimStart: splitSrc,
            trimEnd: targetClip.trimEnd ?? targetClip.duration,
            cutRegions: [],
            crop: targetClip.crop
              ? { ...targetClip.crop, boxNorm: { ...targetClip.crop.boxNorm } }
              : createDefaultClipCrop(),
          };
          targetClip.trimEnd = splitSrc;
          project.clips.push(rightClip);
        }
        for (const c of project.clips) {
          if ((c.timelineStart || 0) >= t - 0.04) {
            c.timelineStart = (c.timelineStart || 0) + holdDur;
          }
        }
        const freezeAsset = {
          id: uid(),
          type: 'image',
          file: spec.pngFile,
          name: spec.pngFile.name,
          duration: holdDur,
          ...spec.meta,
        };
        mediaBin.push(freezeAsset);
        recTakePreHoldSnapshot.createdBinIds.push(freezeAsset.id);
        const freezeClip = makeClipFromAsset(freezeAsset, t);
        freezeClip.duration = holdDur;
        freezeClip.rotation = targetClip.rotation || 0;
        freezeClip.flipH = Boolean(targetClip.flipH);
        freezeClip.flipV = Boolean(targetClip.flipV);
        freezeClip.crop = targetClip.crop
          ? { ...targetClip.crop, boxNorm: { ...targetClip.crop.boxNorm } }
          : createDefaultClipCrop();
        project.clips.push(freezeClip);
        recTakePreHoldSnapshot.holdInserted = true;
      }
    } else {
      for (const c of project.clips) {
        if ((c.timelineStart || 0) >= t - 0.04) {
          c.timelineStart = (c.timelineStart || 0) + holdDur;
        }
      }
      recTakePreHoldSnapshot.holdInserted = true;
    }

    refreshStudioUI();
    studioPlayer.setProject(project);
    studioPlayer.seek(t + holdDur);
  }

  function pauseVideoOnlyKeepRec() {
    if (recordState !== 'recording') return;
    if (recVideoHoldActive) {
      handleTransportPlayToggle();
      return;
    }
    const t = studioPlayer.currentTime;
    recVideoHoldActive = true;
    recVideoHoldStartSample = totalCapturedSamples;
    recVideoHoldTimelineTime = t;
    pendingHoldPromise = captureCurrentStageFreezeSpec(t);
    if (studioPlayer.isPlaying) {
      ignoreNextPauseForRec = true;
      studioPlayer.pause();
    }
    updateRecordingUI();
  }

  async function pauseBothVideoAndRec() {
    if (recordState === 'idle' || recordState === 'armed') return;
    if (recordState === 'paused') {
      await handleTransportPlayToggle();
      return;
    }
    if (recVideoHoldActive) {
      recVideoHoldActive = false;
      await commitPendingVideoFreezeHold();
      applyMuteDuringRecording(false);
      recordState = 'paused';
      updateRecordingUI();
      return;
    }
    if (studioPlayer.isPlaying) {
      studioPlayer.pause();
    } else {
      applyMuteDuringRecording(false);
      recordState = 'paused';
      updateRecordingUI();
    }
  }

  async function handleTransportPlayToggle() {
    if (!project.clips.length) {
      showToast('Please add a video or image clip to the timeline first.', 'warning');
      return;
    }
    if (recVideoHoldActive) {
      studioPlayer.unlockMediaElements?.();
      recVideoHoldActive = false;
      await commitPendingVideoFreezeHold();
      studioPlayer.play();
      updateRecordingUI();
      return;
    }
    studioPlayer.togglePlay();
  }

  function resetActiveTakeToZero() {
    recVideoHoldActive = false;
    recVideoHoldStartSample = 0;
    pendingHoldPromise = null;
    restorePreTakeTimelineIfModified();
    pcmChunks = [];
    totalCapturedSamples = 0;
    recordStartOffset = 0;
    if (!studioPlayer.isPlaying) recordState = 'armed';
    updateRecordingUI();
  }

  function applyMuteDuringRecording(active) {
    const chk = document.getElementById('st-mute-during-rec');
    if (active) {
      if (chk?.checked && prevMuteBeforeRecord === null) {
        prevMuteBeforeRecord = project.audio.muteOriginalAudio;
        project.audio.muteOriginalAudio = true;
        studioPlayer.renderAtTime(studioPlayer.currentTime, false);
        updateAllMuteUIs();
      }
    } else if (prevMuteBeforeRecord !== null) {
      project.audio.muteOriginalAudio = prevMuteBeforeRecord;
      prevMuteBeforeRecord = null;
      studioPlayer.renderAtTime(studioPlayer.currentTime, false);
      updateAllMuteUIs();
    }
  }

  function updateRecordingUI() {
    const isArmed = recordState === 'armed';
    const isRec = recordState === 'recording';
    const isPaused = recordState === 'paused';
    const isHold = recVideoHoldActive;
    const activeSession = recordState !== 'idle';
    const tStr = formatTime(getRecordedSeconds(), true);
    const sr = recAudioCtx?.sampleRate || 44100;
    const holdDurStr = isHold
      ? formatTime(Math.max(0, (totalCapturedSamples - recVideoHoldStartSample) / sr), true)
      : '';

    studioRecordBtn.classList.toggle('hidden', isArmed);
    studioRecordBtn.style.display = isArmed ? 'none' : '';
    studioRecordBtn.classList.toggle('is-armed', false);
    studioRecordBtn.classList.toggle('is-recording', isRec);
    studioRecordBtn.classList.toggle('is-paused', isPaused);
    studioRecArmedHint?.classList.toggle('hidden', !isArmed);
    studioCancelRecBtn.classList.toggle('hidden', !activeSession);
    studioCancelRecBtn.textContent = isArmed ? '✖ Cancel' : '✖';
    studioCancelRecBtn.title = isArmed ? 'Cancel armed mic recording' : 'Discard recording';
    studioRecordLabel.textContent =
      recordState === 'idle'
        ? '🎙️ Rec'
        : isRec
        ? `⏹ Save ${tStr}`
        : `⏸ Save ${tStr}`;

    studioPauseVideoOnlyBtn.classList.toggle('hidden', !(isRec || isHold));
    studioPauseVideoOnlyBtn.classList.toggle('is-holding', isHold);
    studioPauseVideoOnlyBtn.textContent = isHold ? `▶ Resume Video (+${holdDurStr})` : '❄ Pause Video Only';

    studioPauseBothBtn.classList.toggle('hidden', !(isRec || isPaused || isHold));
    studioPauseBothBtn.classList.toggle('is-paused', isPaused);
    studioPauseBothBtn.textContent = isPaused ? '▶ Resume V+A' : '⏸ Pause V+A';

    studioBinRecordBtn.classList.toggle('is-armed', isArmed);
    studioBinRecordBtn.classList.toggle('is-recording', isRec);
    studioBinRecordBtn.classList.toggle('is-paused', isPaused);
    studioBinRecordBtn.textContent =
      recordState === 'idle'
        ? '🎙️ Arm Mic Voiceover'
        : isArmed
        ? '🎙️ Play Video to Record'
        : isHold
        ? `❄ Hold +${holdDurStr} • Save`
        : isRec
        ? `⏹ Save (${tStr})`
        : `⏸ Paused (${tStr}) • Save`;

    if (recordState === 'idle') {
      studioRecordStatus.classList.add('hidden');
      studioRecordStatus.textContent = '';
    } else if (isArmed) {
      studioRecordStatus.classList.remove('hidden');
      studioRecordStatus.textContent = `Mic ready at ${formatTime(studioPlayer.currentTime, true)} — press ▶ Play video (or Space) to start recording.`;
    } else if (isHold) {
      studioRecordStatus.classList.remove('hidden');
      studioRecordStatus.textContent = `❄ Video Frozen (+${holdDurStr}) while 🔴 Mic Rec continues (${tStr}) — press ▶ Play to resume video.`;
    } else if (isRec) {
      studioRecordStatus.classList.remove('hidden');
      studioRecordStatus.textContent = `🔴 Recording from ${formatTime(recordStartOffset, true)}... (${tStr})`;
    } else {
      studioRecordStatus.classList.remove('hidden');
      studioRecordStatus.textContent = `⏸ Video + Audio Paused at ${tStr} — press ▶ Play or Resume V+A, ⏮ Restart to redo, or Save.`;
    }
  }

  function handlePlaybackStateForRecording(playing) {
    if (recordState === 'idle') return;
    if (playing) {
      if (recordState === 'armed') {
        recordStartOffset = studioPlayer.currentTime;
        pcmChunks = [];
        totalCapturedSamples = 0;
        recTakePreHoldSnapshot = { clips: cloneClipsForSnapshot(project.clips), createdBinIds: [], holdInserted: false };
      }
      if (recAudioCtx && recAudioCtx.state === 'suspended') {
        recAudioCtx.resume().catch(() => {});
      }
      applyMuteDuringRecording(true);
      recordState = 'recording';
    } else if (ignoreNextPauseForRec) {
      ignoreNextPauseForRec = false;
    } else if (recordState === 'recording') {
      applyMuteDuringRecording(false);
      recordState = 'paused';
    }
    updateRecordingUI();
  }

  function handleRecordingPlaybackEnd() {
    if (recordState === 'recording' || recordState === 'paused') {
      if (totalCapturedSamples > 0) finalizeAndSaveVoiceRecording();
      else cancelVoiceRecording();
    }
  }

  async function cleanupRecordingResources() {
    if (recordTimerId) {
      clearInterval(recordTimerId);
      recordTimerId = null;
    }
    applyMuteDuringRecording(false);
    if (recProcessorNode) {
      try { recProcessorNode.disconnect(); } catch {}
      recProcessorNode.onaudioprocess = null;
      recProcessorNode = null;
    }
    if (recSourceNode) {
      try { recSourceNode.disconnect(); } catch {}
      recSourceNode = null;
    }
    if (recSilentGain) {
      try { recSilentGain.disconnect(); } catch {}
      recSilentGain = null;
    }
    if (recAudioCtx) {
      try { await recAudioCtx.close(); } catch {}
      recAudioCtx = null;
    }
    if (recordingStream) {
      recordingStream.getTracks().forEach((t) => t.stop());
      recordingStream = null;
    }
  }

  async function armVoiceRecording() {
    if (recordState !== 'idle') return;
    if (!project.clips.length) {
      showToast('Add at least one video or image clip to the timeline before recording.', 'warning');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Microphone recording is not supported in this browser or context.', 'error');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      processor.onaudioprocess = (ev) => {
        if (recordState !== 'recording') return;
        const ch0 = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(ch0.length);
        copy.set(ch0);
        pcmChunks.push(copy);
        totalCapturedSamples += copy.length;
      };

      recordingStream = stream;
      recAudioCtx = ctx;
      recSourceNode = source;
      recProcessorNode = processor;
      recSilentGain = silentGain;
      pcmChunks = [];
      totalCapturedSamples = 0;

      if (studioPlayer.isPlaying) {
        recordStartOffset = studioPlayer.currentTime;
        recTakePreHoldSnapshot = { clips: cloneClipsForSnapshot(project.clips), createdBinIds: [], holdInserted: false };
        applyMuteDuringRecording(true);
        recordState = 'recording';
      } else {
        if (studioPlayer.currentTime >= studioPlayer.totalDuration - 0.1) studioPlayer.seek(0);
        recordStartOffset = studioPlayer.currentTime;
        recordState = 'armed';
      }

      updateRecordingUI();
      recordTimerId = setInterval(updateRecordingUI, 100);
    } catch (err) {
      console.error('Mic error:', err);
      await cleanupRecordingResources();
      recordState = 'idle';
      updateRecordingUI();
      showToast('Could not access microphone: ' + (err.message || err), 'error');
    }
  }

  async function finalizeAndSaveVoiceRecording() {
    if (recordState === 'idle') return;
    if (recVideoHoldActive) {
      recVideoHoldActive = false;
      await commitPendingVideoFreezeHold();
    }
    const chunks = pcmChunks;
    const sampleRate = recAudioCtx?.sampleRate || 44100;
    const capturedSamples = totalCapturedSamples;
    const startOffset = recordStartOffset;

    recordState = 'idle';
    recVideoHoldActive = false;
    recVideoHoldStartSample = 0;
    pendingHoldPromise = null;
    recTakePreHoldSnapshot = null;
    pcmChunks = [];
    totalCapturedSamples = 0;

    if (studioPlayer.isPlaying) studioPlayer.pause();
    await cleanupRecordingResources();
    updateRecordingUI();

    if (capturedSamples <= 0) return;

    try {
      const labelNum = voiceoverCounter++;
      const encoded = encodePcmChunksToWav(chunks, sampleRate, `voiceover-${labelNum}.wav`);
      const meta = await inspectAudioFile(encoded.file, encoded.duration);
      const waveform = await extractAudioWaveform(encoded.file, 140);
      const targetLaneId = findAvailableAudioLaneForRange(startOffset, encoded.duration, selectedAudioLaneId);
      const track = makeAudioTrackFromAsset(
        { id: uid(), type: 'audio', file: encoded.file, name: encoded.file.name, waveform, ...meta },
        startOffset,
        targetLaneId
      );
      mediaBin.push({
        id: uid(),
        type: 'audio',
        file: encoded.file,
        name: encoded.file.name,
        url: meta.url,
        duration: meta.duration,
        waveform,
      });
      recordUndoCheckpoint();
      project.audioTracks.push(track);
      selectedAudioTrackId = track.id;
      selectedAudioLaneId = targetLaneId;
      selectedClipId = null;
      refreshStudioUI();
    } catch (err) {
      console.error('Failed to save recorded audio:', err);
      showToast('Failed to save recorded voiceover: ' + (err.message || err), 'error');
    }
  }

  async function cancelVoiceRecording() {
    if (recordState === 'idle') return;
    recordState = 'idle';
    recVideoHoldActive = false;
    recVideoHoldStartSample = 0;
    pendingHoldPromise = null;
    ignoreNextPauseForRec = false;
    pcmChunks = [];
    totalCapturedSamples = 0;
    restorePreTakeTimelineIfModified();
    await cleanupRecordingResources();
    updateRecordingUI();
  }

  function handleRecordButtonClick() {
    if (recordState === 'idle') armVoiceRecording();
    else if (recordState === 'armed') {
      showToast('Mic is ready — press ▶ Play on the video (or Space) to start recording, or click ✖ Cancel.', 'info', 3000);
    } else finalizeAndSaveVoiceRecording();
  }

  studioRecordBtn.addEventListener('click', handleRecordButtonClick);
  studioBinRecordBtn.addEventListener('click', handleRecordButtonClick);
  studioCancelRecBtn.addEventListener('click', cancelVoiceRecording);
  studioPauseVideoOnlyBtn.addEventListener('click', pauseVideoOnlyKeepRec);
  studioPauseBothBtn.addEventListener('click', pauseBothVideoAndRec);

  function updateAllMuteUIs() {
    const muted = project.audio.muteOriginalAudio;
    studioMuteOrigBtn.classList.toggle('is-muted', muted);
    studioMuteOrigLabel.textContent = muted ? '🔇 Muted' : '🔊 Orig';
    studioVideoTrackMuteBtn.classList.toggle('is-muted', muted);
    studioVideoTrackMuteBtn.textContent = muted ? '🔇' : '🔊';
    document.getElementById('st-master-mute').checked = muted;
    if (editorMode === 'studio') {
      renderStudioProjectPane();
      studioTimeline.render();
    }
  }

  studioVideoTrackMuteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!project.clips.some((c) => c.type === 'video')) {
      showToast('Add a video clip first to mute or unmute video audio.', 'warning');
      return;
    }
    recordUndoCheckpoint();
    project.audio.muteOriginalAudio = !project.audio.muteOriginalAudio;
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
    updateAllMuteUIs();
  });

  studioMuteOrigBtn.addEventListener('click', () => {
    if (!project.clips.some((c) => c.type === 'video')) {
      showToast('Add a video clip first to mute or unmute video audio.', 'warning');
      return;
    }
    recordUndoCheckpoint();
    project.audio.muteOriginalAudio = !project.audio.muteOriginalAudio;
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
    updateAllMuteUIs();
  });

  studioEnableAudioBtn?.addEventListener('click', () => {
    studioPlayer.retryAudioPlay();
    studioEnableAudioBtn.classList.add('hidden');
  });

  studioRestartBtn.addEventListener('click', () => {
    if (!project.clips.length && !project.audioTracks.length) {
      showToast('Add a video, image, or audio clip to the timeline first.', 'warning');
      return;
    }
    studioPlayer.seek(0);
    if (recordState === 'recording' || recordState === 'paused') {
      resetActiveTakeToZero();
    }
  });
  studioPlayBtn.addEventListener('click', handleTransportPlayToggle);
  studioBack5Btn.addEventListener('click', () => {
    if (!project.clips.length && !project.audioTracks.length) {
      showToast('Add a video, image, or audio clip to the timeline first.', 'warning');
      return;
    }
    studioPlayer.seek(Math.max(0, studioPlayer.currentTime - 5));
  });
  studioFwd5Btn.addEventListener('click', () => {
    if (!project.clips.length && !project.audioTracks.length) {
      showToast('Add a video, image, or audio clip to the timeline first.', 'warning');
      return;
    }
    studioPlayer.seek(Math.min(studioPlayer.totalDuration, studioPlayer.currentTime + 5));
  });

  // --- Studio Bin & Inspector Rendering ---
  const studioMediaList = document.getElementById('studio-media-list');
  const studioResolutionSelect = document.getElementById('studio-resolution-select');
  const studioCrfSelect = document.getElementById('studio-crf-select');

  studioResolutionSelect.addEventListener('change', () => {
    project.settings.resolution = studioResolutionSelect.value;
  });
  studioCrfSelect.addEventListener('change', () => {
    project.settings.crf = parseInt(studioCrfSelect.value, 10);
  });

  function renderStudioMediaBin() {
    studioMediaList.innerHTML = '';
    if (!mediaBin.length) {
      studioMediaList.innerHTML =
        '<p class="empty-hint">Import videos, images, or audio files to get started.</p>';
      return;
    }
    mediaBin.forEach((asset) => {
      const card = document.createElement('div');
      card.className = 'media-bin-card';
      card.draggable = true;
      card.innerHTML = `
        <div class="bin-thumb">
          ${
            asset.type === 'audio'
              ? '<div class="bin-audio-thumb">🎵</div>'
              : `<img src="${asset.thumbnailUrl || asset.url}" alt="" />`
          }
          <span class="bin-dur-badge">${formatTime(asset.duration || 3)}</span>
          <button type="button" class="bin-add-btn" title="Add to timeline track">+ Add</button>
        </div>
        <div class="bin-card-name" title="${escapeHtml(asset.name)}">${escapeHtml(asset.name)}</div>
      `;
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('application/x-studio-media', String(asset.id));
        e.dataTransfer.effectAllowed = 'copy';
      });
      card.querySelector('.bin-add-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        addBinMediaToTimeline(asset, null);
      });
      studioMediaList.appendChild(card);
    });
  }

  function syncStudioInspectorTabs() {
    document.querySelectorAll('.ins-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.ins === studioInspectorTab);
    });
    document.getElementById('studio-selection-pane').classList.toggle('hidden', studioInspectorTab !== 'selection');
    document.getElementById('studio-project-pane').classList.toggle('hidden', studioInspectorTab !== 'project');
  }

  document.querySelectorAll('.ins-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      studioInspectorTab = btn.dataset.ins;
      syncStudioInspectorTabs();
    });
  });

  function renderStudioInspector() {
    const clip = getSelectedClip();
    const track = getSelectedAudioTrack();

    document.getElementById('studio-no-selection').classList.toggle('hidden', Boolean(clip || track));
    document.getElementById('studio-clip-inspector').classList.toggle('hidden', !clip);
    document.getElementById('studio-audio-inspector').classList.toggle('hidden', !track);

    if (clip) {
      document.getElementById('st-clip-heading').textContent = clip.type === 'image' ? 'Image Clip' : 'Video Clip';
      const badge = document.getElementById('st-clip-type-badge');
      badge.textContent = clip.type === 'image' ? 'IMAGE' : 'VIDEO';
      badge.classList.toggle('is-image', clip.type === 'image');
      document.getElementById('st-clip-name').textContent = clip.name;
      document.getElementById('st-clip-start').value = formatTime(clip.timelineStart || 0, true);

      const isVid = clip.type === 'video';
      document.getElementById('st-video-trim-group').classList.toggle('hidden', !isVid);
      document.getElementById('st-image-dur-group').classList.toggle('hidden', isVid);
      document.getElementById('st-clip-audio-card').classList.toggle('hidden', !isVid);
      document.getElementById('st-freeze-frame-btn').classList.toggle('hidden', !isVid);

      if (isVid) {
        document.getElementById('st-clip-trim-in').value = formatTime(clip.trimStart || 0, true);
        document.getElementById('st-clip-trim-out').value = formatTime(clip.trimEnd ?? clip.duration, true);
        document.getElementById('st-clip-muted').checked = Boolean(clip.muted);
        const volPct = Math.round((clip.volume ?? 1) * 100);
        document.getElementById('st-clip-vol').value = volPct;
        document.getElementById('st-clip-vol-val').textContent = `${volPct}%`;
        document.getElementById('st-clip-vol').disabled = Boolean(clip.muted);
        document.querySelectorAll('#st-speed-chips .chip-btn').forEach((b) => {
          b.classList.toggle('active', Math.abs(parseFloat(b.dataset.speed) - (clip.speed || 1)) < 0.01);
        });
      } else {
        document.getElementById('st-img-dur').value = clip.duration;
        document.getElementById('st-img-fit').value = clip.fitMode || 'contain';
      }

      const crop = ensureClipCrop(clip);
      document.getElementById('st-crop-enabled').checked = Boolean(crop.enabled);
      const modeVal =
        crop.mode === 'remove' ? (crop.redactStyle === 'blur' ? 'remove-blur' : 'remove-color') : 'keep';
      document.getElementById('st-crop-mode').value = modeVal;
      document.getElementById('st-crop-color').value = crop.color || '#000000';
      document.getElementById('st-crop-color').classList.toggle('hidden', modeVal !== 'remove-color');
      document.getElementById('st-crop-aspect-chips').classList.toggle('hidden', modeVal !== 'keep');
      document.querySelectorAll('#st-crop-aspect-chips .chip-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.aspect === (crop.aspect || 'free'));
      });
      const editBtn = document.getElementById('st-edit-crop-btn');
      editBtn.classList.toggle('active', studioCropEditActive);
      editBtn.textContent = studioCropEditActive ? '✓ Done Box' : '⛶ Draw / Edit Box';

      document.getElementById('st-flip-h').classList.toggle('active', Boolean(clip.flipH));
      document.getElementById('st-clip-lock').textContent = clip.locked ? '🔓 Unlock' : '🔒 Lock';
    }

    if (track) {
      document.getElementById('st-aud-name').textContent = track.name;
      const tStart = track.trimStart || 0;
      const tEnd = track.trimEnd ?? track.duration;
      document.getElementById('st-aud-dur-meta').textContent = `Source: ${formatTime(track.duration, true)} • Active: ${formatTime(tEnd - tStart, true)}`;
      document.getElementById('st-aud-start').value = formatTime(track.startOffset || 0, true);
      document.getElementById('st-aud-trim-in').value = formatTime(tStart, true);
      document.getElementById('st-aud-trim-out').value = formatTime(tEnd, true);

      const freezeBtn = document.getElementById('st-aud-freeze-btn');
      freezeBtn.textContent =
        track.enabled === false ? '🔊 Unfreeze / Unmute Audio' : '❄ Freeze / Mute This Audio';
      freezeBtn.classList.toggle('is-muted', track.enabled === false);

      const volPct = Math.round((track.volume ?? 1) * 100);
      document.getElementById('st-aud-vol').value = volPct;
      document.getElementById('st-aud-vol-val').textContent = `${volPct}%`;
      document.getElementById('st-aud-fadein').value = track.fadeIn || 0;
      document.getElementById('st-aud-fadeout').value = track.fadeOut || 0;
      document.getElementById('st-aud-loop').checked = Boolean(track.loop);
      document.getElementById('st-aud-fit').checked = track.fitToVideo !== false;
      document.getElementById('st-aud-lock').textContent = track.locked ? '🔓 Unlock' : '🔒 Lock';
    }
  }

  function renderStudioProjectPane() {
    document.getElementById('st-master-mute').checked = project.audio.muteOriginalAudio;
    const origPct = Math.round((project.audio.originalVolume ?? 1) * 100);
    document.getElementById('st-orig-vol').value = origPct;
    document.getElementById('st-orig-vol-val').textContent = `${origPct}%`;
    document.getElementById('st-orig-vol').disabled = project.audio.muteOriginalAudio;
    document.querySelectorAll('#st-color-presets .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === project.colorAdjust.preset);
    });
    document.getElementById('st-text-enabled').checked = project.textOverlay.enabled;
    document.getElementById('st-text-input').value = project.textOverlay.text;
    document.getElementById('st-text-color').value = project.textOverlay.color;
    document.getElementById('st-fade-in').value = project.settings.fadeIn;
    document.getElementById('st-fade-out').value = project.settings.fadeOut;
  }

  function updateProjectSummary() {
    const { totalDuration } = getStudioTimelineLayout(project.clips);
    const vCount = project.clips.filter((c) => c.type === 'video').length;
    const iCount = project.clips.filter((c) => c.type === 'image').length;
    const aCount = project.audioTracks.filter((t) => t.enabled !== false).length;
    const parts = [];
    if (vCount) parts.push(`${vCount} video${vCount > 1 ? 's' : ''}`);
    if (iCount) parts.push(`${iCount} image${iCount > 1 ? 's' : ''}`);
    if (aCount) parts.push(`${aCount} audio`);
    parts.push(formatTime(totalDuration));
    projectSummaryPill.textContent = parts.join(' • ');
  }

  function refreshStudioUI() {
    ensureAudioLanes();
    studioResolutionSelect.value = project.settings.resolution || 'auto';
    studioCrfSelect.value = String(project.settings.crf ?? 18);
    studioPlayer.setProject(project);
    renderStudioMediaBin();
    studioTimeline.setState({
      project,
      selectedClipId,
      selectedAudioTrackId,
      selectedAudioLaneId,
      currentTime: studioPlayer.currentTime,
    });
    renderStudioInspector();
    renderStudioProjectPane();
    updateProjectSummary();
    updateAllMuteUIs();
  }

  // --- Studio Inspector Drawer Event Listeners ---
  function setStudioCropEdit(active) {
    studioCropEditActive = Boolean(active);
    studioPlayer.setEditCropMode(studioCropEditActive);
    studioCropCanvas.style.pointerEvents = studioCropEditActive ? 'auto' : 'none';
    studioCropDoneBar?.classList.toggle('hidden', !studioCropEditActive);
    if (studioCropEditActive) {
      const clip = getSelectedClip();
      if (clip) studioPlayer.seek(clip.timelineStart || 0);
      studioCropCtrl.updateSize();
      studioCropCtrl.syncFromClip();
      studioCropCtrl.draw();
    } else {
      studioCropCtrl.clear();
    }
    renderStudioInspector();
  }

  studioCropDonePillBtn?.addEventListener('click', () => setStudioCropEdit(false));
  document.getElementById('st-edit-crop-btn').addEventListener('click', () => {
    if (!requireStudioSelection('visual', 'crop or redact')) return;
    setStudioCropEdit(!studioCropEditActive);
  });

  document.getElementById('st-clip-start').addEventListener('change', (e) => {
    const sel = requireStudioSelection('visual', 'change start point');
    if (!sel) return;
    const clip = sel.clip;
    recordUndoCheckpoint();
    const dur = getClipEffectiveDuration(clip);
    clip.timelineStart = findFreeVideoSlot(Math.max(0, parseTime(e.target.value)), dur);
    refreshStudioUI();
    studioPlayer.seek(clip.timelineStart);
  });
  document.getElementById('st-clip-start-now').addEventListener('click', () => {
    const sel = requireStudioSelection('visual', 'move to playhead');
    if (!sel) return;
    const clip = sel.clip;
    recordUndoCheckpoint();
    clip.timelineStart = findFreeVideoSlot(studioPlayer.currentTime, getClipEffectiveDuration(clip));
    refreshStudioUI();
  });
  document.getElementById('st-clip-trim-in').addEventListener('change', (e) => {
    const sel = requireStudioSelection('video', 'trim start');
    if (!sel) return;
    const clip = sel.clip;
    recordUndoCheckpoint();
    const val = Math.max(0, Math.min(parseTime(e.target.value), (clip.trimEnd ?? clip.duration) - 0.2));
    clip.trimStart = val;
    refreshStudioUI();
    studioPlayer.previewSourceFrame(clip, val);
  });
  document.getElementById('st-clip-trim-out').addEventListener('change', (e) => {
    const sel = requireStudioSelection('video', 'trim end');
    if (!sel) return;
    const clip = sel.clip;
    recordUndoCheckpoint();
    const val = Math.min(clip.duration, Math.max(parseTime(e.target.value), (clip.trimStart || 0) + 0.2));
    clip.trimEnd = val;
    refreshStudioUI();
    studioPlayer.previewSourceFrame(clip, val);
  });
  document.getElementById('st-clip-in-now').addEventListener('click', () => {
    const sel = requireStudioSelection('video', 'set trim In at playhead');
    if (!sel) return;
    const clip = sel.clip;
    const { items } = getStudioTimelineLayout(project.clips);
    const it = items.find((x) => x.clip.id === clip.id);
    if (!it) return;
    const srcT = studioPlayer.mapClipTimeToVideoSourceTime(clip, Math.max(0, studioPlayer.currentTime - it.start));
    if (srcT < (clip.trimEnd ?? clip.duration) - 0.2) {
      recordUndoCheckpoint();
      clip.trimStart = srcT;
      refreshStudioUI();
    } else {
      showToast('Move playhead inside the clip before its Out point.', 'warning');
    }
  });
  document.getElementById('st-clip-out-now').addEventListener('click', () => {
    const sel = requireStudioSelection('video', 'set trim Out at playhead');
    if (!sel) return;
    const clip = sel.clip;
    const { items } = getStudioTimelineLayout(project.clips);
    const it = items.find((x) => x.clip.id === clip.id);
    if (!it) return;
    const srcT = studioPlayer.mapClipTimeToVideoSourceTime(clip, Math.max(0, studioPlayer.currentTime - it.start));
    if (srcT > (clip.trimStart || 0) + 0.2) {
      recordUndoCheckpoint();
      clip.trimEnd = srcT;
      refreshStudioUI();
    } else {
      showToast('Move playhead inside the clip after its In point.', 'warning');
    }
  });

  document.getElementById('st-img-dur').addEventListener('change', (e) => {
    const clip = getSelectedClip();
    if (!clip || clip.type !== 'image') return;
    recordUndoCheckpoint();
    clip.duration = Math.max(0.2, Math.min(120, parseFloat(e.target.value) || 3));
    refreshStudioUI();
  });
  document.getElementById('st-img-fit').addEventListener('change', (e) => {
    const clip = getSelectedClip();
    if (clip?.type === 'image') {
      recordUndoCheckpoint();
      clip.fitMode = e.target.value;
      refreshStudioUI();
    }
  });
  document.getElementById('st-clip-muted').addEventListener('change', (e) => {
    const sel = requireStudioSelection('video', 'mute clip audio');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.clip.muted = e.target.checked;
    refreshStudioUI();
  });
  document.getElementById('st-clip-vol').addEventListener('input', (e) => {
    const clip = getSelectedClip();
    if (clip?.type === 'video') {
      recordUndoCheckpoint(`clip-vol:${clip.id}`);
      clip.volume = parseInt(e.target.value, 10) / 100;
      document.getElementById('st-clip-vol-val').textContent = `${e.target.value}%`;
      studioPlayer.renderAtTime(studioPlayer.currentTime, false);
    }
  });
  document.querySelectorAll('#st-speed-chips .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sel = requireStudioSelection('video', 'change clip speed');
      if (!sel) return;
      recordUndoCheckpoint();
      sel.clip.speed = parseFloat(btn.dataset.speed);
      refreshStudioUI();
    });
  });

  document.getElementById('st-crop-enabled').addEventListener('change', (e) => {
    const sel = requireStudioSelection('visual', 'enable crop or redaction');
    if (!sel) return;
    recordUndoCheckpoint();
    ensureClipCrop(sel.clip).enabled = e.target.checked;
    refreshStudioUI();
  });
  document.getElementById('st-crop-mode').addEventListener('change', (e) => {
    const sel = requireStudioSelection('visual', 'change crop mode');
    if (!sel) return;
    recordUndoCheckpoint();
    const crop = ensureClipCrop(sel.clip);
    crop.enabled = true;
    if (e.target.value === 'keep') crop.mode = 'keep';
    else {
      crop.mode = 'remove';
      crop.redactStyle = e.target.value === 'remove-blur' ? 'blur' : 'color';
    }
    refreshStudioUI();
    if (studioCropEditActive) studioCropCtrl.draw();
  });
  document.getElementById('st-crop-color').addEventListener('input', (e) => {
    const clip = getSelectedClip();
    if (clip) {
      recordUndoCheckpoint(`crop-color:${clip.id}`);
      ensureClipCrop(clip).color = e.target.value;
      studioPlayer.applyStageVisuals(clip);
    }
  });
  document.querySelectorAll('#st-crop-aspect-chips .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!requireStudioSelection('visual', 'change crop aspect')) return;
      recordUndoCheckpoint();
      studioCropCtrl.setAspect(btn.dataset.aspect);
      refreshStudioUI();
    });
  });
  document.getElementById('st-rot-ccw').addEventListener('click', () => {
    const sel = requireStudioSelection('visual', 'rotate');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.clip.rotation = ((sel.clip.rotation || 0) + 270) % 360;
    refreshStudioUI();
  });
  document.getElementById('st-rot-cw').addEventListener('click', () => {
    const sel = requireStudioSelection('visual', 'rotate');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.clip.rotation = ((sel.clip.rotation || 0) + 90) % 360;
    refreshStudioUI();
  });
  document.getElementById('st-flip-h').addEventListener('click', () => {
    const sel = requireStudioSelection('visual', 'flip');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.clip.flipH = !sel.clip.flipH;
    refreshStudioUI();
  });
  document.getElementById('st-clip-lock').addEventListener('click', () => {
    const sel = requireStudioSelection('visual', 'lock or unlock');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.clip.locked = !sel.clip.locked;
    refreshStudioUI();
  });
  document.getElementById('st-clip-delete-btn').addEventListener('click', () => deleteStudioSelection());

  // Audio Clip Drawer Listeners
  document.getElementById('st-aud-start').addEventListener('change', (e) => {
    const sel = requireStudioSelection('audio', 'change audio start point');
    if (!sel) return;
    const track = sel.track;
    recordUndoCheckpoint();
    const dur = Math.max(0.1, (track.trimEnd ?? track.duration) - (track.trimStart || 0));
    track.startOffset = findFreeAudioSlot(track.laneId, Math.max(0, parseTime(e.target.value)), dur, track.id);
    refreshStudioUI();
  });
  document.getElementById('st-aud-start-now').addEventListener('click', () => {
    const sel = requireStudioSelection('audio', 'move audio to playhead');
    if (!sel) return;
    const track = sel.track;
    recordUndoCheckpoint();
    const dur = Math.max(0.1, (track.trimEnd ?? track.duration) - (track.trimStart || 0));
    track.startOffset = findFreeAudioSlot(track.laneId, Math.max(0, studioPlayer.currentTime), dur, track.id);
    refreshStudioUI();
  });
  document.getElementById('st-aud-trim-in').addEventListener('change', (e) => {
    const sel = requireStudioSelection('audio', 'trim audio start');
    if (!sel) return;
    const track = sel.track;
    recordUndoCheckpoint();
    track.trimStart = Math.max(0, Math.min(parseTime(e.target.value), (track.trimEnd ?? track.duration) - 0.1));
    refreshStudioUI();
  });
  document.getElementById('st-aud-trim-out').addEventListener('change', (e) => {
    const sel = requireStudioSelection('audio', 'trim audio end');
    if (!sel) return;
    const track = sel.track;
    recordUndoCheckpoint();
    track.trimEnd = Math.min(track.duration, Math.max(parseTime(e.target.value), (track.trimStart || 0) + 0.1));
    refreshStudioUI();
  });
  document.getElementById('st-aud-in-now').addEventListener('click', () => {
    const sel = requireStudioSelection('audio', 'set audio In at playhead');
    if (!sel) return;
    const track = sel.track;
    const rel = studioPlayer.currentTime - (track.startOffset || 0);
    const srcT = Math.max(0, Math.min((track.trimStart || 0) + rel, (track.trimEnd ?? track.duration) - 0.1));
    if (rel > 0 && srcT < (track.trimEnd ?? track.duration) - 0.1) {
      recordUndoCheckpoint();
      track.trimStart = srcT;
      track.startOffset = studioPlayer.currentTime;
      refreshStudioUI();
    } else {
      showToast('Move playhead inside the audio clip before its Out point.', 'warning');
    }
  });
  document.getElementById('st-aud-out-now').addEventListener('click', () => {
    const sel = requireStudioSelection('audio', 'set audio Out at playhead');
    if (!sel) return;
    const track = sel.track;
    const rel = studioPlayer.currentTime - (track.startOffset || 0);
    const srcT = Math.min(track.duration, Math.max((track.trimStart || 0) + 0.1, (track.trimStart || 0) + rel));
    if (srcT > (track.trimStart || 0) + 0.1) {
      recordUndoCheckpoint();
      track.trimEnd = srcT;
      refreshStudioUI();
    } else {
      showToast('Move playhead inside the audio clip after its In point.', 'warning');
    }
  });
  document.getElementById('st-aud-freeze-btn').addEventListener('click', () => {
    const sel = requireStudioSelection('audio', 'freeze or mute audio');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.track.enabled = sel.track.enabled === false;
    refreshStudioUI();
  });
  document.getElementById('st-aud-vol').addEventListener('input', (e) => {
    const track = getSelectedAudioTrack();
    if (track) {
      recordUndoCheckpoint(`aud-vol:${track.id}`);
      track.volume = parseInt(e.target.value, 10) / 100;
      document.getElementById('st-aud-vol-val').textContent = `${e.target.value}%`;
      studioPlayer.syncExternalAudio();
    }
  });
  document.getElementById('st-aud-fadein').addEventListener('change', (e) => {
    const track = getSelectedAudioTrack();
    if (track) {
      recordUndoCheckpoint();
      track.fadeIn = Math.max(0, parseFloat(e.target.value) || 0);
    }
  });
  document.getElementById('st-aud-fadeout').addEventListener('change', (e) => {
    const track = getSelectedAudioTrack();
    if (track) {
      recordUndoCheckpoint();
      track.fadeOut = Math.max(0, parseFloat(e.target.value) || 0);
    }
  });
  document.getElementById('st-aud-loop').addEventListener('change', (e) => {
    const sel = requireStudioSelection('audio', 'toggle audio loop');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.track.loop = e.target.checked;
    refreshStudioUI();
  });
  document.getElementById('st-aud-fit').addEventListener('change', (e) => {
    const sel = requireStudioSelection('audio', 'update audio fit option');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.track.fitToVideo = e.target.checked;
    studioPlayer.syncExternalAudio();
  });
  document.getElementById('st-aud-lock').addEventListener('click', () => {
    const sel = requireStudioSelection('audio', 'lock or unlock');
    if (!sel) return;
    recordUndoCheckpoint();
    sel.track.locked = !sel.track.locked;
    refreshStudioUI();
  });
  document.getElementById('st-aud-split-btn').addEventListener('click', () => {
    if (!requireStudioSelection('audio', 'split')) return;
    if (!splitAudioAtPlayhead()) {
      showToast('Move the playhead inside the selected audio clip to split it.', 'warning');
    }
  });
  document.getElementById('st-aud-gap-btn').addEventListener('click', () => {
    if (!requireStudioSelection('audio', 'insert silence gap')) return;
    insertAudioSilenceGapAtPlayhead(2);
  });
  document.getElementById('st-aud-delete-btn').addEventListener('click', () => deleteStudioSelection());

  // Project & FX Pane Listeners
  document.getElementById('st-master-mute').addEventListener('change', (e) => {
    recordUndoCheckpoint();
    project.audio.muteOriginalAudio = e.target.checked;
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
    updateAllMuteUIs();
  });
  document.getElementById('st-orig-vol').addEventListener('input', (e) => {
    recordUndoCheckpoint('orig-vol');
    const pct = parseInt(e.target.value, 10);
    project.audio.originalVolume = pct / 100;
    document.getElementById('st-orig-vol-val').textContent = `${pct}%`;
    if (pct > 0 && project.audio.muteOriginalAudio) project.audio.muteOriginalAudio = false;
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
    updateAllMuteUIs();
  });
  document.querySelectorAll('#st-color-presets .chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      recordUndoCheckpoint();
      project.colorAdjust.preset = btn.dataset.preset;
      renderStudioProjectPane();
      studioPlayer.renderAtTime(studioPlayer.currentTime, false);
    });
  });
  document.getElementById('st-text-enabled').addEventListener('change', (e) => {
    recordUndoCheckpoint();
    project.textOverlay.enabled = e.target.checked;
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
  });
  document.getElementById('st-text-input').addEventListener('input', (e) => {
    recordUndoCheckpoint('text-input');
    project.textOverlay.text = e.target.value;
    if (e.target.value.trim() && !project.textOverlay.enabled) project.textOverlay.enabled = true;
    renderStudioProjectPane();
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
  });
  document.getElementById('st-text-color').addEventListener('input', (e) => {
    recordUndoCheckpoint('text-color');
    project.textOverlay.color = e.target.value;
    studioPlayer.renderAtTime(studioPlayer.currentTime, false);
  });
  document.getElementById('st-fade-in').addEventListener('change', (e) => {
    recordUndoCheckpoint();
    project.settings.fadeIn = Math.max(0, Math.min(5, parseFloat(e.target.value) || 0));
  });
  document.getElementById('st-fade-out').addEventListener('change', (e) => {
    recordUndoCheckpoint();
    project.settings.fadeOut = Math.max(0, Math.min(5, parseFloat(e.target.value) || 0));
  });

  // --- Studio Timeline Toolbar Actions ---
  function splitVideoAtPlayhead(skipUndo = false) {
    const t = studioPlayer.currentTime;
    const targetClip =
      getSelectedClip() ||
      project.clips.find((c) => {
        const st = c.timelineStart || 0;
        const en = st + getClipEffectiveDuration(c);
        return t > st + 0.1 && t < en - 0.1;
      });
    if (!targetClip) return false;
    const st = targetClip.timelineStart || 0;
    const dur = getClipEffectiveDuration(targetClip);
    if (t <= st + 0.1 || t >= st + dur - 0.1) return false;

    if (!skipUndo) recordUndoCheckpoint();
    const elapsed = t - st;
    if (targetClip.type === 'image') {
      const rightClip = {
        ...targetClip,
        id: uid(),
        timelineStart: t,
        duration: Math.max(0.2, dur - elapsed),
        crop: targetClip.crop
          ? { ...targetClip.crop, boxNorm: { ...targetClip.crop.boxNorm } }
          : createDefaultClipCrop(),
      };
      targetClip.duration = Math.max(0.2, elapsed);
      project.clips.push(rightClip);
      selectedClipId = rightClip.id;
      return true;
    }

    const speed = Math.max(0.25, Math.min(4, Number(targetClip.speed) || 1));
    const splitSrc = Math.max(
      targetClip.trimStart + 0.1,
      Math.min((targetClip.trimStart || 0) + elapsed * speed, (targetClip.trimEnd ?? targetClip.duration) - 0.1)
    );
    const rightClip = {
      ...targetClip,
      id: uid(),
      timelineStart: t,
      trimStart: splitSrc,
      trimEnd: targetClip.trimEnd ?? targetClip.duration,
      cutRegions: [],
      crop: targetClip.crop
        ? { ...targetClip.crop, boxNorm: { ...targetClip.crop.boxNorm } }
        : createDefaultClipCrop(),
    };
    targetClip.trimEnd = splitSrc;
    project.clips.push(rightClip);
    selectedClipId = rightClip.id;
    return true;
  }

  function splitAudioAtPlayhead(skipUndo = false) {
    const t = studioPlayer.currentTime;
    const targetTrack =
      getSelectedAudioTrack() ||
      project.audioTracks.find((tr) => {
        const st = tr.startOffset || 0;
        const en = st + Math.max(0.1, (tr.trimEnd ?? tr.duration) - (tr.trimStart || 0));
        return t > st + 0.1 && t < en - 0.1;
      });
    if (!targetTrack) return false;
    const st = targetTrack.startOffset || 0;
    const tIn = targetTrack.trimStart || 0;
    const tOut = targetTrack.trimEnd ?? targetTrack.duration;
    const en = st + (tOut - tIn);
    if (t <= st + 0.1 || t >= en - 0.1) return false;

    if (!skipUndo) recordUndoCheckpoint();
    const splitSrc = tIn + (t - st);
    const rightTrack = {
      ...targetTrack,
      id: uid(),
      startOffset: t,
      trimStart: splitSrc,
      trimEnd: tOut,
    };
    targetTrack.trimEnd = splitSrc;
    project.audioTracks.push(rightTrack);
    selectedAudioTrackId = rightTrack.id;
    selectedClipId = null;
    refreshStudioUI();
    return true;
  }

  function insertAudioSilenceGapAtPlayhead(gapSec = 2, skipUndo = false) {
    if (!skipUndo) recordUndoCheckpoint();
    const t = studioPlayer.currentTime;
    const tr = getSelectedAudioTrack();
    if (tr) {
      const st = tr.startOffset || 0;
      const en = st + ((tr.trimEnd ?? tr.duration) - (tr.trimStart || 0));
      if (t > st + 0.1 && t < en - 0.1) {
        const laneId = tr.laneId;
        splitAudioAtPlayhead(true);
        const right = getSelectedAudioTrack();
        for (const a of project.audioTracks) {
          if (a.laneId === laneId && !a.locked && (a.id === right?.id || (a.startOffset || 0) >= t - 0.05)) {
            a.startOffset = (a.startOffset || 0) + gapSec;
          }
        }
        refreshStudioUI();
        return;
      }
      if (st >= t - 0.05) {
        for (const a of project.audioTracks) {
          if (a.laneId === tr.laneId && !a.locked && (a.startOffset || 0) >= t - 0.05) {
            a.startOffset = (a.startOffset || 0) + gapSec;
          }
        }
        refreshStudioUI();
        return;
      }
    }
    for (const a of project.audioTracks) {
      if ((a.startOffset || 0) >= t - 0.05 && !a.locked) {
        a.startOffset = (a.startOffset || 0) + gapSec;
      }
    }
    refreshStudioUI();
  }

  function insertEmptySpaceAtPlayhead(gapSec = 2) {
    recordUndoCheckpoint();
    const t = studioPlayer.currentTime;
    if (selectedAudioTrackId) {
      insertAudioSilenceGapAtPlayhead(gapSec, true);
      return;
    }
    const insideClip = project.clips.find((c) => {
      const st = c.timelineStart || 0;
      const en = st + getClipEffectiveDuration(c);
      return t > st + 0.1 && t < en - 0.1;
    });
    if (insideClip) {
      selectedClipId = insideClip.id;
      splitVideoAtPlayhead(true);
    }
    for (const c of project.clips) {
      if ((c.timelineStart || 0) >= t - 0.05 && !c.locked) {
        c.timelineStart = (c.timelineStart || 0) + gapSec;
      }
    }
    for (const a of project.audioTracks) {
      if ((a.startOffset || 0) >= t - 0.05 && !a.locked) {
        a.startOffset = (a.startOffset || 0) + gapSec;
      }
    }
    refreshStudioUI();
  }

  async function freezeFrameAtPlayhead() {
    const t = studioPlayer.currentTime;
    const { items } = getStudioTimelineLayout(project.clips);
    const active = items.find((it) => t >= it.start && t <= it.end && it.clip.type === 'video');
    if (!active) {
      showToast('Move the playhead onto a video clip first to capture a freeze frame.', 'warning');
      return;
    }
    const clip = active.clip;
    const holdDur = 2;
    const srcTime = studioPlayer.mapClipTimeToVideoSourceTime(clip, Math.max(0, t - active.start));
    try {
      const pngFile = await captureVideoFrameAt(clip.file, srcTime, `freeze-${formatTime(t)}.png`);
      const meta = await inspectImageFile(pngFile);
      recordUndoCheckpoint();
      const inside = t > active.start + 0.1 && t < active.end - 0.1;
      if (inside) {
        selectedClipId = clip.id;
        splitVideoAtPlayhead(true);
      }
      for (const c of project.clips) {
        if ((c.timelineStart || 0) >= t - 0.05) {
          c.timelineStart = (c.timelineStart || 0) + holdDur;
        }
      }
      const freezeAsset = { id: uid(), type: 'image', file: pngFile, name: pngFile.name, duration: holdDur, ...meta };
      mediaBin.push(freezeAsset);
      const freezeClip = makeClipFromAsset(freezeAsset, t);
      freezeClip.duration = holdDur;
      freezeClip.rotation = clip.rotation || 0;
      freezeClip.flipH = Boolean(clip.flipH);
      freezeClip.flipV = Boolean(clip.flipV);
      project.clips.push(freezeClip);
      selectedClipId = freezeClip.id;
      selectedAudioTrackId = null;
      refreshStudioUI();
    } catch (err) {
      showToast('Could not capture freeze frame: ' + (err.message || err), 'error');
    }
  }

  function deleteStudioSelection(skipUndo = false) {
    const sel = requireStudioSelection('any', 'delete');
    if (!sel) return false;
    if (!skipUndo) recordUndoCheckpoint();
    if (sel.track) {
      project.audioTracks = project.audioTracks.filter((t) => t.id !== sel.track.id);
      selectedAudioTrackId = project.audioTracks[0]?.id || null;
      studioPlayer.syncAudioPool();
      closeStudioDrawer();
      refreshStudioUI();
      return true;
    }
    if (sel.clip) {
      const idx = project.clips.findIndex((c) => c.id === sel.clip.id);
      if (idx >= 0) {
        project.clips.splice(idx, 1);
        selectedClipId = project.clips[0]?.id || null;
        setStudioCropEdit(false);
        closeStudioDrawer();
        refreshStudioUI();
        return true;
      }
    }
    return false;
  }

  function copyStudioSelection() {
    const sel = requireStudioSelection('any', 'copy');
    if (!sel) return false;
    if (sel.clip) {
      studioClipboard = { kind: 'video', data: cloneClipsForSnapshot([sel.clip])[0] };
      showToast(`Copied "${sel.clip.name}" — press Ctrl+V to paste.`, 'info', 2200);
      return true;
    }
    if (sel.track) {
      studioClipboard = { kind: 'audio', data: cloneAudioTrack(sel.track) };
      showToast(`Copied "${sel.track.name}" — press Ctrl+V to paste.`, 'info', 2200);
      return true;
    }
    return false;
  }

  function cutStudioSelection() {
    const sel = requireStudioSelection('any', 'cut');
    if (!sel) return false;
    if (sel.clip) {
      studioClipboard = { kind: 'video', data: cloneClipsForSnapshot([sel.clip])[0] };
    } else if (sel.track) {
      studioClipboard = { kind: 'audio', data: cloneAudioTrack(sel.track) };
    }
    deleteStudioSelection(false);
    showToast('Cut to clipboard — press Ctrl+V to paste.', 'info', 2200);
    return true;
  }

  function pasteStudioClipboard(targetTime = null) {
    if (!studioClipboard?.data) {
      showToast('Clipboard is empty — select a video or audio clip and press Ctrl+C first.', 'warning');
      return false;
    }
    const baseT = typeof targetTime === 'number' ? Math.max(0, targetTime) : studioPlayer.currentTime;
    recordUndoCheckpoint();
    if (studioClipboard.kind === 'video') {
      const pasted = cloneClipsForSnapshot([studioClipboard.data])[0];
      pasted.id = uid();
      pasted.locked = false;
      const dur = getClipEffectiveDuration(pasted);
      pasted.timelineStart = findFreeVideoSlot(baseT, dur);
      project.clips.push(pasted);
      selectedClipId = pasted.id;
      selectedAudioTrackId = null;
      refreshStudioUI();
      showToast(`Pasted "${pasted.name}".`, 'info', 1800);
      return true;
    }
    if (studioClipboard.kind === 'audio') {
      const firstLaneId = ensureAudioLanes();
      const pasted = cloneAudioTrack(studioClipboard.data);
      pasted.id = uid();
      pasted.locked = false;
      const validLane = project.audioLanes.some((l) => l.id === selectedAudioLaneId)
        ? selectedAudioLaneId
        : project.audioLanes.some((l) => l.id === pasted.laneId)
        ? pasted.laneId
        : firstLaneId;
      pasted.laneId = validLane;
      const dur = Math.max(0.1, (pasted.trimEnd ?? pasted.duration) - (pasted.trimStart || 0));
      pasted.startOffset = findFreeAudioSlot(validLane, baseT, dur);
      project.audioTracks.push(pasted);
      selectedAudioTrackId = pasted.id;
      selectedAudioLaneId = validLane;
      selectedClipId = null;
      refreshStudioUI();
      showToast(`Pasted "${pasted.name}".`, 'info', 1800);
      return true;
    }
    return false;
  }

  function duplicateStudioSelection() {
    const sel = requireStudioSelection('any', 'duplicate');
    if (!sel) return false;
    if (sel.clip) {
      studioClipboard = { kind: 'video', data: cloneClipsForSnapshot([sel.clip])[0] };
      const after = (sel.clip.timelineStart || 0) + getClipEffectiveDuration(sel.clip);
      return pasteStudioClipboard(after);
    }
    if (sel.track) {
      studioClipboard = { kind: 'audio', data: cloneAudioTrack(sel.track) };
      const dur = Math.max(0.1, (sel.track.trimEnd ?? sel.track.duration) - (sel.track.trimStart || 0));
      return pasteStudioClipboard((sel.track.startOffset || 0) + dur);
    }
    return false;
  }

  function resolveArrowStepStart(curStart, dur, sortedOthers, delta, hopOnBump) {
    const desired = Math.max(0, curStart + delta);
    const blocker = sortedOthers.find((o) => desired < o.en - 0.01 && desired + dur > o.st + 0.01);
    if (!blocker) return desired;

    if (delta > 0) {
      const touching = Math.max(0, blocker.st - dur);
      if (curStart >= touching - 0.025 || hopOnBump) {
        return findFreeSlotOnIntervals(sortedOthers, blocker.en, dur);
      }
      return touching;
    }

    const touching = blocker.en;
    if (curStart <= touching + 0.025 || hopOnBump) {
      const before = Math.max(0, blocker.st - dur);
      const overlapsBefore = sortedOthers.some((o) => before < o.en - 0.01 && before + dur > o.st + 0.01);
      if (!overlapsBefore && before < curStart - 0.01) return before;
      const idx = sortedOthers.indexOf(blocker);
      for (let i = idx - 1; i >= 0; i--) {
        const prev = sortedOthers[i];
        const nextSt = sortedOthers[i + 1].st;
        if (nextSt - prev.en >= dur - 0.01) {
          return Math.max(prev.en, nextSt - dur);
        }
      }
      const firstSt = sortedOthers[0]?.st ?? 0;
      return firstSt >= dur - 0.01 ? Math.max(0, firstSt - dur) : curStart;
    }
    return touching;
  }

  function nudgeSelectedByArrows(code, shiftKey) {
    const clip = getSelectedClip();
    const track = getSelectedAudioTrack();
    if (!clip && !track) return false;
    const step = shiftKey ? 1.0 : 0.2;

    if (clip) {
      if (code === 'ArrowUp' || code === 'ArrowDown') return true;
      if (clip.locked) {
        showToast('Selected clip is locked — unlock it first to move.', 'warning', 2400);
        return true;
      }
      const dur = getClipEffectiveDuration(clip);
      const others = project.clips
        .filter((c) => c.id !== clip.id)
        .map((c) => ({ st: c.timelineStart || 0, en: (c.timelineStart || 0) + getClipEffectiveDuration(c) }))
        .sort((a, b) => a.st - b.st);
      const delta = code === 'ArrowLeft' ? -step : step;
      const nextStart = resolveArrowStepStart(clip.timelineStart || 0, dur, others, delta, shiftKey);
      const rounded = Math.round(nextStart * 100) / 100;
      if (Math.abs(rounded - (clip.timelineStart || 0)) > 0.001) {
        recordUndoCheckpoint(`nudge:video:${clip.id}`);
        clip.timelineStart = rounded;
        refreshStudioUI();
      }
      studioTimeline.showItemTooltip(
        'video',
        clip.id,
        `Start: ${formatTime(clip.timelineStart, true)} • End: ${formatTime(clip.timelineStart + dur, true)}`
      );
      return true;
    }

    if (track) {
      if (track.locked) {
        showToast('Selected audio is locked — unlock it first to move.', 'warning', 2400);
        return true;
      }
      const firstLaneId = ensureAudioLanes();
      const dur = Math.max(0.1, (track.trimEnd ?? track.duration) - (track.trimStart || 0));
      if (code === 'ArrowUp' || code === 'ArrowDown') {
        const curIdx = project.audioLanes.findIndex((l) => l.id === (track.laneId ?? firstLaneId));
        const nextIdx = code === 'ArrowUp' ? curIdx - 1 : curIdx + 1;
        if (nextIdx < 0 || nextIdx >= project.audioLanes.length) {
          showToast(
            code === 'ArrowUp' ? 'Already on the top Audio Track.' : 'Already on the bottom Audio Track.',
            'info',
            1800
          );
          return true;
        }
        recordUndoCheckpoint(`nudge-lane:audio:${track.id}`);
        const targetLane = project.audioLanes[nextIdx];
        track.startOffset = findFreeAudioSlot(targetLane.id, track.startOffset || 0, dur, track.id);
        track.laneId = targetLane.id;
        selectedAudioLaneId = targetLane.id;
        refreshStudioUI();
        studioTimeline.showItemTooltip(
          'audio',
          track.id,
          `${targetLane.name} • Start: ${formatTime(track.startOffset, true)}`
        );
        return true;
      }

      const laneId = track.laneId ?? firstLaneId;
      const others = project.audioTracks
        .filter((t) => t.id !== track.id && (t.laneId ?? firstLaneId) === laneId)
        .map((t) => {
          const st = t.startOffset || 0;
          const len = Math.max(0.1, (t.trimEnd ?? t.duration) - (t.trimStart || 0));
          return { st, en: st + len };
        })
        .sort((a, b) => a.st - b.st);
      const delta = code === 'ArrowLeft' ? -step : step;
      const nextStart = resolveArrowStepStart(track.startOffset || 0, dur, others, delta, shiftKey);
      const rounded = Math.round(nextStart * 100) / 100;
      if (Math.abs(rounded - (track.startOffset || 0)) > 0.001) {
        recordUndoCheckpoint(`nudge:audio:${track.id}`);
        track.startOffset = rounded;
        refreshStudioUI();
      }
      studioTimeline.showItemTooltip(
        'audio',
        track.id,
        `Start: ${formatTime(track.startOffset, true)} • End: ${formatTime(track.startOffset + dur, true)}`
      );
      return true;
    }
    return false;
  }

  document.getElementById('tl-undo-btn').addEventListener('click', undoStudioAction);
  document.getElementById('tl-redo-btn').addEventListener('click', redoStudioAction);
  document.getElementById('tl-copy-btn').addEventListener('click', copyStudioSelection);
  document.getElementById('tl-paste-btn').addEventListener('click', () => pasteStudioClipboard());
  document.getElementById('tl-add-audio-lane-btn').addEventListener('click', () => addAudioLane());
  document.getElementById('tl-props-btn').addEventListener('click', () => {
    if (!requireStudioSelection('any', 'edit its settings')) return;
    openStudioDrawer('selection');
  });
  document.getElementById('tl-split-btn').addEventListener('click', () => {
    const sel = requireStudioSelection('any', 'split');
    if (!sel) return;
    if (sel.track) {
      if (!splitAudioAtPlayhead()) {
        showToast('Move the playhead inside the selected audio clip to split it.', 'warning');
      }
    } else if (splitVideoAtPlayhead()) {
      refreshStudioUI();
    } else {
      showToast('Move the playhead inside the selected clip to split it.', 'warning');
    }
  });
  document.getElementById('tl-insert-gap-btn').addEventListener('click', () => {
    if (!requireStudioSelection('any', 'insert empty space')) return;
    insertEmptySpaceAtPlayhead(2);
  });
  document.getElementById('tl-freeze-audio-btn').addEventListener('click', () => {
    const sel = requireStudioSelection('audio-or-video-sound', 'freeze or mute audio');
    if (!sel) return;
    recordUndoCheckpoint();
    if (sel.track) {
      sel.track.enabled = sel.track.enabled === false;
      refreshStudioUI();
      return;
    }
    if (sel.clip?.type === 'video') {
      sel.clip.muted = !sel.clip.muted;
      refreshStudioUI();
    }
  });
  document.getElementById('tl-freeze-frame-btn').addEventListener('click', () => {
    if (!requireStudioSelection('video', 'capture a freeze frame')) return;
    freezeFrameAtPlayhead();
  });
  document.getElementById('st-freeze-frame-btn').addEventListener('click', () => {
    if (!requireStudioSelection('video', 'capture a freeze frame')) return;
    freezeFrameAtPlayhead();
  });
  document.getElementById('tl-lock-btn').addEventListener('click', () => {
    const sel = requireStudioSelection('any', 'lock or unlock');
    if (!sel) return;
    recordUndoCheckpoint();
    if (sel.clip) sel.clip.locked = !sel.clip.locked;
    else if (sel.track) sel.track.locked = !sel.track.locked;
    refreshStudioUI();
  });
  document.getElementById('tl-delete-btn').addEventListener('click', () => deleteStudioSelection());

  const zoomSlider = document.getElementById('tl-zoom-slider');
  zoomSlider.addEventListener('input', () => studioTimeline.setZoom(parseFloat(zoomSlider.value)));
  document.getElementById('tl-zoom-out').addEventListener('click', () => {
    const z = Math.max(15, studioTimeline.pxPerSec - 15);
    zoomSlider.value = z;
    studioTimeline.setZoom(z);
  });
  document.getElementById('tl-zoom-in').addEventListener('click', () => {
    const z = Math.min(200, studioTimeline.pxPerSec + 15);
    zoomSlider.value = z;
    studioTimeline.setZoom(z);
  });
  document.getElementById('tl-zoom-fit').addEventListener('click', () => {
    const z = studioTimeline.fitToWidth();
    zoomSlider.value = Math.round(z);
  });

  // --- Studio Keyboard Shortcuts ---
  document.addEventListener('keydown', (e) => {
    if (editorMode !== 'studio') return;
    if (!resultWorkspace.classList.contains('hidden')) return;
    if (!processingOverlay.classList.contains('hidden')) return;

    if (e.code === 'Escape') {
      hideStudioContextMenu();
      closeStudioDrawer();
      if (studioCropEditActive) setStudioCropEdit(false);
      return;
    }

    const activeEl = document.activeElement;
    const tag = activeEl?.tagName;
    const isRangeInput = tag === 'INPUT' && activeEl.type === 'range';
    const isTextControl =
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      activeEl?.isContentEditable ||
      (tag === 'INPUT' && !['range', 'checkbox', 'button'].includes(activeEl.type));
    if (isTextControl) return;

    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    const key = (e.key || '').toLowerCase();

    if (mod) {
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undoStudioAction();
        return;
      }
      if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        redoStudioAction();
        return;
      }
      if (key === 'c') {
        e.preventDefault();
        copyStudioSelection();
        return;
      }
      if (key === 'x') {
        e.preventDefault();
        cutStudioSelection();
        return;
      }
      if (key === 'v') {
        e.preventDefault();
        pasteStudioClipboard();
        return;
      }
      if (key === 'd') {
        e.preventDefault();
        duplicateStudioSelection();
        return;
      }
    }

    if (e.code === 'Space') {
      e.preventDefault();
      handleTransportPlayToggle();
    } else if (
      !isRangeInput &&
      (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown')
    ) {
      if (!e.altKey && (getSelectedClip() || getSelectedAudioTrack())) {
        e.preventDefault();
        nudgeSelectedByArrows(e.code, e.shiftKey);
      } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        const jump = e.shiftKey ? 5 : 1;
        studioPlayer.seek(
          e.code === 'ArrowLeft'
            ? Math.max(0, studioPlayer.currentTime - jump)
            : Math.min(studioPlayer.totalDuration, studioPlayer.currentTime + jump)
        );
      }
    } else if (e.code === 'Delete' || e.code === 'Backspace') {
      e.preventDefault();
      deleteStudioSelection();
    }
  });

  // --- Studio Export & Shared Result Handling ---
  document.getElementById('studio-export-btn').addEventListener('click', async () => {
    if (!project.clips.length) {
      showToast('Add at least one video or image clip to the timeline before exporting.', 'warning');
      return;
    }
    try {
      await showProcessing('Initializing FFmpeg engine...');
      const blob = await exportProject(project, setProgress, setStatus);
      hideProcessing();
      showResult(blob, 'video');
    } catch (err) {
      hideProcessing();
      if (String(err?.message).includes('cancelled')) return;
      console.error(err);
      showToast('Error processing video: ' + (err.message || err), 'error');
    }
  });

  document.getElementById('studio-export-mp3-btn').addEventListener('click', async () => {
    if (!project.clips.length && !project.audioTracks.length) {
      showToast('Add media or audio to extract MP3.', 'warning');
      return;
    }
    try {
      await showProcessing('Extracting audio track...');
      const blob = await exportAudioOnly(project, setProgress, setStatus);
      hideProcessing();
      showResult(blob, 'audio');
    } catch (err) {
      hideProcessing();
      if (String(err?.message).includes('cancelled')) return;
      console.error(err);
      showToast('Audio extract failed: ' + (err.message || err), 'error');
    }
  });

  function showResult(blob, kind = 'video') {
    workspace.classList.add('hidden');
    studioWorkspace.classList.add('hidden');
    topbarStudioActions.classList.add('hidden');
    resultWorkspace.classList.remove('hidden');

    if (currentResultUrl) {
      try { URL.revokeObjectURL(currentResultUrl); } catch {}
    }
    currentResultBlob = blob;
    currentResultType = kind;
    currentResultUrl = URL.createObjectURL(blob);

    const isStudio = editorMode === 'studio';
    backToEditorBtn.classList.remove('hidden');
    backToEditorBtn.textContent = isStudio ? 'Back to Project' : '← Back to Editor';
    continueEditingBtn.classList.toggle('hidden', !isStudio || kind === 'audio');

    if (kind === 'audio') {
      resultVideo.classList.add('hidden');
      resultVideo.src = '';
      resultAudio.classList.remove('hidden');
      resultAudio.src = currentResultUrl;
      resultMeta.textContent = `MP3 Audio • ${formatFileSize(blob.size)}`;
    } else {
      resultAudio.classList.add('hidden');
      resultAudio.src = '';
      resultVideo.classList.remove('hidden');
      resultVideo.src = currentResultUrl;
      if (isStudio) {
        const { totalDuration } = getStudioTimelineLayout(project.clips);
        resultMeta.textContent = `MP4 Video • ~${formatTime(totalDuration)} • ${formatFileSize(blob.size)}`;
        resultMeta.classList.remove('hidden');
      } else {
        resultMeta.textContent = '';
        resultMeta.classList.add('hidden');
      }
    }
  }

  downloadBtn.addEventListener('click', async () => {
    if (!currentResultBlob) return;
    const isAudio = currentResultType === 'audio';
    const suggestedName = isAudio ? 'extracted-audio.mp3' : 'edited-video.mp4';
    const mime = isAudio ? 'audio/mpeg' : 'video/mp4';
    const ext = isAudio ? '.mp3' : '.mp4';
    try {
      if (window.showSaveFilePicker) {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: isAudio ? 'MP3 Audio' : 'MP4 Video', accept: { [mime]: [ext] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(currentResultBlob);
        await writable.close();
      } else {
        const url = URL.createObjectURL(currentResultBlob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = suggestedName;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 120);
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Error saving file:', err);
        showToast('Failed to save file.', 'error');
      }
    }
  });

  backToEditorBtn.addEventListener('click', () => {
    resultVideo.pause();
    resultAudio.pause();
    resultWorkspace.classList.add('hidden');
    if (editorMode === 'studio') {
      studioWorkspace.classList.remove('hidden');
      topbarStudioActions.classList.remove('hidden');
      setTimeout(() => {
        studioCropCtrl.updateSize();
        studioTimeline.render();
      }, 60);
    } else if (editorMode === 'classic') {
      workspace.classList.remove('hidden');
      setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    }
  });

  continueEditingBtn.addEventListener('click', async () => {
    if (!currentResultBlob || currentResultType !== 'video' || editorMode !== 'studio') return;
    const file = new File([currentResultBlob], 'edited-video.mp4', { type: 'video/mp4' });
    resetAllStates();
    await handleStudioFiles([file]);
  });

  function resetAllStates() {
    if (recordState !== 'idle') cancelVoiceRecording();
    studioPlayer.destroy();
    classicLegacy.reset();
    aiController?.reset();
    mediaBin.forEach((m) => { if (m.url) try { URL.revokeObjectURL(m.url); } catch {} });
    project.clips.forEach((c) => { if (c.url) try { URL.revokeObjectURL(c.url); } catch {} });
    project.audioTracks.forEach((t) => { if (t.url) try { URL.revokeObjectURL(t.url); } catch {} });

    mediaBin = [];
    project = createInitialProject();
    selectedClipId = null;
    selectedAudioTrackId = null;
    selectedAudioLaneId = project.audioLanes[0]?.id || null;
    studioCropEditActive = false;
    undoStack = [];
    redoStack = [];
    pendingDragSnapshot = null;
    lastUndoCoalesce = { key: null, ts: 0 };
    studioClipboard = null;
    hideStudioContextMenu();
    closeStudioDrawer();
    studioCropDoneBar?.classList.add('hidden');
    studioEnableAudioBtn?.classList.add('hidden');

    studioVideo.src = '';
    studioVideo.muted = false;
    studioVideo.volume = 1;
    studioVideo.removeAttribute('data-clip-id');
    studioVideo.removeAttribute('data-clip-url');
    studioImage.src = '';
    studioImage.removeAttribute('data-clip-id');
  }

  editAgainBtn.addEventListener('click', () => {
    resetAllStates();
    editorMode = null;
    resultVideo.pause();
    resultAudio.pause();
    resultVideo.src = '';
    resultAudio.src = '';
    resultWorkspace.classList.add('hidden');
    workspace.classList.add('hidden');
    studioWorkspace.classList.add('hidden');
    aiWorkspace?.classList.add('hidden');
    topbarStudioActions.classList.add('hidden');
    projectSummaryPill.classList.add('hidden');
    editAgainBtn.classList.add('hidden');
    uploadZone.classList.remove('hidden');
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Desktop App Download section: hide inside Electron, highlight visitor OS, copy Homebrew cmd
  (function initDesktopDownloadUi() {
    const isElectron = location.protocol === 'app:' || /\bElectron\//i.test(navigator.userAgent || '');
    if (isElectron) {
      document.body.classList.add('is-electron-app');
      return;
    }

    const ua = (navigator.userAgent || '').toLowerCase();
    let detectedOs = null;
    if (ua.includes('mac')) detectedOs = 'mac';
    else if (ua.includes('win')) detectedOs = 'win';
    else if (ua.includes('linux')) detectedOs = 'linux';

    if (detectedOs) {
      const card = document.querySelector(`.desktop-os-card[data-os="${detectedOs}"]`);
      card?.classList.add('is-current-os');
    }

    const copyBtns = document.querySelectorAll('.desktop-copy-btn[data-copy-target]');
    copyBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetEl = document.getElementById(btn.dataset.copyTarget);
        const cmd = (targetEl?.textContent || '').trim();
        if (!cmd) return;
        try {
          await navigator.clipboard.writeText(cmd);
          const prev = btn.textContent;
          btn.textContent = 'Copied ✓';
          setTimeout(() => { btn.textContent = prev; }, 1600);
          showToast('Command copied to clipboard.', 'info', 2000);
        } catch {
          showToast('Could not copy automatically — please copy the command manually.', 'warning');
        }
      });
    });
  })();
});
