import * as THREE from "./vendor/three.module.min.js";
import { RartWasmHost } from "./wasm-bridge.js";
import { Cr4Scene3D } from "./scene3d.js";

// ─── Constants & Catalogs ───────────────────────────────────────────────────
const SEATS = [
  { id: "seat_mp1", zh: "中央皇帝位 (MP1)", en: "Sweet Spot (MP1)", pos: [8.5, 0.0, -0.139], yawDeg: 180.0 },
  { id: "seat_front", zh: "前排中座 (Row 2)", en: "Front Center (Row 2)", pos: [5.2, 0.0, -0.473], yawDeg: 180.0 },
  { id: "seat_left", zh: "左侧近舞台席 (Left)", en: "Stage Left Seat", pos: [7.5, -4.2, -0.240], yawDeg: 151.0 },
  { id: "seat_right", zh: "右侧偏厅席 (Right)", en: "Stage Right Seat", pos: [7.5, 4.2, -0.240], yawDeg: 209.0 },
];

const SPEAKERS = [
  {
    idx: 0,
    id: "omni",
    en: "Omni (Sphere Q=1)",
    zh: "Omni (全向球 Q=1)",
    isLineArray: false,
    preampDb: -10.0,
    specEn: "Dodecahedron Ref (DI = 0 dB)",
    specZh: "十二面体参考球 (DI = 0 dB)",
  },
  {
    idx: 1,
    id: "jbl_vtx_a8_b18_array",
    en: "JBL VTX A8×6 + B18×2 Array",
    zh: "JBL VTX A8×6 + B18×2 线阵",
    isLineArray: true,
    preampDb: 0.0,
    specEn: "6×A8 + 2×B18 PA Rig · Ref 0 dB",
    specZh: "6×A8 + 2×B18 舞台线阵 · 参考 0 dB",
  },
  {
    idx: 2,
    id: "jbl_4367",
    en: "JBL 4367 (15\"+D2)",
    zh: "JBL 4367 (15\"+D2)",
    isLineArray: false,
    preampDb: -7.5,
    specEn: "94 dB/W · 300 W RMS (~119 dB cont.)",
    specZh: "94 dB/W · 300 W 功放 (~119 dB 连续)",
  },
  {
    idx: 3,
    id: "jbl_l100_classic_mkii",
    en: "JBL L100 Classic MKII",
    zh: "JBL L100 Classic MKII",
    isLineArray: false,
    preampDb: -13.5,
    specEn: "90 dB/W · 200 W RMS (~113 dB cont.)",
    specZh: "90 dB/W · 200 W 功放 (~113 dB 连续)",
  },
];

const TRACKS = [
  {
    id: "quartet",
    url: "assets/audio/string_quartet_beethoven_op18_no6.flac",
    en: "String Quartet · Beethoven Op.18 No.6 (HF)",
    zh: "弦乐四重奏 · 贝多芬 Op.18 No.6 (高频)",
  },
  {
    id: "poprock",
    url: "assets/audio/pop_rock_protofunk.flac",
    en: "Pop-Rock Groove · Protofunk (LF)",
    zh: "流行摇滚律动 · Protofunk (低频)",
  },
];

const I18N = {
  en: {
    splashTitle: "BRAS CR4 Concert Hall Showcase",
    splashSub: "Real-time binaural room auralization (MoD-ART + Ray Tracing + SADIE II HRTF + 1(2) Sub-LF & 1(3) FOA) running natively in WebAssembly.",
    ffWarnTitle: "Firefox AudioWorklet Compatibility Notice",
    ffWarnBody: "Mozilla Firefox is detected. Firefox's WebAudio AudioWorklet thread scheduling has known jitter and compatibility issues with real-time 128-sample WASM DSP. For glitch-free binaural audio, please use Chrome, Edge, or Safari.",
    loadCardTitle: "1. Asset Loading Progress",
    stWasm: "WASM Release DSP Core (1(2) Sub-LF + 1(3) FOA)",
    stBundle: "BRAS CR4 Acoustic Bundle (5,136 facets, MoD-ART)",
    stHrtf: "SADIE II Binaural HRTF Dataset",
    stSpeakers: "Measured JBL Directivity (VTX A8+B18 · 4367 · L100)",
    stTextures: "CC0 Architectural PBR Textures & Wall Murals",
    stAudio: "Lossless FLAC Tracks (String Quartet & Pop-Rock)",
    ctrlCardTitle: "2. Navigation & Listening Controls",
    headphoneTag: "🎧 Headphones Recommended",
    ctrlMoveTitle: "Walk Around Hall",
    ctrlMoveDesc: "Move across aisles & stage. Hold Shift for precision speed.",
    ctrlLookTitle: "Head Tracking / Look Around",
    ctrlLookDesc: "Use Arrow keys or Drag mouse to rotate head (drives real-time binaural HRTF).",
    qkSeat: "Sit / Stand",
    qkPlay: "Play / Pause",
    qkRecenter: "Face Stage",
    qkHud: "Toggle HUD",
    benchCardTitle: "3. Single-Core WASM Real-Time Benchmark",
    benchWaiting: "Waiting...",
    benchRunning: "Benchmarking...",
    benchDescInit: "Will execute 80 continuous-rotation blocks of the 4-source CR4 VTX Line Array (48 kHz / 128 samples, 2,667 µs real-time budget) on your browser's single-core WASM engine.",
    mAvg: "Avg Block Time",
    mLoad: "Est. RT CPU Load",
    mHeadroom: "Real-Time Headroom",
    statusLoading: "Loading acoustic assets & preparing WASM AudioWorklet...",
    statusBench: "Running single-core WASM DSP benchmark on CR4 4-source Line Array...",
    statusReady: "All assets loaded & benchmark complete. Put on headphones and click START.",
    btnLoading: "LOADING...",
    btnStart: "START EXPERIENCE",
    seatsTitle: "Seats (click or press F):",
    audioTitle: "Real-Time WASM Spatial Audio",
    trackTitle: "Source Track (Lossless FLAC):",
    channelCheck: "Channel Check:",
    gainLbl: "Gain (dB)",
    speakersTitle: "Speakers & Measured Directivity:",
    trimHeightLbl: "Trim Height (m)",
    xoverLbl: "LR4 Crossover (Hz)",
    subTrimLbl: "Sub Trim (dB)",
    hfAirLbl: "HF Air PEQ (dB)",
    spacingLbl: "Spacing (m)",
    toeinLbl: "Toe-in (°)",
    autoToein: "Auto Toe-in → Sweet Spot (MP1)",
    fovLbl: "Vertical FOV (°)",
    showGizmos: "Show Source & Seat Gizmos",
    controlsHint: "WASD: Walk · Shift: Precision · Arrows/Drag: Look · F: Sit · Space: Play · R: Recenter · H: HUD",
  },
  zh: {
    splashTitle: "BRAS CR4 音乐厅实时声学漫游（WASM）",
    splashSub: "基于 WebAssembly 原生运行的实时双耳房间声学引擎（MoD-ART + 几何声线追踪 + SADIE II HRTF + 1(2) 超低快路径与 1(3) FOA 早反合流）。",
    ffWarnTitle: "Firefox 浏览器 AudioWorklet 兼容性提示",
    ffWarnBody: "检测到当前为 Firefox 浏览器：Firefox 的 WebAudio AudioWorklet 线程调度在 128 样本实时 WASM DSP 下存在已知抖动与兼容性问题，可能出现偶发爆音。强烈建议使用 Chrome、Edge 或 Safari 获得丝滑体验。",
    loadCardTitle: "1. 资源加载详细进度",
    stWasm: "WASM Release 声学引擎核（1(2) 超低 + 1(3) FOA）",
    stBundle: "BRAS CR4 声学烘焙产物（5,136 面片 / MoD-ART）",
    stHrtf: "SADIE II 双耳 HRTF 数据集",
    stSpeakers: "实测 JBL 音箱指向性（VTX 线阵 · 4367 · L100）",
    stTextures: "CC0 建筑 PBR 贴图与左右墙面标识",
    stAudio: "无损 FLAC 干声曲目（弦乐四重奏 & 流行摇滚）",
    ctrlCardTitle: "2. 漫游与听音操作指南",
    headphoneTag: "🎧 强烈建议佩戴耳机",
    ctrlMoveTitle: "厅内自由漫游",
    ctrlMoveDesc: "使用 W/A/S/D 在走道与舞台移动，按住 Shift 慢速微调。",
    ctrlLookTitle: "头部环视 / 实时头追",
    ctrlLookDesc: "使用方向键 ↑↓←→ 或拖拽鼠标旋转视角（实时驱动双耳 HRTF 声像）。",
    qkSeat: "落座 / 起身",
    qkPlay: "播放 / 暂停",
    qkRecenter: "朝向舞台",
    qkHud: "显隐 HUD",
    benchCardTitle: "3. 当前平台单核 WASM 性能基准测试",
    benchWaiting: "等待加载...",
    benchRunning: "基准测试中...",
    benchDescInit: "资源就绪后将在浏览器单核 WASM 上连续运行 80 块 CR4 4 声源线阵转头渲染（48 kHz / 128 样本，实时预算 2,667 µs），实测单核性能余量。",
    mAvg: "单块平均耗时",
    mLoad: "预估实时 CPU",
    mHeadroom: "实时性能余量",
    statusLoading: "正在流式加载声学产物、PBR 贴图与无损音频...",
    statusBench: "正在实测当前平台单核 WASM 实时渲染性能...",
    statusReady: "全部资源与单核性能检测就绪！戴好耳机后点击右下角 START 正式进入音乐厅。",
    btnLoading: "资源加载中...",
    btnStart: "START · 进入音乐厅",
    seatsTitle: "听音座位（点击或按 F 落座）:",
    audioTitle: "实时 WASM 空间音频",
    trackTitle: "试听曲目（无损 FLAC）:",
    channelCheck: "声道自检:",
    gainLbl: "主增益 (dB)",
    speakersTitle: "音箱建模与实测指向性:",
    trimHeightLbl: "吊装高度 Trim (m)",
    xoverLbl: "LR4 分频 (Hz)",
    subTrimLbl: "超低增益 Sub (dB)",
    hfAirLbl: "高频空气 PEQ (dB)",
    spacingLbl: "箱距 Spacing (m)",
    toeinLbl: "内拗角 Toe-in (°)",
    autoToein: "自动内拗对准皇帝位 (Auto Toe-in → MP1)",
    fovLbl: "垂直 FOV (°)",
    showGizmos: "显示声源与座位辅助线",
    controlsHint: "WASD: 漫游 · Shift: 微调 · 方向键/拖拽: 环视 · F: 落座 · Space: 播/停 · R: 朝向舞台 · H: HUD",
  },
};

