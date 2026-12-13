/**
 * wallpaper-engine.js
 * 整合模块：Web Audio 频谱分析发射器 + 3D 壁纸镜头与交互控制台
 */

// 外部音频状态引用（由 app.js 注入）
let audioRefs = {
  audioEngine: null,
  audioCtx: null,
  analyserNode: null,
  realFreqData: null,
};

export function bindAudioEngine(refs) {
  audioRefs = { ...audioRefs, ...refs };
}

// ================= 1. 音频可视化与频谱分析部分 =================

let lastKickEnergy = 0;
let lastMidEnergy = 0;
let lowEndTracker = 0;
let impactHoldFrames = 0;
let isKickActive = false;
let continuousHighEnergyFrames = 0;
let forceDropTriggerFrame = 0;
let isPausedFrozen = false;

export function isWallpaperActive() {
  const pView = document.getElementById('playerView');
  // 兼容独立测试页（无 #playerView 时默认视为激活）或主站影院模式
  if (!pView) {
    return Boolean(document.getElementById('wallpaperIframe'));
  }
  const isExpanded = pView.classList.contains('show');
  const curMode = localStorage.getItem('spx_cover_mode') || 'newVinyl';
  return Boolean(isExpanded && curMode === 'newVinyl');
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

  const wallpaperIframe = document.getElementById('wallpaperIframe');
  if (!wallpaperIframe || !wallpaperIframe.contentWindow) return;

  const isWpActive = isWallpaperActive();

  if (!isWpActive) {
    if (!isPausedFrozen) {
      isPausedFrozen = true;
      wallpaperIframe.style.setProperty('visibility', 'hidden', 'important');
      wallpaperIframe.style.setProperty('opacity', '0', 'important');
      try {
        wallpaperIframe.contentWindow.postMessage({ type: 'PAUSE_RENDER' }, '*');
      } catch (_) {}
    }
    return;
  }

  if (!isPlaying) {
    if (!isPausedFrozen) {
      isPausedFrozen = true;
      wallpaperIframe.style.setProperty('visibility', 'visible', 'important');
      wallpaperIframe.style.setProperty('opacity', '0.85', 'important');
      try {
        wallpaperIframe.contentWindow.postMessage({ type: 'PAUSE_RENDER' }, '*');
      } catch (_) {}
    }
    return;
  }

  if (isPausedFrozen) {
    isPausedFrozen = false;
    wallpaperIframe.style.setProperty('visibility', 'visible', 'important');
    wallpaperIframe.style.setProperty('opacity', '0.85', 'important');
    try {
      wallpaperIframe.contentWindow.postMessage({ type: 'RESUME_RENDER' }, '*');
    } catch (_) {}
  }

  if (analyserNode && realFreqData) {
    analyserNode.getByteFrequencyData(realFreqData);

    const currentKickEnergy = (realFreqData[1] + realFreqData[2] + realFreqData[3]) / 3;
    let currentMidEnergy = 0;
    for (let i = 8; i <= 30; i++) {
      currentMidEnergy += realFreqData[i];
    }
    currentMidEnergy = currentMidEnergy / 23;

    const energyDelta = currentKickEnergy - lastKickEnergy;

    // 迟滞门限判断低频鼓点激活状态
    if (!isKickActive) {
      if (currentKickEnergy > 62 && currentKickEnergy > currentMidEnergy * 0.75) {
        isKickActive = true;
      }
    } else {
      if (currentKickEnergy < 35 || currentMidEnergy > currentKickEnergy * 1.55) {
        isKickActive = false;
      }
    }

    // 持续高能量破局脉冲计数
    const isSustainedSinging = currentKickEnergy > 50 || currentMidEnergy > 75;
    if (isSustainedSinging) {
      continuousHighEnergyFrames++;
      if (continuousHighEnergyFrames >= 200) {
        forceDropTriggerFrame = 2;
        continuousHighEnergyFrames = 0;
      }
    } else {
      continuousHighEnergyFrames = Math.max(0, continuousHighEnergyFrames - 2);
    }

    // 重拍冲击保持帧
    const isHeavyKickDrop =
      isKickActive &&
      currentKickEnergy > 90 &&
      energyDelta > 12 &&
      currentKickEnergy > currentMidEnergy * 1.15;

    if (isHeavyKickDrop) {
      impactHoldFrames = 2;
    } else if (impactHoldFrames > 0) {
      impactHoldFrames--;
    }

    if (currentKickEnergy > 0 || currentMidEnergy > 0) {
      const output = new Array(128).fill(0);
      const targetLow = isKickActive ? currentKickEnergy / 255 : 0;

      if (targetLow > lowEndTracker) {
        lowEndTracker = lowEndTracker * 0.2 + targetLow * 0.8;
      } else {
        lowEndTracker = lowEndTracker * 0.72;
      }

      for (let i = 0; i < 128; i++) {
        let val = realFreqData[i] / 255;

        if (i < 4) {
          if (!isKickActive) {
            val = 0;
          } else {
            const rawDynamic = val * 0.65 + lowEndTracker * 0.35;
            val = Math.pow(rawDynamic, 1.2) * 1.35;

            if (forceDropTriggerFrame === 2) {
              val = Math.min(1.0, val * 1.25 + 0.15);
            } else if (forceDropTriggerFrame === 1) {
              val *= 0.55;
            }

            if (impactHoldFrames > 0) {
              val *= 0.55;
            }
          }
        } else if (i >= 4 && i <= 35) {
          val = Math.pow(val, 4.0) * 0.05;
        } else {
          val = Math.pow(val, 3.0) * 0.03;
        }

        output[i] = Math.min(1.0, Math.max(0, val)) * 0.55;
      }

      if (forceDropTriggerFrame > 0) {
        forceDropTriggerFrame--;
      }

      lastKickEnergy = currentKickEnergy;
      lastMidEnergy = currentMidEnergy;

      wallpaperIframe.contentWindow.postMessage(
        {
          type: 'WE_AUDIO',
          data: output,
        },
        '*'
      );
      return;
    }

    lastKickEnergy = currentKickEnergy;
    lastMidEnergy = currentMidEnergy;
  }
}

