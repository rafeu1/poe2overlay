import { app } from "electron";
import {
  uIOhook,
  UiohookKey,
  UiohookKeyboardEvent,
  UiohookMouseEvent,
} from "uiohook-napi";
import { WindowsOcr } from "../vision/WindowsOcr";
import type { OcrWorker } from "../vision/link-main";
import type { RitualWindow } from "../vision/ritual/RitualReader";
import type { Rect } from "../vision/ritual/pixels";
import type { ImageData } from "../vision/utils";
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
  /** clicks there don't change the position of other items */
  private safeAreas: Rect[] = [];

  constructor(
    private logger: Logger,
    private poeWindow: GameWindow,
    private server: ServerEvents,
    private ocrWorker: OcrWorker,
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
      this.safeAreas = [];
      this.watchInput();
      const ritualTask = this.readRitual(image);

      const scales = PASS_SCALES_1080P.map((scale) =>
        Math.min(4, Math.max(1, (scale * 1080) / height)),
      );
      let pass = 0;
      for await (const lines of this.ocr.recognize(image, scales, language)) {
        // both read the same screenshot at the same time
        const ritual = await ritualTask;
        if (scanId !== this.scanId) break; // dismissed
        if (ritual) {
          this.safeAreas = [ritual.grid, ritual.deferButton];
          this.server.sendEventTo("last-active", {
            name: "MAIN->CLIENT::ritual-scan",
            payload: { scanId, items: ritual.items, grid: ritual.grid },
          });
          break;
        }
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

  private async readRitual(image: ImageData): Promise<RitualWindow | null> {
    try {
      return await this.ocrWorker.readRitual(image);
    } catch (e) {
      this.logger.write(`error [Ritual] ${(e as Error).message}`);
      return null;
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
    uIOhook.on("mousedown", this.handleMouseDown);
    uIOhook.on("wheel", this.handleWheel);
    uIOhook.on("keydown", this.handleKeyDown);
  }

  private unwatchInput() {
    uIOhook.off("mousemove", this.handleMouseMove);
    uIOhook.off("mousedown", this.handleMouseDown);
    uIOhook.off("wheel", this.handleWheel);
    uIOhook.off("keydown", this.handleKeyDown);
  }

  private readonly handleKeyDown = (e: UiohookKeyboardEvent) => {
    if (MOD_KEYS.has(e.keycode) || e.keycode === this.hotkeyCode) return;
    this.dismiss();
  };

  private readonly handleWheel = () => {
    if (this.safeAreas.length) return; // nothing to scroll
    this.dismiss();
  };

  private readonly handleMouseDown = (e: UiohookMouseEvent) => {
    const { x, y } = this.toFraction(e);
    const isSafe = this.safeAreas.some(
      (area) =>
        x >= area.x &&
        x <= area.x + area.width &&
        y >= area.y &&
        y <= area.y + area.height,
    );
    if (!isSafe) {
      this.dismiss();
      return;
    }
    this.server.sendEventTo("last-active", {
      name: "MAIN->CLIENT::ritual-click",
      payload: { x, y },
    });
  };

  private toFraction(e: UiohookMouseEvent) {
    const { bounds } = this.poeWindow;
    return {
      x: (e.x - bounds.x) / bounds.width,
      y: (e.y - bounds.y) / bounds.height,
    };
  }

  private readonly handleMouseMove = (e: UiohookMouseEvent) => {
    const now = Date.now();
    if (now - this.lastPointerTime < POINTER_INTERVAL_MS) return;
    this.lastPointerTime = now;

    this.server.sendEventTo("last-active", {
      name: "MAIN->CLIENT::expedition-pointer",
      payload: this.toFraction(e),
    });
  };
}
