"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { ImageAttachment, ImageLongEdge } from "@/lib/types";
import { filesToAttachments, MAX_IMAGES_PER_MESSAGE } from "@/lib/image";
import styles from "./Composer.module.css";

export interface ComposerSendInput {
  text: string;
  images: ImageAttachment[];
  /** 本次输入是否来自粘贴（用于把来源标为 clipboard） */
  viaPaste?: boolean;
}

export interface ComposerSeed {
  text: string;
  nonce: number;
}

interface ComposerProps {
  disabled?: boolean;
  longEdge: ImageLongEdge;
  seed?: ComposerSeed | null;
  onSend: (input: ComposerSendInput) => void;
  onToast: (message: string, kind?: "info" | "success" | "error") => void;
  onDebug?: (label: string, detail: string) => void;
  /** Android 壳里用原生读剪贴板（WebView 的 navigator.clipboard 常不可用）；不传则用浏览器 API */
  onReadClipboard?: () => Promise<string>;
}

export default function Composer({
  disabled,
  longEdge,
  seed,
  onSend,
  onToast,
  onDebug,
  onReadClipboard,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastSeed = useRef(0);
  /** 本行输入是否来自粘贴（三路线里的「剪贴板」） */
  const pastedRef = useRef(false);

  useEffect(() => {
    if (!seed || seed.nonce === lastSeed.current) return;
    lastSeed.current = seed.nonce;
    setText(seed.text);
    textareaRef.current?.focus();
  }, [seed]);

  const resize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  };

  useEffect(resize, [text]);

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    const room = MAX_IMAGES_PER_MESSAGE - images.length;
    if (room <= 0) {
      onToast(`一条消息最多 ${MAX_IMAGES_PER_MESSAGE} 张图片`, "error");
      return;
    }
    setCompressing(true);
    try {
      const { attachments, errors } = await filesToAttachments(files.slice(0, room), longEdge);
      if (errors.length > 0) onToast(errors[0].message, "error");
      if (attachments.length > 0) {
        setImages((prev) => [...prev, ...attachments].slice(0, MAX_IMAGES_PER_MESSAGE));
        onDebug?.(
          "compress",
          attachments
            .map(
              (a) =>
                `${a.name}: ${Math.round(a.originalBytes / 1024)}KB→${Math.round(
                  a.compressedBytes / 1024,
                )}KB, ${a.width}×${a.height}, ${a.compressMs ?? 0}ms`,
            )
            .join("\n"),
        );
      }
      if (files.length > room) {
        onToast(`已忽略超出的 ${files.length - room} 张图片`, "info");
      }
    } catch (error) {
      onToast(error instanceof Error ? error.message : "图片处理失败", "error");
    } finally {
      setCompressing(false);
    }
  };

  /** 路线②演示：读前台剪贴板文字，并把来源标记为 clipboard */
  const readClipboard = async () => {
    if (disabled) return;
    try {
      // Android 壳里 navigator.clipboard 常不可用，改走原生 clipboard.read
      const pasted = (
        onReadClipboard ? await onReadClipboard() : await navigator.clipboard.readText()
      ).trim();
      if (!pasted) {
        onToast("剪贴板里没有文字", "info");
        return;
      }
      setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${pasted}` : pasted));
      pastedRef.current = true;
      onDebug?.("clipboard", `读入 ${pasted.length} 字`);
      requestAnimationFrame(() => {
        resize();
        textareaRef.current?.focus();
      });
    } catch {
      onToast("浏览器未授权读取剪贴板，请手动粘贴", "error");
    }
  };

  const send = () => {
    const value = text.trim();
    if (disabled || compressing) return;
    if (!value && images.length === 0) return;
    onSend({ text: value, images, viaPaste: pastedRef.current });
    pastedRef.current = false;
    setText("");
    setImages([]);
    requestAnimationFrame(() => {
      resize();
      textareaRef.current?.focus();
    });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  const onPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    pastedRef.current = true;
    const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length > 0) {
      event.preventDefault();
      void addFiles(files);
    }
  };

  const removeImage = (id: string) => {
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const empty = !text.trim() && images.length === 0;

  return (
    <form
      className={`${styles.composer} ${dragging ? styles.dragging : ""}`}
      data-testid="composer"
      onSubmit={onSubmit}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const files = Array.from(e.dataTransfer.files ?? []).filter((f) =>
          f.type.startsWith("image/"),
        );
        void addFiles(files);
      }}
    >
      {empty && (
        <div className={styles.hint}>试试上传一张课件截图或课程表，也可以直接输入文字</div>
      )}

      {images.length > 0 && (
        <div className={styles.thumbs}>
          {images.map((image) => (
            <div className={styles.thumb} key={image.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.dataUrl} alt={image.name} />
              <button
                type="button"
                className={styles.thumbRemove}
                aria-label={`移除 ${image.name}`}
                onClick={() => removeImage(image.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className={styles.row}>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          data-testid="composer-file-input"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            void addFiles(files);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          className={`btn btn-icon btn-ghost ${styles.attach}`}
          aria-label="添加图片"
          title="添加图片（PNG / JPEG / WebP，最多 4 张）"
          onClick={() => fileRef.current?.click()}
          disabled={compressing}
        >
          {compressing ? (
            <span className="spinner" />
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M12 5v14M5 12h14"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          )}
        </button>

        <button
          type="button"
          className={`btn btn-icon btn-ghost ${styles.attach}`}
          data-testid="composer-read-clipboard"
          aria-label="读剪贴板"
          title="读取剪贴板里的文字（路线②：前台剪贴板）"
          onClick={() => void readClipboard()}
          disabled={disabled}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M8 6H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-2"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path d="M8 11h8M8 15h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>

        <textarea
          ref={textareaRef}
          className={styles.textarea}
          data-testid="composer-textarea"
          value={text}
          rows={1}
          placeholder="上传截图或输入你的安排…（Enter 发送，Shift+Enter 换行）"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          disabled={disabled}
          aria-label="输入日程内容"
        />

        <button
          type="submit"
          className={`btn btn-primary ${styles.send}`}
          data-testid="composer-send"
          disabled={disabled || compressing || empty}
          aria-label="发送"
        >
          {disabled ? <span className="spinner" /> : "发送"}
        </button>
      </div>

      <div className={styles.footnote}>
        <span>图片会在浏览器压缩后直接发送给你配置的模型服务商，本站不转发、不存储。</span>
      </div>
    </form>
  );
}