// ─── Global Application State ───────────────────────────────────────────────
const state = {
  lang: "en",
  loadPhase: "loading", // "loading" | "bench" | "ready" | "error"
  errorText: "",
  started: false,
  hudVisible: true,
  playing: true,
  gainDb: -1.0,
  speakerIdx: 1, // Default: JBL VTX A8×6 + B18×2 Line Array
  layoutMode: 0, // 0 = StereoPair, 1 = MonoCenter
  spacingM: 13.5,
  toeInDeg: 6.0,
  smallGeom: { spacing: 9.8, toeIn: 30.0 },
  arrayGeom: { spacing: 13.5, toeIn: 6.0 },
  grilleStyle: "exposed",
  subCardioid: true,
  crossoverHz: 80.0,
  subTrimDb: 2.0,
  hfAirDb: 1.5,
  trimHeightM: 3.25,
  activeTrackIdx: 0,
  // Player state (RART Z-up)
  eyeRart: [8.5, 0.0, -0.139 + 1.15],
  footZ: -0.139,
  yawRad: Math.PI, // 180 deg = facing stage (-X_rart)
  pitchRad: 0.0,
  seatedIdx: 0, // start seated at MP1
  nearestSeat: null,
  lastCommittedListener: [8.5, 0.0, -0.139 + 1.15],
  lastRebuildTime: 0,
  // Runtime objects
  wasmHost: null,
  wasmBytes: null,
  assets: null,
  decodedTracks: [null, null],
  audioCtx: null,
  workletNode: null,
  earlyWorker: null,
  earlyWorkerReady: false,
  earlyWorkerBusy: false,
  queuedEarlyPos: null,
  stageGen: 0,
  scene3d: null,
  placements: [],
  benchResult: null,
  liveStats: null,
  lastStageReply: null,
};

const keysDown = new Set();
let isDragging = false;
let lastMouseX = 0;
let lastMouseY = 0;

// ─── DOM Helpers ────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

function setLanguage(lang) {
  state.lang = lang;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  for (const id of ["splash-lang-en", "hud-lang-en"]) $(id).classList.toggle("active", lang === "en");
  for (const id of ["splash-lang-zh", "hud-lang-zh"]) $(id).classList.toggle("active", lang === "zh");
  const dict = I18N[lang];
  $("splash-title").textContent = dict.splashTitle;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (dict[k]) el.textContent = dict[k];
  });
  $("hud-room-title").textContent = lang === "zh" ? "BRAS CR4 大礼堂" : "BRAS CR4 Auditorium";
  renderDynamicHudChips();
  updateBenchText();
  updateStartButtonLabel();
}

function updateStartButtonLabel() {
  const btn = $("btn-start");
  const dict = I18N[state.lang];
  if (state.loadPhase === "ready") {
    btn.disabled = false;
    btn.classList.add("ready");
    $("btn-start-text").textContent = dict.btnStart;
    $("splash-status-line").textContent = dict.statusReady;
  } else if (state.loadPhase === "bench") {
    btn.disabled = true;
    btn.classList.remove("ready");
    $("btn-start-text").textContent = dict.btnLoading;
    $("splash-status-line").textContent = dict.statusBench;
  } else if (state.loadPhase === "error") {
    btn.disabled = true;
    btn.classList.remove("ready");
    $("btn-start-text").textContent = "ERROR";
    $("splash-status-line").textContent = state.errorText;
  } else {
    btn.disabled = true;
    btn.classList.remove("ready");
    $("btn-start-text").textContent = dict.btnLoading;
    $("splash-status-line").textContent = dict.statusLoading;
  }
}

