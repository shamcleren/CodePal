import * as T from "three";
import type { Skin } from "./skins";
import {
  providerFor,
  providers,
  type AgentBayId,
  type ModelVendor,
} from "../domain/model";
import type { Resident } from "../domain/life";

export function vendorColor(vendor: ModelVendor, s: Skin) {
  return s.vendor[vendor] ?? s.vendor.other;
}

export function bayColor(bay: AgentBayId, s: Skin) {
  const provider = providerFor(bay);
  if (provider) return s.power[providers.indexOf(provider)];
  return s.gemini;
}

// 4-axis diegetic worker morphology:
// - Position (Bay)   = Host CodeAgent tool
// - Suit color       = Model vendor (Anthropic green / OpenAI cyan / Google violet)
// - Scale & armor    = Model tier (Lite compact -> Standard vest -> Flagship heavy gold-trimmed pauldrons + twin turbines)
// - Headgear & halos = Reasoning effort (Flat cap -> Single antenna -> Ear optics -> Amber halo -> Blazing double halo crown)
export function actors(parent: T.Group, crew: Resident[], s: Skin) {
  const people = crew.filter((p) => p.bayIndex < 3);
  const g = new T.BoxGeometry(),
    count = Math.max(1, people.length);
  const armor = new T.InstancedMesh(g, new T.MeshLambertMaterial(), count * 52);
  const glass = new T.InstancedMesh(g, new T.MeshBasicMaterial(), count * 34);
  armor.frustumCulled = glass.frustumCulled = false;
  armor.userData.owned = glass.userData.owned = true;
  parent.add(armor, glass);
  const pose = new T.Matrix4(),
    local = new T.Matrix4(),
    v = new T.Vector3(),
    scale = new T.Vector3();
  const orientation = new T.Quaternion(),
    euler = new T.Euler(),
    col = new T.Color();

  function cube(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    light = false,
    pitch = 0,
    yaw = 0,
  ) {
    const m = light ? glass : armor;
    local
      .compose(
        v.set(x, y, z),
        orientation.setFromEuler(euler.set(pitch, yaw, 0)),
        scale.set(w, h, d),
      )
      .premultiply(pose);
    m.setMatrixAt(m.count, local);
    m.setColorAt(m.count++, col.setHex(color));
  }

  return (t: number, selected?: string) => {
    armor.count = glass.count = 0;
    people.forEach((r, k) => {
      const c = vendorColor(r.vendor, s);
      const working = r.status === "running";
      const wave = r.status === "waiting";
      const err = r.status === "error";
      const tierScale =
        r.tier === "flagship" ? 1.18 : r.tier === "lite" ? 0.82 : 1.0;
      const bob =
        0.065 +
        (working ? 0.028 * Math.sin(t * 3.2 + k) : 0.018 * Math.sin(t * 1.9 + k));

      pose
        .makeRotationY(r.yaw)
        .scale(scale.set(tierScale, tierScale, tierScale))
        .setPosition(r.x, bob, r.z);

      // Torso & tier-based armor opulence
      if (r.tier === "lite") {
        // Compact unadorned apprentice chassis
        cube(0, 0.44, 0, 0.4, 0.38, 0.31, s.steel);
        cube(0, 0.51, 0, 0.43, 0.16, 0.34, c);
        cube(0, 0.45, -0.19, 0.24, 0.26, 0.12, s.dark);
      } else if (r.tier === "standard") {
        // Balanced engineer vest + compact shoulder pads + chest strip
        cube(0, 0.46, 0, 0.48, 0.42, 0.36, s.dark);
        cube(0, 0.54, 0, 0.53, 0.27, 0.4, c);
        cube(0, 0.54, 0.215, 0.22, 0.06, 0.03, s.pale, true);
        cube(0, 0.45, -0.22, 0.33, 0.34, 0.17, s.steel);
        cube(0, 0.48, -0.32, 0.2, 0.065, 0.02, err ? s.error : c, true);
        for (const sign of [-1, 1])
          cube(sign * 0.34, 0.65, 0, 0.17, 0.13, 0.26, c);
      } else {
        // Flagship heavy foreman mech: wide layered pauldrons + gold trim + reactor core + twin turbine pack
        cube(0, 0.47, 0, 0.56, 0.45, 0.41, s.dark);
        cube(0, 0.55, 0, 0.61, 0.31, 0.44, c);
        cube(0, 0.68, 0, 0.58, 0.075, 0.45, s.goldTrim);
        // Glowing chest reactor core
        cube(0, 0.54, 0.23, 0.21, 0.18, 0.04, s.dark);
        cube(0, 0.54, 0.255, 0.13, 0.11, 0.03, s.goldTrim, true);
        // Layered heavy shoulder pauldrons with gold rim
        for (const sign of [-1, 1]) {
          cube(sign * 0.41, 0.67, 0, 0.25, 0.21, 0.36, c);
          cube(sign * 0.43, 0.78, 0, 0.27, 0.06, 0.38, s.goldTrim);
          // Twin turbine thruster cylinders on backpack
          cube(sign * 0.15, 0.5, -0.29, 0.18, 0.42, 0.2, s.steel);
          cube(sign * 0.15, 0.72, -0.29, 0.14, 0.07, 0.14, s.goldTrim);
          cube(sign * 0.15, 0.27, -0.29, 0.12, 0.06, 0.12, c, true);
        }
      }

      // Head + visor + face
      cube(0, 0.86, 0, 0.64, 0.46, 0.52, s.pale);
      cube(0, 0.84, 0.2, 0.67, 0.32, 0.19, s.black);
      cube(0, 1.07, 0, 0.71, 0.13, 0.58, c);
      cube(0, 1.165, 0, 0.56, 0.11, 0.49, c);

      // Reasoning effort headgear & orbiting thinking halos
      if (r.effort === "low") {
        cube(0.19, 1.29, -0.04, 0.045, 0.24, 0.045, s.dark);
        cube(0.19, 1.43, -0.04, 0.095, 0.095, 0.095, c, true);
      } else if (r.effort === "med") {
        for (const sign of [-1, 1]) {
          cube(sign * 0.34, 1.21, -0.04, 0.09, 0.26, 0.14, s.pale);
          cube(sign * 0.34, 1.36, -0.04, 0.08, 0.07, 0.08, c, true);
        }
      } else if (r.effort === "high") {
        // Vertical energy crest + 1 warm amber rotating halo ring
        cube(0, 1.29, 0, 0.12, 0.24, 0.34, s.goldTrim);
        cube(0, 1.43, 0, 0.11, 0.11, 0.11, s.effortHigh, true);
        for (let j = 0; j < 6; j++) {
          const a = t * 1.9 + (j * Math.PI) / 3;
          cube(
            Math.sin(a) * 0.5,
            1.47 + 0.025 * Math.sin(t * 3 + j),
            Math.cos(a) * 0.5,
            0.13,
            0.055,
            0.07,
            s.effortHigh,
            true,
            0,
            a,
          );
        }
      } else if (r.effort === "xhigh") {
        // Sovereign twin-wing crown + 2 counter-rotating blazing overclocked halos
        cube(0, 1.29, 0, 0.16, 0.26, 0.38, s.goldTrim);
        for (const sign of [-1, 1]) {
          cube(sign * 0.34, 1.28, -0.02, 0.12, 0.3, 0.16, s.goldTrim);
          cube(sign * 0.34, 1.46, -0.02, 0.1, 0.1, 0.1, s.effortXHigh, true);
        }
        cube(0, 1.48, 0, 0.15, 0.15, 0.15, s.effortXHigh, true);
        for (let j = 0; j < 8; j++) {
          const a1 = t * 2.5 + (j * Math.PI) / 4;
          cube(
            Math.sin(a1) * 0.56,
            1.51,
            Math.cos(a1) * 0.56,
            0.14,
            0.06,
            0.07,
            s.effortXHigh,
            true,
            0,
            a1,
          );
        }
        for (let j = 0; j < 6; j++) {
          const a2 = -t * 1.8 + (j * Math.PI) / 3;
          cube(
            Math.sin(a2) * 0.42,
            1.69 + 0.04 * Math.sin(a2),
            Math.cos(a2) * 0.42,
            0.12,
            0.05,
            0.06,
            s.effortHigh,
            true,
            0.28,
            a2,
          );
        }
      }

      // Eyes, ears, boots, animated arms
      const errFlash = err && Math.sin(t * 8) > 0;
      for (const sign of [-1, 1]) {
        cube(
          sign * 0.127,
          0.86,
          0.304,
          0.078,
          Math.sin(t * 2.4 + k) > 0.985 ? 0.026 : 0.108,
          0.03,
          err ? s.error : c,
          true,
        );
        cube(sign * 0.355, 0.89, 0, 0.12, 0.21, 0.22, errFlash ? s.error : s.dark, errFlash);
        cube(sign * 0.135, 0.2, 0, 0.145, 0.3, 0.18, s.steel);
        cube(
          sign * 0.135,
          0.068,
          0.04,
          r.tier === "flagship" ? 0.25 : 0.21,
          0.135,
          0.29,
          r.tier === "flagship" ? s.dark : s.steel,
        );
        const angle =
          wave && sign > 0
            ? 2.48 + Math.sin(5 * t) * 0.28
            : err
              ? 0.48 + Math.sin(t * 7) * 0.16 * sign
              : working
                ? 1.15 + Math.cos(t * 7 + k + sign) * 0.32
                : 0.18;
        const armX = r.tier === "flagship" ? 0.365 : 0.305;
        cube(
          sign * armX,
          0.586 - 0.135 * Math.cos(angle),
          0.135 * Math.sin(angle),
          0.15,
          0.27,
          0.15,
          s.steel,
          false,
          -angle,
        );
        cube(
          sign * armX,
          0.586 - 0.276 * Math.cos(angle),
          0.276 * Math.sin(angle),
          0.175,
          0.175,
          0.175,
          c,
        );
      }

      if (selected === r.id) {
        const topY = r.effort === "xhigh" ? 2.45 : r.effort === "high" ? 2.25 : 1.98;
        pose
          .makeRotationY(t * 2.2)
          .setPosition(r.x, topY + 0.08 * Math.sin(4 * t), r.z);
        cube(0, 0, 0, 0.25, 0.25, 0.25, s.beam, true, Math.PI / 4);
      }
    });
    for (const batch of [armor, glass]) {
      batch.instanceMatrix.needsUpdate = true;
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }
  };
}
