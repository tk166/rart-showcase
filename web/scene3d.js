import * as THREE from "./vendor/three.module.min.js";

// Strict SO(3) RART Z-up (+X front, +Y left, +Z up) -> Three.js / Bevy Y-up (+X right, +Y up, -Z front)
export function rartToThree(p) {
  return new THREE.Vector3(-p[1], p[2], -p[0]);
}

export function threeToRart(v) {
  return [-v.z, -v.x, v.y];
}

function makeSeamlessTerrazzoTexture() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const hash2 = (x, y) => {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.547;
    return Math.abs(h - Math.floor(h));
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = 0.5 + 0.25 * Math.sin(u * Math.PI * 4) * Math.cos(v * Math.PI * 4);
      const speck = hash2(Math.floor(u * 96), Math.floor(v * 96));
      let chip = 0;
      if (speck > 0.91) chip = 0.14;
      else if (speck < 0.07) chip = -0.08;
      const val = Math.max(0, Math.min(1, 0.34 + 0.05 * n + chip));
      const o = (y * size + x) * 4;
      d[o] = Math.round(val * 1.02 * 255);
      d[o + 1] = Math.round(val * 1.04 * 255);
      d[o + 2] = Math.round(val * 1.00 * 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

const PBR_TINTS = {
  parquet: { color: 0xfaf0e0, rough: 0.92 },
  wood_slats: { color: 0xfff5eb, rough: 0.95 },
  velvet_seating: { color: 0xd6c7cc, rough: 1.0 },
  brick: { color: 0xfffaf2, rough: 0.96 },
  acoustic_panels: { color: 0xfffcf5, rough: 0.95 },
  concrete: { color: 0xf5f5f2, rough: 0.96 },
};

export class Cr4Scene3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0b0e);
    this.scene.fog = new THREE.FogExp2(0x12100f, 0.0085);

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.08, 120);
    this.camera.rotation.order = "YXZ";

    this.speakerGroup = new THREE.Group();
    this.gizmoGroup = new THREE.Group();
    this.seatMeshes = [];
    this.scene.add(this.speakerGroup);
    this.scene.add(this.gizmoGroup);

    window.addEventListener("resize", () => this.resize());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setFov(fovDeg) {
    this.camera.fov = fovDeg;
    this.camera.updateProjectionMatrix();
  }

  setGizmosVisible(visible) {
    this.gizmoGroup.visible = visible;
    for (const m of this.seatMeshes) m.visible = visible;
  }

  buildRoom(roomExport, loadedTextures, seats) {
    const matCache = new Map();
    const terrazzoTex = makeSeamlessTerrazzoTexture();

    const getMaterial = (slot) => {
      if (matCache.has(slot)) return matCache.get(slot);
      let mat;
      if (slot === "glass") {
        mat = new THREE.MeshStandardMaterial({
          color: 0x628fb0,
          roughness: 0.14,
          metalness: 0.15,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
        });
      } else if (slot === "linoleum") {
        mat = new THREE.MeshStandardMaterial({
          map: terrazzoTex,
          roughness: 0.56,
          metalness: 0.04,
          side: THREE.DoubleSide,
        });
      } else if (loadedTextures.pbr[slot]) {
        const pack = loadedTextures.pbr[slot];
        const cfg = PBR_TINTS[slot] || { color: 0xffffff, rough: 0.95 };
        mat = new THREE.MeshStandardMaterial({
          color: cfg.color,
          map: pack.albedo,
          normalMap: pack.normal,
          roughnessMap: pack.arm,
          metalnessMap: pack.arm,
          aoMap: pack.arm,
          aoMapIntensity: 0.65,
          roughness: cfg.rough,
          metalness: 1.0,
          side: THREE.DoubleSide,
        });
      } else {
        mat = new THREE.MeshStandardMaterial({
          color: 0xbab3a6,
          roughness: 0.82,
          side: THREE.DoubleSide,
        });
      }
      matCache.set(slot, mat);
      return mat;
    };

    for (const part of roomExport.parts) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(part.positions);
      const nrm = new Float32Array(part.normals);
      const uv = new Float32Array(part.uvs);
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geo.setAttribute("uv2", new THREE.BufferAttribute(uv, 2));
      const mesh = new THREE.Mesh(geo, getMaterial(part.slot));
      mesh.receiveShadow = true;
      mesh.castShadow = part.slot === "parquet" || part.slot === "wood_slats";
      this.scene.add(mesh);
    }

    // Flush Left & Right Wall Architectural Signage Murals
    const spawnMural = (wall, tex) => {
      if (!wall || !tex) return;
      const c = new THREE.Vector3(...wall.center_bevy);
      const n = new THREE.Vector3(...wall.normal_bevy).normalize();
      const right = new THREE.Vector3(...wall.right_bevy).normalize();
      const up = n.clone().cross(right).normalize();
      const hw = wall.width_m * 0.5;
      const hh = wall.height_m * 0.5;

      const tl = c.clone().addScaledVector(right, -hw).addScaledVector(up, hh);
      const tr = c.clone().addScaledVector(right, hw).addScaledVector(up, hh);
      const br = c.clone().addScaledVector(right, hw).addScaledVector(up, -hh);
      const bl = c.clone().addScaledVector(right, -hw).addScaledVector(up, -hh);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute([
        tl.x, tl.y, tl.z,
        tr.x, tr.y, tr.z,
        br.x, br.y, br.z,
        bl.x, bl.y, bl.z,
      ], 3));
      geo.setAttribute("normal", new THREE.Float32BufferAttribute([
        n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z,
      ], 3));
      // Three.js flipY=true default: v=1 is TOP of PNG, v=0 is BOTTOM of PNG
      geo.setAttribute("uv", new THREE.Float32BufferAttribute([
        0, 1,
        1, 1,
        1, 0,
        0, 0,
      ], 2));
      geo.setIndex([3, 2, 1, 3, 1, 0]);

      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        roughness: 0.72,
        metalness: 0.08,
        emissive: new THREE.Color(0x3a362e),
        emissiveMap: tex,
        emissiveIntensity: 0.42,
        depthWrite: false,
      });
      this.scene.add(new THREE.Mesh(geo, mat));
    };

    spawnMural(roomExport.left_wall, loadedTextures.wallLeft);
    spawnMural(roomExport.right_wall, loadedTextures.wallRight);
    spawnMural(roomExport.stage_back_wall, loadedTextures.wallStageCenter);

    this._buildLighting();
    this._buildSeatMarkers(seats);
  }

  _buildLighting() {
    // Warm concert hall hemisphere + ceiling array + stage key spots + side wall washers
    this.scene.add(new THREE.HemisphereLight(0xfff1dc, 0x3b332c, 0.95));

    const stageSpotL = new THREE.SpotLight(0xffe7c2, 190, 38, Math.PI * 0.34, 0.55, 1.5);
    stageSpotL.position.set(5.0, 10.5, -4.5);
    stageSpotL.target.position.set(3.5, 0.8, 0.2);
    stageSpotL.castShadow = true;
    stageSpotL.shadow.mapSize.set(1024, 1024);
    this.scene.add(stageSpotL, stageSpotL.target);

    const stageSpotR = new THREE.SpotLight(0xffe7c2, 190, 38, Math.PI * 0.34, 0.55, 1.5);
    stageSpotR.position.set(-5.0, 10.5, -4.5);
    stageSpotR.target.position.set(-3.5, 0.8, 0.2);
    this.scene.add(stageSpotR, stageSpotR.target);

    // Warm hall ceiling lights + architectural wall washers illuminating left/right murals
    const pts = [
      [0.0, 9.8, -5.0, 0xfff0d8, 120, 30],
      [0.0, 10.2, -13.0, 0xffe9cc, 110, 32],
      [9.5, 8.6, -4.2, 0xffeed6, 95, 22],   // Left mural washer (+X Three = -Y RART)
      [-9.5, 8.6, -4.2, 0xffeed6, 95, 22],  // Right mural washer (-X Three = +Y RART)
      [0.0, 6.5, 3.5, 0xffe4bd, 95, 22],    // Stage rear warm fill
    ];
    for (const [x, y, z, col, intensity, dist] of pts) {
      const l = new THREE.PointLight(col, intensity, dist, 1.5);
      l.position.set(x, y, z);
      this.scene.add(l);
    }
  }

  _buildSeatMarkers(seats) {
    for (const s of seats) {
      const p = rartToThree(s.pos || s.pos_rart);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.32, 0.44, 32),
        new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p.x, p.y + 0.06, p.z);
      ring.userData.seatId = s.id;
      this.scene.add(ring);
      this.seatMeshes.push(ring);
    }
  }

  updateSeatHighlights(seatedIdx, nearestIdx) {
    this.seatMeshes.forEach((m, i) => {
      if (i === seatedIdx) m.material.color.setHex(0x4ade80);
      else if (i === nearestIdx) m.material.color.setHex(0xfacc15);
      else m.material.color.setHex(0x22d3ee);
    });
  }

  rebuildSpeakers(placements, speakerKind, grilleStyle, subCardioid, listenerRart) {
    while (this.speakerGroup.children.length) this.speakerGroup.remove(this.speakerGroup.children[0]);
    while (this.gizmoGroup.children.length) this.gizmoGroup.remove(this.gizmoGroup.children[0]);

    const matCabBlack = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.62, metalness: 0.18 });
    const matGrille = new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.85, metalness: 0.35 });
    const matWalnut = new THREE.MeshStandardMaterial({ color: 0x5c361e, roughness: 0.48, metalness: 0.05 });
    const matBlue = new THREE.MeshStandardMaterial({ color: 0x194885, roughness: 0.55, metalness: 0.05 });
    const matWhiteCone = new THREE.MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.72, metalness: 0.02 });
    const matSteel = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.35, metalness: 0.85 });
    const matOrange = new THREE.MeshStandardMaterial({ color: 0xd9581a, roughness: 0.88 });
    const matGold = new THREE.MeshStandardMaterial({ color: 0xd9a84e, roughness: 0.3, metalness: 0.85 });

    const eyeThree = rartToThree(listenerRart);

    for (const pl of placements) {
      const base = rartToThree(pl.floor_pos_rart);
      const ac = rartToThree(pl.acoustic_pos_rart);
      const aimHoriz = rartToThree([pl.aim_rart[0], pl.aim_rart[1], 0]).normalize();
      const root = new THREE.Group();
      root.position.copy(base);
      // Local +Z faces aimHoriz
      root.lookAt(base.clone().add(aimHoriz));

      if (pl.role === "line_array_top") {
        // 6× JBL VTX A8 J-curved flown line array + bumper + dual hoist chains
        const trimH = Math.max(3.25, pl.acoustic_pos_rart[2] - pl.floor_pos_rart[2]);
        const splays = [0, 0.5, 1.0, 2.0, 3.0, 4.0];
        let cumDeg = 5.0;
        const startY = trimH + 0.72;
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.11, 0.74), matSteel);
        bumper.position.set(0, startY + 0.22, -0.05);
        root.add(bumper);

        // Dual steel rigging chains up to hall ceiling
        for (const sx of [-0.36, 0.36]) {
          const chainH = Math.max(1.0, 11.2 - (base.y + startY + 0.25));
          const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, chainH, 8), matSteel);
          chain.position.set(sx, startY + 0.25 + chainH * 0.5, -0.05);
          root.add(chain);
        }

        let curY = startY;
        let curZ = 0.0;
        for (let i = 0; i < 6; i++) {
          cumDeg += splays[i];
          const rad = (cumDeg * Math.PI) / 180;
          const box = new THREE.Mesh(new THREE.BoxGeometry(0.762, 0.245, 0.379), matCabBlack);
          box.position.set(0, curY, curZ);
          box.rotation.x = rad;
          box.castShadow = true;
          root.add(box);
          const front = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.21, 0.018), matGrille);
          front.position.set(0, 0, 0.192);
          box.add(front);
          curY -= 0.255 * Math.cos(rad);
          curZ -= 0.255 * Math.sin(rad);
        }
      } else if (pl.role === "subwoofer_stack") {
        // 2× JBL VTX B18 stacked ground subs (bottom reversed when Cardioid)
        for (let idx = 0; idx < 2; idx++) {
          const sub = new THREE.Mesh(new THREE.BoxGeometry(0.762, 0.548, 0.892), matCabBlack);
          sub.position.set(0, 0.28 + idx * 0.562, 0);
          sub.castShadow = true;
          const faceZ = (idx === 0 && subCardioid) ? -0.45 : 0.45;
          const grille = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.48, 0.02), matGrille);
          grille.position.set(0, 0, faceZ);
          sub.add(grille);
          const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.01), matOrange);
          badge.position.set(0, -0.18, faceZ + (faceZ > 0 ? 0.012 : -0.012));
          sub.add(badge);
          root.add(sub);
        }
      } else if (speakerKind === "jbl_4367") {
        // JBL 4367 Studio Monitor: 0.56 × 0.941 × 0.425 m
        const cab = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.94, 0.425), matWalnut);
        cab.position.set(0, 0.51, 0);
        cab.castShadow = true;
        root.add(cab);
        const baffle = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.89, 0.015), matBlue);
        baffle.position.set(0, 0, 0.212);
        cab.add(baffle);
        const horn = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.30, 0.04), matCabBlack);
        horn.position.set(0, 0.24, 0.218);
        cab.add(horn);
        const woofer = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.025, 28), matGrille);
        woofer.rotation.x = Math.PI / 2;
        woofer.position.set(0, -0.17, 0.218);
        cab.add(woofer);
      } else if (speakerKind === "jbl_l100_classic_mkii") {
        // JBL L100 Classic MKII on 7° JS-120 stand
        const stand = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.22, 0.34), matCabBlack);
        stand.position.set(0, 0.11, 0);
        root.add(stand);
        const tilt = new THREE.Group();
        tilt.position.set(0, 0.22, 0);
        tilt.rotation.x = -7 * Math.PI / 180;
        const cab = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.636, 0.372), matWalnut);
        cab.position.set(0, 0.318, 0);
        cab.castShadow = true;
        tilt.add(cab);
        if (grilleStyle === "exposed") {
          const baf = new THREE.Mesh(new THREE.BoxGeometry(0.355, 0.60, 0.015), matCabBlack);
          baf.position.set(0, 0, 0.184);
          cab.add(baf);
          const w = new THREE.Mesh(new THREE.CylinderGeometry(0.142, 0.142, 0.02, 24), matWhiteCone);
          w.rotation.x = Math.PI / 2;
          w.position.set(0, -0.12, 0.194);
          cab.add(w);
          const m = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.02, 20), matGrille);
          m.rotation.x = Math.PI / 2;
          m.position.set(-0.07, 0.12, 0.194);
          cab.add(m);
          const tw = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.02, 16), matSteel);
          tw.rotation.x = Math.PI / 2;
          tw.position.set(0.08, 0.17, 0.194);
          cab.add(tw);
        } else {
          const gMat = grilleStyle === "orange" ? matOrange : matGrille;
          const foam = new THREE.Mesh(new THREE.BoxGeometry(0.358, 0.60, 0.035), gMat);
          foam.position.set(0, 0, 0.195);
          cab.add(foam);
        }
        root.add(tilt);
      } else {
        // Omni Dodecahedron measurement sphere
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 1.24, 12), matSteel);
        pole.position.set(0, 0.62, 0);
        root.add(pole);
        const orb = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.17, 1),
          new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0x7c4a08, roughness: 0.3, metalness: 0.65 })
        );
        orb.position.set(0, 1.38, 0);
        root.add(orb);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.012, 10, 32), matGold);
        ring.position.set(0, 1.38, 0);
        ring.rotation.x = Math.PI / 2;
        root.add(ring);
      }

      this.speakerGroup.add(root);

      // Acoustic aim arrow & sightline gizmo
      const aimVec = rartToThree(pl.aim_rart).normalize();
      const arrow = new THREE.ArrowHelper(aimVec, ac, 2.2, 0x47e1ff, 0.35, 0.18);
      this.gizmoGroup.add(arrow);
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        eyeThree.clone().add(new THREE.Vector3(0, -0.22, 0)),
        ac,
      ]);
      const line = new THREE.Line(
        lineGeo,
        new THREE.LineBasicMaterial({ color: 0xfaaa40, transparent: true, opacity: 0.35 })
      );
      this.gizmoGroup.add(line);
    }
  }

  setCameraFromRart(eyeRart, yawRad, pitchRad) {
    const pos = rartToThree(eyeRart);
    this.camera.position.copy(pos);
    // RART yaw=0 looks +X_rart (-Z_three); +yaw turns left (+Y rotation in Three.js);
    // RART pitch>0 tilts down (-X rotation in Three.js)
    this.camera.rotation.y = yawRad;
    this.camera.rotation.x = -pitchRad;
    this.camera.rotation.z = 0;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