function detectFirefox() {
  const ua = navigator.userAgent || "";
  return /firefox/i.test(ua) && !/seamonkey/i.test(ua);
}

// ─── Streaming Asset Fetch with Byte-Accurate Progress ──────────────────────
async function fetchWithProgress(url, onBytes) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  const total = Number(resp.headers.get("content-length") || 0);
  if (!resp.body || !resp.body.getReader) {
    const buf = new Uint8Array(await resp.arrayBuffer());
    onBytes(buf.byteLength, total || buf.byteLength);
    return buf;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onBytes(received, Math.max(total, received));
  }
  const out = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function setStageStatus(stageKey, cssClass, statText) {
  const li = document.querySelector(`#asset-list li[data-stage="${stageKey}"]`);
  if (!li) return;
  li.classList.remove("loading", "done", "error");
  if (cssClass) li.classList.add(cssClass);
  li.querySelector(".st-stat").textContent = statText;
}

function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

function loadTextureFromBytes(bytes, mime, isSrgb, repeat) {
  return new Promise((resolve, reject) => {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const tex = new THREE.Texture(img);
      tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      resolve(tex);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

async function runPreloadAndBenchmark() {
  if (detectFirefox()) {
    $("firefox-warning").classList.remove("hidden");
  }

  // Approximate total download budget (~29 MB) for smooth global progress before all headers arrive
  const fileProgress = new Map();
  const updateGlobalBar = () => {
    let rec = 0;
    let tot = 0;
    for (const v of fileProgress.values()) {
      rec += v.rec;
      tot += v.tot;
    }
    const denom = Math.max(tot, 28_500_000);
    const pct = Math.min(100, Math.round((rec / denom) * 100));
    $("overall-bar").style.width = `${pct}%`;
    $("overall-pct").textContent = `${pct}%`;
    $("overall-bytes").textContent = `${fmtBytes(rec)} / ${fmtBytes(denom)}`;
  };

  const trackFetch = async (key, url, estBytes) => {
    fileProgress.set(key, { rec: 0, tot: estBytes });
    updateGlobalBar();
    const bytes = await fetchWithProgress(url, (rec, tot) => {
      fileProgress.set(key, { rec, tot: Math.max(tot, rec) });
      updateGlobalBar();
    });
    fileProgress.set(key, { rec: bytes.byteLength, tot: bytes.byteLength });
    updateGlobalBar();
    return bytes;
  };

  const decUtf8 = new TextDecoder();

  // Stage 1: WASM Release DSP Core
  setStageStatus("wasm", "loading", "Downloading...");
  const wasmBytes = await trackFetch("wasm", "wasm/rart_showcase_dsp.wasm", 585_000);
  setStageStatus("wasm", "done", fmtBytes(wasmBytes.byteLength));

  // Stage 2: CR4 Acoustic Bundle
  setStageStatus("bundle", "loading", "Downloading...");
  const [manifest, patches, materials, poles, topology] = await Promise.all([
    trackFetch("b_man", "assets/cr4_v2.sabundle/manifest.json", 1_000),
    trackFetch("b_pat", "assets/cr4_v2.sabundle/patches.bin", 196_000),
    trackFetch("b_mat", "assets/cr4_v2.sabundle/materials.json", 3_000),
    trackFetch("b_pol", "assets/cr4_v2.sabundle/poles.json", 71_000),
    trackFetch("b_top", "assets/cr4_v2.sabundle/topology.json", 500),
  ]);
  const bundleFiles = { manifest, patches, materials, poles, topology };
  const bundleSz = manifest.byteLength + patches.byteLength + materials.byteLength + poles.byteLength + topology.byteLength;
  setStageStatus("bundle", "done", fmtBytes(bundleSz));

  // Stage 3: SADIE II HRTF
  setStageStatus("hrtf", "loading", "Downloading...");
  const hrtfBytes = await trackFetch("hrtf", "assets/sadie2_d1_az30_el15.sahrf", 172_000);
  setStageStatus("hrtf", "done", fmtBytes(hrtfBytes.byteLength));

  // Stage 4: Measured JBL Loudspeaker Directivity
  setStageStatus("speakers", "loading", "Downloading...");
  const [vtxMain, vtxStd, vtxCard, j4367H, j4367V, l100H, l100V] = await Promise.all([
    trackFetch("s_vtx_m", "assets/speakers/jbl_vtx_a8_b18_array/directivity.json", 66_000),
    trackFetch("s_vtx_s", "assets/speakers/jbl_vtx_a8_b18_array/sub_standard.json", 31_000),
    trackFetch("s_vtx_c", "assets/speakers/jbl_vtx_a8_b18_array/sub_cardioid.json", 31_000),
    trackFetch("s_4367_h", "assets/speakers/jbl_4367/SPL%20Horizontal.txt", 114_000),
    trackFetch("s_4367_v", "assets/speakers/jbl_4367/SPL%20Vertical.txt", 114_000),
    trackFetch("s_l100_h", "assets/speakers/jbl_l100_classic_mkii/SPL%20Horizontal.txt", 117_000),
    trackFetch("s_l100_v", "assets/speakers/jbl_l100_classic_mkii/SPL%20Vertical.txt", 117_000),
  ]);
  const speakerPayloads = [
    {
      kind: "line_array",
      id: "jbl_vtx_a8_b18_array",
      mainJson: decUtf8.decode(vtxMain),
      subStdJson: decUtf8.decode(vtxStd),
      subCardJson: decUtf8.decode(vtxCard),
      preampDb: 0.0,
    },
    {
      kind: "klippel",
      id: "jbl_4367",
      hText: decUtf8.decode(j4367H),
      vText: decUtf8.decode(j4367V),
      preampDb: -7.5,
      acousticHeightM: 0.74,
    },
    {
      kind: "klippel",
      id: "jbl_l100_classic_mkii",
      hText: decUtf8.decode(l100H),
      vText: decUtf8.decode(l100V),
      preampDb: -13.5,
      acousticHeightM: 0.76,
    },
  ];
  const spkSz = vtxMain.byteLength + vtxStd.byteLength + vtxCard.byteLength + j4367H.byteLength + j4367V.byteLength + l100H.byteLength + l100V.byteLength;
  setStageStatus("speakers", "done", fmtBytes(spkSz));

  // Stage 5: CC0 Architectural PBR Textures & Left/Right Wall Murals
  setStageStatus("textures", "loading", "Downloading...");
  const pbrSlots = ["parquet", "wood_slats", "brick", "concrete", "velvet_seating", "acoustic_panels"];
  const loadedTextures = { pbr: {}, wallLeft: null, wallRight: null, wallStageCenter: null };
  let texBytes = 0;
  await Promise.all([
    ...pbrSlots.map(async (slot) => {
      const [albB, nrmB, armB] = await Promise.all([
        trackFetch(`t_${slot}_a`, `assets/textures/pbr/${slot}/albedo.jpg`, 700_000),
        trackFetch(`t_${slot}_n`, `assets/textures/pbr/${slot}/normal.jpg`, 700_000),
        trackFetch(`t_${slot}_m`, `assets/textures/pbr/${slot}/arm.jpg`, 650_000),
      ]);
      texBytes += albB.byteLength + nrmB.byteLength + armB.byteLength;
      const [albedo, normal, arm] = await Promise.all([
        loadTextureFromBytes(albB, "image/jpeg", true, true),
        loadTextureFromBytes(nrmB, "image/jpeg", false, true),
        loadTextureFromBytes(armB, "image/jpeg", false, true),
      ]);
      loadedTextures.pbr[slot] = { albedo, normal, arm };
    }),
    (async () => {
      const [wlB, wrB, wsB] = await Promise.all([
        trackFetch("t_wl", "assets/textures/wall_left_signage.png", 2_260_000),
        trackFetch("t_wr", "assets/textures/wall_right_signage.png", 2_250_000),
        trackFetch("t_ws", "assets/textures/wall_stage_center_wasm.png", 1_900_000),
      ]);
      texBytes += wlB.byteLength + wrB.byteLength + wsB.byteLength;
      loadedTextures.wallLeft = await loadTextureFromBytes(wlB, "image/png", true, false);
      loadedTextures.wallRight = await loadTextureFromBytes(wrB, "image/png", true, false);
      loadedTextures.wallStageCenter = await loadTextureFromBytes(wsB, "image/png", true, false);
    })(),
  ]);
  setStageStatus("textures", "done", fmtBytes(texBytes));

  // Stage 6: Lossless FLAC Tracks (raw compressed bytes; decoded on START AudioContext)
  setStageStatus("audio", "loading", "Downloading...");
  const [sqFlac, prFlac] = await Promise.all([
    trackFetch("a_sq", TRACKS[0].url, 6_050_000),
    trackFetch("a_pr", TRACKS[1].url, 5_000_000),
  ]);
  setStageStatus("audio", "done", fmtBytes(sqFlac.byteLength + prFlac.byteLength));
  $("overall-bar").style.width = "100%";
  $("overall-pct").textContent = "100%";

  // ── Instantiate Main-Thread WASM Host -> Build 3D Room + Run Single-Core Benchmark ──
  state.loadPhase = "bench";
  updateStartButtonLabel();
  $("bench-badge").textContent = I18N[state.lang].benchRunning;

  // Yield 1 paint frame so 100% progress bar paints before synchronous WASM benchmark
  await new Promise((r) => setTimeout(r, 40));

  const host = await RartWasmHost.instantiate(wasmBytes.slice().buffer);
  host.create(bundleFiles, hrtfBytes, 48000);
  for (const spk of speakerPayloads) {
    if (spk.kind === "line_array") {
      host.registerLineArraySpeaker(spk.id, spk.mainJson, spk.subStdJson, spk.subCardJson, spk.preampDb);
    } else {
      host.registerKlippelSpeaker(spk.id, spk.hText, spk.vText, spk.preampDb, spk.acousticHeightM);
    }
  }
  const initialStageReply = host.configureStage(currentStagePayload());
  const roomExport = host.exportRoomMesh();
  const bench = host.runBenchmark(80);

  state.wasmHost = host;
  state.wasmBytes = wasmBytes;
  state.assets = { bundleFiles, hrtfBytes, speakerPayloads, flacBytes: [sqFlac, prFlac] };
  state.benchResult = bench;
  state.lastStageReply = initialStageReply;
  state.placements = initialStageReply.placements;

  // Prepare hidden 3D scene behind splash gate (canvas stays opacity: 0 until START)
  const scene3d = new Cr4Scene3D($("scene-canvas"));
  scene3d.buildRoom(roomExport, loadedTextures, SEATS);
  scene3d.rebuildSpeakers(state.placements, SPEAKERS[state.speakerIdx].id, state.grilleStyle, state.subCardioid, state.eyeRart);
  scene3d.setCameraFromRart(state.eyeRart, state.yawRad, state.pitchRad);
  scene3d.render();
  state.scene3d = scene3d;

  $("hud-room-meta").textContent = `Volume: ${Math.round(roomExport.volume_m3)} m³ | Mesh: ${roomExport.n_triangles} tris`;
  $("hud-t60").textContent = `T60 (125–4k): ${roomExport.t60.map((v) => v.toFixed(2)).join(" / ")} s`;

  updateBenchText();

  // Enable prominent bottom-right START button
  state.loadPhase = "ready";
  updateStartButtonLabel();
}

function updateBenchText() {
  const b = state.benchResult;
  if (!b) return;
  const zh = state.lang === "zh";
  $("bench-us").textContent = `${b.avgUs.toFixed(0)} µs`;
  $("bench-cpu").textContent = `${b.cpuPct.toFixed(1)}%`;
  $("bench-headroom").textContent = `${b.headroomPct.toFixed(1)}%`;
  const fill = $("bench-bar-fill");
  fill.style.width = `${Math.min(100, b.cpuPct).toFixed(1)}%`;

  const badge = $("bench-badge");
  badge.classList.remove("pending", "good", "warn", "tight");
  if (b.cpuPct < 55) {
    badge.classList.add("good");
    fill.style.background = "var(--green)";
    badge.textContent = zh ? "性能充裕 ✓" : "Excellent Headroom ✓";
    $("bench-verdict").textContent = zh
      ? `单核实测 ${b.avgUs.toFixed(0)} µs / 块（预算 2,667 µs），实时性能余量高达 ${b.headroomPct.toFixed(1)}%，可丝滑运行 4 声源线阵 + 连续漫游。`
      : `Measured ${b.avgUs.toFixed(0)} µs/block (2,667 µs budget) with ${b.headroomPct.toFixed(1)}% real-time headroom. Plenty of single-core margin for the 4-source VTX Line Array.`;
  } else if (b.cpuPct < 85) {
    badge.classList.add("warn");
    fill.style.background = "var(--amber)";
    badge.textContent = zh ? "可用 · 余量中等" : "Playable · Moderate";
    $("bench-verdict").textContent = zh
      ? `单核实测 ${b.avgUs.toFixed(0)} µs / 块，余量 ${b.headroomPct.toFixed(1)}%。基本流畅，若切箱或后台繁忙偶发爆音，可切换为双声道 JBL 4367 / L100。`
      : `Measured ${b.avgUs.toFixed(0)} µs/block (${b.headroomPct.toFixed(1)}% headroom). Playable; switch to 2-source JBL 4367 or L100 if background load causes crackles.`;
  } else {
    badge.classList.add("tight");
    fill.style.background = "var(--red)";
    badge.textContent = zh ? "单核偏紧 ⚠" : "Tight Single-Core ⚠";
    $("bench-verdict").textContent = zh
      ? `单核实测 ${b.avgUs.toFixed(0)} µs / 块（负载 ${b.cpuPct.toFixed(1)}%），4 声源线阵可能出现 AudioWorklet 欠载，建议进房后切到双箱 JBL 4367 / L100 试听。`
      : `Measured ${b.avgUs.toFixed(0)} µs/block (${b.cpuPct.toFixed(1)}% load). Single-core budget is tight for the 4-source rig; try switching to stereo JBL 4367 / L100 inside.`;
  }
}

function currentStagePayload() {
  return {
    speakerIdx: state.speakerIdx,
    layoutMode: state.layoutMode,
    spacingM: state.spacingM,
    toeInDeg: state.toeInDeg,
    subCardioid: state.subCardioid,
    crossoverHz: state.crossoverHz,
    subTrimDb: state.subTrimDb,
    hfAirDb: state.hfAirDb,
    trimHeightM: state.trimHeightM,
    listener: state.eyeRart,
    yawDeg: (state.yawRad * 180) / Math.PI,
  };
}

// ─── START Experience: Unlock AudioContext + Boot WASM AudioWorklet ─────────
async function startExperience() {
  if (state.started) return;
  const btn = $("btn-start");
  btn.disabled = true;
  $("btn-start-text").textContent = state.lang === "zh" ? "正在启动音频引擎..." : "STARTING AUDIO...";

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx({ sampleRate: 48000, latencyHint: "interactive" });
    if (ctx.state === "suspended") await ctx.resume();
    state.audioCtx = ctx;

    // Decode first lossless FLAC track immediately via native WebAudio decoder
    const decodeFlac = async (u8) => {
      const buf = await ctx.decodeAudioData(u8.slice().buffer);
      const l = buf.getChannelData(0).slice();
      const r = buf.numberOfChannels >= 2 ? buf.getChannelData(1).slice() : l.slice();
      return { left: l, right: r, sampleRate: buf.sampleRate };
    };
    state.decodedTracks[0] = await decodeFlac(state.assets.flacBytes[0]);
    // Decode second FLAC track asynchronously in background
    decodeFlac(state.assets.flacBytes[1]).then((t) => { state.decodedTracks[1] = t; });

    await ctx.audioWorklet.addModule("audio-worklet.js");
    const node = new AudioWorkletNode(ctx, "rart-spatial-processor", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.connect(ctx.destination);
    state.workletNode = node;

    await new Promise((resolve, reject) => {
      node.port.onmessage = (ev) => {
        const msg = ev.data;
        if (msg.type === "ready") {
          state.lastStageReply = msg.stageReply;
          $("hud-audio-dev").textContent = `WebAudio AudioWorklet · ${msg.sampleRate} Hz · 128 smp`;
          resolve();
        } else if (msg.type === "stage_updated") {
          state.lastStageReply = msg.stageReply;
          state.placements = msg.stageReply.placements;
          state.scene3d.rebuildSpeakers(
            state.placements, SPEAKERS[state.speakerIdx].id, state.grilleStyle, state.subCardioid, state.eyeRart
          );
          updateSpeakerReadouts();
        } else if (msg.type === "stats") {
          state.liveStats = msg.stats;
        } else if (msg.type === "error") {
          console.error("[RART AudioWorklet]", msg.message);
          reject(new Error(msg.message));
        }
      };

      node.port.postMessage({
        type: "init",
        wasmBytes: state.wasmBytes,
        bundle: state.assets.bundleFiles,
        hrtfBytes: state.assets.hrtfBytes,
        speakers: state.assets.speakerPayloads,
        initialTrack: state.decodedTracks[0],
        stage: currentStagePayload(),
        gainDb: state.gainDb,
        playing: state.playing,
      });
    });

    state.started = true;
    startEarlyWorker();
    renderDynamicHudChips();
    updateSpeakerReadouts();

    // Reveal 3D scene and dismiss splash gate
    $("viewport-wrap").classList.remove("viewport-hidden");
    $("splash-gate").classList.add("fade-out");
    setTimeout(() => $("splash-gate").classList.add("hidden"), 450);

    requestAnimationFrame(mainLoop);
  } catch (err) {
    console.error(err);
    btn.disabled = false;
    btn.classList.add("ready");
    $("btn-start-text").textContent = I18N[state.lang].btnStart;
    $("splash-status-line").textContent = `AudioWorklet Error: ${err && err.message ? err.message : err}`;
  }
}

// ─── HUD Controls Wiring ────────────────────────────────────────────────────
function renderDynamicHudChips() {
  const zh = state.lang === "zh";

  // Seats
  const seatBox = $("hud-seats");
  seatBox.innerHTML = "";
  SEATS.forEach((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (state.seatedIdx === i ? " active" : "");
    b.textContent = zh ? s.zh : s.en;
    b.onclick = () => sitAtSeat(i);
    seatBox.appendChild(b);
  });
  if (state.seatedIdx !== null) {
    const stand = document.createElement("button");
    stand.type = "button";
    stand.className = "chip";
    stand.textContent = zh ? "起身" : "Stand up";
    stand.onclick = () => standUp();
    seatBox.appendChild(stand);
  }

  // Tracks
  const trkBox = $("hud-tracks");
  trkBox.innerHTML = "";
  TRACKS.forEach((t, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (state.activeTrackIdx === i ? " active" : "");
    b.textContent = zh ? t.zh : t.en;
    b.onclick = () => selectTrack(i);
    trkBox.appendChild(b);
  });

  // Speakers
  const spkBox = $("hud-speakers");
  spkBox.innerHTML = "";
  SPEAKERS.forEach((s) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (state.speakerIdx === s.idx ? " active" : "");
    b.textContent = zh ? s.zh : s.en;
    b.onclick = () => selectSpeaker(s.idx);
    spkBox.appendChild(b);
  });

  // L100 Grilles
  const grilleBox = $("hud-grilles");
  grilleBox.innerHTML = "";
  const grilles = [
    { id: "exposed", en: "Exposed Drivers", zh: "露单元 (裸箱)" },
    { id: "orange", en: "Orange Quadrex Grille", zh: "橘色 Quadrex 网罩" },
    { id: "black", en: "Black Quadrex Grille", zh: "黑色 Quadrex 网罩" },
  ];
  grilles.forEach((g) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (state.grilleStyle === g.id ? " active" : "");
    b.textContent = zh ? g.zh : g.en;
    b.onclick = () => {
      state.grilleStyle = g.id;
      renderDynamicHudChips();
      state.scene3d?.rebuildSpeakers(state.placements, SPEAKERS[state.speakerIdx].id, state.grilleStyle, state.subCardioid, state.eyeRart);
    };
    grilleBox.appendChild(b);
  });

  // Sub Cardioid modes
  const subBox = $("hud-sub-modes");
  subBox.innerHTML = "";
  [
    { card: true, en: "Cardioid B18 Sub", zh: "心形超低 (B18 Cardioid)" },
    { card: false, en: "Standard Dual B18", zh: "标准双 B18 (Forward)" },
  ].forEach((m) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (state.subCardioid === m.card ? " active" : "");
    b.textContent = zh ? m.zh : m.en;
    b.onclick = () => {
      state.subCardioid = m.card;
      renderDynamicHudChips();
      pushStageUpdate();
    };
    subBox.appendChild(b);
  });

  // Stereo / Mono layouts
  const layBox = $("hud-layouts");
  layBox.innerHTML = "";
  [
    { mode: 0, en: "Stereo Pair (L/R + Toe-in)", zh: "立体声双箱 (L/R + Toe-in)" },
    { mode: 1, en: "Mono Center", zh: "单声道中置 (Center)" },
  ].forEach((m) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (state.layoutMode === m.mode ? " active" : "");
    b.textContent = zh ? m.zh : m.en;
    b.onclick = () => {
      state.layoutMode = m.mode;
      $("stereo-geom-box").classList.toggle("hidden", state.layoutMode !== 0);
      renderDynamicHudChips();
      pushStageUpdate();
    };
    layBox.appendChild(b);
  });

  // Play / Recenter button labels
  $("btn-play").textContent = state.playing
    ? (zh ? "暂停 (Space)" : "Pause (Space)")
    : (zh ? "播放 (Space)" : "Play (Space)");
  $("btn-recenter").textContent = zh ? "朝向舞台 (R)" : "Recenter (R)";
  updateSpeakerReadouts();
}

