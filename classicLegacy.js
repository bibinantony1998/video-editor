import { processVideoCrop, processVideoTrim } from './videoProcessor.js';

/**
 * Initializes the original single-video Quick Crop & Trim workspace (no audio/merge features).
 */
export function initClassicLegacyMode({
  onEntered,
  onShowProcessing,
  onHideProcessing,
  onProgress,
  onShowResult,
  onNotify,
}) {
  const notify = (msg, type = 'error') => {
    if (typeof onNotify === 'function') onNotify(msg, type);
  };
  const mainVideo = document.getElementById('main-video');
  const cropCanvas = document.getElementById('crop-canvas');
  const timelineDock = document.getElementById('timeline-dock');
  const dockResizer = document.getElementById('dock-resizer');
  const regionsList = document.getElementById('regions-list');
  const redactStyleGroup = document.getElementById('redact-style-group');
  const colorPickerWrapper = document.getElementById('color-picker-wrapper');
  const applyCropBtn = document.getElementById('apply-crop-btn');
  const applyTrimBtn = document.getElementById('apply-trim-btn');
  const trimProcessError = document.getElementById('trim-process-error');

  let currentFile = null;
  let currentUrl = '';
  let videoDuration = 0;
  let cropBox = { x: 50, y: 50, w: 200, h: 200 };
  let isDraggingCrop = false;
  let isResizingCrop = false;
  let isDrawingNewCrop = false;
  let isResizingDock = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let newCropStartX = 0;
  let newCropStartY = 0;
  let initialCropBox = null;
  let resizeHandle = '';
  let dockStartY = 0;
  let dockStartHeight = 0;
  let currentTab = 'crop-panel';
  let regions = [];
  let touchedRegions = new Set();

  function formatLegacyTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 10);
    const mStr = String(m).padStart(2, '0');
    const sStr = String(s).padStart(2, '0');
    return ms > 0 ? `${mStr}:${sStr}.${ms}` : `${mStr}:${sStr}`;
  }

  function parseLegacyTime(str) {
    if (!str) return 0;
    const parts = str.split(':');
    if (parts.length === 2) return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
    if (parts.length === 3) return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
    return parseFloat(str) || 0;
  }

  function updateCropInputsUI() {
    const x = Math.round(cropBox.x);
    const y = Math.round(cropBox.y);
    const w = Math.round(cropBox.w);
    const h = Math.round(cropBox.h);
    const tl = document.getElementById('corner-tl');
    const tr = document.getElementById('corner-tr');
    const bl = document.getElementById('corner-bl');
    const br = document.getElementById('corner-br');
    if (tl) tl.textContent = `${x}, ${y}`;
    if (tr) tr.textContent = `${x + w}, ${y}`;
    if (bl) bl.textContent = `${x}, ${y + h}`;
    if (br) br.textContent = `${x + w}, ${y + h}`;
  }

  function drawCropBox() {
    if (currentTab !== 'crop-panel') return;
    const ctx = cropCanvas.getContext('2d');
    ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);

    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
    ctx.clearRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h);

    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cropBox.x + cropBox.w / 3, cropBox.y);
    ctx.lineTo(cropBox.x + cropBox.w / 3, cropBox.y + cropBox.h);
    ctx.moveTo(cropBox.x + (cropBox.w / 3) * 2, cropBox.y);
    ctx.lineTo(cropBox.x + (cropBox.w / 3) * 2, cropBox.y + cropBox.h);
    ctx.moveTo(cropBox.x, cropBox.y + cropBox.h / 3);
    ctx.lineTo(cropBox.x + cropBox.w, cropBox.y + cropBox.h / 3);
    ctx.moveTo(cropBox.x, cropBox.y + (cropBox.h / 3) * 2);
    ctx.lineTo(cropBox.x + cropBox.w, cropBox.y + (cropBox.h / 3) * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h);

    ctx.fillStyle = '#3b82f6';
    const hs = 5;
    const handles = [
      { x: cropBox.x - hs, y: cropBox.y - hs },
      { x: cropBox.x + cropBox.w / 2 - hs, y: cropBox.y - hs },
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y - hs },
      { x: cropBox.x - hs, y: cropBox.y + cropBox.h / 2 - hs },
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y + cropBox.h / 2 - hs },
      { x: cropBox.x - hs, y: cropBox.y + cropBox.h - hs },
      { x: cropBox.x + cropBox.w / 2 - hs, y: cropBox.y + cropBox.h - hs },
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y + cropBox.h - hs },
    ];
    handles.forEach((h) => {
      ctx.fillRect(h.x, h.y, 10, 10);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(h.x, h.y, 10, 10);
    });
    updateCropInputsUI();
  }

  function setupCropCanvas() {
    const rect = mainVideo.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    cropCanvas.width = rect.width;
    cropCanvas.height = rect.height;
    cropBox = {
      x: rect.width * 0.12,
      y: rect.height * 0.12,
      w: rect.width * 0.76,
      h: rect.height * 0.76,
    };
    drawCropBox();
  }

  function getHoverRegion(mx, my) {
    const hit = 15;
    const { x: cx, y: cy, w: cw, h: ch } = cropBox;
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
  }

  document.querySelectorAll('#editor-workspace .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#editor-workspace .tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('#editor-workspace .tab-content').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      currentTab = btn.dataset.tab;
      document.getElementById(currentTab).classList.add('active');

      const trimDock = document.getElementById('trim-dock-content');
      const cropDock = document.getElementById('crop-dock-content');
      if (currentTab === 'crop-panel') {
        cropCanvas.style.pointerEvents = 'auto';
        trimDock.classList.add('hidden');
        cropDock.classList.remove('hidden');
        drawCropBox();
      } else {
        cropCanvas.style.pointerEvents = 'none';
        cropCanvas.getContext('2d').clearRect(0, 0, cropCanvas.width, cropCanvas.height);
        trimDock.classList.remove('hidden');
        cropDock.classList.add('hidden');
      }
    });
  });

  cropCanvas.style.pointerEvents = 'auto';

  document.querySelectorAll('input[name="crop-mode"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      redactStyleGroup.classList.toggle('hidden', e.target.value !== 'remove');
    });
  });

  document.querySelectorAll('input[name="redact-style"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      colorPickerWrapper.classList.toggle('hidden', e.target.value !== 'color');
    });
  });

  window.addEventListener('resize', () => {
    if (!currentFile) return;
    const rect = mainVideo.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      cropCanvas.width = rect.width;
      cropCanvas.height = rect.height;
      drawCropBox();
    }
  });

  cropCanvas.addEventListener('mousemove', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop) return;
    const rect = cropCanvas.getBoundingClientRect();
    const region = getHoverRegion(e.clientX - rect.left, e.clientY - rect.top);
    if (region === 'tl' || region === 'br') cropCanvas.style.cursor = 'nwse-resize';
    else if (region === 'tr' || region === 'bl') cropCanvas.style.cursor = 'nesw-resize';
    else if (region === 't' || region === 'b') cropCanvas.style.cursor = 'ns-resize';
    else if (region === 'l' || region === 'r') cropCanvas.style.cursor = 'ew-resize';
    else if (region === 'inside') cropCanvas.style.cursor = 'move';
    else cropCanvas.style.cursor = 'crosshair';
  });

  cropCanvas.addEventListener('mousedown', (e) => {
    const rect = cropCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const region = getHoverRegion(mx, my);
    if (region === 'inside') {
      isDraggingCrop = true;
    } else if (region) {
      resizeHandle = region;
      isResizingCrop = true;
    } else {
      isDrawingNewCrop = true;
      newCropStartX = mx;
      newCropStartY = my;
      cropBox = { x: mx, y: my, w: 0, h: 0 };
    }
    dragStartX = mx;
    dragStartY = my;
    initialCropBox = { ...cropBox };
  });

  window.addEventListener('mousemove', (e) => {
    if (isResizingDock) {
      const dy = dockStartY - e.clientY;
      timelineDock.style.height = `${Math.max(100, Math.min(dockStartHeight + dy, window.innerHeight * 0.6))}px`;
      return;
    }
    if (!isDraggingCrop && !isResizingCrop && !isDrawingNewCrop) return;
    const rect = cropCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const dx = mx - dragStartX;
    const dy = my - dragStartY;

    if (isDrawingNewCrop) {
      cropBox.w = Math.max(20, Math.abs(mx - newCropStartX));
      cropBox.h = Math.max(20, Math.abs(my - newCropStartY));
      cropBox.x = Math.min(mx, newCropStartX);
      cropBox.y = Math.min(my, newCropStartY);
    } else if (isDraggingCrop) {
      cropBox.x = Math.max(0, Math.min(initialCropBox.x + dx, cropCanvas.width - cropBox.w));
      cropBox.y = Math.max(0, Math.min(initialCropBox.y + dy, cropCanvas.height - cropBox.h));
    } else if (isResizingCrop) {
      if (resizeHandle.includes('l')) {
        let newW = initialCropBox.w - dx;
        let newX = initialCropBox.x + dx;
        if (newX < 0) { newW = initialCropBox.w + initialCropBox.x; newX = 0; }
        if (newW >= 20) { cropBox.x = newX; cropBox.w = newW; }
        else { cropBox.x = initialCropBox.x + initialCropBox.w - 20; cropBox.w = 20; }
      }
      if (resizeHandle.includes('r')) {
        let newW = initialCropBox.w + dx;
        if (initialCropBox.x + newW > cropCanvas.width) newW = cropCanvas.width - initialCropBox.x;
        cropBox.w = Math.max(20, newW);
      }
      if (resizeHandle.includes('t')) {
        let newY = initialCropBox.y + dy;
        let newH = initialCropBox.h - dy;
        if (newY < 0) { newH = initialCropBox.h + initialCropBox.y; newY = 0; }
        if (newH >= 20) { cropBox.y = newY; cropBox.h = newH; }
        else { cropBox.y = initialCropBox.y + initialCropBox.h - 20; cropBox.h = 20; }
      }
      if (resizeHandle.includes('b')) {
        let newH = initialCropBox.h + dy;
        if (initialCropBox.y + newH > cropCanvas.height) newH = cropCanvas.height - initialCropBox.y;
        cropBox.h = Math.max(20, newH);
      }
    }
    drawCropBox();
  });

  window.addEventListener('mouseup', () => {
    if (isResizingDock) {
      isResizingDock = false;
      document.body.style.cursor = '';
      return;
    }
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop) {
      isDraggingCrop = false;
      isResizingCrop = false;
      isDrawingNewCrop = false;
      resizeHandle = '';
      if (cropBox.w < 20) cropBox.w = 20;
      if (cropBox.h < 20) cropBox.h = 20;
      drawCropBox();
    }
  });

  dockResizer?.addEventListener('mousedown', (e) => {
    isResizingDock = true;
    dockStartY = e.clientY;
    dockStartHeight = timelineDock.offsetHeight;
    document.body.style.cursor = 'ns-resize';
  });

  function validateRegions(validateAll = false) {
    const errors = {};
    let globalError = '';
    for (const r of regions) {
      if (!validateAll && !touchedRegions.has(r.id)) continue;
      const msgs = [];
      if (r.start < 0) msgs.push('Start time cannot be negative.');
      if (r.end < 0) msgs.push('End time cannot be negative.');
      if (r.start >= r.end) msgs.push('Start must be less than end time.');
      if (r.start > videoDuration) msgs.push(`Start exceeds video length (${formatLegacyTime(videoDuration)}).`);
      if (r.end > videoDuration) msgs.push(`End exceeds video length (${formatLegacyTime(videoDuration)}).`);
      if (msgs.length) errors[r.id] = msgs;
    }
    const checked = validateAll ? regions : regions.filter((r) => touchedRegions.has(r.id));
    const sorted = [...checked].sort((a, b) => a.start - b.start);
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i].end > sorted[i + 1].start) {
        globalError = `Region ${regions.indexOf(sorted[i]) + 1} and Region ${regions.indexOf(sorted[i + 1]) + 1} overlap — regions cannot overlap each other.`;
        break;
      }
    }
    return { errors, globalError };
  }

  function applyValidationUI(validateAll = false) {
    const { errors, globalError } = validateRegions(validateAll);
    regionsList.querySelectorAll('.region-item-wrapper[data-region-id]').forEach((el) => {
      const id = parseInt(el.dataset.regionId, 10);
      const msgEl = el.querySelector('.region-error');
      const inputs = el.querySelectorAll('input.time-input');
      if (errors[id]) {
        msgEl.textContent = errors[id].join(' ');
        msgEl.classList.remove('hidden');
        inputs.forEach((inp) => inp.classList.add('input-error'));
      } else {
        msgEl.textContent = '';
        msgEl.classList.add('hidden');
        inputs.forEach((inp) => inp.classList.remove('input-error'));
      }
    });
    let globalBanner = document.getElementById('trim-global-error');
    if (!globalBanner) {
      globalBanner = document.createElement('div');
      globalBanner.id = 'trim-global-error';
      globalBanner.className = 'trim-global-error hidden';
      regionsList.parentNode.insertBefore(globalBanner, regionsList);
    }
    if (globalError) {
      globalBanner.textContent = '⚠ ' + globalError;
      globalBanner.classList.remove('hidden');
    } else {
      globalBanner.textContent = '';
      globalBanner.classList.add('hidden');
    }
    return Object.keys(errors).length === 0 && !globalError;
  }

  function renderRegions() {
    regionsList.innerHTML = '';
    regions.forEach((r, idx) => {
      const el = document.createElement('div');
      el.className = 'region-item-wrapper';
      el.dataset.regionId = r.id;
      el.innerHTML = `
        <div class="region-error hidden"></div>
        <div class="region-item">
          <span>Region ${idx + 1}</span>
          <input type="text" class="time-input" placeholder="00:00" value="${formatLegacyTime(r.start)}" data-id="${r.id}" data-prop="start">
          <span>to</span>
          <input type="text" class="time-input" placeholder="00:00" value="${formatLegacyTime(r.end)}" data-id="${r.id}" data-prop="end">
          <button type="button" class="remove-region" data-id="${r.id}">✖</button>
        </div>
      `;
      regionsList.appendChild(el);
    });

    const addWrap = document.createElement('div');
    addWrap.className = 'region-item-wrapper';
    addWrap.style.flexDirection = 'column';
    addWrap.style.alignItems = 'stretch';
    addWrap.style.justifyContent = 'flex-start';
    addWrap.style.minWidth = '240px';
    addWrap.innerHTML = `
      <div class="region-error hidden"></div>
      <button type="button" id="add-region-btn" class="region-item" style="cursor:pointer;justify-content:center;background:rgba(255,255,255,0.05);font-weight:600;color:white;margin-top:7px;">
        + Add Region
      </button>`;
    regionsList.appendChild(addWrap);

    document.getElementById('add-region-btn').addEventListener('click', () => {
      regions.push({ id: Date.now(), start: 0, end: 0 });
      renderRegions();
    });

    regionsList.querySelectorAll('.region-item input.time-input').forEach((input) => {
      input.addEventListener('change', (e) => {
        const id = parseInt(e.target.dataset.id, 10);
        const prop = e.target.dataset.prop;
        const val = parseLegacyTime(e.target.value);
        const region = regions.find((reg) => reg.id === id);
        if (region) region[prop] = val;
        touchedRegions.add(id);
        applyValidationUI();
      });
    });

    regionsList.querySelectorAll('.remove-region').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const id = parseInt(e.target.dataset.id, 10);
        regions = regions.filter((reg) => reg.id !== id);
        touchedRegions.delete(id);
        renderRegions();
        applyValidationUI();
      });
    });
  }

  applyCropBtn.addEventListener('click', async () => {
    if (!currentFile) return;
    const mode = document.querySelector('input[name="crop-mode"]:checked').value;
    const rect = mainVideo.getBoundingClientRect();
    const videoRatio = mainVideo.videoWidth / mainVideo.videoHeight;
    const containerRatio = rect.width / rect.height;

    let renderedWidth = rect.width;
    let renderedHeight = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (containerRatio > videoRatio) {
      renderedWidth = rect.height * videoRatio;
      offsetX = (rect.width - renderedWidth) / 2;
    } else {
      renderedHeight = rect.width / videoRatio;
      offsetY = (rect.height - renderedHeight) / 2;
    }

    const scaleX = mainVideo.videoWidth / renderedWidth;
    const scaleY = mainVideo.videoHeight / renderedHeight;
    const realX = Math.max(0, Math.round((cropBox.x - offsetX) * scaleX));
    const realY = Math.max(0, Math.round((cropBox.y - offsetY) * scaleY));
    let realW = Math.min(Math.round(cropBox.w * scaleX), mainVideo.videoWidth - realX);
    let realH = Math.min(Math.round(cropBox.h * scaleY), mainVideo.videoHeight - realY);
    realW = Math.max(2, Math.floor(realW / 2) * 2);
    realH = Math.max(2, Math.floor(realH / 2) * 2);

    const redactStyleEl = document.querySelector('input[name="redact-style"]:checked');
    const redactStyle = redactStyleEl ? redactStyleEl.value : 'color';
    const cropData = {
      mode,
      redactStyle,
      x: realX,
      y: realY,
      w: realW,
      h: realH,
      color: document.getElementById('crop-color').value.replace('#', '0x') + 'FF',
    };

    try {
      onShowProcessing();
      const resultBlob = await processVideoCrop(currentFile, cropData, onProgress);
      onHideProcessing();
      onShowResult(resultBlob);
    } catch (err) {
      console.error(err);
      notify('Error processing video: ' + (err.message || err), 'error');
      onHideProcessing();
    }
  });

  applyTrimBtn.addEventListener('click', async () => {
    if (!currentFile) return;
    trimProcessError.textContent = '';
    trimProcessError.classList.add('hidden');
    if (regions.length === 0) {
      trimProcessError.textContent = '⚠ Please add at least one region.';
      trimProcessError.classList.remove('hidden');
      return;
    }
    regions.forEach((r) => touchedRegions.add(r.id));
    if (!applyValidationUI(true)) return;

    const mode = document.querySelector('input[name="trim-mode"]:checked').value;
    const trimData = {
      mode,
      regions: regions.map((r) => ({ start: Math.max(0, r.start), end: Math.min(r.end, videoDuration) })),
    };

    try {
      onShowProcessing();
      const resultBlob = await processVideoTrim(currentFile, trimData, videoDuration, onProgress);
      onHideProcessing();
      onShowResult(resultBlob);
    } catch (err) {
      console.error(err);
      onHideProcessing();
      trimProcessError.textContent = '⚠ ' + (err.message || 'An unexpected error occurred.');
      trimProcessError.classList.remove('hidden');
    }
  });

  return {
    loadFile(file) {
      if (!file || !file.type.startsWith('video/')) {
        notify('Please select a video file.', 'warning');
        return;
      }
      if (currentUrl) {
        try { URL.revokeObjectURL(currentUrl); } catch {}
      }
      currentFile = file;
      currentUrl = URL.createObjectURL(file);
      mainVideo.src = currentUrl;
      mainVideo.onloadedmetadata = () => {
        videoDuration = mainVideo.duration;
        regions = [{ id: Date.now(), start: 0, end: 0 }];
        touchedRegions.clear();
        renderRegions();
        onEntered();
        setTimeout(setupCropCanvas, 100);
      };
    },
    reset() {
      currentFile = null;
      if (currentUrl) {
        try { URL.revokeObjectURL(currentUrl); } catch {}
        currentUrl = '';
      }
      mainVideo.pause();
      mainVideo.removeAttribute('src');
      mainVideo.load();
      regions = [];
      touchedRegions.clear();
    },
  };
}
