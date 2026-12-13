/**
 * js/wallpaper-engine.js
 * 全频段波浪起伏版：瞬态差分动态算法 + 3D 地形镜头与交互控制台
 */

let audioRefs = {
  audioEngine: null,
  audioCtx: null,
  analyserNode: null,
  realFreqData: null,
};

export function bindAudioEngine(refs) {
  audioRefs = { ...audioRefs, ...refs };
}

function getBridge() {
  return window.__SPX_WALLPAPER_BRIDGE__ || null;
}

// ================= 1. 全频段瞬态起伏频谱分析 =================

const prevBins = new Float32Array(128);
const envelopeBins = new Float32Array(128);
let isPausedFrozen = false;

export function isWallpaperActive() {
  return Boolean(document.getElementById('root'));
}

export function fastVisualizerTick() {
  requestAnimationFrame(fastVisualizerTick);

  const { audioEngine, audioCtx, analyserNode, realFreqData } = audioRefs;
  const hasValidSource = Boolean(
    audioEngine && audioEngine.src && audioEngine.src !== window.location.href
  );
  const isPlaying = Boolean(hasValidSource && !audioEngine.paused);

  if (isPlaying && audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }

  const bridge = getBridge();
  if (!bridge) return;

  if (!isPlaying) {
    if (!isPausedFrozen) {
      isPausedFrozen = true;
      prevBins.fill(0);
      envelopeBins.fill(0);
      bridge.pauseRender();
    }
    return;
  }

  if (isPausedFrozen) {
    isPausedFrozen = false;
    bridge.resumeRender();
  }

  if (analyserNode && realFreqData) {
    analyserNode.getByteFrequencyData(realFreqData);

    const rawOutput = new Float32Array(128);
    let hasSignal = false;

    for (let i = 0; i < 128; i++) {
      const raw = realFreqData[i] / 255;
      if (raw > 0.01) hasSignal = true;

      // 1. 跟踪移动海平面（过滤持续低频底噪，保留节拍起伏）
      prevBins[i] = prevBins[i] * 0.88 + raw * 0.12;
      const dynamicPeak = Math.max(0, raw - prevBins[i] * 0.75);

      // 2. 分频段温和权重（高音区不再过度放大，防止边缘乱刺和整体过曝）
      let bandWeight = 1.0;
      if (i < 8) {
        bandWeight = 0.65; // 中心低频收敛，留出金橙色山尖的动态空间
      } else if (i < 40) {
        bandWeight = 0.85; // 中频主旋律波浪
      } else if (i < 85) {
        bandWeight = 0.70; // 中高频平稳过渡
      } else {
        bandWeight = 0.45; // 边缘高频自然收尾，形成暗紫深谷
      }

      // 3. 混合 65% 动态起伏 + 25% 轮廓，用 1.45 次幂拉开谷底与峰顶落差
      const combined = dynamicPeak * 1.65 + raw * 0.25;
      const targetVal = Math.pow(Math.min(1.0, combined), 1.45) * bandWeight;

      // 4. 顺滑弹性包络
      if (targetVal > envelopeBins[i]) {
        envelopeBins[i] = envelopeBins[i] * 0.30 + targetVal * 0.70;
      } else {
        envelopeBins[i] = envelopeBins[i] * 0.78;
      }

      rawOutput[i] = Math.min(1.0, Math.max(0, envelopeBins[i]));
    }

    if (hasSignal) {
      // 9 点宽核平滑 + 全局 0.48 比例缩放到 HTML 引擎的最佳动态区间
      const kernel = [0.04, 0.08, 0.12, 0.16, 0.20, 0.16, 0.12, 0.08, 0.04];
      const smoothedOutput = new Array(128).fill(0);

      for (let i = 0; i < 128; i++) {
        let acc = 0;
        for (let k = -4; k <= 4; k++) {
          const idx = Math.max(0, Math.min(127, i + k));
          acc += rawOutput[idx] * kernel[k + 4];
        }
        smoothedOutput[i] = Math.min(0.65, acc * 0.48);
      }

      bridge.pushAudio(smoothedOutput);
    }
  }
}

export function initVisualizer() {
  window.isWallpaperActive = isWallpaperActive;
  fastVisualizerTick();
}

// ================= 2. 3D 地形镜头与画质控制器 =================