function updateSpeakerReadouts() {
  const zh = state.lang === "zh";
  const spk = SPEAKERS[state.speakerIdx];
  $("l100-grille-box").classList.toggle("hidden", spk.id !== "jbl_l100_classic_mkii");
  $("array-dsp-box").classList.toggle("hidden", !spk.isLineArray);

  if (state.lastStageReply) {
    const di = state.lastStageReply.di_db;
    $("hud-di").textContent = `DI (125–4k): ${di.map((v) => v.toFixed(1)).join(" / ")} dB`;
    const subMs = state.lastStageReply.sub_delay_ms;
    $("hud-dsp-title").textContent = zh
      ? `线阵分频与 PEQ DSP（超低声程对齐延迟 ${subMs.toFixed(2)} ms）:`
      : `Line Array Crossover & PEQ (Sub Align Delay ${subMs.toFixed(2)} ms):`;
  }
  const sign = spk.preampDb >= 0 ? "+" : "";
  $("hud-preamp").textContent = `${zh ? "功率前级" : "Power Preamp"}: ${sign}${spk.preampDb.toFixed(1)} dB (${zh ? spk.specZh : spk.specEn})`;
}

function selectSpeaker(idx) {
  if (idx === state.speakerIdx) return;
  const wasArr = SPEAKERS[state.speakerIdx].isLineArray;
  const willArr = SPEAKERS[idx].isLineArray;
  if (wasArr) state.arrayGeom = { spacing: state.spacingM, toeIn: state.toeInDeg };
  else state.smallGeom = { spacing: state.spacingM, toeIn: state.toeInDeg };

  state.speakerIdx = idx;
  if (wasArr !== willArr) {
    const g = willArr ? state.arrayGeom : state.smallGeom;
    state.spacingM = g.spacing;
    state.toeInDeg = g.toeIn;
    $("sl-spacing").value = g.spacing;
    $("val-spacing").textContent = g.spacing.toFixed(1);
    $("sl-toein").value = g.toeIn;
    $("val-toein").textContent = g.toeIn.toFixed(1);
  }
  renderDynamicHudChips();
  pushStageUpdate();
}