export function initVisualizer() {
  window.isWallpaperActive = isWallpaperActive;
  fastVisualizerTick();
}

// ================= 2. 3D 壁纸镜头与画质控制器 =================

export const WallpaperController = {
  state: {
    distance: 80,
    autoRotate: false,
    rotateSpeed: 6,
    angleY: 28,
    angleX: 48,
    autoZoom: false,
    gridSize: 640,
  },
  userGridSize: 640,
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
    return isWallpaperActive();
  },

  syncCamera() {
    if (!this.canCommunicate() || this.isSuspended) return;
    const iframe = document.getElementById('wallpaperIframe');
    if (!iframe || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage(
      {
        type: 'CAMERA_CONFIG',
        distance: Math.round(this.state.distance * 10) / 10,
        autoRotate: this.state.autoRotate,
        rotateSpeed: this.state.rotateSpeed,
        angleY: this.state.angleY,
        angleX: this.state.angleX,
      },
      '*'
    );
  },

  syncQuality(targetSize) {
    const iframe = document.getElementById('wallpaperIframe');
    if (!iframe || !iframe.contentWindow) return;
    const size = targetSize !== undefined ? targetSize : this.state.gridSize || 640;
    iframe.contentWindow.postMessage(
      {
        type: 'QUALITY_CONFIG',
        gridSize: Number(size),
      },
      '*'
    );
  },

  setQuality(size = 640) {
    const validSizes = [120, 150, 320, 640, 1080, 4096];
    const targetSize = validSizes.includes(Number(size)) ? Number(size) : 640;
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
    const iframe = document.getElementById('wallpaperIframe');
    if (!iframe || !iframe.contentWindow) return;
    try {
      this.syncQuality(120);
      iframe.contentWindow.postMessage(
        {
          type: 'CAMERA_CONFIG',
          distance: this.state.distance,
          autoRotate: false,
          rotateSpeed: 0,
          angleY: this.state.angleY,
          angleX: this.state.angleX,
        },
        '*'
      );
    } catch (_) {}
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
      } else {
        this.suspend();
      }
      requestAnimationFrame((t) => this._tick(t));
    };

    const iframe = document.getElementById('wallpaperIframe');
    if (iframe) {
      iframe.addEventListener('load', () => setTimeout(launch, 300));
    }
    setTimeout(launch, 500);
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
    zoomSlider.addEventListener('mousedown', () => {
      isDraggingSlider = true;
    });
    window.addEventListener('mouseup', () => {
      isDraggingSlider = false;
    });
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