export const WallpaperController = {
  state: {
    distance: 75,
    autoRotate: false,
    rotateSpeed: 6,
    angleY: 28,
    angleX: 48,
    autoZoom: false,
    gridSize: 320,
  },
  userGridSize: 320,
  isSuspended: false,
  zoomConfig: {
    baseDistance: 75,
    amplitude: 4,
    periodSec: 22,
  },
  lastSentDistance: 75,
  lastSyncTime: 0,
  isInitialized: false,

  setBreathingConfig(amplitude = 4, periodSec = 22) {
    this.zoomConfig.amplitude = Math.max(1, Math.min(10, amplitude));
    this.zoomConfig.periodSec = Math.max(8, periodSec);
  },

  canCommunicate() {
    return isWallpaperActive() && Boolean(getBridge());
  },

  syncCamera() {
    if (!this.canCommunicate() || this.isSuspended) return;
    getBridge().setCamera({
      distance: Math.round(this.state.distance * 10) / 10,
      autoRotate: this.state.autoRotate,
      rotateSpeed: this.state.rotateSpeed,
      angleY: this.state.angleY,
      angleX: this.state.angleX,
    });
  },

  syncQuality(targetSize) {
    const bridge = getBridge();
    if (!bridge) return;
    const size = targetSize !== undefined ? targetSize : this.state.gridSize || 320;
    bridge.setQuality(Number(size));
  },

  setQuality(size = 320) {
    const validSizes = [120, 150, 320, 640, 1080, 4096];
    const targetSize = validSizes.includes(Number(size)) ? Number(size) : 320;
    this.userGridSize = targetSize;
    try {
      localStorage.setItem('spx_wallpaper_grid_size', String(targetSize));
    } catch (_) {}
    if (this.canCommunicate() && !this.isSuspended) {
      this.state.gridSize = targetSize;
      this.syncQuality(targetSize);
    }
    return targetSize;
  },

  suspend() {
    this.isSuspended = true;
    this.state.gridSize = 120;
    const bridge = getBridge();
    if (!bridge) return;
    this.syncQuality(120);
    bridge.setCamera({
      distance: this.state.distance,
      autoRotate: false,
      rotateSpeed: 0,
      angleY: this.state.angleY,
      angleX: this.state.angleX,
    });
  },

  resumeQuality() {
    if (!this.canCommunicate()) return;
    this.isSuspended = false;
    this.state.gridSize = this.userGridSize;
    this.syncQuality(this.userGridSize);
    this.syncCamera();
  },

  setZoom(dist, updateBase = true) {
    this.state.distance = Math.max(30, Math.min(130, dist));
    if (updateBase) {
      this.zoomConfig.baseDistance = this.state.distance;
    }
    this.syncCamera();
    return this.state.distance;
  },

  stepZoom(delta = 5) {
    return this.setZoom(this.state.distance + delta, true);
  },

  toggleAutoZoom(enable) {
    this.state.autoZoom = enable !== undefined ? enable : !this.state.autoZoom;
    if (!this.state.autoZoom) {
      this.state.distance = this.zoomConfig.baseDistance;
      this.syncCamera();
    }
    return this.state.autoZoom;
  },

  toggleRotate(enable) {
    this.state.autoRotate = enable !== undefined ? enable : !this.state.autoRotate;
    this.syncCamera();
    return this.state.autoRotate;
  },

  setAngleX(angleX) {
    this.state.angleX = ((angleX % 360) + 360) % 360;
    this.syncCamera();
    return this.state.angleX;
  },

  _tick(time) {
    requestAnimationFrame((t) => this._tick(t));
    if (!this.canCommunicate() || !this.state.autoZoom || this.isSuspended) return;

    if (time - this.lastSyncTime < 60) return;
    this.lastSyncTime = time;
    const elapsedSec = time / 1000;
    const dynamicDist =
      this.zoomConfig.baseDistance +
      Math.sin((elapsedSec * 2 * Math.PI) / this.zoomConfig.periodSec) *
        this.zoomConfig.amplitude;
    if (Math.abs(dynamicDist - this.lastSentDistance) > 0.25) {
      this.lastSentDistance = dynamicDist;
      this.state.distance = dynamicDist;
      this.syncCamera();
    }
  },

  init() {
    if (this.isInitialized) return;
    this.isInitialized = true;
    try {
      const savedGrid = Number(localStorage.getItem('spx_wallpaper_grid_size'));
      if ([120, 150, 320, 640, 1080, 4096].includes(savedGrid)) {
        this.userGridSize = savedGrid;
      }
    } catch (_) {}

    const launch = () => {
      if (this.canCommunicate()) {
        this.resumeQuality();
      }
      requestAnimationFrame((t) => this._tick(t));
    };

    setTimeout(launch, 200);
  },
};

