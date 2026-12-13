/**
 * js/app.js
 * 主控入口：请求 SPX 音频接口提取 url1 播放 + 驱动 Web Audio 频谱分析与 3D 地形联动
 */

import {
  bindAudioEngine,
  initVisualizer,
  initWallpaperInteractiveConsole,
} from './wallpaper-engine.js';

const SPX_API_URL = 'https://wy.spx-care.cc/SPX';

export const audioEngine = new Audio();
audioEngine.crossOrigin = 'anonymous';
audioEngine.preload = 'auto';

let audioCtx = null;
let analyserNode = null;
let realFreqData = null;
let sourceNode = null;

function ensureAudioGraph() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextClass();

    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 256;
    analyserNode.smoothingTimeConstant = 0.75;

    realFreqData = new Uint8Array(analyserNode.frequencyBinCount);

    sourceNode = audioCtx.createMediaElementSource(audioEngine);
    sourceNode.connect(analyserNode);
    analyserNode.connect(audioCtx.destination);

    bindAudioEngine({
      audioEngine,
      audioCtx,
      analyserNode,
      realFreqData,
    });
  }

  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

export async function fetchAndPlaySpxAudio({
  id = '3339460430',
  br = '999',
  source = 'netease',
  type = 'url',
  autoPlay = true,
} = {}) {
  try {
    ensureAudioGraph();

    const response = await fetch(SPX_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        br: String(br),
        id: String(id),
        source,
        type,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP 请求失败: ${response.status}`);
    }

    const resData = await response.json();
    const payload = resData?.data && typeof resData.data === 'object' ? resData.data : resData;
    const playUrl = payload?.url1 || payload?.url;

    if (!playUrl || typeof playUrl !== 'string') {
      throw new Error('接口未返回有效的 url1 或 url 播放地址');
    }

    const secureUrl = playUrl.replace(/^http:\/\//i, 'https://');

    audioEngine.src = secureUrl;
    audioEngine.load();

    window.__SPX_WALLPAPER_BRIDGE__?.updateMedia({ isPlaying: true });

    if (autoPlay) {
      await audioEngine.play();
    }

    return {
      success: true,
      playUrl: secureUrl,
      raw: resData,
    };
  } catch (err) {
    console.error('[SPX Audio] 获取或播放失败:', err);
    return {
      success: false,
      error: err.message,
    };
  }
}

export async function togglePlayPause() {
  ensureAudioGraph();
  if (!audioEngine.src) {
    return fetchAndPlaySpxAudio();
  }
  if (audioEngine.paused) {
    await audioEngine.play();
  } else {
    audioEngine.pause();
  }
}

function bootstrap() {
  bindAudioEngine({ audioEngine });
  initVisualizer();
  initWallpaperInteractiveConsole();

  window.fetchAndPlaySpxAudio = fetchAndPlaySpxAudio;
  window.togglePlayPause = togglePlayPause;
  window.spxAudioEngine = audioEngine;

  fetchAndPlaySpxAudio({
    br: '999',
    id: '3339460430',
    source: 'netease',
    type: 'url',
    autoPlay: true,
  }).then((res) => {
    if (!res.success) {
      const unlockOnGesture = () => {
        ensureAudioGraph();
        if (audioEngine.src && audioEngine.paused) {
          audioEngine.play().catch(() => {});
        }
        window.removeEventListener('pointerdown', unlockOnGesture);
        window.removeEventListener('keydown', unlockOnGesture);
      };
      window.addEventListener('pointerdown', unlockOnGesture, { once: true });
      window.addEventListener('keydown', unlockOnGesture, { once: true });
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}