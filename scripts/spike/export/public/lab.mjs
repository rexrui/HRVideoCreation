/**
 * ADR-0012 合成导出 PoC Lab（无产品质量要求，结论需实证）。
 *
 * 三条路线同素材、同目标规格（720x1280 / 30fps / 3s / 花字 x-y / 9:16 黑边 / 混音）：
 *  A  MediaRecorder 实时录制 canvas.captureStream + WebAudio MediaStreamDestination
 *  C  WebCodecs 离线编码 VideoEncoder(AVC) + AudioEncoder(AAC) + mp4-muxer
 *  B  ffmpeg.wasm (@ffmpeg/core GPL) 浏览器内转码
 *
 * Runner（run.mjs / Playwright）与人工浏览器均可驱动：
 *   lab.html?autorun=cap|rec-vp9|rec-vp8|rec-mp4|webcodecs|ffmpeg
 * 完成后写 window.__spike = { done, route, metrics, error }，产物 POST /upload 落 out/。
 */

const Q = new URLSearchParams(location.search);
const W = 720;
const H = 1280;
const FPS = 30;
const DURATION_S = 3;
// ?asset=silent 使用无音轨素材（验证“片段无音频”）；?mute=1 将原音增益置 0（验证“原音静音”）。
const ASSET_URL = Q.get('asset') === 'silent'
  ? '/public/assets/clip-3s-silent.mp4'
  : '/public/assets/demo-a-8s-aac.mp4';
const MUTE_ORIGINAL = Q.get('mute') === '1';
const TAG = Q.get('tag') ?? '';
const TAG_SUFFIX = TAG ? `-${TAG}` : '';
const CAPTION = { text: 'ADR-0012 花字 Spike · 9:16', x: 48, y: 210, size: 50 };

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
];

const VIDEO_CONFIG_CANDIDATES = [
  { label: 'avc1.640028 High@4.0', codec: 'avc1.640028', width: W, height: H, bitrate: 4_000_000, framerate: FPS, avc: { format: 'avc' } },
  { label: 'avc1.64001f High@3.1', codec: 'avc1.64001f', width: W, height: H, bitrate: 4_000_000, framerate: FPS, avc: { format: 'avc' } },
  { label: 'avc1.4d401f Main@3.1', codec: 'avc1.4d401f', width: W, height: H, bitrate: 4_000_000, framerate: FPS, avc: { format: 'avc' } },
  { label: 'avc1.42e01f ConstrainedBaseline@3.1', codec: 'avc1.42e01f', width: W, height: H, bitrate: 4_000_000, framerate: FPS, avc: { format: 'avc' } },
];

const logEl = document.getElementById('log');
export function log(...args) {
  const line = args
    .map((a) => (typeof a === 'string' ? a : JSON.stringify(a, null, 2)))
    .join(' ');
  logEl.textContent += `\n${line}`;
  console.log('[spike]', ...args);
}

function setSpike(patch) {
  window.__spike = { ...(window.__spike ?? {}), ...patch };
}
setSpike({ done: false, route: null, metrics: null, error: null, startedAt: new Date().toISOString() });

async function upload(name, blob) {
  const res = await fetch(`/upload?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  if (!res.ok) throw new Error(`upload ${name} failed: ${res.status}`);
  const info = await res.json();
  log(`uploaded ${name} ${(info.bytes / 1024).toFixed(1)} KiB`);
  return info;
}

function loadVideo() {
  return new Promise((resolve, reject) => {
    const video = document.getElementById('src');
    video.src = ASSET_URL;
    video.load();
    video.onloadedmetadata = () => resolve(video);
    video.onerror = () => reject(new Error(`video load error: ${video.error?.message ?? video.error?.code}`));
  });
}

function seekTo(video, time) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`seek timeout @${time}`)), 8000);
    const onSeeked = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    video.addEventListener('seeked', onSeeked);
    video.currentTime = time;
  });
}

/** 统一合成画面：黑底 → contain 适配（横屏素材在 9:16 画布天然产生上下黑边）→ 花字 x/y → 时间码。 */
function drawFrame(ctx, video, time) {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);

  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const scale = Math.min(W / vw, H / vh);
  const dw = Math.round(vw * scale);
  const dh = Math.round(vh * scale);
  const dx = Math.round((W - dw) / 2);
  const dy = Math.round((H - dh) / 2);
  ctx.drawImage(video, dx, dy, dw, dh);

  // 花字（M1.5 新增 x/y 定位；产品实现走 overlay 渲染器，这里等价验证坐标语义）
  ctx.font = `700 ${CAPTION.size}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 9;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(CAPTION.text, CAPTION.x, CAPTION.y);
  ctx.fillStyle = '#ffe14d';
  ctx.fillText(CAPTION.text, CAPTION.x, CAPTION.y);

  // 安全区边框 + 时间码，便于肉眼检查裁切/黑边
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, W - 48, H - 48);
  ctx.font = '28px ui-monospace, monospace';
  ctx.fillStyle = '#7ee787';
  ctx.fillText(`t=${time.toFixed(3)}s`, CAPTION.x, H - 120);
}