export function initWallpaperInteractiveConsole() {
  const panel = document.getElementById('wallpaperCtrlPanel');
  const toggleBtn = document.getElementById('wallpaperCtrlToggleBtn');
  const closeBtn = document.getElementById('closeWpCtrlBtn');
  const stage = document.getElementById('wallpaperInteractionStage');
  const zoomSlider = document.getElementById('wpZoomSlider');
  const zoomText = document.getElementById('wpZoomValText');
  const angleSlider = document.getElementById('wpAngleSlider');
  const angleText = document.getElementById('wpAngleValText');
  const autoRotateBtn = document.getElementById('wpAutoRotateBtn');
  const autoZoomBtn = document.getElementById('wpAutoZoomBtn');
  const interactionModeBtn = document.getElementById('wpInteractionModeBtn');
  const qualityValText = document.getElementById('wpQualityValText');
  const qualityBtns = document.querySelectorAll('.wp-quality-btn');

  let isInteractionModeActive = false;
  let isDraggingSlider = false;
  let isPointerDown = false;
  let startX = 0;
  let startY = 0;
  let startAngleX = 48;
  let startAngleY = 28;

  WallpaperController.state.autoZoom = false;

  const qualityLabelMap = {
    120: '120 省电',
    150: '150 流畅',
    320: '320 标准',
    640: '640 极高',
    1080: '1080 超清',
    4096: '4096 4K',
  };

  function updateUIState() {
    if (panel && panel.style.display === 'none') return;
    const ctrl = WallpaperController;
    if (!ctrl) return;
    const st = ctrl.state;

    const curGrid = Number(ctrl.userGridSize || st.gridSize) || 320;
    if (qualityValText) {
      qualityValText.innerText = qualityLabelMap[curGrid] || `${curGrid} 自定义`;
    }
    qualityBtns.forEach((btn) => {
      const size = Number(btn.getAttribute('data-size'));
      const isSelected = size === curGrid;
      btn.style.background = isSelected ? 'rgba(236,65,65,0.25)' : 'rgba(255,255,255,0.08)';
      btn.style.borderColor = isSelected ? '#ec4141' : 'rgba(255,255,255,0.15)';
      btn.style.color = isSelected ? '#fff' : 'rgba(255,255,255,0.7)';
      btn.style.fontWeight = isSelected ? '700' : 'normal';
    });

    if (!isDraggingSlider && zoomSlider) {
      zoomSlider.value = Math.round(st.distance);
      if (zoomText) zoomText.innerText = Math.round(st.distance);
    }
    if (!isPointerDown && angleSlider) {
      angleSlider.value = Math.round(st.angleX);
      if (angleText) angleText.innerText = `${Math.round(st.angleX)}°`;
    }

    if (autoRotateBtn) {
      autoRotateBtn.innerText = `自转: ${st.autoRotate ? '开启' : '暂停'}`;
      autoRotateBtn.style.background = st.autoRotate
        ? 'rgba(236,65,65,0.25)'
        : 'rgba(255,255,255,0.08)';
      autoRotateBtn.style.borderColor = st.autoRotate ? '#ec4141' : 'rgba(255,255,255,0.15)';
    }
    if (autoZoomBtn) {
      autoZoomBtn.innerText = `呼吸: ${st.autoZoom ? '开启' : '暂停'}`;
      autoZoomBtn.style.background = st.autoZoom
        ? 'rgba(236,65,65,0.25)'
        : 'rgba(255,255,255,0.08)';
      autoZoomBtn.style.borderColor = st.autoZoom ? '#ec4141' : 'rgba(255,255,255,0.15)';
    }
  }

  qualityBtns.forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const targetSize = Number(btn.getAttribute('data-size'));
      WallpaperController.setQuality(targetSize);
      updateUIState();
    };
  });

  function setInteractionMode(enable) {
    isInteractionModeActive = enable;
    if (stage) {
      stage.style.pointerEvents = enable ? 'auto' : 'none';
      stage.style.cursor = enable ? 'grab' : 'default';
    }
    if (interactionModeBtn) {
      interactionModeBtn.innerText = `鼠标漫游: ${enable ? '开' : '关'}`;
      interactionModeBtn.style.background = enable
        ? 'rgba(46, 204, 113, 0.35)'
        : 'rgba(255,255,255,0.08)';
      interactionModeBtn.style.borderColor = enable ? '#2ecc71' : 'rgba(255,255,255,0.15)';
    }
  }

  if (toggleBtn && panel) {
    toggleBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = panel.style.display !== 'block';
      panel.style.display = willOpen ? 'block' : 'none';
      if (willOpen) {
        updateUIState();
      } else {
        setInteractionMode(false);
      }
    };
  }

  if (closeBtn && panel) {
    closeBtn.onclick = () => {
      panel.style.display = 'none';
      setInteractionMode(false);
    };
  }

  if (interactionModeBtn) {
    interactionModeBtn.onclick = () => setInteractionMode(!isInteractionModeActive);
  }

  if (zoomSlider) {
    zoomSlider.addEventListener('mousedown', () => { isDraggingSlider = true; });
    window.addEventListener('mouseup', () => { isDraggingSlider = false; });
    zoomSlider.oninput = (e) => {
      const val = parseFloat(e.target.value);
      WallpaperController.state.autoZoom = false;
      WallpaperController.setZoom(val, true);
      if (zoomText) zoomText.innerText = Math.round(val);
      updateUIState();
    };
  }

  if (angleSlider) {
    angleSlider.oninput = (e) => {
      const val = parseFloat(e.target.value);
      WallpaperController.state.autoRotate = false;
      WallpaperController.setAngleX(val);
      if (angleText) angleText.innerText = `${Math.round(val)}°`;
      updateUIState();
    };
  }

  if (autoRotateBtn) {
    autoRotateBtn.onclick = () => {
      WallpaperController.toggleRotate();
      updateUIState();
    };
  }

  if (autoZoomBtn) {
    autoZoomBtn.onclick = () => {
      WallpaperController.toggleAutoZoom();
      updateUIState();
    };
  }

  if (stage) {
    stage.addEventListener('mousedown', (e) => {
      if (!isInteractionModeActive || e.button !== 0) return;
      isPointerDown = true;
      startX = e.clientX;
      startY = e.clientY;
      stage.style.cursor = 'grabbing';
      startAngleX = WallpaperController.state.angleX;
      startAngleY = WallpaperController.state.angleY;
      WallpaperController.state.autoRotate = false;
      updateUIState();
    });

    window.addEventListener('mousemove', (e) => {
      if (!isInteractionModeActive || !isPointerDown) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const nextAngleX = (startAngleX + dx * 0.35) % 360;
      WallpaperController.state.angleX = (nextAngleX + 360) % 360;
      WallpaperController.state.angleY = Math.max(15, Math.min(55, startAngleY - dy * 0.2));
      WallpaperController.syncCamera();
      if (angleSlider) angleSlider.value = Math.round(WallpaperController.state.angleX);
      if (angleText) angleText.innerText = `${Math.round(WallpaperController.state.angleX)}°`;
    });

    window.addEventListener('mouseup', () => {
      if (isPointerDown) {
        isPointerDown = false;
        if (stage) stage.style.cursor = isInteractionModeActive ? 'grab' : 'default';
      }
    });

    stage.addEventListener(
      'wheel',
      (e) => {
        if (!isInteractionModeActive) return;
        e.preventDefault();
        WallpaperController.state.autoZoom = false;
        const delta = e.deltaY > 0 ? 3 : -3;
        const curDist = WallpaperController.stepZoom(delta);
        if (zoomSlider) zoomSlider.value = Math.round(curDist);
        if (zoomText) zoomText.innerText = Math.round(curDist);
        updateUIState();
      },
      { passive: false }
    );
  }

  window.addEventListener('keydown', (e) => {
    if (!isInteractionModeActive) return;
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    const key = e.key.toLowerCase();
    if (['w', 's', 'a', 'd'].includes(key)) e.preventDefault();
    if (key === 'w') {
      WallpaperController.state.autoZoom = false;
      const d = WallpaperController.stepZoom(-3);
      if (zoomSlider) zoomSlider.value = Math.round(d);
      if (zoomText) zoomText.innerText = Math.round(d);
      updateUIState();
    } else if (key === 's') {
      WallpaperController.state.autoZoom = false;
      const d = WallpaperController.stepZoom(3);
      if (zoomSlider) zoomSlider.value = Math.round(d);
      if (zoomText) zoomText.innerText = Math.round(d);
      updateUIState();
    } else if (key === 'a') {
      WallpaperController.state.autoRotate = false;
      const ang = (WallpaperController.state.angleX - 4 + 360) % 360;
      WallpaperController.setAngleX(ang);
      if (angleSlider) angleSlider.value = Math.round(ang);
      if (angleText) angleText.innerText = `${Math.round(ang)}°`;
      updateUIState();
    } else if (key === 'd') {
      WallpaperController.state.autoRotate = false;
      const ang = (WallpaperController.state.angleX + 4) % 360;
      WallpaperController.setAngleX(ang);
      if (angleSlider) angleSlider.value = Math.round(ang);
      if (angleText) angleText.innerText = `${Math.round(ang)}°`;
      updateUIState();
    }
  });

  setTimeout(updateUIState, 100);
  setInterval(updateUIState, 500);

  window.WallpaperController = WallpaperController;
  WallpaperController.init();
}