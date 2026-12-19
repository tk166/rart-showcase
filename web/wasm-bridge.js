// Pure WASM linear-memory bridge for `rart_showcase_dsp.wasm` (zero wasm-bindgen).

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder();

export class RartWasmHost {
  constructor(instance) {
    this.instance = instance;
    this.exports = instance.exports;
    this.handle = 0;
  }

  static async instantiate(wasmBytes) {
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    return new RartWasmHost(instance);
  }

  _writeBytes(bytes) {
    const ptr = this.exports.rart_alloc(bytes.length);
    new Uint8Array(this.exports.memory.buffer, ptr, bytes.length).set(bytes);
    return { ptr, len: bytes.length };
  }

  _writeStr(str) {
    return this._writeBytes(utf8Enc.encode(str));
  }

  _free(buf) {
    if (buf && buf.ptr) {
      this.exports.rart_free(buf.ptr, buf.len);
    }
  }

  lastError() {
    const p = this.exports.rart_last_error_ptr();
    const n = this.exports.rart_last_error_len();
    if (!n) return "";
    return utf8Dec.decode(new Uint8Array(this.exports.memory.buffer, p, n));
  }

  readResultJson() {
    const p = this.exports.rart_result_ptr();
    const n = this.exports.rart_result_len();
    if (!n) return null;
    const txt = utf8Dec.decode(new Uint8Array(this.exports.memory.buffer, p, n));
    return JSON.parse(txt);
  }

  create(bundleFiles, hrtfBytes, fs = 48000) {
    const bManifest = this._writeBytes(bundleFiles.manifest);
    const bPatches = this._writeBytes(bundleFiles.patches);
    const bMats = this._writeBytes(bundleFiles.materials);
    const bPoles = this._writeBytes(bundleFiles.poles);
    const bTopo = this._writeBytes(bundleFiles.topology);
    const bHrtf = this._writeBytes(hrtfBytes);

    try {
      const h = this.exports.rart_create(
        bManifest.ptr, bManifest.len,
        bPatches.ptr, bPatches.len,
        bMats.ptr, bMats.len,
        bPoles.ptr, bPoles.len,
        bTopo.ptr, bTopo.len,
        bHrtf.ptr, bHrtf.len,
        fs
      );
      if (!h) {
        throw new Error(this.lastError() || "rart_create failed");
      }
      this.handle = h;
      return h;
    } finally {
      this._free(bManifest);
      this._free(bPatches);
      this._free(bMats);
      this._free(bPoles);
      this._free(bTopo);
      this._free(bHrtf);
    }
  }

  registerKlippelSpeaker(id, hText, vText, preampDb, acousticHeightM) {
    const bId = this._writeStr(id);
    const bH = this._writeStr(hText);
    const bV = this._writeStr(vText);
    try {
      const idx = this.exports.rart_register_speaker_klippel(
        this.handle,
        bId.ptr, bId.len,
        bH.ptr, bH.len,
        bV.ptr, bV.len,
        preampDb,
        acousticHeightM
      );
      if (idx < 0) throw new Error(this.lastError() || `registerKlippelSpeaker(${id}) failed`);
      return idx;
    } finally {
      this._free(bId);
      this._free(bH);
      this._free(bV);
    }
  }

  registerLineArraySpeaker(id, mainJson, subStdJson, subCardJson, preampDb) {
    const bId = this._writeStr(id);
    const bMain = this._writeStr(mainJson);
    const bStd = this._writeStr(subStdJson);
    const bCard = this._writeStr(subCardJson);
    try {
      const idx = this.exports.rart_register_speaker_line_array(
        this.handle,
        bId.ptr, bId.len,
        bMain.ptr, bMain.len,
        bStd.ptr, bStd.len,
        bCard.ptr, bCard.len,
        preampDb
      );
      if (idx < 0) throw new Error(this.lastError() || `registerLineArraySpeaker(${id}) failed`);
      return idx;
    } finally {
      this._free(bId);
      this._free(bMain);
      this._free(bStd);
      this._free(bCard);
    }
  }

  configureStage(cfg) {
    const rc = this.exports.rart_configure_stage(
      this.handle,
      cfg.speakerIdx,
      cfg.layoutMode,
      cfg.spacingM,
      cfg.toeInDeg,
      cfg.subCardioid ? 1 : 0,
      cfg.crossoverHz,
      cfg.subTrimDb,
      cfg.hfAirDb,
      cfg.trimHeightM,
      cfg.listener[0], cfg.listener[1], cfg.listener[2],
      cfg.yawDeg
    );
    if (rc !== 0) throw new Error(this.lastError() || "rart_configure_stage failed");
    return this.readResultJson();
  }

  exportRoomMesh() {
    const rc = this.exports.rart_export_room_mesh_json(this.handle);
    if (rc !== 0) throw new Error(this.lastError() || "rart_export_room_mesh_json failed");
    return this.readResultJson();
  }

  floorZAt(x, y, maxZ) {
    const z = this.exports.rart_floor_z_at(this.handle, x, y, maxZ);
    return Number.isFinite(z) ? z : null;
  }

  tryMoveListener(curX, curY, curFootZ, targetX, targetY) {
    const rc = this.exports.rart_try_move_listener(this.handle, curX, curY, curFootZ, targetX, targetY);
    if (rc !== 0) return [curX, curY, curFootZ];
    return this.readResultJson() || [curX, curY, curFootZ];
  }

  computeEarlySnapshotBytes(x, y, z) {
    const rc = this.exports.rart_compute_early_snapshot(this.handle, x, y, z);
    if (rc !== 0) return null;
    const p = this.exports.rart_result_ptr();
    const n = this.exports.rart_result_len();
    return new Uint8Array(this.exports.memory.buffer, p, n).slice();
  }

  runBenchmark(nBlocks = 80) {
    // Warm up JIT / WASM linear memory caches
    this.exports.rart_run_benchmark(this.handle, 12);
    const t0 = performance.now();
    const checksum = this.exports.rart_run_benchmark(this.handle, nBlocks);
    const elapsedMs = performance.now() - t0;
    const avgUs = (elapsedMs * 1000.0) / nBlocks;
    const budgetUs = (128 / 48000) * 1e6; // 2666.67 µs
    const cpuPct = (avgUs / budgetUs) * 100.0;
    const headroomPct = Math.max(0, 100.0 - cpuPct);
    return { nBlocks, elapsedMs, avgUs, budgetUs, cpuPct, headroomPct, checksum };
  }
}
