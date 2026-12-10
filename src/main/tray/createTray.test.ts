import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const buildFromTemplate = vi.fn((template) => template);
  const setTemplateImage = vi.fn();
  const resize = vi.fn();
  const createFromBuffer = vi.fn(() => ({
    resize,
    setTemplateImage,
  }));
  const setContextMenu = vi.fn();
  const setToolTip = vi.fn();
  const trayConstructor = vi.fn(function () { return {
    setToolTip,
    setContextMenu,
  }; });

  return {
    buildFromTemplate,
    createFromBuffer,
    resize,
    setTemplateImage,
    setContextMenu,
    setToolTip,
    trayConstructor,
  };
});

vi.mock("electron", () => ({
  Menu: {
    buildFromTemplate: mocks.buildFromTemplate,
  },
  Tray: mocks.trayConstructor,
  nativeImage: {
    createFromBuffer: mocks.createFromBuffer,
  },
}));

import { CODEPAL_TRAY_GUID, createTray } from "./createTray";

describe("createTray", () => {
  beforeEach(() => {
    mocks.buildFromTemplate.mockClear();
    mocks.createFromBuffer.mockClear();
    mocks.resize.mockClear();
    mocks.setTemplateImage.mockClear();
    mocks.setContextMenu.mockClear();
    mocks.setToolTip.mockClear();
    mocks.trayConstructor.mockClear();
  });

  it("adds both main-window and settings entries to the tray menu", () => {
    const onOpenMain = vi.fn();
    const onOpenSettings = vi.fn();

    (createTray as unknown as (options: {
      onOpenMain: () => void;
      onOpenSettings: () => void;
    }) => unknown)({
      onOpenMain,
      onOpenSettings,
    });

    const template = mocks.buildFromTemplate.mock.calls[0]?.[0] as Array<{ label?: string }>;

    expect(template).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "打开 CodePal" }),
        expect.objectContaining({ label: "设置" }),
        expect.objectContaining({ label: "Quit CodePal" }),
      ]),
    );
  });

  it("uses the bundled @2x template image without resampling", () => {
    (createTray as unknown as (options: {
      onOpenMain: () => void;
      onOpenSettings: () => void;
    }) => unknown)({
      onOpenMain: vi.fn(),
      onOpenSettings: vi.fn(),
    });

    expect(mocks.createFromBuffer).toHaveBeenCalledWith(expect.any(Buffer), { scaleFactor: 2 });
    expect(mocks.resize).not.toHaveBeenCalled();
    expect(mocks.setTemplateImage).toHaveBeenCalledWith(true);
  });

  it("passes a stable RFC 4122 UUID guid so macOS persists the NSStatusItem autosaveName", () => {
    createTray({
      onOpenMain: vi.fn(),
      onOpenSettings: vi.fn(),
    });

    expect(CODEPAL_TRAY_GUID).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(mocks.trayConstructor).toHaveBeenCalledWith(expect.any(Object), CODEPAL_TRAY_GUID);
  });
});
