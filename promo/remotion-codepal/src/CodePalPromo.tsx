import { AbsoluteFill, Easing, Img, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

const scenes = [
  {
    name: "Sessions",
    title: ["What needs", "attention?"],
    description: "Find failed runs and waiting agents across projects.",
    screen: "session-board.png",
    accent: "#78e7c1",
  },
  {
    name: "Session details",
    title: ["Pick up", "the thread."],
    description: "Read the latest reply. Open the original tool or copy a handoff.",
    screen: "walkthrough/02-expanded-session.png",
    accent: "#ffbf70",
  },
  {
    name: "Quotas",
    title: ["Will it last", "until reset?"],
    description: "See which subscriptions could run out early at your current pace.",
    screen: "quotas-overview.png",
    accent: "#ffbf70",
  },
  {
    name: "Analytics",
    title: ["Follow", "the cost."],
    description: "Compare token usage, estimated spend and cache savings by project.",
    screen: "analytics-overview.png",
    accent: "#93b9ff",
  },
  {
    name: "Work Review",
    title: ["What", "shipped?"],
    description: "Review sessions alongside Git commits. Copy a Markdown update.",
    screen: "work-review.png",
    accent: "#78e7c1",
  },
];

function Scene({ index, duration }: { index: number; duration: number }) {
  const frame = useCurrentFrame();
  const scene = scenes[index];
  const ease = (from: number, to: number) => interpolate(frame, [from, to], [0, 1], {
    easing: Easing.bezier(0.2, 0.75, 0.2, 1), extrapolateLeft: "clamp", extrapolateRight: "clamp",
  });
  const reveal = index ? ease(0, 12) : 1;
  const pan = scene.name === "Quotas" ? -240 * ease(23, duration - 14) : 0;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0c1016", opacity: reveal }}>
      <AbsoluteFill style={{
        background: `radial-gradient(ellipse 64% 90% at 72% 55%, ${scene.accent}26, transparent)`,
      }} />
      <div style={{ position: "absolute", left: 96, top: 302, transform: `translateY(${(1 - reveal) * 16}px)` }}>
        <div style={{ color: scene.accent, fontSize: 27, fontWeight: 600 }}>
          {String(index + 1).padStart(2, "0")}&emsp;{scene.name}
        </div>
        <div style={{ marginTop: 30, fontWeight: 700, letterSpacing: "-0.055em", lineHeight: 1.04, fontSize: 91 }}>
          {scene.title[0]}<br />{scene.title[1]}
        </div>
        <div style={{ marginTop: 32, width: 525, fontSize: 31, lineHeight: 1.42, color: "#bdc8d6" }}>
          {scene.description}
        </div>
      </div>
      <div style={{
        position: "absolute", left: 710, top: 80, width: 1120, height: 920,
        overflow: "hidden", borderRadius: 20, outline: "2px solid #ffffff25",
        boxShadow: "0 30px 80px #0007", transform: `translateX(${(1 - reveal) * 20}px)`,
      }}>
        <Img src={staticFile(`screens/${scene.screen}`)} style={{ display: "block", width: "100%", transform: `translateY(${pan}px)` }} />
      </div>
      <div style={{ position: "absolute", left: 96, bottom: 162, display: "flex", gap: 10 }}>
        {scenes.map(({ name }, i) => (
          <div key={name} style={{ width: 82, height: 5, borderRadius: 4, background: "#283440", overflow: "hidden" }}>
            <div style={{ backgroundColor: scene.accent, width: i === index ? `${100 * (frame + 1) / duration}%` : i < index ? "100%" : 0, height: "100%" }} />
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
}

export function CodePalPromo() {
  const { width, durationInFrames } = useVideoConfig();
  const duration = durationInFrames / scenes.length;
  return (
    <AbsoluteFill style={{ background: "#0c1016" }}>
      <div style={{
        width: 1920, height: 1080, transformOrigin: "top left", transform: `scale(${width / 1920})`,
        position: "relative", color: "#eff5fc", fontFamily: "Arial, sans-serif",
      }}>
        {scenes.map(({ name }, index) => (
          <Sequence key={name} from={index * duration} durationInFrames={duration + 12}>
            <Scene index={index} duration={duration} />
          </Sequence>
        ))}
        <div style={{ position: "absolute", top: 94, left: 84, display: "flex", alignItems: "center", gap: 12 }}>
          <Img src={staticFile("screens/icon.png")} width={84} height={84} />
          <span style={{ fontSize: 48, fontWeight: 700, letterSpacing: "-0.04em" }}>CodePal</span>
          <span style={{ marginLeft: 12, fontSize: 25, color: "#a3b1c3" }}>for macOS</span>
        </div>
        <div style={{ position: "absolute", bottom: 98, left: 96, fontSize: 23, color: "#95a6bb" }}>
          Main branch preview&emsp;·&emsp;Demo data
        </div>
      </div>
    </AbsoluteFill>
  );
}
