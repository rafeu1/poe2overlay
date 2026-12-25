import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import readline from "readline";
import type { ImageData } from "./utils";

/** Position and size are fractions (0-1) of the captured image. */
export interface OcrLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BridgeReply {
  error?: string;
  width: number;
  height: number;
  lines: Array<{ t: string; r: [number, number, number, number] }>;
}

const REQUEST_TIMEOUT_MS = 15_000;

// There is no Node API for Windows.Media.Ocr, so a PowerShell process hosts it.
// It is started on first use and stays alive, waiting for the next request.
// Must not contain double quotes, it's passed as a command line argument.
const BRIDGE_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $type) { $asTask.MakeGenericMethod($type).Invoke($null, @($op)).GetAwaiter().GetResult() }
function Send($obj) {
  $json = ConvertTo-Json $obj -Depth 5 -Compress
  [Console]::Out.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
  [Console]::Out.Flush()
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $stream = $null
  try {
    $file, $scale, $lang = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) -split '\\|'
    $scale = [double]::Parse($scale, [Globalization.CultureInfo]::InvariantCulture)
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]::new($lang))
    if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if ($null -eq $engine) { throw 'No OCR language is installed in Windows' }
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream([IO.File]::OpenRead($file))
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $scale = [Math]::Min($scale, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight))
    $transform = [Windows.Graphics.Imaging.BitmapTransform]::new()
    $transform.ScaledWidth = [uint32][Math]::Floor($decoder.PixelWidth * $scale)
    $transform.ScaledHeight = [uint32][Math]::Floor($decoder.PixelHeight * $scale)
    $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Cubic
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync(
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore, $transform,
      [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @(foreach ($l in $result.Lines) {
      $x0 = 1e9; $y0 = 1e9; $x1 = 0; $y1 = 0
      foreach ($w in $l.Words) {
        $r = $w.BoundingRect
        $x0 = [Math]::Min($x0, $r.Left); $y0 = [Math]::Min($y0, $r.Top)
        $x1 = [Math]::Max($x1, $r.Right); $y1 = [Math]::Max($y1, $r.Bottom)
      }
      @{ t = $l.Text; r = @($x0, $y0, $x1, $y1) }
    })
    Send @{ width = $bitmap.PixelWidth; height = $bitmap.PixelHeight; lines = $lines }
  } catch {
    Send @{ error = $_.Exception.Message }
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
  }
}
`;

export class WindowsOcr {
  private bridge?: ChildProcessWithoutNullStreams;
  private pending?: {
    resolve: (reply: BridgeReply) => void;
    reject: (error: Error) => void;
  };

  /** Yields recognized lines once for each scale. */
  async *recognize(
    image: ImageData,
    scales: number[],
    language: string,
  ): AsyncGenerator<OcrLine[]> {
    const file = path.join(os.tmpdir(), `poe2-ocr-${crypto.randomUUID()}.bmp`);
    try {
      await fs.writeFile(file, encodeBmp(image));
      for (const scale of scales) {
        yield await this.recognizeFile(file, scale, language);
      }
    } finally {
      await fs.rm(file, { force: true }).catch(() => {});
    }
  }

  async recognizeFile(
    file: string,
    scale: number,
    language: string,
  ): Promise<OcrLine[]> {
    const reply = await this.request(`${file}|${scale}|${language}`);
    if (reply.error) throw new Error(reply.error);

    return reply.lines.map(({ t, r }) => ({
      text: t,
      x: r[0] / reply.width,
      y: r[1] / reply.height,
      width: (r[2] - r[0]) / reply.width,
      height: (r[3] - r[1]) / reply.height,
    }));
  }

  dispose() {
    this.bridge?.kill();
    this.bridge = undefined;
  }

  private async request(message: string): Promise<BridgeReply> {
    if (this.pending) throw new Error("OCR is busy");
    const bridge = this.bridge ?? this.start();

    return await new Promise<BridgeReply>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timeout);
        this.pending = undefined;
      };
      const timeout = setTimeout(() => {
        // a stuck process would never answer the next request either
        this.dispose();
        this.pending?.reject(new Error("OCR timed out"));
      }, REQUEST_TIMEOUT_MS);
      this.pending = {
        resolve: (reply) => {
          settle();
          resolve(reply);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      };
      bridge.stdin.write(Buffer.from(message).toString("base64") + "\n");
    });
  }

  private start() {
    const bridge = spawn(
      // full path, a bare name could resolve to a planted executable
      path.join(
        process.env.SystemRoot ?? "C:\\Windows",
        "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      ),
      ["-NoProfile", "-NonInteractive", "-Command", BRIDGE_SCRIPT],
      { windowsHide: true },
    );
    this.bridge = bridge;

    let stderr = "";
    bridge.stderr.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-500);
    });
    const onExit = (reason: string) => {
      if (this.bridge !== bridge) return;
      this.bridge = undefined;
      this.pending?.reject(new Error(`OCR process failed: ${reason}`));
    };
    bridge.on("error", (e) => {
      onExit(e.message);
    });
    bridge.on("exit", (code) => {
      onExit(stderr.trim() || `exit code ${code}`);
    });
    bridge.stdin.on("error", () => {}); // reported by "exit"

    readline.createInterface(bridge.stdout).on("line", (line) => {
      if (this.bridge !== bridge) return;
      try {
        this.pending?.resolve(
          JSON.parse(Buffer.from(line, "base64").toString("utf8")),
        );
      } catch (e) {
        this.pending?.reject(e as Error);
      }
    });
    return bridge;
  }
}

/** 32-bit top-down BMP, so pixels of the BGRA screenshot are written as is. */
export function encodeBmp(image: ImageData): Buffer {
  const HEADER_SIZE = 54;
  const header = Buffer.alloc(HEADER_SIZE);
  header.write("BM", 0, "latin1");
  header.writeUInt32LE(HEADER_SIZE + image.data.byteLength, 2);
  header.writeUInt32LE(HEADER_SIZE, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(image.width, 18);
  header.writeInt32LE(-image.height, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(32, 28);
  header.writeUInt32LE(image.data.byteLength, 34);
  return Buffer.concat([header, image.data]);
}
