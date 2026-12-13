/**
 * app.js
 * 主控入口：请求 SPX 音频接口提取 url1 播放 + 驱动 Web Audio 频谱分析与 3D 壁纸联动
 */

import {
  bindAudioEngine,
  initVisualizer,
  initWallpaperInteractiveConsole,
  WallpaperController,
} from './js/wallpaper-engine.js';

const SPX_API_URL = 'https://wy.spx-care.cc/SPX';

// 创建音频元素并配置跨域（Web Audio API 分析跨域音频流必须开启 anonymous）
export const audioEngine = new Audio();
audioEngine.crossOrigin = 'anonymous';
audioEngine.preload = 'auto';

let audioCtx = null;
let analyserNode = null;
let realFreqData = null;
let sourceNode = null;

/**
 * 初始化 Web Audio API 频谱分析器（fftSize = 256 -> 128 频段）
 */
function ensureAudioGraph() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextClass();

    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 256; // frequencyBinCount = 128，精准匹配壁纸 128 频段
    analyserNode.smoothingTimeConstant = 0.75;

    realFreqData = new Uint8Array(analyserNode.frequencyBinCount);

    sourceNode = audioCtx.createMediaElementSource(audioEngine);
    sourceNode.connect(analyserNode);
    analyserNode.connect(audioCtx.destination);

    // 注入给 wallpaper-engine.js 实时采样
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

/**
 * 请求 https://wy.spx-care.cc/SPX 获取音频播放链接，优先提取 url1
 */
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

    // 兼容平铺返回或嵌套在 data 字段中的结构，优先拿 url1，没有再降级拿 url
    const payload = resData?.data && typeof resData.data === 'object' ? resData.data : resData;
    const playUrl = payload?.url1 || payload?.url;

    if (!playUrl || typeof playUrl !== 'string') {
      throw new Error('接口未返回有效的 url1 或 url 播放地址');
    }

    // 强制升级 HTTPS 防止混合内容拦截
    const secureUrl = playUrl.replace(/^http:\/\//i, 'https://');

    audioEngine.src = secureUrl;
    audioEngine.load();

    // 通知壁纸更新当前媒体状态
    const wallpaperIframe = document.getElementById('wallpaperIframe');
    if (wallpaperIframe?.contentWindow) {
      wallpaperIframe.contentWindow.postMessage(
        {
          type: 'MEDIA_UPDATE',
          data: {
            isPlaying: true,
          },
        },
        '*'
      );
    }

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

/**
 * 播放 / 暂停切换辅助函数
 */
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

/**
 * 应用初始化启动入口
 */
function bootstrap() {
  // 1. 绑定基础引擎引用
  bindAudioEngine({ audioEngine });

  // 2. 启动音频可视化频谱分发循环
  initVisualizer();

  // 3. 初始化 3D 壁纸控制台与镜头交互
  initWallpaperInteractiveConsole();

  // 4. 监听壁纸 iframe 就绪信号，立即同步一次画质与相机参数
  window.addEventListener('message', (e) => {
    if (e.data?.type === 'WALLPAPER_READY') {
      WallpaperController.resumeQuality();
    }
  });

  // 5. 暴露全局方法方便 HTML 按钮直接调用
  window.fetchAndPlaySpxAudio = fetchAndPlaySpxAudio;
  window.togglePlayPause = togglePlayPause;
  window.spxAudioEngine = audioEngine;

  // 页面加载后立即拉取默认测试曲目 (id: 3339460430)
  // 注：现代浏览器禁止无用户点击时自动出声，若触发自动播放策略拦截，用户任意点击页面后会自动恢复播放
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