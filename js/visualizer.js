import { audioEngine, audioCtx, analyserNode, realFreqData } from './js/audio-engine.js';

let lastKickEnergy = 0;
let lastMidEnergy = 0;
let meteorBeatFrame = 0;
let wasVisualizerActive = false;

let lowEndTracker = 0;
let impactHoldFrames = 0;
let isKickActive = false;
let continuousHighEnergyFrames = 0;
let forceDropTriggerFrame = 0;

let isPausedFrozen = false;

export function isWallpaperActive() {
  const pView = document.getElementById('playerView');
  if (!pView) return false;
  const isExpanded = pView.classList.contains('show');
  const curMode = localStorage.getItem('spx_cover_mode') || 'vinyl';
  return Boolean(isExpanded && curMode === 'newVinyl');
}

export function fastVisualizerTick() {
  requestAnimationFrame(fastVisualizerTick);

  const hasValidSource = Boolean(audioEngine && audioEngine.src && audioEngine.src !== window.location.href);
  const isPlaying = Boolean(hasValidSource && !audioEngine.paused);

  if (isPlaying && audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }

  const wallpaperIframe = document.getElementById('wallpaperIframe');
  if (!wallpaperIframe || !wallpaperIframe.contentWindow) return;

  const isWpActive = isWallpaperActive();

  if (!isWpActive) {
    if (!isPausedFrozen) {
      isPausedFrozen = true;
      wasVisualizerActive = false;
      wallpaperIframe.style.setProperty('visibility', 'hidden', 'important');
      wallpaperIframe.style.setProperty('opacity', '0', 'important');
      try {
        wallpaperIframe.contentWindow.postMessage({ type: 'PAUSE_RENDER' }, '*');
        wallpaperIframe.contentWindow.postMessage({ type: 'WE_AUDIO', data: new Array(128).fill(0) }, '*');
      } catch (_) {}
    }
    return;
  }

  if (!isPlaying) {
    if (!isPausedFrozen) {
      isPausedFrozen = true;
      wasVisualizerActive = false;
      wallpaperIframe.style.setProperty('visibility', 'visible', 'important');
      wallpaperIframe.style.setProperty('opacity', '0.85', 'important');
      try {
      
        wallpaperIframe.contentWindow.postMessage({ type: 'PAUSE_RENDER' }, '*');
        wallpaperIframe.contentWindow.postMessage({ type: 'WE_AUDIO', data: new Array(128).fill(0) }, '*');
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

  wasVisualizerActive = true;

  if (analyserNode && realFreqData) {
    analyserNode.getByteFrequencyData(realFreqData);

    const currentKickEnergy = (realFreqData[1] + realFreqData[2] + realFreqData[3]) / 3;
    let currentMidEnergy = 0;
    for (let i = 8; i <= 30; i++) {
      currentMidEnergy += realFreqData[i];
    }
    currentMidEnergy = currentMidEnergy / 23;

    const energyDelta = currentKickEnergy - lastKickEnergy;

    if (!isKickActive) {
      if (currentKickEnergy > 62 && currentKickEnergy > currentMidEnergy * 0.75) {
        isKickActive = true;
      }
    } else {
      if (currentKickEnergy < 35 || currentMidEnergy > currentKickEnergy * 1.55) {
        isKickActive = false;
      }
    }

    const isSustainedSinging = (currentKickEnergy > 50 || currentMidEnergy > 75);
    if (isSustainedSinging) {
      continuousHighEnergyFrames++;
      if (continuousHighEnergyFrames >= 200) {
        forceDropTriggerFrame = 2;
        continuousHighEnergyFrames = 0;
      }
    } else {
      continuousHighEnergyFrames = Math.max(0, continuousHighEnergyFrames - 2);
    }

    const isHeavyKickDrop = (
      isKickActive &&
      currentKickEnergy > 90 && 
      energyDelta > 12 && 
      currentKickEnergy > (currentMidEnergy * 1.15)
    );

    if (isHeavyKickDrop) {
      impactHoldFrames = 2;
    } else if (impactHoldFrames > 0) {
      impactHoldFrames--;
    }

    meteorBeatFrame++;

    if (currentKickEnergy > 0 || currentMidEnergy > 0) {
      const output = new Array(128).fill(0);
      const targetLow = isKickActive ? (currentKickEnergy / 255) : 0;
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
            const rawDynamic = (val * 0.65 + lowEndTracker * 0.35);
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
      // 🌟 纯输出信号衰减 40%（乘以 0.6），峰值限制在 0.6
      //output[i] = Math.min(1.0, Math.max(0, val));
    //}
      if (forceDropTriggerFrame > 0) {
        forceDropTriggerFrame--;
      }

      lastKickEnergy = currentKickEnergy;
      lastMidEnergy = currentMidEnergy;

      wallpaperIframe.contentWindow.postMessage({
        type: 'WE_AUDIO',
        data: output
      }, '*');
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