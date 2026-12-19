// WebAudio AudioWorkletProcessor running pure Rust `rart_showcase_dsp.wasm` off the main thread.
// Zero wasm-bindgen, zero SharedArrayBuffer, 100% static GitHub Pages compatible.

class RartSpatialWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.wasm = null;
    this.handle = 0;
    this.ready = false;

    this.yawDeg = 180.0;
    this.pitchDeg = 0.0;
    this.rollDeg = 0.0;
    this.gainDb = -1.0;
    this.playing = false;
    this.pendingPing = 0;
    this.blockCounter = 0;

    this.port.onmessage = (ev) => this._onMessage(ev.data);
  }

  _writeBytes(bytes) {
    const exp = this.wasm.exports;
    const ptr = exp.rart_alloc(bytes.length);
    new Uint8Array(exp.memory.buffer, ptr, bytes.length).set(bytes);
    return { ptr, len: bytes.length };
  }

  _writeStr(str) {
    // Minimal UTF-8 encoder (safe even in minimal AudioWorkletGlobalScope without TextEncoder)
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return this._writeBytes(new Uint8Array(out));
  }

  _readAscii(ptr, len) {
    const view = new Uint8Array(this.wasm.exports.memory.buffer, ptr, len);
    let s = "";
    for (let i = 0; i < view.length; i++) s += String.fromCharCode(view[i]);
    return s;
  }

  _free(b) {
    if (b && b.ptr) this.wasm.exports.rart_free(b.ptr, b.len);
  }

  _readResultJson() {
    const exp = this.wasm.exports;
    const p = exp.rart_result_ptr();
    const n = exp.rart_result_len();
    if (!n) return null;
    return JSON.parse(this._readAscii(p, n));
  }

  async _onMessage(msg) {
    try {
      if (msg.type === "init") {
        const { instance } = await WebAssembly.instantiate(msg.wasmBytes, {});
        this.wasm = instance;
        const exp = instance.exports;

        const bM = this._writeBytes(msg.bundle.manifest);
        const bP = this._writeBytes(msg.bundle.patches);
        const bMat = this._writeBytes(msg.bundle.materials);
        const bPol = this._writeBytes(msg.bundle.poles);
        const bTop = this._writeBytes(msg.bundle.topology);
        const bH = this._writeBytes(msg.hrtfBytes);

        const h = exp.rart_create(
          bM.ptr, bM.len,
          bP.ptr, bP.len,
          bMat.ptr, bMat.len,
          bPol.ptr, bPol.len,
          bTop.ptr, bTop.len,
          bH.ptr, bH.len,
          sampleRate
        );
        this._free(bM); this._free(bP); this._free(bMat);
        this._free(bPol); this._free(bTop); this._free(bH);
        if (!h) {
          throw new Error(this._readAscii(exp.rart_last_error_ptr(), exp.rart_last_error_len()));
        }
        this.handle = h;

        for (const spk of msg.speakers) {
          if (spk.kind === "line_array") {
            const bi = this._writeStr(spk.id);
            const bm = this._writeStr(spk.mainJson);
            const bs = this._writeStr(spk.subStdJson);
            const bc = this._writeStr(spk.subCardJson);
            exp.rart_register_speaker_line_array(
              h, bi.ptr, bi.len, bm.ptr, bm.len, bs.ptr, bs.len, bc.ptr, bc.len, spk.preampDb
            );
            this._free(bi); this._free(bm); this._free(bs); this._free(bc);
          } else if (spk.kind === "klippel") {
            const bi = this._writeStr(spk.id);
            const bh = this._writeStr(spk.hText);
            const bv = this._writeStr(spk.vText);
            exp.rart_register_speaker_klippel(
              h, bi.ptr, bi.len, bh.ptr, bh.len, bv.ptr, bv.len, spk.preampDb, spk.acousticHeightM
            );
            this._free(bi); this._free(bh); this._free(bv);
          }
        }

        if (msg.initialTrack) {
          this._loadTrack(msg.initialTrack.left, msg.initialTrack.right, msg.initialTrack.sampleRate);
        }

        const c = msg.stage;
        exp.rart_configure_stage(
          h, c.speakerIdx, c.layoutMode, c.spacingM, c.toeInDeg,
          c.subCardioid ? 1 : 0, c.crossoverHz, c.subTrimDb, c.hfAirDb, c.trimHeightM,
          c.listener[0], c.listener[1], c.listener[2], c.yawDeg
        );
        const stageReply = this._readResultJson();
        this.yawDeg = c.yawDeg;
        this.gainDb = msg.gainDb ?? -1.0;
        this.playing = Boolean(msg.playing);
        this.ready = true;
        this.port.postMessage({ type: "ready", sampleRate, stageReply });
      } else if (!this.ready) {
        return;
      } else if (msg.type === "pose") {
        this.yawDeg = msg.yawDeg;
        this.pitchDeg = msg.pitchDeg;
        this.rollDeg = msg.rollDeg || 0.0;
      } else if (msg.type === "listener") {
        // 严格只走 < 1 us 零分配直达声连续更新；重型射线追踪已完全剥离至后台 early-worker.js
        this.wasm.exports.rart_update_listener(
          this.handle, msg.x, msg.y, msg.z, msg.yawDeg, 0
        );
      } else if (msg.type === "early_snapshot") {
        // 后台 Worker 算好的 2-4 KB 早期反射快照 -> AudioWorklet 原位热替换（< 20 us，零欠载）
        const b = this._writeBytes(msg.bytes);
        this.wasm.exports.rart_apply_early_snapshot(this.handle, b.ptr, b.len);
        this._free(b);
      } else if (msg.type === "stage") {
        const c = msg.stage;
        const rc = this.wasm.exports.rart_configure_stage(
          this.handle, c.speakerIdx, c.layoutMode, c.spacingM, c.toeInDeg,
          c.subCardioid ? 1 : 0, c.crossoverHz, c.subTrimDb, c.hfAirDb, c.trimHeightM,
          c.listener[0], c.listener[1], c.listener[2], c.yawDeg
        );
        if (rc === 0) {
          this.port.postMessage({ type: "stage_updated", stageReply: this._readResultJson() });
        }
      } else if (msg.type === "track") {
        this._loadTrack(msg.left, msg.right, msg.sampleRate);
      } else if (msg.type === "gain") {
        this.gainDb = msg.gainDb;
      } else if (msg.type === "playing") {
        this.playing = Boolean(msg.playing);
      } else if (msg.type === "ping") {
        this.pendingPing = msg.channel === 1 ? 2 : 1;
      }
    } catch (err) {
      this.port.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
    }
  }

  _loadTrack(leftF32, rightF32, trackFs) {
    const exp = this.wasm.exports;
    const n = Math.min(leftF32.length, rightF32.length);
    const bytesLen = n * 4;
    const ptrL = exp.rart_alloc(bytesLen);
    const ptrR = exp.rart_alloc(bytesLen);
    new Float32Array(exp.memory.buffer, ptrL, n).set(leftF32.subarray(0, n));
    new Float32Array(exp.memory.buffer, ptrR, n).set(rightF32.subarray(0, n));
    exp.rart_set_track_stereo(this.handle, ptrL, ptrR, n, trackFs);
    exp.rart_free(ptrL, bytesLen);
    exp.rart_free(ptrR, bytesLen);
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    if (!this.ready || !this.wasm || !this.handle || outL.length !== 128) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    const exp = this.wasm.exports;
    const ping = this.pendingPing;
    this.pendingPing = 0;

    exp.rart_process_block(
      this.handle,
      this.yawDeg,
      this.pitchDeg,
      this.rollDeg,
      this.gainDb,
      this.playing ? 1 : 0,
      ping
    );

    const pL = exp.rart_out_l_ptr(this.handle);
    const pR = exp.rart_out_r_ptr(this.handle);
    const buf = exp.memory.buffer;
    outL.set(new Float32Array(buf, pL, 128));
    if (outR !== outL) {
      outR.set(new Float32Array(buf, pR, 128));
    }

    this.blockCounter++;
    if ((this.blockCounter & 31) === 0) {
      exp.rart_get_stats_json(this.handle);
      this.port.postMessage({ type: "stats", stats: this._readResultJson() });
    }
    return true;
  }
}

registerProcessor("rart-spatial-processor", RartSpatialWorkletProcessor);
