//! `rart-showcase-dsp` — 纯 Rust / WASM32 实时空间音频与声学几何核心。
//!
//! - 零 `wasm-bindgen` 依赖、零 `std::fs`、零 `SharedArrayBuffer` 要求，可直接实例化在
//!   主线程（预热与单核性能基准测试）与 WebAudio `AudioWorkletGlobalScope`（128 样本实时音频线程）中；
//! - 默认采用 `RenderProfile::wasm_optimized()`：
//!   - 优化项 `1(2)`：超低声源（`Lr4LowPass <= 160 Hz`）走零 FFT Woodworth 物理 ITD 快路径；
//!   - 优化项 `1(3)`：所有声源早期反射合流至全场唯一 4 通道 1 阶 Ambisonics (FOA) 双耳解码器；
//! - 导出与桌面端 `rart-ar` 逐三角一致的 CR4 声学网格（含世界米制 UV 与左右侧墙建筑标识精确平面）。

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::slice;

use rart_core::bundle::Bundle;
use rart_core::hrtf::Map;
use rart_core::pose::math::Quat;
use rart_core::render::directivity::Directivity;
use rart_spatial::{
    align_band_t60, resample_mono, CrossoverFilter, EarlyMoveSnapshot, MultiSourceEngine, PeqBand,
    PeqKind, RenderProfile, RoomAcousticsCache, Scene, Source, SourceDspSpec,
};
use serde::Serialize;

const BLOCK: usize = 128;
const LINE_ARRAY_MIN_TRIM_M: f32 = 3.25;
const LINE_ARRAY_MAX_TRIM_M: f32 = 7.00;

struct SpeakerSpec {
    #[allow(dead_code)]
    id: String,
    main_dir: Directivity,
    sub_std_dir: Option<Directivity>,
    sub_cardioid_dir: Option<Directivity>,
    preamp_db: f64,
    acoustic_height_m: f64,
    di_db: [f64; 6],
}

impl SpeakerSpec {
    fn is_line_array(&self) -> bool {
        self.sub_std_dir.is_some()
    }
}

#[derive(Clone, Serialize)]
struct PlacementInfo {
    id: String,
    role: String,
    floor_pos_rart: [f64; 3],
    acoustic_pos_rart: [f64; 3],
    aim_rart: [f64; 3],
}

#[derive(Clone, Copy)]
struct StageConfig {
    speaker_idx: usize,
    layout_mode: u32, // 0 = StereoPair, 1 = MonoCenter
    spacing_m: f32,
    toe_in_deg: f32,
    sub_cardioid: bool,
    crossover_hz: f32,
    sub_trim_db: f32,
    hf_air_db: f32,
    trim_height_m: f32,
}

enum SwapState {
    None,
    SameLayout {
        prev: MultiSourceEngine,
        fade_pos: usize,
        fade_len: usize,
    },
    SharedFdnLayout {
        prev: MultiSourceEngine,
        fade_pos: usize,
        fade_len: usize,
    },
}

pub struct ShowcaseEngine {
    bundle: Bundle,
    cache: RoomAcousticsCache,
    hrtf: Map,
    fs: f64,
    fallback_floor_z: f64,
    speakers: Vec<SpeakerSpec>,
    stage_cfg: StageConfig,
    listener_rart: [f64; 3],
    last_yaw_deg: f64,
    // 音轨（按引擎 fs 重采样完毕）
    track_l: Vec<f32>,
    track_r: Vec<f32>,
    track_mono: Vec<f32>,
    play_pos: usize,
    // 活动引擎与无咔哒热切换状态
    engine: Option<MultiSourceEngine>,
    swap: SwapState,
    /// 若新早期反射快照抵达时上一段淡化尚未结束，则单槽暂存待淡化结束当块无缝衔接（零中途咔哒）
    pending_early: Option<EarlyMoveSnapshot>,
    placements: Vec<PlacementInfo>,
    last_sub_delay_ms: f64,
    n_sources: usize,
    // 零分配固定输出与热路径缓冲
    out_l: [f32; BLOCK],
    out_r: [f32; BLOCK],
    tmp_cont_l: [f32; BLOCK],
    tmp_cont_r: [f32; BLOCK],
    tmp_new_l: [f32; BLOCK],
    tmp_new_r: [f32; BLOCK],
    tmp_old_l: [f32; BLOCK],
    tmp_old_r: [f32; BLOCK],
    in_bufs: [[f32; BLOCK]; 4],
    prev_in_bufs: [[f32; BLOCK]; 4],
    // 平滑主增益、播放斜坡与声道自检
    cur_gain: f32,
    cur_play: f32,
    ping_ch: u8,
    ping_rem: usize,
    ping_total: usize,
    ping_phase: f64,
    // 实时电平统计
    ema_pow_l: f32,
    ema_pow_r: f32,
    peak_lin: f32,
    swaps_completed: u64,
    t60_summary: [f64; 6],
}

