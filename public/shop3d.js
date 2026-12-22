import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const VANTAGES = {
  front: { pos: [0, 3.1, 8.2], tgt: [0, 1.5, 0] },
  left_counter: { pos: [-2.1, 2.2, 4.4], tgt: [-2.1, 1.2, 0.2] },
  ladi: { pos: [-2.0, 2.1, 2.6], tgt: [-2.1, 2.0, -1.2] },
  right_fridge: { pos: [2.4, 2.0, 4.5], tgt: [2.1, 1.3, -0.4] }
};

export class ArifShop3D {
  constructor(canvas, onPickProduct) {
    this.canvas = canvas;
    this.onPickProduct = onPickProduct;
    this.pickables = [];
    this.fanGroup = null;
    this.flight = null;
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches || false;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#dbece3");
    this.scene.fog = new THREE.Fog("#dbece3", 12, 32);

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 80);
    this.camera.position.set(...VANTAGES.front.pos);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 2.0;
    this.controls.maxDistance = 14.0;
    this.controls.target.set(...VANTAGES.front.tgt);
    this.controls.update();

    this.setupLights();
    this.buildArchitecture();
    this.itemsGroup = new THREE.Group();
    this.scene.add(this.itemsGroup);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._downPos = null;
    canvas.addEventListener("pointerdown", (e) => {
      this._downPos = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!this._downPos) return;
      const dist = Math.hypot(e.clientX - this._downPos.x, e.clientY - this._downPos.y);
      if (dist < 8) this.handlePick(e);
      this._downPos = null;
    });

    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.animate();
  }

  setupLights() {
    const hemi = new THREE.HemisphereLight("#fff7e8", "#7d6b58", 0.9);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight("#fff1d6", 2.2);
    sun.position.set(5, 8, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 25;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 5;
    sun.shadow.camera.bottom = -2;
    this.scene.add(sun);

    // Warm interior bay lights
    const leftLamp = new THREE.PointLight("#ffe8b8", 2.4, 7);
    leftLamp.position.set(-2.1, 2.9, 0.2);
    const rightLamp = new THREE.PointLight("#e8f6ff", 2.2, 7);
    rightLamp.position.set(2.1, 2.9, 0.2);
    this.scene.add(leftLamp, rightLamp);
  }

  buildArchitecture() {
    const g = new THREE.Group();

    // Street ground & granite steps (matching photo 2)
    const roadMat = new THREE.MeshStandardMaterial({ color: "#8e8c87", roughness: 0.9 });
    const road = new THREE.Mesh(new THREE.BoxGeometry(16, 0.1, 10), roadMat);
    road.position.set(0, -0.05, 2.5);
    road.receiveShadow = true;
    g.add(road);

    const stepDark = new THREE.MeshStandardMaterial({ color: "#2d3136", roughness: 0.45 });
    const stepLight = new THREE.MeshStandardMaterial({ color: "#c9cbc8", roughness: 0.55 });
    for (let i = 0; i < 3; i++) {
      const st = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.15, 2.8 - i * 0.45), i % 2 === 0 ? stepDark : stepLight);
      st.position.set(0, 0.075 + i * 0.15, 2.2 - i * 0.22);
      st.receiveShadow = true;
      st.castShadow = true;
      g.add(st);
    }

    // Shop Floor (y = 0.45)
    const floorTex = canvasTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = "#dfd7c8";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#bfb5a2";
      ctx.lineWidth = 4;
      for (let x = 0; x <= w; x += 64) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, x); ctx.lineTo(w, x); ctx.stroke();
      }
    });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.08, 4.4), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.8 }));
    floor.position.set(0, 0.45, -0.2);
    floor.receiveShadow = true;
    g.add(floor);

    // Cream & yellow walls (back, left, right, divider pillar, roof)
    const wallMat = new THREE.MeshStandardMaterial({ color: "#f3e6be", roughness: 0.85 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: "#f4f5f2", roughness: 0.75 });
    const shutterMat = new THREE.MeshStandardMaterial({ color: "#686d73", roughness: 0.5, metalness: 0.4 });

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(8.8, 3.2, 0.2), wallMat);
    backWall.position.set(0, 2.05, -2.35);
    backWall.receiveShadow = true;
    g.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.2, 4.4), wallMat);
    leftWall.position.set(-4.35, 2.05, -0.2);
    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.2, 4.4), wallMat);
    rightWall.position.set(4.35, 2.05, -0.2);
    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.18, 4.6), whiteMat);
    ceiling.position.set(0, 3.65, -0.2);
    g.add(leftWall, rightWall, ceiling);

    // Center pillar + rolled shutters above both bays (from photo 2)
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 3.3, 18), new THREE.MeshStandardMaterial({ color: "#b6b1a9", roughness: 0.8 }));
    pillar.position.set(0.05, 2.1, 2.05);
    pillar.castShadow = true;
    g.add(pillar);

    for (const bx of [-2.1, 2.15]) {
      const shutter = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.42, 0.28), shutterMat);
      shutter.position.set(bx, 3.38, 1.9);
      shutter.castShadow = true;
      g.add(shutter);
    }

    // Shop Board Sign
    const signTex = canvasTex(512, 128, (ctx, w, h) => {
      ctx.fillStyle = "#075c45";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#ffdf8b";
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = "#ffdf8b";
      ctx.font = "bold 44px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("ARIF KIRANA STORE", w / 2, 78);
    });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.55, 0.08), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4 }));
    sign.position.set(0, 3.85, 2.05);
    g.add(sign);

    // LEFT BAY: Wooden counter + weighing scale + broom
    const woodTex = canvasTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = "#c98f50";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#b07639";
      for (let y = 0; y < h; y += 32) ctx.fillRect(0, y, w, 4);
    });
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.95, 0.72), new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.7 }));
    counter.position.set(-2.15, 0.96, 1.15);
    counter.castShadow = true;
    counter.receiveShadow = true;
    g.add(counter);

    // Broom leaning on center pillar
    const broom = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.05, 10), new THREE.MeshStandardMaterial({ color: "#a18a62", roughness: 0.95 }));
    broom.position.set(-0.22, 0.96, 1.75);
    broom.rotation.z = -0.14;
    g.add(broom);

    // RIGHT BAY: Red Coca-Cola Fridge + Deep Freezer + Amul Crates (from photo 2)
    const fridgeBody = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.05, 0.82), new THREE.MeshStandardMaterial({ color: "#c9182b", roughness: 0.35 }));
    fridgeBody.position.set(3.45, 1.5, -1.35);
    fridgeBody.castShadow = true;
    g.add(fridgeBody);

    const fridgeGlass = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.48, 0.06),
      new THREE.MeshPhysicalMaterial({ color: "#dff6ff", roughness: 0.12, transmission: 0.55, transparent: true, opacity: 0.75, emissive: "#b8ebff", emissiveIntensity: 0.35 })
    );
    fridgeGlass.position.set(3.45, 1.62, -0.92);
    g.add(fridgeGlass);

    const freezer = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.88, 0.75), new THREE.MeshStandardMaterial({ color: "#f2f4f7", roughness: 0.4 }));
    freezer.position.set(1.75, 0.92, -1.35);
    freezer.castShadow = true;
    g.add(freezer);

    // Stacked blue & yellow Amul crates in right bay
    const crateColors = ["#1565c0", "#f9a825", "#1565c0"];
    crateColors.forEach((col, i) => {
      const cr = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.25, 0.44), new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 }));
      cr.position.set(1.45, 0.61 + i * 0.26, 0.55);
      cr.castShadow = true;
      g.add(cr);
    });

    // Ceiling fan (rotates gently unless reducedMotion)
    this.fanGroup = new THREE.Group();
    this.fanGroup.position.set(-2.1, 3.4, -0.4);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.12, 16), new THREE.MeshStandardMaterial({ color: "#3d2e26", roughness: 0.4 }));
    this.fanGroup.add(hub);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.02, 0.16), new THREE.MeshStandardMaterial({ color: "#4a372c", roughness: 0.5 }));
      const a = (i * Math.PI * 2) / 3;
      blade.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
      blade.rotation.y = -a;
      this.fanGroup.add(blade);
    }
    g.add(this.fanGroup);

    // Background hanging decorative ladi rods
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 3.6, 8), new THREE.MeshStandardMaterial({ color: "#4a5568", metalness: 0.7 }));
    rod.rotation.z = Math.PI / 2;
    rod.position.set(-2.1, 3.0, -1.6);
    g.add(rod);

    this.scene.add(g);
  }

  // Render PostgreSQL products inside their real zones in the 3D twin
  updateProducts(products) {
    while (this.itemsGroup.children.length) {
      this.itemsGroup.remove(this.itemsGroup.children[0]);
    }
    this.pickables = [];

    const byZone = { ladi: [], counter_jar: [], fridge: [], crate: [], shelf: [] };
    products.slice(0, 120).forEach((p) => {
      const z = byZone[p.zone] ? p.zone : "shelf";
      byZone[z].push(p);
    });

    const addItemMesh = (p, x, y, z, shape) => {
      const unitIn = p.buyPackPaise / p.packQty;
      const isLoss = (p.sellPaise - unitIn) < 0;
      const isLow = p.stock <= p.lowStockLevel;
      const statusCol = isLoss ? "#b42318" : (isLow ? "#b54708" : "#067647");

      const lblTex = canvasTex(128, 96, (ctx, w, h) => {
        ctx.fillStyle = isLoss ? "#fef3f2" : "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = statusCol;
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = "#10241d";
        ctx.font = "bold 17px system-ui, sans-serif";
        ctx.textAlign = "center";
        const shortName = p.name.slice(0, 14);
        ctx.fillText(shortName, w / 2, 36);
        ctx.fillStyle = statusCol;
        ctx.font = "bold 24px system-ui, sans-serif";
        ctx.fillText(`₹${(p.sellPaise / 100).toFixed(0)}`, w / 2, 70);
      });

      let geo;
      if (shape === "jar") geo = new THREE.CylinderGeometry(0.14, 0.14, 0.34, 16);
      else if (shape === "bottle") geo = new THREE.CylinderGeometry(0.07, 0.08, 0.32, 12);
      else if (shape === "pouch") geo = new THREE.BoxGeometry(0.24, 0.32, 0.07);
      else geo = new THREE.BoxGeometry(0.30, 0.24, 0.22);

      const mat = new THREE.MeshStandardMaterial({ map: lblTex, roughness: 0.45 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.userData.product = p;
      this.itemsGroup.add(mesh);
      this.pickables.push(mesh);

      // Status indicator dot
      const ring = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 10, 10),
        new THREE.MeshBasicMaterial({ color: statusCol })
      );
      ring.position.set(x, y + 0.22, z + 0.08);
      this.itemsGroup.add(ring);
    };

    // Place hanging Ladi pouches along back/side wall of Left Bay
    byZone.ladi.forEach((p, i) => {
      const col = i % 6;
      const row = Math.floor(i / 6);
      addItemMesh(p, -3.4 + col * 0.52, 2.55 - row * 0.48, -1.65, "pouch");
    });

    // Place Counter Jars & Boxes on top of Left Wooden Counter
    byZone.counter_jar.forEach((p, i) => {
      addItemMesh(p, -3.3 + i * 0.55, 1.62, 1.15, p.unit === "box" ? "box" : "jar");
    });

    // Place Cold Drinks inside/front of Coca-Cola Fridge (Right Bay)
    byZone.fridge.forEach((p, i) => {
      addItemMesh(p, 3.18 + (i % 3) * 0.24, 1.45 + Math.floor(i / 3) * 0.42, -0.78, "bottle");
    });

    // Place Crates on Right Bay crates/freezer
    byZone.crate.forEach((p, i) => {
      addItemMesh(p, 1.45 + i * 0.45, 1.52, 0.55, "box");
    });

    // Place Shelf items on Right/Back shelf
    byZone.shelf.forEach((p, i) => {
      addItemMesh(p, 1.2 + (i % 4) * 0.5, 1.52 + Math.floor(i / 4) * 0.4, -1.35, "box");
    });
  }

  flyTo(vantageName) {
    const v = VANTAGES[vantageName] || VANTAGES.front;
    if (this.reducedMotion) {
      this.camera.position.set(...v.pos);
      this.controls.target.set(...v.tgt);
      this.controls.update();
      return;
    }
    this.flight = {
      p0: this.camera.position.clone(),
      t0: this.controls.target.clone(),
      p1: new THREE.Vector3(...v.pos),
      t1: new THREE.Vector3(...v.tgt),
      start: performance.now(),
      dur: 650
    };
  }

  handlePick(e) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (hits.length && this.onPickProduct) {
      this.onPickProduct(hits[0].object.userData.product);
    }
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(280, parent.clientWidth);
    const h = Math.max(320, parent.clientHeight || 400);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    if (this.fanGroup && !this.reducedMotion) {
      this.fanGroup.rotation.y += 0.04;
    }
    if (this.flight) {
      const u = Math.min(1, (performance.now() - this.flight.start) / this.flight.dur);
      const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      this.camera.position.lerpVectors(this.flight.p0, this.flight.p1, ease);
      this.controls.target.lerpVectors(this.flight.t0, this.flight.t1, ease);
      if (u >= 1) this.flight = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
