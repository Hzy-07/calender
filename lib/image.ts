/**
 * 图片校验 / EXIF 方向校正 / canvas 压缩（浏览器端）
 * 规格：docs/web-demo-spec.md 第 6 节
 *
 * 说明：createImageBitmap / canvas / FileReader 都只在浏览器可用，
 * 因此本文件不得在模块顶层触碰这些全局对象（node 单测只测 validateImageFile）。
 */
import type { ImageAttachment, ImageLongEdge, UiError } from "./types";
import { makeUiError } from "./errors";

export const MAX_IMAGES_PER_MESSAGE = 4;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const SUPPORTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

const JPEG_QUALITY = 0.8;

let imageSeq = 0;

function now(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function newImageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  imageSeq += 1;
  return `img-${Date.now().toString(36)}-${imageSeq}`;
}

function isUiError(value: unknown): value is UiError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { kind?: unknown }).kind === "string"
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** 上传前校验（格式 / 大小）；合法返回 null */
export function validateImageFile(file: File): UiError | null {
  if (!file || typeof file.size !== "number") {
    return makeUiError("image_invalid", "无法读取该文件，请重新选择。");
  }
  if (file.size <= 0) {
    return makeUiError("image_invalid", "文件为空或无法读取，请重新选择图片。");
  }
  const mime = (file.type || "").toLowerCase();
  if (!SUPPORTED_IMAGE_TYPES.includes(mime)) {
    const shown = file.type || "未知格式";
    return makeUiError(
      "image_invalid",
      `不支持 ${shown} 格式，仅支持 PNG / JPEG / WebP。`,
    );
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return makeUiError(
      "image_invalid",
      `图片超过 10MB（当前 ${formatBytes(file.size)}），请压缩后重试。`,
    );
  }
  return null;
}

interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  dispose: () => void;
}

async function loadHtmlImage(file: File): Promise<LoadedImage> {
  if (typeof document === "undefined" || typeof Image === "undefined") {
    throw makeUiError("image_invalid", "当前浏览器不支持图片处理，请更换浏览器。");
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw makeUiError("image_invalid", "图片解码失败，请更换图片后重试。");
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    dispose: () => URL.revokeObjectURL(url),
  };
}

/** 优先 createImageBitmap（带 EXIF from-image 校正），失败回退 HTMLImageElement */
async function loadImage(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        dispose: () => bitmap.close(),
      };
    } catch {
      // Safari 旧版本 / 某些格式不支持 from-image，走 <img> 路线
    }
  }
  return loadHtmlImage(file);
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("canvas.toBlob 返回空结果"));
      },
      type,
      quality,
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader === "undefined") {
    return Promise.reject(new Error("FileReader 不可用"));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("FileReader 未返回 data URL"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

/** 压缩单张：长边缩放到 longEdge（0=原图），JPEG q=0.8，EXIF 方向校正 */
export async function compressImageFile(
  file: File,
  longEdge: ImageLongEdge,
): Promise<ImageAttachment> {
  const started = now();
  const originalBytes = file.size;

  if (longEdge === 0) {
    // 原图模式：不重编码，仅读取尺寸，mime 保持原类型
    const image = await loadImage(file);
    try {
      const dataUrl = await blobToDataUrl(file);
      return {
        id: newImageId(),
        name: file.name,
        mime: file.type || "image/jpeg",
        dataUrl,
        width: image.width,
        height: image.height,
        originalBytes,
        compressedBytes: originalBytes,
        compressMs: Math.round(now() - started),
      };
    } finally {
      image.dispose();
    }
  }

  const image = await loadImage(file);
  try {
    const longSide = Math.max(image.width, image.height);
    const scale = longSide > longEdge ? longEdge / longSide : 1;
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));

    if (typeof document === "undefined") {
      throw makeUiError("image_invalid", "当前环境不支持图片压缩，请更换浏览器。");
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw makeUiError("image_invalid", "浏览器无法创建画布，图片压缩失败。");
    }
    ctx.drawImage(image.source, 0, 0, width, height);

    const blob = await canvasToBlob(canvas, "image/jpeg", JPEG_QUALITY);
    const dataUrl = await blobToDataUrl(blob);

    return {
      id: newImageId(),
      name: file.name,
      mime: "image/jpeg",
      dataUrl,
      width,
      height,
      originalBytes,
      compressedBytes: blob.size,
      compressMs: Math.round(now() - started),
    };
  } catch (err) {
    if (isUiError(err)) throw err;
    throw makeUiError(
      "image_invalid",
      "图片压缩失败，请更换图片或选择「原图」后重试。",
      { raw: errorText(err) },
    );
  } finally {
    image.dispose();
  }
}

/** 批量处理并收集错误（超过 4 张的部分报错） */
export async function filesToAttachments(
  files: File[],
  longEdge: ImageLongEdge,
): Promise<{ attachments: ImageAttachment[]; errors: UiError[] }> {
  const attachments: ImageAttachment[] = [];
  const errors: UiError[] = [];
  const list = Array.from(files ?? []);

  if (list.length > MAX_IMAGES_PER_MESSAGE) {
    errors.push(
      makeUiError(
        "image_invalid",
        `单条消息最多 ${MAX_IMAGES_PER_MESSAGE} 张图片，已忽略多出的 ${list.length - MAX_IMAGES_PER_MESSAGE} 张。`,
      ),
    );
  }

  for (const file of list.slice(0, MAX_IMAGES_PER_MESSAGE)) {
    const invalid = validateImageFile(file);
    if (invalid) {
      errors.push(invalid);
      continue;
    }
    try {
      attachments.push(await compressImageFile(file, longEdge));
    } catch (err) {
      errors.push(
        isUiError(err)
          ? err
          : makeUiError(
              "image_invalid",
              `「${file.name}」处理失败，请更换图片后重试。`,
              { raw: errorText(err) },
            ),
      );
    }
  }

  return { attachments, errors };
}

/** 打开系统文件选择器（PNG/JPEG/WebP，多选） */
export function pickImageFiles(): Promise<File[]> {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return Promise.resolve([]);
  }
  return new Promise<File[]>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = SUPPORTED_IMAGE_TYPES.join(",");
    input.multiple = true;
    input.style.display = "none";

    let settled = false;
    // window focus 兜底：部分浏览器不派发 input 的 cancel 事件
    let focusTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      input.removeEventListener("change", onChange);
      input.removeEventListener("cancel", onCancel);
      window.removeEventListener("focus", onFocus);
      if (focusTimer !== null) clearTimeout(focusTimer);
      input.remove();
    };

    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(files);
    };

    function onChange() {
      finish(Array.from(input.files ?? []));
    }

    function onCancel() {
      finish([]);
    }

    function onFocus() {
      // 回到窗口后稍等，让 change 先到；仍无选择则视为取消
      focusTimer = setTimeout(() => {
        if (!settled) finish(Array.from(input.files ?? []));
      }, 300);
    }

    input.addEventListener("change", onChange);
    input.addEventListener("cancel", onCancel);
    window.addEventListener("focus", onFocus);

    document.body.appendChild(input);
    input.click();
  });
}