/* ------------------------------------------------------------------ */
/* 能力矩阵                                                            */
/* ------------------------------------------------------------------ */

export async function collectCapabilities() {
  const caps = {
    ua: navigator.userAgent,
    engine: (() => {
      const ua = navigator.userAgent;
      if (/Edg\//.test(ua)) return 'edge';
      if (/Chrome\//.test(ua)) return 'chromium';
      if (/Firefox\//.test(ua)) return 'firefox';
      if (/Safari\//.test(ua)) return 'safari';
      return 'unknown';
    })(),
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemory: navigator.deviceMemory ?? null,
    crossOriginIsolated: globalThis.crossOriginIsolated,
    hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    hasMediaRecorder: typeof MediaRecorder !== 'undefined',
    hasCanvasCaptureStream: typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream,
    hasWebCodecs: typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined' && typeof VideoFrame !== 'undefined' && typeof AudioData !== 'undefined',
    hasOfflineAudioContext: typeof OfflineAudioContext !== 'undefined',
    mediaRecorderMime: {},
    videoEncoderConfig: {},
    audioEncoderConfig: {},
  };
  if (caps.hasMediaRecorder) {
    for (const mime of MIME_CANDIDATES) {
      try {
        caps.mediaRecorderMime[mime] = MediaRecorder.isTypeSupported(mime);
      } catch {
        caps.mediaRecorderMime[mime] = false;
      }
    }
  }
  if (caps.hasWebCodecs) {
    for (const cfg of VIDEO_CONFIG_CANDIDATES) {
      const { label, ...rest } = cfg;
      try {
        const support = await VideoEncoder.isConfigSupported(rest);
        caps.videoEncoderConfig[label] = !!support?.supported;
      } catch (error) {
        caps.videoEncoderConfig[label] = `error: ${error.message}`;
      }
    }
    for (const cfg of [
      { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 },
      { codec: 'opus', sampleRate: 48000, numberOfChannels: 2 },
    ]) {
      try {
        const support = await AudioEncoder.isConfigSupported(cfg);
        caps.audioEncoderConfig[cfg.codec] = !!support?.supported;
      } catch (error) {
        caps.audioEncoderConfig[cfg.codec] = `error: ${error.message}`;
      }
    }
  }
  return caps;
}

/* ------------------------------------------------------------------ */
/* 方案一：MediaRecorder 实时录制                                      */
/* ------------------------------------------------------------------ */

let audioGraph = null;

/** 原视频音轨 MediaElementSource × clipGain + 配乐（模拟 @hrvs/audio）× musicGain → 混音 dest。 */
function ensureRealtimeAudioGraph(video) {
  if (audioGraph) return audioGraph;
  const Ctx = window.AudioContext ?? window.webkitAudioContext;
  const ctx = new Ctx({ sampleRate: 48000 });
  const source = ctx.createMediaElementSource(video);
  const clipGain = ctx.createGain();
  clipGain.gain.value = MUTE_ORIGINAL ? 0.0 : 1.0; // 对应片段音量（静音片段=0）
  const musicGain = ctx.createGain();
  musicGain.gain.value = 0.22; // musicVolume
  const mixDest = ctx.createMediaStreamDestination();
  const monitor = ctx.createGain();
  monitor.gain.value = 0.0; // PoC 默认不外放，避免无人值守环境出声
  // 注意：MediaStreamAudioDestinationNode 是只进不出的 sink，不能在它后面继续 connect。
  source.connect(clipGain);
  clipGain.connect(mixDest); // 录制支路
  clipGain.connect(monitor); // 监听支路（静音）
  musicGain.connect(mixDest);
  musicGain.connect(monitor);
  monitor.connect(ctx.destination);
  audioGraph = { ctx, source, clipGain, musicGain, mixDest };
  return audioGraph;
}

/** 3s 简易配乐：4 个三角波音符（产品中替换为 @hrvs/audio 的调度计划）。 */
function scheduleDemoMusic(ctx, output) {
  const freqs = [261.63, 329.63, 392.0, 523.25];
  const nodes = [];
  freqs.forEach((freq, i) => {
    const t0 = ctx.currentTime + i * 0.72;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.5, t0 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.68);
    osc.connect(gain).connect(output);
    osc.start(t0);
    osc.stop(t0 + 0.7);
    nodes.push(osc);
  });
  return nodes;
}

export async function runRecorder(route = 'rec-vp9') {
  setSpike({ done: false, route });
  const mimeByRoute = {
    'rec-vp9': 'video/webm;codecs=vp9,opus',
    'rec-vp8': 'video/webm;codecs=vp8,opus',
    'rec-mp4': 'video/mp4;codecs=avc1.640028,mp4a.40.2',
  };
  const mime = mimeByRoute[route];
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  log(`[A] start MediaRecorder route=${route} mime=${mime}`);

  const video = await loadVideo();
  video.muted = false; // 声音经 MediaElementSource 进图，不直接外放
  const graph = ensureRealtimeAudioGraph(video);
  await graph.ctx.resume();
  const musicNodes = scheduleDemoMusic(graph.ctx, graph.musicGain);

  const canvas = document.getElementById('stage');
  const ctx2d = canvas.getContext('2d', { alpha: false });
  const stream = canvas.captureStream(FPS);
  for (const track of graph.mixDest.stream.getAudioTracks()) stream.addTrack(track);

  const mimeSupported = MediaRecorder.isTypeSupported(mime);
  log(`[A] isTypeSupported(${mime})=${mimeSupported}`);
  const recorder = new MediaRecorder(stream, {
    ...(mimeSupported ? { mimeType: mime } : {}),
    videoBitsPerSecond: 4_000_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise((resolve) => recorder.addEventListener('stop', resolve, { once: true }));

  await seekTo(video, 0);
  const wallStart = performance.now();
  recorder.start(250);
  await video.play();

  let framesDrawn = 0;
  await new Promise((resolve) => {
    const tick = () => {
      drawFrame(ctx2d, video, video.currentTime);
      framesDrawn += 1;
      if (video.currentTime >= DURATION_S - 1 / FPS || video.ended) {
        resolve();
      } else {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
  drawFrame(ctx2d, video, DURATION_S);
  video.pause();
  for (const n of musicNodes) {
    try { n.stop(); } catch { /* already stopped */ }
  }
  recorder.stop();
  await stopped;
  const wallMs = performance.now() - wallStart;

  const blob = new Blob(chunks, { type: recorder.mimeType || mime });
  const filename = `route-a-${route}${TAG_SUFFIX}.${ext}`;
  const uploadInfo = await upload(filename, blob);
  const metrics = {
    route,
    requestedMime: mime,
    actualMime: recorder.mimeType,
    mimeSupported,
    filename,
    bytes: blob.size,
    wallMs: Math.round(wallMs),
    realtimeRatio: +(DURATION_S / (wallMs / 1000)).toFixed(3),
    framesDrawn,
    hasAudioTrack: stream.getAudioTracks().length > 0,
    uploadInfo,
  };
  log('[A] done', metrics);
  setSpike({ done: true, route, metrics });
  return metrics;
}

/* ------------------------------------------------------------------ */
/* 方案三：WebCodecs 离线 + mp4-muxer                                  */
/* ------------------------------------------------------------------ */

async function renderOfflineAudio(durationS) {
  const sampleRate = 48000;
  const offline = new OfflineAudioContext(2, Math.ceil(sampleRate * durationS), sampleRate);
  const raw = await (await fetch(ASSET_URL)).arrayBuffer();

  // 无音轨素材（如 clip-3s-silent.mp4）decodeAudioData 会 reject：此时只剩配乐/静音床。
  // 产品混音图三种片段：①无音频片段→不建 voice 节点；②分离音频→对独立音频 Blob 解码后建 BufferSource；
  // ③原音静音→保留 source 但 gain=0（或不连接）。整条时间轴无任何声音时仍编码静音 AAC 床，
  // 提升微信/电视/移动端播放器对 MP4 的兼容性（部分硬件解码器要求存在音轨或显式时长）。
  let decoded = null;
  try {
    decoded = await offline.decodeAudioData(raw);
  } catch (error) {
    log(`[C] 素材无可用音轨，仅渲染配乐/静音床：${error.name ?? ''}`);
  }

  if (decoded) {
    // 原视频音轨（对应片段音量 1.0；静音片段增益 0；分离音频走另一个独立 BufferSource）
    const voice = offline.createBufferSource();
    voice.buffer = decoded;
    const voiceGain = offline.createGain();
    voiceGain.gain.value = MUTE_ORIGINAL ? 0.0 : 1.0;
    voice.connect(voiceGain).connect(offline.destination);
    voice.start(0, 0, durationS);
  }

  // 配乐（模拟 @hrvs/audio 离线渲染；产品可直接复用其 buildPlaybackPlan 的音符表）
  const musicGain = offline.createGain();
  musicGain.gain.value = 0.22;
  musicGain.connect(offline.destination);
  const freqs = [261.63, 329.63, 392.0, 523.25];
  freqs.forEach((freq, i) => {
    const t0 = i * 0.72;
    const osc = offline.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const g = offline.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.5, t0 + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.68);
    osc.connect(g).connect(musicGain);
    osc.start(t0);
    osc.stop(t0 + 0.7);
  });

  return offline.startRendering();
}

function waitEncoderDrain(encoder, threshold = 6) {
  return new Promise((resolve) => {
    if (encoder.encodeQueueSize <= threshold) return resolve();
    encoder.ondequeue = () => {
      if (encoder.encodeQueueSize <= threshold) {
        encoder.ondequeue = null;
        resolve();
      }
    };
  });
}

export async function runWebCodecs() {
  setSpike({ done: false, route: 'webcodecs' });
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    throw new Error('WebCodecs VideoEncoder/AudioEncoder unavailable in this browser');
  }
  const { Muxer, ArrayBufferTarget } = await import('/node_modules/mp4-muxer/build/mp4-muxer.mjs');

  const chosen = [];
  let videoConfig = null;
  for (const candidate of VIDEO_CONFIG_CANDIDATES) {
    const { label, ...config } = candidate;
    const support = await VideoEncoder.isConfigSupported(config);
    chosen.push({ label, supported: !!support?.supported });
    if (support?.supported && !videoConfig) videoConfig = { ...config, ...(support.config ?? {}) };
  }
  if (!videoConfig) throw new Error(`no supported AVC config: ${JSON.stringify(chosen)}`);
  log('[C] chosen video config', videoConfig.codec);

  const video = await loadVideo();
  video.muted = true; // 音频走 OfflineAudioContext 离线混音，不依赖实时播放
  const canvas = document.getElementById('stage');
  const ctx2d = canvas.getContext('2d', { alpha: false });

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    fastStart: 'in-memory',
    video: { codec: 'avc', width: W, height: H },
    audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 },
  });

  let videoError = null;
  const vEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { videoError = e; log('[C] VideoEncoder error', e.message); },
  });
  vEncoder.configure(videoConfig);

  let audioError = null;
  const aEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => { audioError = e; log('[C] AudioEncoder error', e.message); },
  });
  const audioConfig = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128_000 };
  const audioSupport = await AudioEncoder.isConfigSupported(audioConfig);
  if (!audioSupport?.supported) throw new Error('AAC encoder (mp4a.40.2) not supported');
  aEncoder.configure(audioConfig);

  const totalFrames = FPS * DURATION_S;
  const wallStart = performance.now();

  // 1) 视频：逐帧 seek → drawImage（含花字/黑边）→ VideoFrame → encode（非实时，不依赖播放速率）
  for (let i = 0; i < totalFrames; i += 1) {
    const t = i / FPS;
    await seekTo(video, t);
    drawFrame(ctx2d, video, t);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1_000_000), duration: Math.round(1_000_000 / FPS) });
    vEncoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();
    if (vEncoder.encodeQueueSize > 8) await waitEncoderDrain(vEncoder);
    if (videoError) throw videoError;
  }
  await vEncoder.flush();
  log(`[C] video encoded ${totalFrames} frames`);

  // 2) 音频：OfflineAudioContext 离线混音 → AudioData(f32-planar) → AAC
  const audioBuffer = await renderOfflineAudio(DURATION_S);
  const framesPerChunk = 1024;
  let timestampUs = 0;
  for (let offset = 0; offset < audioBuffer.length; offset += framesPerChunk) {
    const n = Math.min(framesPerChunk, audioBuffer.length - offset);
    const planar = new Float32Array(n * audioBuffer.numberOfChannels);
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
      planar.set(audioBuffer.getChannelData(ch).subarray(offset, offset + n), ch * n);
    }
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: audioBuffer.sampleRate,
      numberOfFrames: n,
      numberOfChannels: audioBuffer.numberOfChannels,
      timestamp: timestampUs,
      data: planar,
    });
    aEncoder.encode(audioData);
    audioData.close();
    timestampUs += Math.round((n / audioBuffer.sampleRate) * 1_000_000);
    if (aEncoder.encodeQueueSize > 8) await waitEncoderDrain(aEncoder);
    if (audioError) throw audioError;
  }
  await aEncoder.flush();
  log(`[C] audio encoded ${audioBuffer.length} frames @${audioBuffer.sampleRate}Hz ${audioBuffer.numberOfChannels}ch`);

  muxer.finalize();
  const wallMs = performance.now() - wallStart;
  const buffer = muxer.target.buffer;
  const blob = new Blob([buffer], { type: 'video/mp4' });
  const filename = `route-c-webcodecs-mp4${TAG_SUFFIX}.mp4`;
  const uploadInfo = await upload(filename, blob);

  const metrics = {
    route: 'webcodecs',
    videoConfig: videoConfig.codec,
    configCandidates: chosen,
    audioConfig: audioConfig.codec,
    frames: totalFrames,
    audioFrames: audioBuffer.length,
    filename,
    bytes: blob.size,
    wallMs: Math.round(wallMs),
    speedRatioVsRealtime: +(DURATION_S / (wallMs / 1000)).toFixed(3),
    uploadInfo,
  };
  log('[C] done', metrics);
  setSpike({ done: true, route: 'webcodecs', metrics });
  return metrics;
}