thread_local! {
    static INSTANCES: RefCell<Vec<Option<Box<ShowcaseEngine>>>> = const { RefCell::new(Vec::new()) };
    static LAST_ERR: RefCell<String> = const { RefCell::new(String::new()) };
    static LAST_RESULT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn set_err(msg: impl Into<String>) {
    LAST_ERR.with(|e| *e.borrow_mut() = msg.into());
}

fn set_result_bytes(bytes: Vec<u8>) {
    LAST_RESULT.with(|r| *r.borrow_mut() = bytes);
}

fn with_engine<R>(handle: u32, f: impl FnOnce(&mut ShowcaseEngine) -> R) -> Option<R> {
    if handle == 0 {
        return None;
    }
    INSTANCES.with(|cell| {
        let mut list = cell.borrow_mut();
        let slot = list.get_mut((handle - 1) as usize)?.as_mut()?;
        Some(f(slot))
    })
}

fn synth_fallback_track(fs: f64) -> (Vec<f32>, Vec<f32>, Vec<f32>) {
    let n = (fs * 4.0) as usize;
    let mut l = vec![0.0f32; n];
    let mut r = vec![0.0f32; n];
    let mut m = vec![0.0f32; n];
    let mut st = 0x1234_5678_9ABC_DEF0u64;
    for k in 0..n {
        let t = k as f64 / fs;
        st ^= st >> 12;
        st ^= st << 25;
        st ^= st >> 27;
        let noise = ((st.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0) as f32;
        let tone = (2.0 * std::f64::consts::PI * 220.0 * t).sin() as f32 * 0.15
            + (2.0 * std::f64::consts::PI * 75.0 * t).sin() as f32 * 0.18;
        let sl = tone + noise * 0.05;
        let sr = tone - noise * 0.05;
        l[k] = sl;
        r[k] = sr;
        m[k] = 0.5 * (sl + sr);
    }
    (l, r, m)
}

fn floor_z_below(bundle: &Bundle, x: f64, y: f64, max_z: f64) -> Option<f64> {
    let g = &bundle.geometry;
    let n_tri = g.num_triangles();
    let mut best_z = f64::NEG_INFINITY;
    for t in 0..n_tri {
        let i0 = g.triangles[t * 3] as usize;
        let i1 = g.triangles[t * 3 + 1] as usize;
        let i2 = g.triangles[t * 3 + 2] as usize;
        if (i0 + 1) * 3 > g.vertices.len()
            || (i1 + 1) * 3 > g.vertices.len()
            || (i2 + 1) * 3 > g.vertices.len()
        {
            continue;
        }
        let v0 = [g.vertices[i0 * 3] as f64, g.vertices[i0 * 3 + 1] as f64, g.vertices[i0 * 3 + 2] as f64];
        let v1 = [g.vertices[i1 * 3] as f64, g.vertices[i1 * 3 + 1] as f64, g.vertices[i1 * 3 + 2] as f64];
        let v2 = [g.vertices[i2 * 3] as f64, g.vertices[i2 * 3 + 1] as f64, g.vertices[i2 * 3 + 2] as f64];
        let min_x = v0[0].min(v1[0]).min(v2[0]);
        let max_x = v0[0].max(v1[0]).max(v2[0]);
        let min_y = v0[1].min(v1[1]).min(v2[1]);
        let max_y = v0[1].max(v1[1]).max(v2[1]);
        if x < min_x - 1e-6 || x > max_x + 1e-6 || y < min_y - 1e-6 || y > max_y + 1e-6 {
            continue;
        }
        let e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
        let e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
        let nx = e1[1] * e2[2] - e1[2] * e2[1];
        let ny = e1[2] * e2[0] - e1[0] * e2[2];
        let nz = e1[0] * e2[1] - e1[1] * e2[0];
        let n_len = (nx * nx + ny * ny + nz * nz).sqrt();
        if n_len < 1e-9 || (nz / n_len).abs() < 0.35 {
            continue;
        }
        let det = e1[0] * e2[1] - e1[1] * e2[0];
        if det.abs() < 1e-12 {
            continue;
        }
        let dx = x - v0[0];
        let dy = y - v0[1];
        let u = (dx * e2[1] - dy * e2[0]) / det;
        let v = (e1[0] * dy - e1[1] * dx) / det;
        if u >= -1e-6 && v >= -1e-6 && u + v <= 1.0 + 1e-6 {
            let z = v0[2] + u * e1[2] + v * e2[2];
            if z <= max_z + 0.05 && z > best_z {
                best_z = z;
            }
        }
    }
    if best_z.is_finite() { Some(best_z) } else { None }
}

fn dist3(a: [f64; 3], b: [f64; 3]) -> f64 {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    (dx * dx + dy * dy + dz * dz).sqrt()
}

/// 计算水平平面 `z = z_plane` 与三角形 `(v0, v1, v2)` 的交线段（用于斜墙与立柱精确胶囊体碰撞）。
fn tri_horizontal_slice(
    v0: [f64; 3],
    v1: [f64; 3],
    v2: [f64; 3],
    z_plane: f64,
) -> Option<([f64; 2], [f64; 2])> {
    let verts = [v0, v1, v2];
    let mut pts = [[0.0f64; 2]; 3];
    let mut cnt = 0usize;
    for e in 0..3 {
        let a = verts[e];
        let b = verts[(e + 1) % 3];
        let da = a[2] - z_plane;
        let db = b[2] - z_plane;
        if (da <= 0.0 && db >= 0.0) || (da >= 0.0 && db <= 0.0) {
            let denom = b[2] - a[2];
            if denom.abs() > 1e-9 {
                let t = (z_plane - a[2]) / denom;
                if t >= -1e-6 && t <= 1.0 + 1e-6 {
                    let tc = t.clamp(0.0, 1.0);
                    let px = a[0] + tc * (b[0] - a[0]);
                    let py = a[1] + tc * (b[1] - a[1]);
                    if cnt == 0 || (px - pts[cnt - 1][0]).hypot(py - pts[cnt - 1][1]) > 1e-6 {
                        if cnt < 3 {
                            pts[cnt] = [px, py];
                            cnt += 1;
                        }
                    }
                }
            }
        }
    }
    if cnt >= 2 {
        Some((pts[0], pts[1]))
    } else {
        None
    }
}

fn point_to_seg_2d(p: [f64; 2], a: [f64; 2], b: [f64; 2]) -> (f64, [f64; 2]) {
    let abx = b[0] - a[0];
    let aby = b[1] - a[1];
    let len2 = abx * abx + aby * aby;
    let t = if len2 > 1e-12 {
        (((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let cx = a[0] + t * abx;
    let cy = a[1] + t * aby;
    let dx = p[0] - cx;
    let dy = p[1] - cy;
    let d = dx.hypot(dy);
    if d > 1e-9 {
        (d, [dx / d, dy / d])
    } else {
        (0.0, [0.0, 0.0])
    }
}

/// 基于真实 3D 声学网格的胶囊体碰撞与贴墙滑动 + 楼梯/二层看台爬升（无任何写死矩形空气墙）。
fn try_move_on_mesh(
    bundle: &Bundle,
    cur_x: f64,
    cur_y: f64,
    cur_foot_z: f64,
    target_x: f64,
    target_y: f64,
) -> [f64; 3] {
    let g = &bundle.geometry;
    let n_tri = g.num_triangles();
    let nv = g.vertices.len() / 3;
    let radius = 0.28f64;

    // 检测候选点 (tx, ty) 是否与墙面/栏杆/立柱碰撞，若碰撞返回最近墙面法向；
    // 若未碰撞且脚下有合法可行走地面/台阶，返回新脚底高度 fz。
    let eval_candidate = |tx: f64, ty: f64| -> Result<f64, Option<[f64; 2]>> {
        let z_probes = [cur_foot_z + 0.62, cur_foot_z + 1.15, cur_foot_z + 1.55];
        let mut worst_n: Option<[f64; 2]> = None;
        let mut worst_d = radius;
        let min_qx = cur_x.min(tx) - radius - 0.05;
        let max_qx = cur_x.max(tx) + radius + 0.05;
        let min_qy = cur_y.min(ty) - radius - 0.05;
        let max_qy = cur_y.max(ty) + radius + 0.05;

        for t in 0..n_tri {
            let i0 = g.triangles[t * 3] as usize;
            let i1 = g.triangles[t * 3 + 1] as usize;
            let i2 = g.triangles[t * 3 + 2] as usize;
            if i0 >= nv || i1 >= nv || i2 >= nv {
                continue;
            }
            let v0 = [g.vertices[i0 * 3] as f64, g.vertices[i0 * 3 + 1] as f64, g.vertices[i0 * 3 + 2] as f64];
            let v1 = [g.vertices[i1 * 3] as f64, g.vertices[i1 * 3 + 1] as f64, g.vertices[i1 * 3 + 2] as f64];
            let v2 = [g.vertices[i2 * 3] as f64, g.vertices[i2 * 3 + 1] as f64, g.vertices[i2 * 3 + 2] as f64];
            let tmin_z = v0[2].min(v1[2]).min(v2[2]);
            let tmax_z = v0[2].max(v1[2]).max(v2[2]);
            if tmax_z < z_probes[0] || tmin_z > z_probes[2] {
                continue;
            }
            let tmin_x = v0[0].min(v1[0]).min(v2[0]);
            let tmax_x = v0[0].max(v1[0]).max(v2[0]);
            if tmax_x < min_qx || tmin_x > max_qx {
                continue;
            }
            let tmin_y = v0[1].min(v1[1]).min(v2[1]);
            let tmax_y = v0[1].max(v1[1]).max(v2[1]);
            if tmax_y < min_qy || tmin_y > max_qy {
                continue;
            }
            // 仅对陡峭墙面/栏杆/立柱做水平胶囊碰撞（|nz| < 0.45）
            let e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
            let e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
            let nx = e1[1] * e2[2] - e1[2] * e2[1];
            let ny = e1[2] * e2[0] - e1[0] * e2[2];
            let nz = e1[0] * e2[1] - e1[1] * e2[0];
            let n_len = (nx * nx + ny * ny + nz * nz).sqrt();
            if n_len < 1e-9 || (nz / n_len).abs() >= 0.45 {
                continue;
            }

            for &zp in &z_probes {
                if zp < tmin_z || zp > tmax_z {
                    continue;
                }
                if let Some((a, b)) = tri_horizontal_slice(v0, v1, v2, zp) {
                    let (d_new, n_new) = point_to_seg_2d([tx, ty], a, b);
                    if d_new < worst_d {
                        let (d_cur, _) = point_to_seg_2d([cur_x, cur_y], a, b);
                        // 仅拦截正在逼近墙面或穿透墙面的移动（允许远离墙面脱困）
                        if d_new <= d_cur + 1e-4 {
                            worst_d = d_new;
                            worst_n = Some(n_new);
                        }
                    }
                }
            }
        }

        if let Some(wn) = worst_n {
            return Err(Some(wn));
        }

        // 查找目标脚下最高可行走平面（允许最多向上迈 0.68 m 台阶，防止瞬移上头顶楼板；
        // 且要求落差 >= -1.45 m，防止跨过悬崖/掉出墙外虚空）
        let Some(fz) = floor_z_below(bundle, tx, ty, cur_foot_z + 0.68) else {
            return Err(None);
        };
        if fz < cur_foot_z - 1.45 {
            return Err(None);
        }
        Ok(fz)
    };

    match eval_candidate(target_x, target_y) {
        Ok(fz) => return [target_x, target_y, fz],
        Err(wall_n) => {
            let dx = target_x - cur_x;
            let dy = target_y - cur_y;
            // 1. 优先沿命中墙面的切向平滑滑动（完美贴合 CR4 梯形斜侧墙与楼梯护墙）
            if let Some([wnx, wny]) = wall_n {
                let dot = dx * wnx + dy * wny;
                if dot < 0.0 {
                    let sx = dx - dot * wnx;
                    let sy = dy - dot * wny;
                    if let Ok(fz) = eval_candidate(cur_x + sx, cur_y + sy) {
                        return [cur_x + sx, cur_y + sy, fz];
                    }
                }
            }
            // 2. 退化轴向滑动（处理两墙夹角）
            if dx.abs() > 1e-6 {
                if let Ok(fz) = eval_candidate(target_x, cur_y) {
                    return [target_x, cur_y, fz];
                }
            }
            if dy.abs() > 1e-6 {
                if let Ok(fz) = eval_candidate(cur_x, target_y) {
                    return [cur_x, target_y, fz];
                }
            }
        }
    }
    [cur_x, cur_y, cur_foot_z]
}

impl ShowcaseEngine {
    fn rebuild_engine(&mut self, yaw_deg: f64, crossfade_s: f64) -> Result<(), String> {
        let spk = self
            .speakers
            .get(self.stage_cfg.speaker_idx)
            .ok_or_else(|| format!("音箱索引越界: {}", self.stage_cfg.speaker_idx))?;

        let stage_anchor = [0.0f64, 0.0, 0.76];
        let stage_fwd = [1.0f64, 0.0];
        let mp1_target = [8.5f64, 0.0, 1.011];
        let left_dir = [0.0f64, -1.0];
        let right_dir = [0.0f64, 1.0];
        let effective_gain_db = spk.preamp_db;

        let sites: Vec<(&str, f64, f64, [f64; 2])> = if self.stage_cfg.layout_mode == 1 {
            vec![("center", stage_anchor[0], stage_anchor[1], stage_fwd)]
        } else {
            let half = self.stage_cfg.spacing_m.clamp(1.5, 15.0) as f64 * 0.5;
            let toe = (self.stage_cfg.toe_in_deg.clamp(0.0, 45.0) as f64).to_radians();
            let (ct, st) = (toe.cos(), toe.sin());
            let lx = stage_anchor[0] + left_dir[0] * half;
            let ly = stage_anchor[1] + left_dir[1] * half;
            let aim_l = [stage_fwd[0] * ct + right_dir[0] * st, stage_fwd[1] * ct + right_dir[1] * st];
            let rx = stage_anchor[0] + right_dir[0] * half;
            let ry = stage_anchor[1] + right_dir[1] * half;
            let aim_r = [stage_fwd[0] * ct + left_dir[0] * st, stage_fwd[1] * ct + left_dir[1] * st];
            vec![("left", lx, ly, aim_l), ("right", rx, ry, aim_r)]
        };

        let mut placements = Vec::new();
        let mut sources = Vec::new();
        let mut dirs: Vec<(&Directivity, [f64; 3])> = Vec::new();
        let mut dsps: Vec<SourceDspSpec> = Vec::new();
        let mut sub_delay_ms = 0.0f64;

        if spk.is_line_array() {
            let sub_dir = if self.stage_cfg.sub_cardioid {
                spk.sub_cardioid_dir.as_ref().or(spk.sub_std_dir.as_ref()).unwrap_or(&spk.main_dir)
            } else {
                spk.sub_std_dir.as_ref().unwrap_or(&spk.main_dir)
            };
            let xover_hz = self.stage_cfg.crossover_hz.clamp(55.0, 140.0) as f64;
            let top_dsp = SourceDspSpec {
                crossover: CrossoverFilter::Lr4HighPass(xover_hz),
                peq: if self.stage_cfg.hf_air_db.abs() > 0.05 {
                    vec![PeqBand {
                        kind: PeqKind::HighShelf,
                        freq_hz: 4000.0,
                        q: 0.707,
                        gain_db: self.stage_cfg.hf_air_db.clamp(-6.0, 6.0) as f64,
                    }]
                } else {
                    Vec::new()
                },
                gain_db: 0.0,
                delay_ms: 0.0,
                invert_polarity: false,
            };
            let array_ac_h = self
                .stage_cfg
                .trim_height_m
                .clamp(LINE_ARRAY_MIN_TRIM_M, LINE_ARRAY_MAX_TRIM_M) as f64;
            let pitch_rad = (-11.0f64).to_radians();
            let (cp, sp) = (pitch_rad.cos(), pitch_rad.sin());
            let mut floor_zs = Vec::with_capacity(sites.len());
            let mut array_pos = Vec::with_capacity(sites.len());

            for &(tag, x, y, aim2) in &sites {
                let fz = floor_z_below(&self.bundle, x, y, stage_anchor[2] + 1.5)
                    .unwrap_or(self.fallback_floor_z);
                floor_zs.push(fz);
                let ac_pos = [x, y, fz + array_ac_h];
                array_pos.push(ac_pos);
                let aim3 = [aim2[0] * cp, aim2[1] * cp, sp];
                let id = format!("array_{tag}");
                placements.push(PlacementInfo {
                    id: id.clone(),
                    role: "line_array_top".into(),
                    floor_pos_rart: [x, y, fz],
                    acoustic_pos_rart: ac_pos,
                    aim_rart: aim3,
                });
                sources.push(Source { name: id, pos: ac_pos, gain_db: effective_gain_db });
                dirs.push((&spk.main_dir, aim3));
                dsps.push(top_dsp.clone());
            }

            for (i, &(tag, x, y, aim2)) in sites.iter().enumerate() {
                let fz = floor_zs[i];
                let sub_pos = [x, y, fz + 0.56];
                let d_arr = dist3(array_pos[i], mp1_target);
                let d_sub = dist3(sub_pos, mp1_target);
                let delay_ms = ((d_arr - d_sub) / 343.0 * 1000.0).clamp(0.0, 20.0);
                if i == 0 {
                    sub_delay_ms = delay_ms;
                }
                let aim3 = [aim2[0], aim2[1], 0.0];
                let id = format!("sub_{tag}");
                placements.push(PlacementInfo {
                    id: id.clone(),
                    role: "subwoofer_stack".into(),
                    floor_pos_rart: [x, y, fz],
                    acoustic_pos_rart: sub_pos,
                    aim_rart: aim3,
                });
                sources.push(Source { name: id, pos: sub_pos, gain_db: effective_gain_db });
                dirs.push((sub_dir, aim3));
                dsps.push(SourceDspSpec {
                    crossover: CrossoverFilter::Lr4LowPass(xover_hz),
                    peq: Vec::new(),
                    gain_db: self.stage_cfg.sub_trim_db.clamp(-9.0, 12.0) as f64,
                    delay_ms,
                    invert_polarity: false,
                });
            }
        } else {
            for &(tag, x, y, aim2) in &sites {
                let fz = floor_z_below(&self.bundle, x, y, stage_anchor[2] + 1.5)
                    .unwrap_or(self.fallback_floor_z);
                let ac_pos = [x, y, fz + spk.acoustic_height_m];
                let aim3 = [aim2[0], aim2[1], 0.0];
                let id = format!("stage_{tag}");
                placements.push(PlacementInfo {
                    id: id.clone(),
                    role: "full_range".into(),
                    floor_pos_rart: [x, y, fz],
                    acoustic_pos_rart: ac_pos,
                    aim_rart: aim3,
                });
                sources.push(Source { name: id, pos: ac_pos, gain_db: effective_gain_db });
                dirs.push((&spk.main_dir, aim3));
                dsps.push(SourceDspSpec::bypass());
            }
        }

        let scene = Scene {
            listener: self.listener_rart,
            sources,
        };
        let init_q = Quat::from_ypr_deg(yaw_deg, 0.0, 0.0);
        // 强制使用 WASM 优化档位：1(2) 超低快路径 + 1(3) FOA 早反合流（即便在 native 单测中也完全一致）
        let mut next_eng = MultiSourceEngine::new_with_cache_dsp_pose_and_profile(
            &self.bundle,
            &self.cache,
            &scene,
            &self.hrtf,
            self.fs,
            BLOCK,
            &dirs,
            &dsps,
            init_q,
            RenderProfile::wasm_optimized(),
        )?;

        self.n_sources = next_eng.num_sources();
        self.placements = placements;
        self.last_sub_delay_ms = sub_delay_ms;
        self.last_yaw_deg = yaw_deg;

        let fade_len = ((crossfade_s * self.fs).round() as usize).max(BLOCK);
        if let Some(mut prev) = self.engine.take() {
            if next_eng.carry_over_continuous_state_from(&mut prev) {
                self.swap = SwapState::SameLayout { prev, fade_pos: 0, fade_len };
            } else if next_eng.carry_over_shared_fdn_from(&mut prev) {
                self.swap = SwapState::SharedFdnLayout { prev, fade_pos: 0, fade_len };
            } else {
                self.swap = SwapState::None;
            }
            self.swaps_completed += 1;
        }
        self.engine = Some(next_eng);
        self.pending_early = None;
        Ok(())
    }

    fn fill_source_inputs(
        n_src: usize,
        layout_mode: u32,
        track_l: &[f32],
        track_r: &[f32],
        track_mono: &[f32],
        play_pos: usize,
        bufs: &mut [[f32; BLOCK]; 4],
    ) {
        let len = track_mono.len().max(1);
        for k in 0..BLOCK {
            let p = (play_pos + k) % len;
            match (layout_mode, n_src) {
                (1, 1) => {
                    bufs[0][k] = track_mono[p];
                }
                (1, 2) => {
                    let m = track_mono[p];
                    bufs[0][k] = m;
                    bufs[1][k] = m;
                }
                (_, 2) => {
                    bufs[0][k] = track_l[p];
                    bufs[1][k] = track_r[p];
                }
                (_, 4) => {
                    let l = track_l[p];
                    let r = track_r[p];
                    bufs[0][k] = l;
                    bufs[1][k] = r;
                    bufs[2][k] = l;
                    bufs[3][k] = r;
                }
                _ => {
                    let m = track_mono[p];
                    for s in 0..n_src.min(4) {
                        bufs[s][k] = m;
                    }
                }
            }
        }
    }

    fn process_block(
        &mut self,
        yaw_deg: f64,
        pitch_deg: f64,
        roll_deg: f64,
        gain_db: f32,
        playing: bool,
        ping_cmd: u32,
    ) {
        self.last_yaw_deg = yaw_deg;
        let q = Quat::from_ypr_deg(yaw_deg, pitch_deg, roll_deg);

        if ping_cmd == 1 || ping_cmd == 2 {
            self.ping_ch = (ping_cmd - 1) as u8;
            self.ping_total = (0.45 * self.fs).round().max(64.0) as usize;
            self.ping_rem = self.ping_total;
            self.ping_phase = 0.0;
        }

        let Some(eng) = self.engine.as_mut() else {
            self.out_l.fill(0.0);
            self.out_r.fill(0.0);
            return;
        };

        let n_src = eng.num_sources().min(4);
        Self::fill_source_inputs(
            n_src,
            self.stage_cfg.layout_mode,
            &self.track_l,
            &self.track_r,
            &self.track_mono,
            self.play_pos,
            &mut self.in_bufs,
        );

        let mut finish_swap = false;
        match &mut self.swap {
            SwapState::None => {
                let slices: Vec<&[f32]> = (0..n_src).map(|i| &self.in_bufs[i][..]).collect();
                eng.render_block_into(&slices, q, &mut self.out_l, &mut self.out_r);
            }
            SwapState::SameLayout { prev, fade_pos, fade_len } => {
                let slices: Vec<&[f32]> = (0..n_src).map(|i| &self.in_bufs[i][..]).collect();
                eng.render_split_into(
                    &slices,
                    q,
                    &mut self.tmp_cont_l,
                    &mut self.tmp_cont_r,
                    &mut self.tmp_new_l,
                    &mut self.tmp_new_r,
                );
                prev.render_early_modal_only_into(&slices, q, &mut self.tmp_old_l, &mut self.tmp_old_r);
                for k in 0..BLOCK {
                    let u = ((*fade_pos + k) as f32 / (*fade_len as f32)).clamp(0.0, 1.0);
                    let ang = u * std::f32::consts::FRAC_PI_2;
                    let (gn, go) = (ang.sin(), ang.cos());
                    self.out_l[k] = self.tmp_cont_l[k] + gn * self.tmp_new_l[k] + go * self.tmp_old_l[k];
                    self.out_r[k] = self.tmp_cont_r[k] + gn * self.tmp_new_r[k] + go * self.tmp_old_r[k];
                }
                *fade_pos += BLOCK;
                if *fade_pos >= *fade_len {
                    finish_swap = true;
                }
            }
            SwapState::SharedFdnLayout { prev, fade_pos, fade_len } => {
                let slices: Vec<&[f32]> = (0..n_src).map(|i| &self.in_bufs[i][..]).collect();
                let prev_n = prev.num_sources().min(4);
                let prev_layout = if prev_n == 1 { 1 } else { 0 };
                Self::fill_source_inputs(
                    prev_n,
                    prev_layout,
                    &self.track_l,
                    &self.track_r,
                    &self.track_mono,
                    self.play_pos,
                    &mut self.prev_in_bufs,
                );
                let prev_slices: Vec<&[f32]> = (0..prev_n).map(|i| &self.prev_in_bufs[i][..]).collect();
                eng.render_sources_and_shared_fdn_split_into(
                    &slices,
                    q,
                    &mut self.tmp_cont_l,
                    &mut self.tmp_cont_r,
                    &mut self.tmp_new_l,
                    &mut self.tmp_new_r,
                );
                prev.render_sources_only_without_fdn_into(
                    &prev_slices,
                    q,
                    &mut self.tmp_old_l,
                    &mut self.tmp_old_r,
                );
                for k in 0..BLOCK {
                    let u = ((*fade_pos + k) as f32 / (*fade_len as f32)).clamp(0.0, 1.0);
                    let ang = u * std::f32::consts::FRAC_PI_2;
                    let (gn, go) = (ang.sin(), ang.cos());
                    self.out_l[k] = self.tmp_cont_l[k] + gn * self.tmp_new_l[k] + go * self.tmp_old_l[k];
                    self.out_r[k] = self.tmp_cont_r[k] + gn * self.tmp_new_r[k] + go * self.tmp_old_r[k];
                }
                *fade_pos += BLOCK;
                if *fade_pos >= *fade_len {
                    finish_swap = true;
                }
            }
        }
        if finish_swap {
            self.swap = SwapState::None;
        }
        // 若存在排队中的早期反射快照，且当前无全量切换与早反淡化，立即在块边界无缝接入（< 20 µs）
        if matches!(self.swap, SwapState::None) && !eng.is_early_fading() {
            if let Some(snap) = self.pending_early.take() {
                if eng.apply_early_move_snapshot(&snap, 0.110) {
                    self.swaps_completed += 1;
                }
            }
        }

        if playing {
            let len = self.track_mono.len().max(1);
            self.play_pos = (self.play_pos + BLOCK) % len;
        }

        let target_gain = 10.0f32.powf(gain_db / 20.0);
        let target_play = if playing { 1.0f32 } else { 0.0f32 };
        let ramp = 1.0 / (0.008 * self.fs as f32).max(1.0);

        let (mut sum_l2, mut sum_r2, mut blk_pk) = (0.0f32, 0.0f32, 0.0f32);
        for k in 0..BLOCK {
            self.cur_gain = approach(self.cur_gain, target_gain, ramp * target_gain.max(1.0));
            self.cur_play = approach(self.cur_play, target_play, ramp);
            let g = self.cur_gain * self.cur_play;
            let mut sl = soft_limit(self.out_l[k] * g);
            let mut sr = soft_limit(self.out_r[k] * g);

            if self.ping_rem > 0 {
                let done = self.ping_total.saturating_sub(self.ping_rem);
                let fade = (0.015 * self.fs).round().max(16.0) as f32;
                let env = (done as f32 / fade).min(1.0) * (self.ping_rem as f32 / fade).min(1.0);
                let tone = (self.ping_phase.sin() as f32) * 0.20 * env;
                self.ping_phase += 2.0 * std::f64::consts::PI * 440.0 / self.fs;
                if self.ping_phase > 2.0 * std::f64::consts::PI {
                    self.ping_phase -= 2.0 * std::f64::consts::PI;
                }
                self.ping_rem -= 1;
                if self.ping_ch == 0 {
                    sl = tone;
                    sr = 0.0;
                } else {
                    sl = 0.0;
                    sr = tone;
                }
            }
            self.out_l[k] = sl;
            self.out_r[k] = sr;
            sum_l2 += sl * sl;
            sum_r2 += sr * sr;
            blk_pk = blk_pk.max(sl.abs()).max(sr.abs());
        }
        let dt = BLOCK as f32 / self.fs as f32;
        let alpha = 1.0 - (-dt / 0.12).exp();
        self.ema_pow_l += alpha * (sum_l2 / BLOCK as f32 - self.ema_pow_l);
        self.ema_pow_r += alpha * (sum_r2 / BLOCK as f32 - self.ema_pow_r);
        self.peak_lin = (self.peak_lin * 0.995).max(blk_pk);
    }

    fn export_room_mesh_json(&self) -> String {
        #[derive(Serialize)]
        struct MeshPartJson {
            material: String,
            slot: String,
            positions: Vec<f32>,
            normals: Vec<f32>,
            uvs: Vec<f32>,
        }
        #[derive(Serialize)]
        struct SideWallJson {
            center_bevy: [f32; 3],
            normal_bevy: [f32; 3],
            right_bevy: [f32; 3],
            width_m: f32,
            height_m: f32,
        }
        #[derive(Serialize)]
        struct RoomExportJson {
            volume_m3: f64,
            n_triangles: usize,
            t60: [f64; 6],
            bbox_rart_min: [f64; 3],
            bbox_rart_max: [f64; 3],
            parts: Vec<MeshPartJson>,
            left_wall: Option<SideWallJson>,
            right_wall: Option<SideWallJson>,
            stage_back_wall: Option<SideWallJson>,
        }

        let g = &self.bundle.geometry;
        let mat_names: Vec<String> = self.bundle.materials.materials.keys().cloned().collect();
        let n_tri = g.num_triangles();
        let nv = g.vertices.len() / 3;

        let to_bevy = |r: [f32; 3]| -> [f32; 3] { [-r[1], r[2], -r[0]] };
        let classify = |name: &str| -> (&'static str, f32) {
            let low = name.to_ascii_lowercase();
            if low.contains("seating") || low.contains("chair") || low.contains("velvet") {
                ("velvet_seating", 0.90)
            } else if low.contains("parquet") || low.contains("stage") {
                ("parquet", 0.42)
            } else if low.contains("wood") || low.contains("timber") || (low.contains("panel") && !low.contains("white")) {
                ("wood_slats", 0.42)
            } else if low.contains("brick") || low.contains("masonry") {
                ("brick", 0.55)
            } else if low.contains("whitepanel") || low.contains("canopy") || low.contains("ceiling") {
                ("acoustic_panels", 0.35)
            } else if low.contains("window") || low.contains("glass") {
                ("glass", 0.30)
            } else if low.contains("linoleum") || low.contains("floor") || low.contains("terrazzo") {
                ("linoleum", 0.50)
            } else if low.contains("concrete") || low.contains("stone") {
                ("concrete", 0.40)
            } else {
                ("acoustic_panels", 0.38)
            }
        };

        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for c in g.vertices.chunks_exact(3) {
            for k in 0..3 {
                lo[k] = lo[k].min(c[k] as f64);
                hi[k] = hi[k].max(c[k] as f64);
            }
        }

        let mut buckets: BTreeMap<String, MeshPartJson> = BTreeMap::new();
        let mut best_left: Option<(f64, [f64; 3], f64)> = None;
        let mut best_right: Option<(f64, [f64; 3], f64)> = None;
        let mut best_stage_back: Option<(f64, [f64; 3], f64)> = None;

        for t in 0..n_tri {
            let i0 = g.triangles[t * 3] as usize;
            let i1 = g.triangles[t * 3 + 1] as usize;
            let i2 = g.triangles[t * 3 + 2] as usize;
            if i0 >= nv || i1 >= nv || i2 >= nv {
                continue;
            }
            let r0 = [g.vertices[i0 * 3], g.vertices[i0 * 3 + 1], g.vertices[i0 * 3 + 2]];
            let r1 = [g.vertices[i1 * 3], g.vertices[i1 * 3 + 1], g.vertices[i1 * 3 + 2]];
            let r2 = [g.vertices[i2 * 3], g.vertices[i2 * 3 + 1], g.vertices[i2 * 3 + 2]];

            // 拟合主侧墙平面（左右建筑标识）与舞台中央后墙平面（WASM 版专属标识）
            let cx = (r0[0] + r1[0] + r2[0]) as f64 / 3.0;
            let cy = (r0[1] + r1[1] + r2[1]) as f64 / 3.0;
            let cz = (r0[2] + r1[2] + r2[2]) as f64 / 3.0;
            if (cy.abs() > 4.0 && cz > 3.0) || (cx < -3.0 && cy.abs() < 2.2) {
                let re1 = [(r1[0] - r0[0]) as f64, (r1[1] - r0[1]) as f64, (r1[2] - r0[2]) as f64];
                let re2 = [(r2[0] - r0[0]) as f64, (r2[1] - r0[1]) as f64, (r2[2] - r0[2]) as f64];
                let cr = [
                    re1[1] * re2[2] - re1[2] * re2[1],
                    re1[2] * re2[0] - re1[0] * re2[2],
                    re1[0] * re2[1] - re1[1] * re2[0],
                ];
                let len = (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
                if len > 1e-6 {
                    let area = 0.5 * len;
                    let mut n = [cr[0] / len, cr[1] / len, cr[2] / len];
                    if cy.abs() > 4.0 && cz > 3.0 && n[1].abs() > 0.85 && n[2].abs() < 0.08 {
                        if (cy < 0.0 && n[1] < 0.0) || (cy > 0.0 && n[1] > 0.0) {
                            n = [-n[0], -n[1], -n[2]];
                        }
                        let hl = n[0].hypot(n[1]);
                        let nh = [n[0] / hl, n[1] / hl, 0.0];
                        let d = nh[0] * r0[0] as f64 + nh[1] * r0[1] as f64;
                        if cy < 0.0 {
                            if best_left.as_ref().map(|x| area > x.0).unwrap_or(true) {
                                best_left = Some((area, nh, d));
                            }
                        } else if best_right.as_ref().map(|x| area > x.0).unwrap_or(true) {
                            best_right = Some((area, nh, d));
                        }
                    } else if cx < -5.5 && cy.abs() < 1.5 && n[0].abs() > 0.90 && n[1].abs() < 0.05 {
                        if n[0] < 0.0 {
                            n = [-n[0], -n[1], -n[2]];
                        }
                        // 舞台后墙存在前悬奶油色声学面板（x ≈ -6.325，比后方结构墙 -6.494 靠前 17 cm），
                        // 必须取最靠前（max x_at_z2）且面积足够大的中央面板，避免贴图埋入夹层内！
                        let d = n[0] * r0[0] as f64 + n[1] * r0[1] as f64 + n[2] * r0[2] as f64;
                        let x_at_z2 = (d - n[2] * 2.0) / n[0];
                        if area > 1.0 && best_stage_back.as_ref().map(|x| x_at_z2 > x.0).unwrap_or(true) {
                            best_stage_back = Some((x_at_z2, n, d));
                        }
                    }
                }
            }

            let v0 = to_bevy(r0);
            let v1 = to_bevy(r1);
            let v2 = to_bevy(r2);
            let e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
            let e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
            let nx = e1[1] * e2[2] - e1[2] * e2[1];
            let ny = e1[2] * e2[0] - e1[0] * e2[2];
            let nz = e1[0] * e2[1] - e1[1] * e2[0];
            let nl = (nx * nx + ny * ny + nz * nz).sqrt();
            if nl < 1e-8 {
                continue;
            }
            let nrm = [nx / nl, ny / nl, nz / nl];

            let mi = g.material_ids.get(t).copied().unwrap_or(0) as usize;
            let mat_name = mat_names.get(mi).cloned().unwrap_or_else(|| "default".into());
            let (slot, uv_scale) = classify(&mat_name);

            let part = buckets.entry(mat_name.clone()).or_insert_with(|| MeshPartJson {
                material: mat_name,
                slot: slot.into(),
                positions: Vec::new(),
                normals: Vec::new(),
                uvs: Vec::new(),
            });

            for v in [v0, v1, v2] {
                part.positions.extend_from_slice(&v);
                part.normals.extend_from_slice(&nrm);
                let (u, vv) = if nrm[1].abs() > 0.72 {
                    (v[0] * uv_scale, v[2] * uv_scale)
                } else if nrm[0].abs() > 0.72 {
                    (v[2] * uv_scale, v[1] * uv_scale)
                } else {
                    (v[0] * uv_scale, v[1] * uv_scale)
                };
                part.uvs.extend_from_slice(&[u, vv]);
            }
        }

        let make_wall = |w: Option<(f64, [f64; 3], f64)>| -> Option<SideWallJson> {
            let (area, nh, d) = w?;
            if area < 15.0 {
                return None;
            }
            let cx = 4.2;
            let cz = 7.45;
            let proud = 0.036;
            let y_wall = (d - nh[0] * cx) / nh[1];
            let c_rart = [cx + nh[0] * proud, y_wall + nh[1] * proud, cz];
            let c_bevy = [-c_rart[1] as f32, c_rart[2] as f32, -c_rart[0] as f32];
            let n_bevy = [-nh[1] as f32, 0.0, -nh[0] as f32];
            // up × n = (0,1,0) × (nx, 0, nz) = (nz, 0, -nx)
            let right_bevy = [n_bevy[2], 0.0, -n_bevy[0]];
            Some(SideWallJson {
                center_bevy: c_bevy,
                normal_bevy: n_bevy,
                right_bevy,
                width_m: 7.68,
                height_m: 3.20,
            })
        };

        let stage_back_wall = best_stage_back.map(|(_, n, d)| {
            // 舞台中央奶油色前悬声学面板（y ∈ [-1.33, +1.33], z ∈ [0.30, 9.45]）：
            // 底边贴近舞台地面（z_bot = 0.52 m），宽度 2.28 m（两柱间居中留白），高 3.04 m
            let stage_z = floor_z_below(&self.bundle, -5.0, 0.0, 2.0).unwrap_or(0.0);
            let h_m = 3.04f32;
            let w_m = 2.28f32;
            let cz = stage_z + 0.52 + (h_m as f64) * 0.5;
            let cy = 0.0;
            let x_wall = (d - n[1] * cy - n[2] * cz) / n[0];
            let proud = 0.038;
            let c_rart = [x_wall + n[0] * proud, cy + n[1] * proud, cz + n[2] * proud];
            let c_bevy = [-c_rart[1] as f32, c_rart[2] as f32, -c_rart[0] as f32];
            let n_bevy = [-n[1] as f32, n[2] as f32, -n[0] as f32];
            // up_world × n_bevy = (0,1,0) × (nx,ny,nz) = (nz, 0, -nx) 归一化
            let rx = n_bevy[2];
            let rz = -n_bevy[0];
            let rl = rx.hypot(rz).max(1e-6);
            let right_bevy = [rx / rl, 0.0, rz / rl];
            SideWallJson {
                center_bevy: c_bevy,
                normal_bevy: n_bevy,
                right_bevy,
                width_m: w_m,
                height_m: h_m,
            }
        });

        let export = RoomExportJson {
            volume_m3: self.bundle.topology.volume_m3,
            n_triangles: n_tri,
            t60: self.t60_summary,
            bbox_rart_min: lo,
            bbox_rart_max: hi,
            parts: buckets.into_values().collect(),
            left_wall: make_wall(best_left),
            right_wall: make_wall(best_right),
            stage_back_wall,
        };
        serde_json::to_string(&export).unwrap_or_else(|_| "{}".into())
    }
}

#[inline]
fn soft_limit(x: f32) -> f32 {
    // -1 dBFS (0.89) 以内严格透明线性；超过后平滑 tanh 软限幅，支持最高 +20 dB Gain 不爆音削波
    const KNEE: f32 = 0.89;
    const HEAD: f32 = 0.109;
    let ax = x.abs();
    if ax <= KNEE {
        x
    } else {
        x.signum() * (KNEE + HEAD * ((ax - KNEE) / HEAD).tanh())
    }
}

#[inline]
fn approach(cur: f32, target: f32, step: f32) -> f32 {
    if (target - cur).abs() <= step {
        target
    } else if target > cur {
        cur + step
    } else {
        cur - step
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Pure extern "C" WASM ABI（零 wasm-bindgen 依赖，AudioWorklet & 主线程直连）
// ─────────────────────────────────────────────────────────────────────────────

#[no_mangle]
pub extern "C" fn rart_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn rart_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        let _ = Vec::from_raw_parts(ptr, 0, len.max(1));
    }
}

#[no_mangle]
pub extern "C" fn rart_last_error_ptr() -> *const u8 {
    LAST_ERR.with(|e| e.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn rart_last_error_len() -> usize {
    LAST_ERR.with(|e| e.borrow().len())
}

#[no_mangle]
pub extern "C" fn rart_result_ptr() -> *const u8 {
    LAST_RESULT.with(|r| r.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn rart_result_len() -> usize {
    LAST_RESULT.with(|r| r.borrow().len())
}

#[no_mangle]
pub unsafe extern "C" fn rart_create(
    manifest_p: *const u8, manifest_n: usize,
    patches_p: *const u8, patches_n: usize,
    mats_p: *const u8, mats_n: usize,
    poles_p: *const u8, poles_n: usize,
    topo_p: *const u8, topo_n: usize,
    hrtf_p: *const u8, hrtf_n: usize,
    fs: f64,
) -> u32 {
    let mut files = BTreeMap::new();
    files.insert("manifest.json".to_string(), slice::from_raw_parts(manifest_p, manifest_n).to_vec());
    files.insert("patches.bin".to_string(), slice::from_raw_parts(patches_p, patches_n).to_vec());
    files.insert("materials.json".to_string(), slice::from_raw_parts(mats_p, mats_n).to_vec());
    files.insert("poles.json".to_string(), slice::from_raw_parts(poles_p, poles_n).to_vec());
    files.insert("topology.json".to_string(), slice::from_raw_parts(topo_p, topo_n).to_vec());

    let bundle = match Bundle::from_memory_files(&files) {
        Ok(b) => b,
        Err(e) => {
            set_err(format!("Bundle 加载失败: {e}"));
            return 0;
        }
    };
    let hrtf_raw = match Map::parse(slice::from_raw_parts(hrtf_p, hrtf_n)) {
        Ok(m) => m,
        Err(e) => {
            set_err(format!("HRTF 解析失败: {e}"));
            return 0;
        }
    };
    let fs_use = if fs >= 22050.0 && fs <= 192000.0 { fs } else { 48000.0 };
    let hrtf = if (hrtf_raw.fs as f64 - fs_use).abs() > 0.5 {
        hrtf_raw.resample_to(fs_use as f32)
    } else {
        hrtf_raw
    };
    let cache = match RoomAcousticsCache::new(&bundle) {
        Ok(c) => c,
        Err(e) => {
            set_err(format!("声学缓存初始化失败: {e}"));
            return 0;
        }
    };
    let (t60_summary, _, _) = align_band_t60(&bundle, rart_core::Convention::default());
    let fallback_floor_z = bundle
        .geometry
        .vertices
        .chunks_exact(3)
        .map(|c| c[2] as f64)
        .fold(f64::INFINITY, f64::min);
    let fallback_floor_z = if fallback_floor_z.is_finite() { fallback_floor_z } else { -1.25 };

    let omni = Directivity::omni();
    let omni_di = omni.directivity_index_db();
    let (tl, tr, tm) = synth_fallback_track(fs_use);

    let inst = Box::new(ShowcaseEngine {
        bundle,
        cache,
        hrtf,
        fs: fs_use,
        fallback_floor_z,
        speakers: vec![SpeakerSpec {
            id: "omni".into(),
            main_dir: omni,
            sub_std_dir: None,
            sub_cardioid_dir: None,
            preamp_db: -10.0,
            acoustic_height_m: 1.38,
            di_db: omni_di,
        }],
        stage_cfg: StageConfig {
            speaker_idx: 0,
            layout_mode: 0,
            spacing_m: 13.5,
            toe_in_deg: 6.0,
            sub_cardioid: true,
            crossover_hz: 80.0,
            sub_trim_db: 2.0,
            hf_air_db: 1.5,
            trim_height_m: LINE_ARRAY_MIN_TRIM_M,
        },
        listener_rart: [8.5, 0.0, 1.011],
        last_yaw_deg: 180.0,
        track_l: tl,
        track_r: tr,
        track_mono: tm,
        play_pos: 0,
        engine: None,
        swap: SwapState::None,
        pending_early: None,
        placements: Vec::new(),
        last_sub_delay_ms: 0.0,
        n_sources: 0,
        out_l: [0.0; BLOCK],
        out_r: [0.0; BLOCK],
        tmp_cont_l: [0.0; BLOCK],
        tmp_cont_r: [0.0; BLOCK],
        tmp_new_l: [0.0; BLOCK],
        tmp_new_r: [0.0; BLOCK],
        tmp_old_l: [0.0; BLOCK],
        tmp_old_r: [0.0; BLOCK],
        in_bufs: [[0.0; BLOCK]; 4],
        prev_in_bufs: [[0.0; BLOCK]; 4],
        cur_gain: 10.0f32.powf(-1.0 / 20.0),
        cur_play: 0.0,
        ping_ch: 0,
        ping_rem: 0,
        ping_total: 0,
        ping_phase: 0.0,
        ema_pow_l: 0.0,
        ema_pow_r: 0.0,
        peak_lin: 0.0,
        swaps_completed: 0,
        t60_summary,
    });

    INSTANCES.with(|cell| {
        let mut list = cell.borrow_mut();
        list.push(Some(inst));
        list.len() as u32
    })
}

#[no_mangle]
pub unsafe extern "C" fn rart_register_speaker_klippel(
    handle: u32,
    id_p: *const u8, id_n: usize,
    h_p: *const u8, h_n: usize,
    v_p: *const u8, v_n: usize,
    preamp_db: f64,
    acoustic_height_m: f64,
) -> i32 {
    let id = String::from_utf8_lossy(slice::from_raw_parts(id_p, id_n)).into_owned();
    let h_txt = String::from_utf8_lossy(slice::from_raw_parts(h_p, h_n));
    let v_txt = String::from_utf8_lossy(slice::from_raw_parts(v_p, v_n));
    let dir = match Directivity::from_klippel_hv(&h_txt, &v_txt, &id) {
        Ok(d) => d,
        Err(e) => {
            set_err(format!("Klippel 指向性 {id} 解析失败: {e}"));
            return -1;
        }
    };
    let di_db = dir.directivity_index_db();
    with_engine(handle, |eng| {
        let idx = eng.speakers.len() as i32;
        eng.speakers.push(SpeakerSpec {
            id,
            main_dir: dir,
            sub_std_dir: None,
            sub_cardioid_dir: None,
            preamp_db,
            acoustic_height_m,
            di_db,
        });
        idx
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub unsafe extern "C" fn rart_register_speaker_line_array(
    handle: u32,
    id_p: *const u8, id_n: usize,
    main_p: *const u8, main_n: usize,
    sub_std_p: *const u8, sub_std_n: usize,
    sub_card_p: *const u8, sub_card_n: usize,
    preamp_db: f64,
) -> i32 {
    let id = String::from_utf8_lossy(slice::from_raw_parts(id_p, id_n)).into_owned();
    let main_txt = String::from_utf8_lossy(slice::from_raw_parts(main_p, main_n));
    let std_txt = String::from_utf8_lossy(slice::from_raw_parts(sub_std_p, sub_std_n));
    let card_txt = String::from_utf8_lossy(slice::from_raw_parts(sub_card_p, sub_card_n));
    let main_dir = match Directivity::from_json(&main_txt) {
        Ok(d) => d,
        Err(e) => {
            set_err(format!("线阵主指向性 {id} 解析失败: {e}"));
            return -1;
        }
    };
    let sub_std_dir = match Directivity::from_json(&std_txt) {
        Ok(d) => d,
        Err(e) => {
            set_err(format!("标准超低指向性 {id} 解析失败: {e}"));
            return -1;
        }
    };
    let sub_cardioid_dir = match Directivity::from_json(&card_txt) {
        Ok(d) => d,
        Err(e) => {
            set_err(format!("心形超低指向性 {id} 解析失败: {e}"));
            return -1;
        }
    };
    let di_db = main_dir.directivity_index_db();
    with_engine(handle, |eng| {
        let idx = eng.speakers.len() as i32;
        eng.speakers.push(SpeakerSpec {
            id,
            main_dir,
            sub_std_dir: Some(sub_std_dir),
            sub_cardioid_dir: Some(sub_cardioid_dir),
            preamp_db,
            acoustic_height_m: LINE_ARRAY_MIN_TRIM_M as f64,
            di_db,
        });
        idx
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub unsafe extern "C" fn rart_set_track_stereo(
    handle: u32,
    left_p: *const f32,
    right_p: *const f32,
    n_samples: usize,
    track_fs: f64,
) -> i32 {
    if n_samples == 0 || left_p.is_null() || right_p.is_null() {
        return -1;
    }
    let raw_l = slice::from_raw_parts(left_p, n_samples);
    let raw_r = slice::from_raw_parts(right_p, n_samples);
    with_engine(handle, |eng| {
        let tl = if (track_fs - eng.fs).abs() > 0.5 {
            resample_mono(raw_l, track_fs, eng.fs)
        } else {
            raw_l.to_vec()
        };
        let tr = if (track_fs - eng.fs).abs() > 0.5 {
            resample_mono(raw_r, track_fs, eng.fs)
        } else {
            raw_r.to_vec()
        };
        let n = tl.len().min(tr.len());
        let tm: Vec<f32> = (0..n).map(|k| 0.5 * (tl[k] + tr[k])).collect();
        eng.track_l = tl;
        eng.track_r = tr;
        eng.track_mono = tm;
        eng.play_pos = 0;
        0
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn rart_configure_stage(
    handle: u32,
    speaker_idx: usize,
    layout_mode: u32,
    spacing_m: f32,
    toe_in_deg: f32,
    sub_cardioid: u32,
    crossover_hz: f32,
    sub_trim_db: f32,
    hf_air_db: f32,
    trim_height_m: f32,
    lx: f64,
    ly: f64,
    lz: f64,
    yaw_deg: f64,
) -> i32 {
    with_engine(handle, |eng| {
        eng.stage_cfg = StageConfig {
            speaker_idx,
            layout_mode,
            spacing_m,
            toe_in_deg,
            sub_cardioid: sub_cardioid != 0,
            crossover_hz,
            sub_trim_db,
            hf_air_db,
            trim_height_m,
        };
        eng.listener_rart = [lx, ly, lz];
        if let Err(e) = eng.rebuild_engine(yaw_deg, 0.085) {
            set_err(e);
            return -1;
        }
        #[derive(Serialize)]
        struct StageReply<'a> {
            placements: &'a [PlacementInfo],
            sub_delay_ms: f64,
            di_db: [f64; 6],
            preamp_db: f64,
            n_sources: usize,
        }
        let spk = &eng.speakers[eng.stage_cfg.speaker_idx];
        let json = serde_json::to_vec(&StageReply {
            placements: &eng.placements,
            sub_delay_ms: eng.last_sub_delay_ms,
            di_db: spk.di_db,
            preamp_db: spk.preamp_db,
            n_sources: eng.n_sources,
        })
        .unwrap_or_default();
        set_result_bytes(json);
        0
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn rart_update_listener(
    handle: u32,
    lx: f64,
    ly: f64,
    lz: f64,
    yaw_deg: f64,
    rebuild_early: u32,
) -> i32 {
    with_engine(handle, |eng| {
        eng.listener_rart = [lx, ly, lz];
        if let Some(e) = eng.engine.as_mut() {
            e.update_listener_live([lx, ly, lz]);
        }
        if rebuild_early != 0 {
            if let Err(e) = eng.rebuild_engine(yaw_deg, 0.110) {
                set_err(e);
                return -1;
            }
        }
        0
    })
    .unwrap_or(-1)
}

/// 供后台 Web Worker 调用：离线计算新听点的早期反射快照（JSON 写入 LAST_RESULT），零音频线程阻塞。
#[no_mangle]
pub extern "C" fn rart_compute_early_snapshot(
    handle: u32,
    lx: f64,
    ly: f64,
    lz: f64,
) -> i32 {
    with_engine(handle, |eng| {
        eng.listener_rart = [lx, ly, lz];
        let Some(e) = eng.engine.as_ref() else {
            return -1;
        };
        let snap = e.compute_early_move_snapshot(&eng.cache, [lx, ly, lz]);
        let json = serde_json::to_vec(&snap).unwrap_or_default();
        set_result_bytes(json);
        0
    })
    .unwrap_or(-1)
}

/// 供 AudioWorklet 音频线程调用：原位超轻量应用早期反射快照（< 20 µs，零射线追踪/零 FDN/零 FFT 分配）。
/// 若当前仍在交叉淡化中则单槽暂存待淡化结束当块无缝衔接，杜绝中途咔哒与音频线程欠载。
#[no_mangle]
pub unsafe extern "C" fn rart_apply_early_snapshot(
    handle: u32,
    json_p: *const u8,
    json_n: usize,
) -> i32 {
    if json_p.is_null() || json_n == 0 {
        return -1;
    }
    let raw = slice::from_raw_parts(json_p, json_n);
    let snap: EarlyMoveSnapshot = match serde_json::from_slice(raw) {
        Ok(s) => s,
        Err(e) => {
            set_err(format!("早期快照解析失败: {e}"));
            return -1;
        }
    };
    with_engine(handle, |eng| {
        let Some(e) = eng.engine.as_mut() else {
            return -1;
        };
        if !matches!(eng.swap, SwapState::None) || e.is_early_fading() {
            eng.pending_early = Some(snap);
            return 0;
        }
        if e.apply_early_move_snapshot(&snap, 0.110) {
            eng.swaps_completed += 1;
            0
        } else {
            -1
        }
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn rart_out_l_ptr(handle: u32) -> *const f32 {
    with_engine(handle, |eng| eng.out_l.as_ptr()).unwrap_or(std::ptr::null())
}

#[no_mangle]
pub extern "C" fn rart_out_r_ptr(handle: u32) -> *const f32 {
    with_engine(handle, |eng| eng.out_r.as_ptr()).unwrap_or(std::ptr::null())
}

#[no_mangle]
pub extern "C" fn rart_process_block(
    handle: u32,
    yaw_deg: f64,
    pitch_deg: f64,
    roll_deg: f64,
    gain_db: f32,
    playing: u32,
    ping_cmd: u32,
) -> i32 {
    with_engine(handle, |eng| {
        eng.process_block(yaw_deg, pitch_deg, roll_deg, gain_db, playing != 0, ping_cmd);
        0
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn rart_get_stats_json(handle: u32) -> i32 {
    with_engine(handle, |eng| {
        #[derive(Serialize)]
        struct StatsJson {
            peak_dbfs: f32,
            rms_l_dbfs: f32,
            rms_r_dbfs: f32,
            ild_db: f32,
            sub_delay_ms: f64,
            swaps: u64,
            n_sources: usize,
            t60: [f64; 6],
            volume_m3: f64,
            n_tris: usize,
        }
        let to_db = |v: f32| -> f32 { 20.0 * v.max(1e-6).log10() };
        let rms_l = eng.ema_pow_l.max(0.0).sqrt();
        let rms_r = eng.ema_pow_r.max(0.0).sqrt();
        let l_db = to_db(rms_l);
        let r_db = to_db(rms_r);
        let json = serde_json::to_vec(&StatsJson {
            peak_dbfs: to_db(eng.peak_lin),
            rms_l_dbfs: l_db,
            rms_r_dbfs: r_db,
            ild_db: l_db - r_db,
            sub_delay_ms: eng.last_sub_delay_ms,
            swaps: eng.swaps_completed,
            n_sources: eng.n_sources,
            t60: eng.t60_summary,
            volume_m3: eng.bundle.topology.volume_m3,
            n_tris: eng.bundle.geometry.num_triangles(),
        })
        .unwrap_or_default();
        set_result_bytes(json);
        0
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn rart_run_benchmark(handle: u32, n_blocks: usize) -> f64 {
    with_engine(handle, |eng| {
        let mut checksum = 0.0f64;
        for i in 0..n_blocks {
            let yaw = 180.0 + (i as f64) * 1.25;
            eng.process_block(yaw, 0.0, 0.0, -1.0, true, 0);
            checksum += (eng.out_l[0] as f64).abs() + (eng.out_r[64] as f64).abs();
        }
        checksum
    })
    .unwrap_or(-1.0)
}

#[no_mangle]
pub extern "C" fn rart_export_room_mesh_json(handle: u32) -> i32 {
    with_engine(handle, |eng| {
        let s = eng.export_room_mesh_json();
        set_result_bytes(s.into_bytes());
        0
    })
    .unwrap_or(-1)
}

#[no_mangle]
pub extern "C" fn rart_floor_z_at(handle: u32, x: f64, y: f64, max_z: f64) -> f64 {
    with_engine(handle, |eng| {
        floor_z_below(&eng.bundle, x, y, max_z).unwrap_or(f64::NAN)
    })
    .unwrap_or(f64::NAN)
}

/// 真实 3D 网格胶囊碰撞 + 贴墙滑动 + 楼梯/二层看台爬升（结果写入 LAST_RESULT JSON `[x, y, foot_z]`）。
#[no_mangle]
pub extern "C" fn rart_try_move_listener(
    handle: u32,
    cur_x: f64,
    cur_y: f64,
    cur_foot_z: f64,
    target_x: f64,
    target_y: f64,
) -> i32 {
    with_engine(handle, |eng| {
        let next = try_move_on_mesh(&eng.bundle, cur_x, cur_y, cur_foot_z, target_x, target_y);
        let json = serde_json::to_vec(&next).unwrap_or_default();
        set_result_bytes(json);
        0
    })
    .unwrap_or(-1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn wasm_abi_end_to_end_cr4_line_array_and_mesh_export() {
        let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../web/assets");
        let bdir = assets.join("cr4_v2.sabundle");
        let manifest = std::fs::read(bdir.join("manifest.json")).unwrap();
        let patches = std::fs::read(bdir.join("patches.bin")).unwrap();
        let mats = std::fs::read(bdir.join("materials.json")).unwrap();
        let poles = std::fs::read(bdir.join("poles.json")).unwrap();
        let topo = std::fs::read(bdir.join("topology.json")).unwrap();
        let hrtf = std::fs::read(assets.join("sadie2_d1_az30_el15.sahrf")).unwrap();

        let h = unsafe {
            rart_create(
                manifest.as_ptr(), manifest.len(),
                patches.as_ptr(), patches.len(),
                mats.as_ptr(), mats.len(),
                poles.as_ptr(), poles.len(),
                topo.as_ptr(), topo.len(),
                hrtf.as_ptr(), hrtf.len(),
                48000.0,
            )
        };
        assert!(h > 0, "rart_create 失败");

        let vtx = assets.join("speakers/jbl_vtx_a8_b18_array");
        let main_j = std::fs::read(vtx.join("directivity.json")).unwrap();
        let std_j = std::fs::read(vtx.join("sub_standard.json")).unwrap();
        let card_j = std::fs::read(vtx.join("sub_cardioid.json")).unwrap();
        let id = b"jbl_vtx_a8_b18_array";
        let spk_idx = unsafe {
            rart_register_speaker_line_array(
                h,
                id.as_ptr(), id.len(),
                main_j.as_ptr(), main_j.len(),
                std_j.as_ptr(), std_j.len(),
                card_j.as_ptr(), card_j.len(),
                0.0,
            )
        };
        assert_eq!(spk_idx, 1);

        let rc = rart_configure_stage(
            h, spk_idx as usize, 0, 13.5, 6.0, 1, 80.0, 2.0, 1.5, 3.25,
            8.5, 0.0, 1.011, 180.0,
        );
        assert_eq!(rc, 0);

        let ck = rart_run_benchmark(h, 40);
        assert!(ck > 0.0 && ck.is_finite(), "基准输出异常: {ck}");

        assert_eq!(rart_export_room_mesh_json(h), 0);
        let mesh_len = rart_result_len();
        assert!(mesh_len > 100_000, "导出网格 JSON 大小异常: {mesh_len}");
        let mesh_str = unsafe {
            std::str::from_utf8(slice::from_raw_parts(rart_result_ptr(), mesh_len)).unwrap()
        };
        assert!(mesh_str.contains("\"stage_back_wall\":{\"center_bevy\""), "未导出 stage_back_wall 平面");
        // 验证舞台中央后墙贴图严格位于前悬奶油声学面板（x = -6.325 -> z_bevy = 6.325）前方而非夹层后方
        let export_val: serde_json::Value = serde_json::from_str(mesh_str).unwrap();
        let sbw = &export_val["stage_back_wall"];
        let sbw_z_bevy = sbw["center_bevy"][2].as_f64().unwrap();
        println!("STAGE_BACK_WALL_CENTER_BEVY: {:?}", sbw["center_bevy"]);
        assert!(
            sbw_z_bevy < 6.31,
            "stage_back_wall z_bevy={sbw_z_bevy:.3} 埋入了前悬面板 (6.325) 后方！"
        );

        // 验证真实网格漫游：从左侧楼梯 [-0.34, -11.5, 1.75] 一路走上二层看台（无空气墙、不被推落）
        let mut px = -0.34f64;
        let mut py = -11.5f64;
        let mut pfz = 1.75f64;
        for _ in 0..320 {
            // 沿楼梯斜向 +X、微向外壁贴墙上行（每步 0.08 m）
            assert_eq!(rart_try_move_listener(h, px, py, pfz, px + 0.08, py - 0.015), 0);
            let res: [f64; 3] = serde_json::from_slice(unsafe {
                slice::from_raw_parts(rart_result_ptr(), rart_result_len())
            })
            .unwrap();
            px = res[0];
            py = res[1];
            pfz = res[2];
        }
        println!("STAIR_CLIMB_END: x={px:.2}, y={py:.2}, foot_z={pfz:.2}");
        assert!(px > 16.0 && pfz > 5.0, "沿侧楼梯应能顺利登顶二层看台，实际止步于 ({px:.2}, {py:.2}, z={pfz:.2})");

        // 验证真实外墙碰撞有效（无法穿透外墙跑到 y = -18）
        let mut wx = 8.5f64;
        let mut wy = 0.0f64;
        let mut wfz = -0.14f64;
        for _ in 0..260 {
            assert_eq!(rart_try_move_listener(h, wx, wy, wfz, wx, wy - 0.10), 0);
            let res: [f64; 3] = serde_json::from_slice(unsafe {
                slice::from_raw_parts(rart_result_ptr(), rart_result_len())
            })
            .unwrap();
            wx = res[0];
            wy = res[1];
            wfz = res[2];
        }
        println!("WALL_STOP_TEST: x={wx:.2}, y={wy:.2}, foot_z={wfz:.2}");
        assert!(wy > -14.5, "外墙碰撞失效，穿透到了 y={wy:.2}");

        // 测量新方案：后台 Worker compute_early_snapshot + AudioWorklet 原位 apply_early_snapshot
        let t_comp = std::time::Instant::now();
        assert_eq!(rart_compute_early_snapshot(h, 8.75, 0.15, 1.011), 0);
        let comp_ms = t_comp.elapsed().as_secs_f64() * 1000.0;
        let snap_bytes = unsafe {
            slice::from_raw_parts(rart_result_ptr(), rart_result_len()).to_vec()
        };
        assert!(snap_bytes.len() > 200 && snap_bytes.len() < 40_000, "快照体积异常: {}", snap_bytes.len());

        // 第一次 apply（可能含 BandHistory 一次性 200ms 预扩容）
        let t_apply1 = std::time::Instant::now();
        assert_eq!(unsafe { rart_apply_early_snapshot(h, snap_bytes.as_ptr(), snap_bytes.len()) }, 0);
        let apply1_us = t_apply1.elapsed().as_secs_f64() * 1e6;

        // 跑完 110ms 淡化后再测稳态 apply 耗时
        for _ in 0..45 {
            rart_process_block(h, 180.0, 0.0, 0.0, -1.0, 1, 0);
        }
        assert_eq!(rart_compute_early_snapshot(h, 9.05, 0.25, 1.011), 0);
        let snap2 = unsafe { slice::from_raw_parts(rart_result_ptr(), rart_result_len()).to_vec() };
        let t_apply2 = std::time::Instant::now();
        assert_eq!(unsafe { rart_apply_early_snapshot(h, snap2.as_ptr(), snap2.len()) }, 0);
        let apply2_us = t_apply2.elapsed().as_secs_f64() * 1e6;

        // 测试波形连续性（含淡化中途到达新快照自动排队无缝衔接）
        let mut prev_l = 0.0f32;
        let mut prev_r = 0.0f32;
        let mut max_jump_normal = 0.0f32;
        let mut max_jump_swap = 0.0f32;
        for blk in 0..95 {
            if blk == 15 {
                // 淡化中途再塞入一份快照 -> 应自动进 pending_early 零跳变
                assert_eq!(unsafe { rart_apply_early_snapshot(h, snap_bytes.as_ptr(), snap_bytes.len()) }, 0);
            }
            rart_process_block(h, 180.0, 0.0, 0.0, -1.0, 1, 0);
            let ol = unsafe { slice::from_raw_parts(rart_out_l_ptr(h), BLOCK) };
            let or = unsafe { slice::from_raw_parts(rart_out_r_ptr(h), BLOCK) };
            let mut blk_max = 0.0f32;
            for k in 0..BLOCK {
                blk_max = blk_max.max((ol[k] - prev_l).abs()).max((or[k] - prev_r).abs());
                prev_l = ol[k];
                prev_r = or[k];
            }
            if blk > 2 && blk < 15 {
                max_jump_normal = max_jump_normal.max(blk_max);
            } else if blk >= 15 {
                max_jump_swap = max_jump_swap.max(blk_max);
            }
        }
        println!(
            "FAST_EARLY: worker_compute={comp_ms:.2} ms ({} B) | worklet_apply_first={apply1_us:.1} us | worklet_apply_steady={apply2_us:.1} us | jump normal={max_jump_normal:.5} swap={max_jump_swap:.5}",
            snap_bytes.len()
        );
        assert!(apply2_us < 400.0, "AudioWorklet 原位早反切换耗时过高: {apply2_us:.1} us");
        assert!(max_jump_swap < max_jump_normal * 2.5 + 0.01, "原位早反切换存在异常波形跳变: {max_jump_swap} vs {max_jump_normal}");
    }
}
