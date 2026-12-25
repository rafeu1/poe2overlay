import { app } from "electron";
import {
  uIOhook,
  UiohookKey,
  UiohookKeyboardEvent,
  UiohookMouseEvent,
} from "uiohook-napi";
import { WindowsOcr } from "../vision/WindowsOcr";
import type { Logger } from "../RemoteLogger";
import type { ServerEvents } from "../server";
import type { GameWindow } from "../windowing/GameWindow";

// Different scales make different mistakes, see `mergePasses` in renderer.
// The first pass is fast, so prices appear before the second one is ready.
const PASS_SCALES_1080P = [1.5, 3];

// Longer than the slowest keyboard repeat delay (1s) in Windows settings.
const KEY_REPEAT_MS = 1100;
const POINTER_INTERVAL_MS = 40;

const MOD_KEYS = new Set<number>([
  UiohookKey.Ctrl,
  UiohookKey.CtrlRight,
  UiohookKey.Alt,
  UiohookKey.AltRight,
  UiohookKey.Shift,
  UiohookKey.ShiftRight,
]);

/**
 * Third-party policy of the game: "Reading from the screen or clipboard may
 * only be performed once per manual key press". So `scan` must only be called
 * from a hotkey handler, never from a timer, mouse movement or a previous scan.
 */
export class ExpeditionScanner {
  private ocr = new WindowsOcr();
  private scanId = 0;
  private isScanning = false;
  private lastPressTime = 0;
  private lastPointerTime = 0;
  private hotkeyCode?: number;

  constructor(
    private logger: Logger,
    private poeWindow: GameWindow,
    private server: ServerEvents,
  ) {
    app.on("will-quit", () => {
      this.ocr.dispose();
    });
  }

  async scan(hotkeyCode: number, language: string) {
    if (process.platform !== "win32") return;

    // holding the key is still a single press
    const now = Date.now();
    const isRepeat = now - this.lastPressTime < KEY_REPEAT_MS;
    this.lastPressTime = now;
    if (isRepeat || this.isScanning) return;

    this.isScanning = true;
    this.hotkeyCode = hotkeyCode;
    const scanId = ++this.scanId;
    try {
      const { width, height } = this.poeWindow.bounds;
      const image = { width, height, data: this.poeWindow.screenshot() };
      this.watchInput();

      const scales = PASS_SCALES_1080P.map((scale) =>
        Math.min(4, Math.max(1, (scale * 1080) / height)),
      );
      let pass = 0;
      for await (const lines of this.ocr.recognize(image, scales, language)) {
        if (scanId !== this.scanId) break; // dismissed
        this.server.sendEventTo("last-active", {
          name: "MAIN->CLIENT::expedition-scan",
          payload: {
            scanId,
            pass,
            isLastPass: pass === scales.length - 1,
            lines,
          },
        });
        pass += 1;
      }
    } catch (e) {
      const error = (e as Error).message;
      this.logger.write(`error [Expedition] ${error}`);
      if (scanId === this.scanId) {
        this.server.sendEventTo("last-active", {
          name: "MAIN->CLIENT::expedition-scan",
          payload: { scanId, pass: 0, isLastPass: true, lines: [], error },
        });
      }
    } finally {
      this.isScanning = false;
    }
  }

  // There is no way to know that the panel was closed or scrolled without
  // reading the screen again, but both of these require an input.
  private readonly dismiss = () => {
    this.scanId += 1;
    this.unwatchInput();
    this.server.sendEventTo("last-active", {
      name: "MAIN->CLIENT::expedition-dismiss",
      payload: undefined,
    });
  };

  private watchInput() {
    this.unwatchInput();
    uIOhook.on("mousemove", this.handleMouseMove);
    uIOhook.on("mousedown", this.dismiss);
    uIOhook.on("wheel", this.dismiss);
    uIOhook.on("keydown", this.handleKeyDown);
  }

  private unwatchInput() {
    uIOhook.off("mousemove", this.handleMouseMove);
    uIOhook.off("mousedown", this.dismiss);
    uIOhook.off("wheel", this.dismiss);
    uIOhook.off("keydown", this.handleKeyDown);
  }

  private readonly handleKeyDown = (e: UiohookKeyboardEvent) => {
    if (MOD_KEYS.has(e.keycode) || e.keycode === this.hotkeyCode) return;
    this.dismiss();
  };

  private readonly handleMouseMove = (e: UiohookMouseEvent) => {
    const now = Date.now();
    if (now - this.lastPointerTime < POINTER_INTERVAL_MS) return;
    this.lastPointerTime = now;

    const { bounds } = this.poeWindow;
    this.server.sendEventTo("last-active", {
      name: "MAIN->CLIENT::expedition-pointer",
      payload: {
        x: (e.x - bounds.x) / bounds.width,
        y: (e.y - bounds.y) / bounds.height,
      },
    });
  };
}