/* ------------------------------------------------------------------ */
/* 方案二：ffmpeg.wasm                                                 */
/* ------------------------------------------------------------------ */

export async function runFfmpeg() {
  setSpike({ done: false, route: 'ffmpeg' });
  // 直接走包内原生 ESM（UMD 产物在浏览器严格模式下有 exports 引用问题）
  const [{ FFmpeg }, FFmpegUtil] = await Promise.all([
    import('/node_modules/@ffmpeg/ffmpeg/dist/esm/index.js'),
    import('/node_modules/@ffmpeg/util/dist/esm/index.js'),
  ]);

  const ffmpeg = new FFmpeg();
  const logs = [];
  ffmpeg.on('log', (event) => {
    logs.push(event.message);
    log('[ffmpeg]', event.message);
  });

  const loadStart = performance.now();
  // @ffmpeg/ffmpeg ESM 起的是 module worker：必须喂 @ffmpeg/core 的 ESM 产物，
  // worker 内 importScripts 失败后走动态 import(coreURL)。
  await ffmpeg.load({
    coreURL: await FFmpegUtil.toBlobURL('/node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js', 'text/javascript'),
    wasmURL: await FFmpegUtil.toBlobURL('/node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm', 'application/wasm'),
  });
  const loadMs = Math.round(performance.now() - loadStart);
  log(`[B] core loaded in ${loadMs}ms; crossOriginIsolated=${self.crossOriginIsolated}; SAB=${typeof SharedArrayBuffer}`);

  const input = await FFmpegUtil.fetchFile(ASSET_URL);
  await ffmpeg.writeFile('in.mp4', input);

  // 与方案一/三等价的目标规格：截取前 3s、缩放+padding 到 720x1280（黑边）、H.264+AAC。
  // 花字烧录需要 core 含 libfreetype/drawtext（GPL core 未保证），本路线只验证转码/封装能力与性能。
  const args = [
    '-y', '-i', 'in.mp4',
    '-t', '3',
    '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-c:a', 'aac', '-b:a', '128k',
    'route-b-ffmpeg.mp4',
  ];
  const runStart = performance.now();
  const returnCode = await ffmpeg.exec(args);
  const transcodeMs = Math.round(performance.now() - runStart);
  if (returnCode !== 0) throw new Error(`ffmpeg.exec returned ${returnCode}`);

  const data = await ffmpeg.readFile('route-b-ffmpeg.mp4');
  const blob = new Blob([data], { type: 'video/mp4' });
  const filename = 'route-b-ffmpeg.mp4';
  const uploadInfo = await upload(filename, blob);
  await ffmpeg.deleteFile('in.mp4').catch(() => {});
  await ffmpeg.deleteFile(filename).catch(() => {});

  const metrics = {
    route: 'ffmpeg',
    core: '@ffmpeg/core@0.12.10 (GPL-2.0-or-later, includes x264)',
    crossOriginIsolated: self.crossOriginIsolated,
    hasSharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    loadMs,
    transcodeMs,
    speedRatioVsRealtime: +(DURATION_S / (transcodeMs / 1000)).toFixed(3),
    returnCode,
    filename,
    bytes: blob.size,
    encoderEvidence: logs.filter((m) => /libx264|aac|Stream mapping|frame=/.test(m)).slice(-12),
    uploadInfo,
  };
  log('[B] done', metrics);
  setSpike({ done: true, route: 'ffmpeg', metrics });
  return metrics;
}