async function selectTrack(idx) {
  if (idx === state.activeTrackIdx) return;
  state.activeTrackIdx = idx;
  renderDynamicHudChips();
  if (!state.decodedTracks[idx] && state.audioCtx) {
    const buf = await state.audioCtx.decodeAudioData(state.assets.flacBytes[idx].slice().buffer);
    const l = buf.getChannelData(0).slice();
    const r = buf.numberOfChannels >= 2 ? buf.getChannelData(1).slice() : l.slice();
    state.decodedTracks[idx] = { left: l, right: r, sampleRate: buf.sampleRate };
  }
  const tr = state.decodedTracks[idx];
  if (tr && state.workletNode) {
    state.workletNode.port.postMessage({ type: "track", left: tr.left, right: tr.right, sampleRate: tr.sampleRate });
  }
}

function startEarlyWorker() {
  if (state.earlyWorker || typeof Worker === "undefined") return;
  try {
    const worker = new Worker("early-worker.js");
    state.earlyWorker = worker;
    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.type === "ready") {
        state.earlyWorkerReady = true;
        if (state.queuedEarlyPos) {
          const pos = state.queuedEarlyPos;
          state.queuedEarlyPos = null;
          dispatchEarlyCompute(pos);
        }
      } else if (msg.type === "early_snapshot") {
        state.earlyWorkerBusy = false;
        if (msg.gen === state.stageGen && state.workletNode) {
          state.workletNode.port.postMessage(
            { type: "early_snapshot", bytes: msg.bytes },
            [msg.bytes.buffer]
          );
        }
        if (state.queuedEarlyPos) {
          const pos = state.queuedEarlyPos;
          state.queuedEarlyPos = null;
          dispatchEarlyCompute(pos);
        }
      } else if (msg.type === "early_error") {
        state.earlyWorkerBusy = false;
      } else if (msg.type === "error") {
        console.warn("[RART EarlyWorker]", msg.message);
        state.earlyWorkerBusy = false;
      }
    };
    worker.postMessage({
      type: "init",
      wasmBytes: state.wasmBytes,
      bundle: state.assets.bundleFiles,
      hrtfBytes: state.assets.hrtfBytes,
      speakers: state.assets.speakerPayloads,
      stage: currentStagePayload(),
      sampleRate: state.audioCtx ? state.audioCtx.sampleRate : 48000,
    });
  } catch (err) {
    console.warn("[RART EarlyWorker unavailable, using fallback]", err);
    state.earlyWorker = null;
  }
}

