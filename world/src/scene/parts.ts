import * as T from "three";
import type { Skin } from "./skins";

const axis = new T.Vector3(0, 1, 0);
const box = new T.BoxGeometry();
const globe = new T.IcosahedronGeometry(1, 0);
const solid = new T.MeshLambertMaterial({ flatShading: true });
const lit = new T.MeshBasicMaterial();
const geometry = new Map<string, T.BufferGeometry>();
function cylinder(n: number, taper: number) {
  const key = n + "/" + taper;
  if (!geometry.has(key))
    geometry.set(key, new T.CylinderGeometry(taper, 1, 1, n));
  return geometry.get(key)!;
}
function haloMap() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!,
    gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.22, "rgba(255,255,255,.48)");
  gradient.addColorStop(0.56, "rgba(255,255,255,.11)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(canvas);
}
const map = haloMap();
const shadow = new T.MeshBasicMaterial({
  map,
  transparent: true,
  depthWrite: false,
  color: 0x000613,
  opacity: 0.85,
});
const glow = new T.MeshBasicMaterial({
  map,
  transparent: true,
  depthWrite: false,
  blending: T.AdditiveBlending,
  opacity: 0.68,
});
const plane = new T.PlaneGeometry();
const scale = new T.Vector3(),
  origin = new T.Vector3(),
  rotation = new T.Quaternion();

type Batch = {
  g: T.BufferGeometry;
  m: T.Material;
  items: { matrix: T.Matrix4; tint: T.Color }[];
};
export type Point = [number, number, number];

// Compose a district in local coordinates, then draw every repeated primitive in one batch.
export class Parts {
  private base = new T.Matrix4();
  skin: Skin;
  batches = new Map<string, Batch>();
  constructor(skin: Skin) {
    this.skin = skin;
    this.locate(0, 0);
  }
  locate(x: number, z: number, yaw = 0, y = 0) {
    this.base.makeRotationY(yaw).setPosition(x, y, z);
  }
  private put(
    g: T.BufferGeometry,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    a: number,
    b: number,
    d: number,
    col: number,
    q: T.Quaternion,
  ) {
    const id = g.id + "-" + m.id;
    let batch = this.batches.get(id);
    if (!batch) {
      batch = { g, m, items: [] };
      this.batches.set(id, batch);
    }
    const matrix = new T.Matrix4()
      .compose(origin.set(x, y, z), q, scale.set(a, b, d))
      .premultiply(this.base);
    batch.items.push({ matrix, tint: new T.Color(col) });
  }
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: number,
    light = false,
    yaw = 0,
  ) {
    this.put(
      box,
      light ? lit : solid,
      x,
      y,
      z,
      w,
      h,
      d,
      col,
      rotation.setFromAxisAngle(axis, yaw),
    );
  }
  cyl(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    col: number,
    light = false,
    n = 12,
    taper = 1,
  ) {
    this.put(
      cylinder(n, taper),
      light ? lit : solid,
      x,
      y,
      z,
      r,
      h,
      r,
      col,
      rotation.identity(),
    );
  }
  rock(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    col: number,
  ) {
    this.put(
      globe,
      solid,
      x,
      y,
      z,
      w,
      h,
      d,
      col,
      rotation.setFromAxisAngle(axis, x + z),
    );
  }
  line(start: Point, end: Point, w: number, col: number, light = false) {
    const a = new T.Vector3(...start),
      b = new T.Vector3(...end),
      center = a.clone().lerp(b, 0.5);
    this.put(
      box,
      light ? lit : solid,
      center.x,
      center.y,
      center.z,
      w,
      a.distanceTo(b),
      w,
      col,
      rotation.setFromUnitVectors(axis, b.sub(a).normalize()),
    );
  }
  shade(x: number, z: number, width: number, depth: number, y = 0.028) {
    this.put(
      plane,
      shadow,
      x,
      y,
      z,
      width,
      depth,
      1,
      0xffffff,
      rotation.setFromEuler(new T.Euler(-Math.PI / 2, 0, 0)),
    );
  }
  glow(
    x: number,
    y: number,
    z: number,
    w: number,
    col: number,
    vertical = false,
  ) {
    if (!this.skin.night) return;
    this.put(
      plane,
      glow,
      x,
      y,
      z,
      w,
      w,
      1,
      col,
      rotation.setFromEuler(
        new T.Euler(vertical ? 0 : -Math.PI / 2, vertical ? 0.5 : 0, 0),
      ),
    );
  }
  finish(parent: T.Object3D) {
    for (const { g, m, items } of this.batches.values()) {
      const mesh = new T.InstancedMesh(g, m, items.length);
      items.forEach(({ matrix, tint }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, tint);
      });
      mesh.castShadow = mesh.receiveShadow = m === solid;
      mesh.frustumCulled = false;
      parent.add(mesh);
    }
    this.batches.clear();
  }
}
export function block(
  parent: T.Object3D,
  pos: Point,
  size: Point,
  color: number,
  light = false,
) {
  const mesh = new T.Mesh(
    box,
    light
      ? new T.MeshBasicMaterial({ color })
      : new T.MeshLambertMaterial({ color }),
  );
  mesh.position.set(...pos);
  mesh.scale.set(...size);
  parent.add(mesh);
  return mesh;
}
export function clearGroup(group: T.Group) {
  group.traverse((obj) => {
    if (obj instanceof T.InstancedMesh) {
      obj.dispose();
      if (obj.userData.owned) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
    } else if (obj instanceof T.Mesh) {
      if (obj.geometry !== box) obj.geometry.dispose();
      obj.material.dispose();
    }
  });
  group.clear();
}
