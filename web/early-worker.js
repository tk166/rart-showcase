// Dedicated off-thread Web Worker for 1st-order geometric ray tracing & early reflection snapshots.
// Keeps AudioWorklet strictly real-time (< 20 us per hot-swap) with zero SharedArrayBuffer requirement.

const enc = new TextEncoder();
const dec = new TextDecoder();

let wasm = null;
let handle = 0;

function writeBytes(bytes) {
  const exp = wasm.exports;
  const ptr = exp.rart_alloc(bytes.length);
  new Uint8Array(exp.memory.buffer, ptr, bytes.length).set(bytes);
  return { ptr, len: bytes.length };
}

function writeStr(str) {
  return writeBytes(enc.encode(str));
}

function freeBuf(b) {
  if (b && b.ptr) wasm.exports.rart_free(b.ptr, b.len);
}

function lastError() {
  const exp = wasm.exports;
  const p = exp.rart_last_error_ptr();
  const n = exp.rart_last_error_len();
  if (!n) return "";
  return dec.decode(new Uint8Array(exp.memory.buffer, p, n));
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === "init") {
      const { instance } = await WebAssembly.instantiate(msg.wasmBytes, {});
      wasm = instance;
      const exp = instance.exports;

      const bM = writeBytes(msg.bundle.manifest);
      const bP = writeBytes(msg.bundle.patches);
      const bMat = writeBytes(msg.bundle.materials);
      const bPol = writeBytes(msg.bundle.poles);
      const bTop = writeBytes(msg.bundle.topology);
      const bH = writeBytes(msg.hrtfBytes);

      const h = exp.rart_create(
        bM.ptr, bM.len,
        bP.ptr, bP.len,
        bMat.ptr, bMat.len,
        bPol.ptr, bPol.len,
        bTop.ptr, bTop.len,
        bH.ptr, bH.len,
        msg.sampleRate || 48000
      );
      freeBuf(bM); freeBuf(bP); freeBuf(bMat);
      freeBuf(bPol); freeBuf(bTop); freeBuf(bH);
      if (!h) throw new Error(lastError() || "worker rart_create failed");
      handle = h;

      for (const spk of msg.speakers) {
        if (spk.kind === "line_array") {
          const bi = writeStr(spk.id);
          const bm = writeStr(spk.mainJson);
          const bs = writeStr(spk.subStdJson);
          const bc = writeStr(spk.subCardJson);
          exp.rart_register_speaker_line_array(
            h, bi.ptr, bi.len, bm.ptr, bm.len, bs.ptr, bs.len, bc.ptr, bc.len, spk.preampDb
          );
          freeBuf(bi); freeBuf(bm); freeBuf(bs); freeBuf(bc);
        } else if (spk.kind === "klippel") {
          const bi = writeStr(spk.id);
          const bh = writeStr(spk.hText);
          const bv = writeStr(spk.vText);
          exp.rart_register_speaker_klippel(
            h, bi.ptr, bi.len, bh.ptr, bh.len, bv.ptr, bv.len, spk.preampDb, spk.acousticHeightM
          );
          freeBuf(bi); freeBuf(bh); freeBuf(bv);
        }
      }

      const c = msg.stage;
      const rc = exp.rart_configure_stage(
        h, c.speakerIdx, c.layoutMode, c.spacingM, c.toeInDeg,
        c.subCardioid ? 1 : 0, c.crossoverHz, c.subTrimDb, c.hfAirDb, c.trimHeightM,
        c.listener[0], c.listener[1], c.listener[2], c.yawDeg
      );
      if (rc !== 0) throw new Error(lastError() || "worker rart_configure_stage failed");
      self.postMessage({ type: "ready" });
    } else if (msg.type === "stage" && wasm && handle) {
      const c = msg.stage;
      wasm.exports.rart_configure_stage(
        handle, c.speakerIdx, c.layoutMode, c.spacingM, c.toeInDeg,
        c.subCardioid ? 1 : 0, c.crossoverHz, c.subTrimDb, c.hfAirDb, c.trimHeightM,
        c.listener[0], c.listener[1], c.listener[2], c.yawDeg
      );
    } else if (msg.type === "compute_early" && wasm && handle) {
      const exp = wasm.exports;
      const rc = exp.rart_compute_early_snapshot(handle, msg.x, msg.y, msg.z);
      if (rc === 0) {
        const p = exp.rart_result_ptr();
        const n = exp.rart_result_len();
        const copy = new Uint8Array(exp.memory.buffer, p, n).slice();
        self.postMessage({ type: "early_snapshot", bytes: copy, gen: msg.gen }, [copy.buffer]);
      } else {
        self.postMessage({ type: "early_error", gen: msg.gen, message: lastError() });
      }
    }
  } catch (err) {
    self.postMessage({ type: "error", message: String(err && err.message ? err.message : err) });
  }
};