function dispatchEarlyCompute(pos) {
  const [x, y, z] = pos;
  if (state.earlyWorker && state.earlyWorkerReady) {
    if (state.earlyWorkerBusy) {
      state.queuedEarlyPos = [x, y, z];
      return;
    }
    state.earlyWorkerBusy = true;
    state.earlyWorker.postMessage({
      type: "compute_early",
      x, y, z,
      gen: state.stageGen,
    });
  } else if (state.earlyWorker) {
    state.queuedEarlyPos = [x, y, z];
  } else if (state.wasmHost && state.workletNode) {
    // Fallback if Worker is blocked: compute off AudioWorklet on main thread (< 4 ms) and push compact snapshot
    const bytes = state.wasmHost.computeEarlySnapshotBytes(x, y, z);
    if (bytes) {
      state.workletNode.port.postMessage(
        { type: "early_snapshot", bytes },
        [bytes.buffer]
      );
    }
  }
}

function pushStageUpdate() {
  const stage = currentStagePayload();
  state.stageGen += 1;
  state.queuedEarlyPos = null;
  if (state.earlyWorker) {
    state.earlyWorker.postMessage({ type: "stage", stage });
  }
  if (state.wasmHost) {
    state.lastStageReply = state.wasmHost.configureStage(stage);
  }
  if (state.workletNode) {
    state.workletNode.port.postMessage({ type: "stage", stage });
  } else if (state.lastStageReply) {
    state.placements = state.lastStageReply.placements;
    state.scene3d?.rebuildSpeakers(state.placements, SPEAKERS[state.speakerIdx].id, state.grilleStyle, state.subCardioid, state.eyeRart);
    updateSpeakerReadouts();
  }
}

