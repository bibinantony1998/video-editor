import './style.css';
import { processVideoCrop, processVideoTrim } from './videoProcessor.js';

document.addEventListener('DOMContentLoaded', () => {
  const uploadZone = document.getElementById('upload-zone');
  const fileInput = document.getElementById('file-input');
  const workspace = document.getElementById('editor-workspace');
  const resultWorkspace = document.getElementById('result-workspace');
  const mainVideo = document.getElementById('main-video');
  const resultVideo = document.getElementById('result-video');
  const downloadBtn = document.getElementById('download-btn');
  const editAgainBtn = document.getElementById('edit-again-btn');
  const processingOverlay = document.getElementById('processing-overlay');
  const progressText = document.getElementById('progress-text');
  const cropCanvas = document.getElementById('crop-canvas');
  
  let currentFile = null;
  let videoDuration = 0;
  
  // Crop state
  let cropBox = { x: 50, y: 50, w: 200, h: 200 };
  let isDraggingCrop = false;
  let isResizingCrop = false;
  let dragStartX, dragStartY;
  let resizeHandle = '';
  
  // Trim state
  let regions = [];
  let touchedRegions = new Set(); // track which regions the user has interacted with

  // --- File Upload ---
  uploadZone.addEventListener('click', (e) => {
    if(e.target !== fileInput && e.target.tagName !== 'LABEL') {
      fileInput.click();
    }
  });

  uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('dragover');
  });

  uploadZone.addEventListener('dragleave', () => {
    uploadZone.classList.remove('dragover');
  });

  uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
      handleFile(e.target.files[0]);
      fileInput.value = ''; // reset so same file can be picked again
    }
  });

  function handleFile(file) {
    if (!file.type.startsWith('video/')) {
      alert('Please select a video file.');
      return;
    }
    currentFile = file;
    const url = URL.createObjectURL(file);
    mainVideo.src = url;
    
    mainVideo.onloadedmetadata = () => {
      videoDuration = mainVideo.duration;
      // Start with one empty region for the user to fill
      regions = [{ id: Date.now(), start: 0, end: 0 }];
      renderRegions();
      
      uploadZone.classList.add('hidden');
      workspace.classList.remove('hidden');
      document.getElementById('edit-again-btn').classList.remove('hidden');

      // Setup crop canvas after a short delay to ensure DOM layout is complete
      setTimeout(setupCropCanvas, 100);
    };
  }

  // --- Tabs ---
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabContents = document.querySelectorAll('.tab-content');
  let currentTab = 'crop-panel';

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      tabContents.forEach(c => c.classList.remove('active'));
      
      btn.classList.add('active');
      currentTab = btn.dataset.tab;
      document.getElementById(`${currentTab}`).classList.add('active');
      
      const trimDock = document.getElementById('trim-dock-content');
      const cropDock = document.getElementById('crop-dock-content');

      if (currentTab === 'crop-panel') {
        cropCanvas.style.pointerEvents = 'auto';
        trimDock.classList.add('hidden');
        cropDock.classList.remove('hidden');
        drawCropBox();
      } else {
        cropCanvas.style.pointerEvents = 'none';
        const ctx = cropCanvas.getContext('2d');
        ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
        trimDock.classList.remove('hidden');
        cropDock.classList.add('hidden');
      }
    });
  });

  // Init crop pointer events
  cropCanvas.style.pointerEvents = 'auto';

  // --- Cropping Mode Options ---
  const cropRadios = document.querySelectorAll('input[name="crop-mode"]');
  const redactStyleGroup = document.getElementById('redact-style-group');
  const redactStyleRadios = document.querySelectorAll('input[name="redact-style"]');
  const colorPickerWrapper = document.getElementById('color-picker-wrapper');

  cropRadios.forEach(radio => {
    radio.addEventListener('change', (e) => {
      if (e.target.value === 'remove') {
        redactStyleGroup.classList.remove('hidden');
      } else {
        redactStyleGroup.classList.add('hidden');
      }
    });
  });

  redactStyleRadios.forEach(radio => {
    radio.addEventListener('change', (e) => {
      if (e.target.value === 'color') {
        colorPickerWrapper.classList.remove('hidden');
      } else {
        colorPickerWrapper.classList.add('hidden');
      }
    });
  });

  // --- Crop Canvas Logic ---
  function setupCropCanvas() {
    // Match canvas to video actual display size
    const updateCanvasSize = () => {
      const rect = mainVideo.getBoundingClientRect();
      cropCanvas.width = rect.width;
      cropCanvas.height = rect.height;
      drawCropBox();
    };
    
    window.addEventListener('resize', updateCanvasSize);
    updateCanvasSize();
  }

  function drawCropBox() {
    if (currentTab !== 'crop-panel') return;
    const ctx = cropCanvas.getContext('2d');
    ctx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
    
    // Draw darkened background
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
    
    // Clear the crop area
    ctx.clearRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h);
    
    // Draw grid (rule of thirds)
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

    // Draw border
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(cropBox.x, cropBox.y, cropBox.w, cropBox.h);
    
    // Draw handles
    ctx.fillStyle = '#3b82f6';
    const handleSize = 10;
    const hs = handleSize / 2;
    const handles = [
      { x: cropBox.x - hs, y: cropBox.y - hs }, // TL
      { x: cropBox.x + cropBox.w/2 - hs, y: cropBox.y - hs }, // T
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y - hs }, // TR
      { x: cropBox.x - hs, y: cropBox.y + cropBox.h/2 - hs }, // L
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y + cropBox.h/2 - hs }, // R
      { x: cropBox.x - hs, y: cropBox.y + cropBox.h - hs }, // BL
      { x: cropBox.x + cropBox.w/2 - hs, y: cropBox.y + cropBox.h - hs }, // B
      { x: cropBox.x + cropBox.w - hs, y: cropBox.y + cropBox.h - hs }, // BR
    ];
    
    handles.forEach(h => {
      ctx.fillRect(h.x, h.y, handleSize, handleSize);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(h.x, h.y, handleSize, handleSize);
    });

    updateCropInputsUI();
  }

  let isDrawingNewCrop = false;
  let newCropStartX = 0;
  let newCropStartY = 0;
  let initialCropBox = null;

  // Touch support mapping
  function handleTouch(e, mouseType) {
    if (e.touches && e.touches.length > 1) return; // Ignore multi-touch
    e.preventDefault(); // Prevent scrolling while interacting
    const touch = e.changedTouches[0];
    const mouseEvent = new MouseEvent(mouseType, {
      clientX: touch.clientX,
      clientY: touch.clientY,
      bubbles: true
    });
    if (mouseType === 'mousedown') {
      cropCanvas.dispatchEvent(mouseEvent);
    } else {
      window.dispatchEvent(mouseEvent);
    }
  }

  cropCanvas.addEventListener('touchstart', (e) => handleTouch(e, 'mousedown'), { passive: false });
  window.addEventListener('touchmove', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop || isResizingDock) {
      handleTouch(e, 'mousemove');
    }
  }, { passive: false });
  window.addEventListener('touchend', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop || isResizingDock) {
      handleTouch(e, 'mouseup');
    }
  });

  // Helper to find handle or area
  function getHoverRegion(mouseX, mouseY) {
    const hitArea = 15;
    const cx = cropBox.x;
    const cy = cropBox.y;
    const cw = cropBox.w;
    const ch = cropBox.h;
    
    const isNear = (x, y) => Math.abs(x - mouseX) < hitArea && Math.abs(y - mouseY) < hitArea;
    
    if (isNear(cx, cy)) return 'tl';
    if (isNear(cx + cw, cy)) return 'tr';
    if (isNear(cx, cy + ch)) return 'bl';
    if (isNear(cx + cw, cy + ch)) return 'br';
    if (isNear(cx + cw/2, cy)) return 't';
    if (isNear(cx + cw/2, cy + ch)) return 'b';
    if (isNear(cx, cy + ch/2)) return 'l';
    if (isNear(cx + cw, cy + ch/2)) return 'r';
    
    if (mouseX > cx && mouseX < cx + cw && mouseY > cy && mouseY < cy + ch) {
      return 'inside';
    }
    return null;
  }

  // Handle cursor changes on hover
  cropCanvas.addEventListener('mousemove', (e) => {
    if (isDraggingCrop || isResizingCrop || isDrawingNewCrop) return;
    
    const rect = cropCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    const region = getHoverRegion(mouseX, mouseY);
    if (region === 'tl' || region === 'br') cropCanvas.style.cursor = 'nwse-resize';
    else if (region === 'tr' || region === 'bl') cropCanvas.style.cursor = 'nesw-resize';
    else if (region === 't' || region === 'b') cropCanvas.style.cursor = 'ns-resize';
    else if (region === 'l' || region === 'r') cropCanvas.style.cursor = 'ew-resize';
    else if (region === 'inside') cropCanvas.style.cursor = 'move';
    else cropCanvas.style.cursor = 'crosshair';
  });

  cropCanvas.addEventListener('mousedown', (e) => {
    const rect = cropCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    const region = getHoverRegion(mouseX, mouseY);
    
    if (region === 'inside') {
      isDraggingCrop = true;
    } else if (region) {
      resizeHandle = region;
      isResizingCrop = true;
    } else {
      // Clicked outside, start drawing new box
      isDrawingNewCrop = true;
      newCropStartX = mouseX;
      newCropStartY = mouseY;
      cropBox.x = mouseX;
      cropBox.y = mouseY;
      cropBox.w = 0;
      cropBox.h = 0;
    }
    
    dragStartX = mouseX;
    dragStartY = mouseY;
    initialCropBox = { ...cropBox };
  });

  window.addEventListener('mousemove', (e) => {
    if (isResizingDock) {
      const dy = dockStartY - e.clientY;
      let newHeight = dockStartHeight + dy;
      newHeight = Math.max(100, Math.min(newHeight, window.innerHeight * 0.6));
      timelineDock.style.height = `${newHeight}px`;
      return;
    }

    if (!isDraggingCrop && !isResizingCrop && !isDrawingNewCrop) return;
    
    const rect = cropCanvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    const dx = mouseX - dragStartX;
    const dy = mouseY - dragStartY;
    
    if (isDrawingNewCrop) {
      cropBox.w = Math.max(20, Math.abs(mouseX - newCropStartX));
      cropBox.h = Math.max(20, Math.abs(mouseY - newCropStartY));
      cropBox.x = Math.min(mouseX, newCropStartX);
      cropBox.y = Math.min(mouseY, newCropStartY);
    } else if (isDraggingCrop) {
      cropBox.x = initialCropBox.x + dx;
      cropBox.y = initialCropBox.y + dy;
      
      // Clamp drag to canvas boundaries
      cropBox.x = Math.max(0, Math.min(cropBox.x, cropCanvas.width - cropBox.w));
      cropBox.y = Math.max(0, Math.min(cropBox.y, cropCanvas.height - cropBox.h));
    } else if (isResizingCrop) {
      if (resizeHandle.includes('l')) {
         let newW = initialCropBox.w - dx;
         let newX = initialCropBox.x + dx;
         if (newX < 0) {
            newX = 0;
            newW = initialCropBox.w + initialCropBox.x;
         }
         if (newW >= 20) {
            cropBox.x = newX;
            cropBox.w = newW;
         } else {
            cropBox.x = initialCropBox.x + initialCropBox.w - 20;
            cropBox.w = 20;
         }
      }
      if (resizeHandle.includes('r')) {
         let newW = initialCropBox.w + dx;
         if (initialCropBox.x + newW > cropCanvas.width) {
            newW = cropCanvas.width - initialCropBox.x;
         }
         cropBox.w = Math.max(20, newW);
      }
      if (resizeHandle.includes('t')) {
         let newY = initialCropBox.y + dy;
         let newH = initialCropBox.h - dy;
         if (newY < 0) {
            newY = 0;
            newH = initialCropBox.h + initialCropBox.y;
         }
         if (newH >= 20) {
            cropBox.y = newY;
            cropBox.h = newH;
         } else {
            cropBox.y = initialCropBox.y + initialCropBox.h - 20;
            cropBox.h = 20;
         }
      }
      if (resizeHandle.includes('b')) {
         let newH = initialCropBox.h + dy;
         if (initialCropBox.y + newH > cropCanvas.height) {
            newH = cropCanvas.height - initialCropBox.y;
         }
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

    isDraggingCrop = false;
    isResizingCrop = false;
    isDrawingNewCrop = false;
    resizeHandle = '';
    
    // Ensure min dimensions after drawing
    if (cropBox.w < 20) cropBox.w = 20;
    if (cropBox.h < 20) cropBox.h = 20;
    drawCropBox();
  });

  // --- Dock Resizing ---
  const dockResizer = document.getElementById('dock-resizer');
  const timelineDock = document.getElementById('timeline-dock');
  const stageContainer = document.querySelector('.stage-container');
  let isResizingDock = false;
  let dockStartY = 0;
  let dockStartHeight = 0;

  dockResizer.addEventListener('mousedown', (e) => {
    isResizingDock = true;
    dockStartY = e.clientY;
    dockStartHeight = timelineDock.offsetHeight;
    document.body.style.cursor = 'ns-resize';
  });

  // --- Trimming / Cropping UI ---
  function updateCropInputsUI() {
    const tl = document.getElementById('corner-tl');
    const tr = document.getElementById('corner-tr');
    const bl = document.getElementById('corner-bl');
    const br = document.getElementById('corner-br');
    
    const round = Math.round;
    const x = round(cropBox.x);
    const y = round(cropBox.y);
    const w = round(cropBox.w);
    const h = round(cropBox.h);

    if (tl) tl.innerText = `${x}, ${y}`;
    if (tr) tr.innerText = `${x + w}, ${y}`;
    if (bl) bl.innerText = `${x}, ${y + h}`;
    if (br) br.innerText = `${x + w}, ${y + h}`;
  }

  const regionsList = document.getElementById('regions-list');
  const addRegionBtn = document.getElementById('add-region-btn');

  function formatTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 10); // 1 decimal place
    const mStr = m.toString().padStart(2, '0');
    const sStr = s.toString().padStart(2, '0');
    return ms > 0 ? `${mStr}:${sStr}.${ms}` : `${mStr}:${sStr}`;
  }

  function parseTime(str) {
    if (!str) return 0;
    const parts = str.split(':');
    if (parts.length === 2) {
      return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
    } else if (parts.length === 3) {
      return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
    }
    return parseFloat(str) || 0;
  }

  function validateRegions(validateAll = false) {
    const errors = {}; // regionId -> string[]
    let globalError = '';

    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      // Only validate regions the user has touched (unless validating all on submit)
      if (!validateAll && !touchedRegions.has(r.id)) continue;

      const msgs = [];

      if (r.start < 0) msgs.push('Start time cannot be negative.');
      if (r.end < 0) msgs.push('End time cannot be negative.');
      if (r.start >= r.end) msgs.push('Start must be less than end time.');
      if (r.start > videoDuration) msgs.push(`Start exceeds video length (${formatTime(videoDuration)}).`);
      if (r.end > videoDuration) msgs.push(`End exceeds video length (${formatTime(videoDuration)}).`);

      if (msgs.length) errors[r.id] = msgs;
    }

    // Overlap check — only if all involved regions have been touched (or validateAll)
    const regionsToCheck = validateAll
      ? regions
      : regions.filter(r => touchedRegions.has(r.id));
    const sorted = [...regionsToCheck].sort((a, b) => a.start - b.start);
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i].end > sorted[i + 1].start) {
        globalError = `Region ${regions.indexOf(sorted[i]) + 1} and Region ${
          regions.indexOf(sorted[i + 1]) + 1
        } overlap — regions cannot overlap each other.`;
        break;
      }
    }

    return { errors, globalError };
  }

  function applyValidationUI(validateAll = false) {
    const { errors, globalError } = validateRegions(validateAll);

    // Per-region messages
    document.querySelectorAll('.region-item-wrapper').forEach(el => {
      const id = parseInt(el.dataset.regionId);
      const msgEl = el.querySelector('.region-error');
      const inputs = el.querySelectorAll('input.time-input');
      if (errors[id]) {
        msgEl.textContent = errors[id].join(' ');
        msgEl.classList.remove('hidden');
        inputs.forEach(inp => inp.classList.add('input-error'));
      } else {
        msgEl.textContent = '';
        msgEl.classList.add('hidden');
        inputs.forEach(inp => inp.classList.remove('input-error'));
      }
    });

    // Global overlap error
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
          <input type="text" class="time-input" placeholder="00:00" value="${formatTime(r.start)}" data-id="${r.id}" data-prop="start">
          <span>to</span>
          <input type="text" class="time-input" placeholder="00:00" value="${formatTime(r.end)}" data-id="${r.id}" data-prop="end">
          <button class="remove-region" data-id="${r.id}">✖</button>
        </div>
      `;
      regionsList.appendChild(el);
    });

    // Append Add Region button at the end
    const addBtnWrapper = document.createElement('div');
    addBtnWrapper.className = 'region-item-wrapper';
    addBtnWrapper.style.flexDirection = 'column';
    addBtnWrapper.style.alignItems = 'stretch';
    addBtnWrapper.style.justifyContent = 'flex-start'; 
    addBtnWrapper.style.minWidth = '240px';
    addBtnWrapper.innerHTML = `
      <div class="region-error hidden"></div>
      <button id="add-region-btn" class="region-item" style="cursor: pointer; justify-content: center; background: rgba(255,255,255,0.05); transition: background 0.2s; font-weight: 600; color: white; margin-top: 7px;">
        + Add Region
      </button>`;
    regionsList.appendChild(addBtnWrapper);

    document.getElementById('add-region-btn').addEventListener('click', () => {
      regions.push({ id: Date.now(), start: 0, end: 0 });
      renderRegions(); // new region is NOT in touchedRegions, so no errors shown
    });

    // Add listeners
    document.querySelectorAll('.region-item input.time-input').forEach(input => {
      input.addEventListener('change', (e) => {
        const id = parseInt(e.target.dataset.id);
        const prop = e.target.dataset.prop;
        const val = parseTime(e.target.value);
        const region = regions.find(reg => reg.id === id);
        if (region) {
          region[prop] = val;
        }
        touchedRegions.add(id); // mark as touched
        applyValidationUI();
      });
    });

    document.querySelectorAll('.remove-region').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = parseInt(e.target.dataset.id);
        regions = regions.filter(reg => reg.id !== id);
        touchedRegions.delete(id);
        renderRegions();
        applyValidationUI();
      });
    });
    // NOTE: do NOT call applyValidationUI() here — wait for user interaction
  }

  // --- Apply Actions ---
  const applyCropBtn = document.getElementById('apply-crop-btn');
  const applyTrimBtn = document.getElementById('apply-trim-btn');

  function setProgress(percent) {
    progressText.innerText = `Processing Video... ${percent}%`;
  }

  function showProcessing() {
    processingOverlay.classList.remove('hidden');
    setProgress(0);
  }

  function hideProcessing() {
    processingOverlay.classList.add('hidden');
  }

  let currentResultBlob = null;
  function showResult(blob) {
    workspace.classList.add('hidden');
    resultWorkspace.classList.remove('hidden');
    
    currentResultBlob = blob;
    const url = URL.createObjectURL(blob);
    resultVideo.src = url;
  }

  downloadBtn.addEventListener('click', async () => {
    if (!currentResultBlob) return;
    
    try {
      if (window.showSaveFilePicker) {
        const opts = {
          suggestedName: 'edited-video.mp4',
          types: [{
            description: 'MP4 Video',
            accept: { 'video/mp4': ['.mp4'] },
          }],
        };
        const handle = await window.showSaveFilePicker(opts);
        const writable = await handle.createWritable();
        await writable.write(currentResultBlob);
        await writable.close();
      } else {
        // Fallback for browsers that don't support showSaveFilePicker
        const url = URL.createObjectURL(currentResultBlob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = 'edited-video.mp4';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 100);
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('Error saving file:', err);
        alert('Failed to save file.');
      }
    }
  });

  editAgainBtn.addEventListener('click', () => {
    resultWorkspace.classList.add('hidden');
    workspace.classList.add('hidden');
    uploadZone.classList.remove('hidden');
    editAgainBtn.classList.add('hidden');
    currentFile = null;
    mainVideo.src = "";
    resultVideo.src = "";
  });

  applyCropBtn.addEventListener('click', async () => {
    if (!currentFile) return;
    
    const mode = document.querySelector('input[name="crop-mode"]:checked').value;
    const color = document.getElementById('crop-color').value.replace('#', '0x') + 'FF'; // FFmpeg color format or just hex string
    
    // We need to map cropBox (canvas coordinates) to intrinsic video coordinates.
    const rect = mainVideo.getBoundingClientRect();
    const videoRatio = mainVideo.videoWidth / mainVideo.videoHeight;
    const containerRatio = rect.width / rect.height;
    
    let renderedWidth = rect.width;
    let renderedHeight = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    
    // object-fit: contain logic to find actual video boundaries on canvas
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

    // FFmpeg crop filter often requires even dimensions for yuv420p format
    realW = Math.floor(realW / 2) * 2;
    realH = Math.floor(realH / 2) * 2;

    const redactStyleEl = document.querySelector('input[name="redact-style"]:checked');
    const redactStyle = redactStyleEl ? redactStyleEl.value : 'color';

    const cropData = {
      mode,
      redactStyle,
      x: realX,
      y: realY,
      w: realW,
      h: realH,
      color: document.getElementById('crop-color').value.replace('#', '0x') + 'FF'
    };

    try {
      showProcessing();
      const resultBlob = await processVideoCrop(currentFile, cropData, setProgress);
      hideProcessing();
      showResult(resultBlob);
    } catch (err) {
      console.error(err);
      alert("Error processing video: " + (err.message || err));
      hideProcessing();
    }
  });

  const trimProcessError = document.getElementById('trim-process-error');

  function showTrimError(msg) {
    trimProcessError.textContent = '⚠ ' + msg;
    trimProcessError.classList.remove('hidden');
  }

  function clearTrimError() {
    trimProcessError.textContent = '';
    trimProcessError.classList.add('hidden');
  }

  applyTrimBtn.addEventListener('click', async () => {
    if (!currentFile) return;
    clearTrimError();

    if (regions.length === 0) {
      showTrimError('Please add at least one region.');
      return;
    }

    // Validate all regions (mark all as touched so errors show)
    regions.forEach(r => touchedRegions.add(r.id));
    const isValid = applyValidationUI(true);
    if (!isValid) return;

    const mode = document.querySelector('input[name="trim-mode"]:checked').value;
    const trimData = {
      mode,
      regions: regions.map(r => ({
        start: Math.max(0, r.start),
        end: Math.min(r.end, videoDuration)
      }))
    };

    try {
      showProcessing();
      const resultBlob = await processVideoTrim(currentFile, trimData, videoDuration, setProgress);
      hideProcessing();
      clearTrimError();
      showResult(resultBlob);
    } catch (err) {
      console.error(err);
      hideProcessing();
      showTrimError(err.message || 'An unexpected error occurred while processing the video.');
    }
  });

});
