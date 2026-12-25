import { parentPort } from "worker_threads";
import * as Comlink from "comlink";
import nodeEndpoint from "comlink/dist/umd/node-adapter";
import * as Bindings from "./wasm-bindings";
import { HeistGemFinder } from "./HeistGemFinder";
import { ImageData } from "./utils";
import { decodeIconBank, type IconGroup } from "./ritual/icon-bank";
import { readRitualWindow } from "./ritual/RitualReader";

let _heistGems: HeistGemFinder;
let _ritualIcons: IconGroup[] = [];
let _changeLangPromise = Promise.resolve();

const WorkerBody = {
  loadRitualIcons(file: Uint8Array) {
    _ritualIcons = decodeIconBank(Buffer.from(file));
  },
  readRitual(screenshot: ImageData) {
    return readRitualWindow(screenshot, _ritualIcons);
  },
  async init(binDir: string) {
    await Bindings.init(binDir);
    _heistGems = await HeistGemFinder.create(binDir);
  },
  async changeLanguage(lang: string, binDir: string) {
    await _changeLangPromise;
    _changeLangPromise = Bindings.changeLanguage(lang, binDir);
    await _changeLangPromise;
  },
  async findHeistGems(screenshot: ImageData) {
    await _changeLangPromise;
    return _heistGems.ocrScreenshot(screenshot);
  },
};
Comlink.expose(WorkerBody, nodeEndpoint(parentPort!));

export type WorkerAPI = Comlink.Remote<typeof WorkerBody>;