function sitAtSeat(idx) {
  const s = SEATS[idx];
  if (!s) return;
  state.seatedIdx = idx;
  state.footZ = s.pos[2];
  state.eyeRart = [s.pos[0], s.pos[1], s.pos[2] + 1.15];
  state.yawRad = (s.yawDeg * Math.PI) / 180;
  state.pitchRad = 0;
  commitListenerMove(true);
  renderDynamicHudChips();
}

function standUp() {
  if (state.seatedIdx === null) return;
  state.seatedIdx = null;
  state.eyeRart[2] = state.footZ + 1.65;
  commitListenerMove(true);
  renderDynamicHudChips();
}

function commitListenerMove(forceRebuild) {
  const [x, y, z] = state.eyeRart;
  const now = performance.now();
  const dx = x - state.lastCommittedListener[0];
  const dy = y - state.lastCommittedListener[1];
  const dz = z - state.lastCommittedListener[2];
  const d = Math.hypot(dx, dy, dz);
  const needEarly = forceRebuild || (d > 0.25 && now - state.lastRebuildTime > 150);

  // AudioWorklet 永远只做 < 1 us 的零分配直达声平滑追踪，彻底杜绝移动噗噗声
  state.workletNode?.port.postMessage({
    type: "listener",
    x, y, z,
    yawDeg: (state.yawRad * 180) / Math.PI,
  });

  if (needEarly) {
    state.lastCommittedListener = [x, y, z];
    state.lastRebuildTime = now;
    dispatchEarlyCompute([x, y, z]);
  }
}

// ─── Main Animation & Controls Loop ─────────────────────────────────────────
let lastFrameMs = performance.now();

function mainLoop(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  // Arrow keys look around (matching rart-ar)
  const turnSpeed = 1.65; // rad/s
  if (keysDown.has("ArrowLeft")) state.yawRad += turnSpeed * dt;
  if (keysDown.has("ArrowRight")) state.yawRad -= turnSpeed * dt;
  if (keysDown.has("ArrowUp")) state.pitchRad -= turnSpeed * 0.85 * dt;
  if (keysDown.has("ArrowDown")) state.pitchRad += turnSpeed * 0.85 * dt;
  state.pitchRad = Math.max(-1.25, Math.min(1.25, state.pitchRad));

  // WASD movement in RART Z-up (+X front when yaw=0, +Y left)
  let fwd = 0, strafe = 0;
  if (keysDown.has("KeyW")) fwd += 1;
  if (keysDown.has("KeyS")) fwd -= 1;
  if (keysDown.has("KeyA")) strafe += 1;
  if (keysDown.has("KeyD")) strafe -= 1;

  if (fwd !== 0 || strafe !== 0) {
    if (state.seatedIdx !== null) standUp();
    const speed = keysDown.has("ShiftLeft") || keysDown.has("ShiftRight") ? 1.15 : 3.4;
    const len = Math.hypot(fwd, strafe);
    fwd /= len; strafe /= len;
    const cy = Math.cos(state.yawRad);
    const sy = Math.sin(state.yawRad);
    // Forward unit vector in RART XY: (cos yaw, sin yaw); Left unit vector: (-sin yaw, cos yaw)
    const vx = (fwd * cy - strafe * sy) * speed * dt;
    const vy = (fwd * sy + strafe * cy) * speed * dt;

    // Keep safely inside CR4 splayed interior wall bounds
    const nx = Math.max(-5.8, Math.min(20.5, state.eyeRart[0] + vx));
    const maxY = 10.2 + Math.max(0, nx) * 0.14;
    const ny = Math.max(-maxY, Math.min(maxY, state.eyeRart[1] + vy));
    const fz = state.wasmHost.floorZAt(nx, ny, state.footZ + 1.2);
    if (fz !== null) state.footZ = state.footZ + (fz - state.footZ) * Math.min(1, dt * 14);
    state.eyeRart = [nx, ny, state.footZ + 1.65];
    commitListenerMove(false);
  }

  // Push pose every frame to AudioWorklet
  const yawDeg = (state.yawRad * 180) / Math.PI;
  const pitchDeg = (state.pitchRad * 180) / Math.PI;
  state.workletNode?.port.postMessage({ type: "pose", yawDeg, pitchDeg, rollDeg: 0 });

  // Update nearest seat pill
  let near = null;
  for (let i = 0; i < SEATS.length; i++) {
    const s = SEATS[i];
    const d = Math.hypot(state.eyeRart[0] - s.pos[0], state.eyeRart[1] - s.pos[1]);
    if (d < 2.2 && (!near || d < near.dist)) near = { idx: i, dist: d };
  }
  state.nearestSeat = near;
  state.scene3d.updateSeatHighlights(state.seatedIdx, near ? near.idx : -1);

  const pill = $("seat-pill");
  const zh = state.lang === "zh";
  if (state.seatedIdx !== null) {
    const lbl = zh ? SEATS[state.seatedIdx].zh : SEATS[state.seatedIdx].en;
    pill.textContent = zh ? `已落座: ${lbl}   |   [F] / [WASD] 起身` : `Seated: ${lbl}   |   [F] / [WASD] Stand up`;
    pill.classList.remove("hidden");
  } else if (near) {
    const lbl = zh ? SEATS[near.idx].zh : SEATS[near.idx].en;
    pill.textContent = zh ? `[F] 落座 · ${lbl} (${near.dist.toFixed(1)} m)` : `[F] Sit down · ${lbl} (${near.dist.toFixed(1)} m)`;
    pill.classList.remove("hidden");
  } else {
    pill.classList.add("hidden");
  }

  // Update HUD text readouts
  const [ex, ey, ez] = state.eyeRart;
  const normYaw = ((((yawDeg + 180) % 360) + 360) % 360) - 180;
  $("hud-listener").textContent = `${zh ? "听者位置" : "Listener"} (RART m): [${ex.toFixed(2)}, ${ey.toFixed(2)}, ${ez.toFixed(2)}]`;
  $("hud-ypr").textContent = `${zh ? "头部姿态" : "Head YPR"}: yaw ${normYaw >= 0 ? "+" : ""}${normYaw.toFixed(1)}°  pitch ${pitchDeg >= 0 ? "+" : ""}${pitchDeg.toFixed(1)}°`;

  // Stage relative azimuth/elevation in head frame
  const dx = 0.0 - ex, dy = 0.0 - ey, dz = 0.76 - ez;
  const dist = Math.hypot(dx, dy, dz);
  const wYaw = Math.atan2(dy, dx);
  let relAz = ((wYaw - state.yawRad) * 180) / Math.PI;
  relAz = ((((relAz + 180) % 360) + 360) % 360) - 180;
  const relEl = (Math.asin(Math.max(-1, Math.min(1, dz / Math.max(1e-4, dist)))) * 180) / Math.PI;
  $("hud-stage-dir").textContent = `${zh ? "舞台方位" : "Stage (Head)"}: az ${relAz >= 0 ? "+" : ""}${relAz.toFixed(1)}° el ${relEl >= 0 ? "+" : ""}${relEl.toFixed(1)}° (${dist.toFixed(1)} m)`;

  if (state.liveStats && state.benchResult) {
    const s = state.liveStats;
    const side = s.ild_db > 0.8 ? "← L" : s.ild_db < -0.8 ? "→ R" : "· C";
    $("hud-perf").textContent = `Bench: ${state.benchResult.avgUs.toFixed(0)} µs | Out L/R: ${s.rms_l_dbfs.toFixed(1)}/${s.rms_r_dbfs.toFixed(1)} dBFS (ILD ${s.ild_db >= 0 ? "+" : ""}${s.ild_db.toFixed(1)} dB ${side}) | Peak: ${s.peak_dbfs.toFixed(1)} dBFS`;
  }

  state.scene3d.setCameraFromRart(state.eyeRart, state.yawRad, state.pitchRad);
  state.scene3d.render();
  requestAnimationFrame(mainLoop);
}