/* ------------------------------------------------------------------ */
/* 启动 / 按钮                                                         */
/* ------------------------------------------------------------------ */

async function runCapAndReport() {
  const caps = await collectCapabilities();
  log('[cap]', caps);
  await fetch('/upload?name=capabilities-' + caps.engine + '.json', {
    method: 'POST',
    body: JSON.stringify(caps, null, 2),
  }).catch(() => {});
  setSpike({ done: true, route: 'cap', metrics: caps });
  return caps;
}

document.getElementById('btn-cap').addEventListener('click', () => runCapAndReport().catch((e) => {
  log('CAP ERROR', e);
  setSpike({ done: true, error: String(e?.stack ?? e) });
}));
document.getElementById('btn-rec-vp9').addEventListener('click', () => runRecorder('rec-vp9').catch((e) => {
  log('REC ERROR', e);
  setSpike({ done: true, route: 'rec-vp9', error: String(e?.stack ?? e) });
}));
document.getElementById('btn-rec-vp8').addEventListener('click', () => runRecorder('rec-vp8').catch((e) => {
  log('REC ERROR', e);
  setSpike({ done: true, route: 'rec-vp8', error: String(e?.stack ?? e) });
}));
document.getElementById('btn-rec-mp4').addEventListener('click', () => runRecorder('rec-mp4').catch((e) => {
  log('REC ERROR', e);
  setSpike({ done: true, route: 'rec-mp4', error: String(e?.stack ?? e) });
}));
document.getElementById('btn-wc').addEventListener('click', () => runWebCodecs().catch((e) => {
  log('WC ERROR', e);
  setSpike({ done: true, route: 'webcodecs', error: String(e?.stack ?? e) });
}));
document.getElementById('btn-ff').addEventListener('click', () => runFfmpeg().catch((e) => {
  log('FF ERROR', e);
  setSpike({ done: true, route: 'ffmpeg', error: String(e?.stack ?? e) });
}));

window.SPIKE = { collectCapabilities, runRecorder, runWebCodecs, runFfmpeg };

const autorun = new URLSearchParams(location.search).get('autorun');
if (autorun) {
  log(`autorun=${autorun}`);
  const map = {
    cap: runCapAndReport,
    'rec-vp9': () => runRecorder('rec-vp9'),
    'rec-vp8': () => runRecorder('rec-vp8'),
    'rec-mp4': () => runRecorder('rec-mp4'),
    webcodecs: runWebCodecs,
    ffmpeg: runFfmpeg,
  };
  const fn = map[autorun];
  if (fn) {
    // 真实点击手势语义：runner 也会点击按钮；autorun 仅作为后备
    setTimeout(() => fn().catch((e) => {
      log('AUTORUN ERROR', e);
      setSpike({ done: true, error: String(e?.stack ?? e) });
    }), 300);
  }
}
