import antigravityAppIcon from "../assets/antigravity-app-icon.png?no-inline";
import claudeAppIcon from "../assets/claude-app-icon.png";
import codebuddyAppIcon from "../assets/codebuddy-app-icon.png";
import codexAppIcon from "../assets/codex-app-icon.png";
import cursorAppIcon from "../assets/cursor-app-icon.png";
import jetbrainsAppIcon from "../assets/jetbrains-app-icon.png";
import pycharmAppIcon from "../assets/pycharm-app-icon.png";

export function ToolGlyph({ tool }: { tool: string }) {
  if (tool === "antigravity") {
    return <img src={antigravityAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />;
  }

  if (tool === "codex") {
    return (
      <img src={codexAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "claude" || tool === "qoder" || tool === "qwen" || tool === "factory") {
    return (
      <img src={claudeAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "cursor") {
    return (
      <img src={cursorAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "codebuddy") {
    return (
      <img src={codebuddyAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "goland" || tool === "jetbrains") {
    return (
      <img src={jetbrainsAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  if (tool === "pycharm") {
    return (
      <img src={pycharmAppIcon} alt="" aria-hidden="true" className="tool-icon__img" />
    );
  }

  return (
    <span className="tool-icon__fallback" aria-hidden="true">
      {tool.slice(0, 2).toUpperCase()}
    </span>
  );
}