// ─── Event Listeners ────────────────────────────────────────────────────────
function bindEvents() {
  $("splash-lang-en").onclick = () => setLanguage("en");
  $("splash-lang-zh").onclick = () => setLanguage("zh");
  $("hud-lang-en").onclick = () => setLanguage("en");
  $("hud-lang-zh").onclick = () => setLanguage("zh");
  $("btn-start").onclick = () => startExperience();

  $("btn-play").onclick = () => {
    state.playing = !state.playing;
    state.workletNode?.port.postMessage({ type: "playing", playing: state.playing });
    renderDynamicHudChips();
  };
  $("btn-recenter").onclick = () => {
    const dx = 0.0 - state.eyeRart[0];
    const dy = 0.0 - state.eyeRart[1];
    state.yawRad = Math.atan2(dy, dx);
    state.pitchRad = 0;
  };
  $("btn-ping-l").onclick = () => state.workletNode?.port.postMessage({ type: "ping", channel: 0 });
  $("btn-ping-r").onclick = () => state.workletNode?.port.postMessage({ type: "ping", channel: 1 });

  $("sl-gain").oninput = (e) => {
    state.gainDb = parseFloat(e.target.value);
    $("val-gain").textContent = state.gainDb.toFixed(1);
    state.workletNode?.port.postMessage({ type: "gain", gainDb: state.gainDb });
  };

  let stageTimer = null;
  const scheduleStage = () => {
    if (stageTimer) clearTimeout(stageTimer);
    stageTimer = setTimeout(() => pushStageUpdate(), 35);
  };

  $("sl-trim-h").oninput = (e) => {
    state.trimHeightM = parseFloat(e.target.value);
    $("val-trim-h").textContent = state.trimHeightM.toFixed(2);
    scheduleStage();
  };
  $("sl-xover").oninput = (e) => {
    state.crossoverHz = parseFloat(e.target.value);
    $("val-xover").textContent = Math.round(state.crossoverHz).toString();
    scheduleStage();
  };
  $("sl-sub-trim").oninput = (e) => {
    state.subTrimDb = parseFloat(e.target.value);
    $("val-sub-trim").textContent = `${state.subTrimDb >= 0 ? "+" : ""}${state.subTrimDb.toFixed(1)}`;
    scheduleStage();
  };
  $("sl-hf-air").oninput = (e) => {
    state.hfAirDb = parseFloat(e.target.value);
    $("val-hf-air").textContent = `${state.hfAirDb >= 0 ? "+" : ""}${state.hfAirDb.toFixed(1)}`;
    scheduleStage();
  };
  $("sl-spacing").oninput = (e) => {
    state.spacingM = parseFloat(e.target.value);
    $("val-spacing").textContent = state.spacingM.toFixed(1);
    scheduleStage();
  };
  $("sl-toein").oninput = (e) => {
    state.toeInDeg = parseFloat(e.target.value);
    $("val-toein").textContent = state.toeInDeg.toFixed(1);
    scheduleStage();
  };
  $("btn-auto-toein").onclick = () => {
    const ideal = (Math.atan2(state.spacingM * 0.5, 8.5) * 180) / Math.PI;
    state.toeInDeg = Math.max(0, Math.min(45, ideal));
    $("sl-toein").value = state.toeInDeg.toFixed(1);
    $("val-toein").textContent = state.toeInDeg.toFixed(1);
    pushStageUpdate();
  };
  $("sl-fov").oninput = (e) => {
    const fov = parseFloat(e.target.value);
    $("val-fov").textContent = Math.round(fov).toString();
    state.scene3d?.setFov(fov);
  };
  $("chk-gizmos").onchange = (e) => state.scene3d?.setGizmosVisible(e.target.checked);

  // Keyboard controls
  window.addEventListener("keydown", (e) => {
    if (!state.started) return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON")) return;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
      e.preventDefault();
    }
    keysDown.add(e.code);
    if (e.code === "Space") {
      state.playing = !state.playing;
      state.workletNode?.port.postMessage({ type: "playing", playing: state.playing });
      renderDynamicHudChips();
    } else if (e.code === "KeyR") {
      $("btn-recenter").click();
    } else if (e.code === "KeyH") {
      state.hudVisible = !state.hudVisible;
      $("hud-panel").classList.toggle("hidden", !state.hudVisible);
    } else if (e.code === "KeyF") {
      if (state.seatedIdx !== null) standUp();
      else if (state.nearestSeat) sitAtSeat(state.nearestSeat.idx);
    }
  });
  window.addEventListener("keyup", (e) => keysDown.delete(e.code));

  // Mouse drag look-around on canvas
  const canvas = $("scene-canvas");
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("mousedown", (e) => {
    if (!state.started) return;
    isDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });
  window.addEventListener("mousemove", (e) => {
    if (!isDragging || !state.started) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    state.yawRad -= dx * 0.0042;
    state.pitchRad = Math.max(-1.25, Math.min(1.25, state.pitchRad + dy * 0.0038));
  });
  window.addEventListener("mouseup", () => { isDragging = false; });
}

bindEvents();
setLanguage("en");
runPreloadAndBenchmark().catch((err) => {
  console.error(err);
  state.loadPhase = "error";
  state.errorText = `Load error: ${err && err.message ? err.message : err}`;
  updateStartButtonLabel();
});
