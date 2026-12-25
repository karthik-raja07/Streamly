"use client";

import React, { useEffect, useRef, useState } from "react";
import { auth } from "@/lib/firebase";
import {
  ALLOWED_CALL_FILE_ACCEPT,
  formatBytes,
  getCallMaxFileSizeBytes,
  getCallMaxFileSizeMb,
} from "@/lib/call-files";
import type { CallChatMessage } from "@/lib/useVideoCall";

const QUICK_EMOJIS = [
  "😀", "😂", "😊", "😍", "🥳", "😎", "🤔", "😮",
  "👍", "👏", "🙌", "🔥", "❤️", "🎉", "✅", "👀",
  "✋", "🙏", "💡", "📌", "💻", "🎥", "🎤", "📎",
];

interface ChatPanelProps {
  messages: CallChatMessage[];
  currentUid: string;
  canSendChat: boolean;
  allowParticipantChat: boolean;
  canManageChat: boolean;
  onToggleParticipantChat: (enabled: boolean) => Promise<void>;
  onSendMessage: (text: string) => Promise<{ ok: boolean; error?: string }>;
  onUploadFile: (
    file: File,
    caption?: string,
    onProgress?: (pct: number) => void
  ) => Promise<{ ok: boolean; error?: string }>;
  onClose?: () => void;
}

export default function ChatPanel({
  messages,
  currentUid,
  canSendChat,
  allowParticipantChat,
  canManageChat,
  onToggleParticipantChat,
  onSendMessage,
  onUploadFile,
  onClose,
}: ChatPanelProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const maxMb = getCallMaxFileSizeMb();
  const maxBytes = getCallMaxFileSizeBytes();

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  function handleInsertEmoji(emoji: string) {
    setText((prev) => `${prev}${emoji}`);
    setShowEmojiPicker(false);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0] || null;
    e.target.value = "";
    if (!file) return;

    if (file.size === 0) {
      setError("Selected file is empty.");
      return;
    }
    if (file.size > maxBytes) {
      setError(`File exceeds the ${maxMb} MB limit.`);
      return;
    }
    setSelectedFile(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSendChat || sending) return;
    setError(null);

    if (selectedFile) {
      setSending(true);
      setUploadProgress(0);
      const res = await onUploadFile(selectedFile, text.trim(), (pct) => {
        setUploadProgress(pct);
      });
      setSending(false);
      setUploadProgress(null);
      if (!res.ok) {
        setError(res.error || "Could not upload file.");
        return;
      }
      setSelectedFile(null);
      setText("");
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    const res = await onSendMessage(trimmed);
    setSending(false);
    if (!res.ok) {
      setError(res.error || "Could not send message.");
      return;
    }
    setText("");
  }

  async function handleDownloadFile(msg: CallChatMessage) {
    if (!msg.file || downloadingId) return;
    const user = auth.currentUser;
    if (!user) return;
    setDownloadingId(msg.id);
    setError(null);

    try {
      const token = await user.getIdToken();
      const res = await fetch(msg.file.downloadUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error || "Could not download file.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = msg.file.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch {
      setError("Network error while downloading file.");
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <aside
      aria-label="In-call chat"
      className="flex h-full max-h-[75vh] w-full flex-col rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900/80 lg:max-h-[calc(100vh-14rem)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div>
          <h2 className="text-sm font-bold">Meeting Chat</h2>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Files up to {maxMb} MB supported
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canManageChat && (
            <button
              type="button"
              onClick={() => void onToggleParticipantChat(!allowParticipantChat)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                allowParticipantChat
                  ? "bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  : "bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 dark:text-amber-400"
              }`}
              title={
                allowParticipantChat
                  ? "Disable chat for normal participants"
                  : "Enable chat for all participants"
              }
            >
              {allowParticipantChat ? "Chat Open" : "Chat Restricted"}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat panel"
              className="cursor-pointer rounded-lg p-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Messages Feed */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center text-center text-xs text-zinc-500 dark:text-zinc-400">
            <p className="font-medium">No messages yet</p>
            <p className="mt-1 text-[11px]">
              Send a message, emoji, or file to everyone in the meeting.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderUid === currentUid;
            const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });

            return (
              <div key={msg.id} className="flex items-start gap-2.5">
                {msg.senderPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={msg.senderPhoto}
                    alt={msg.senderName}
                    referrerPolicy="no-referrer"
                    className="h-7 w-7 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[10px] font-bold text-white">
                    {msg.senderName.slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-xs font-semibold">
                      {msg.senderName} {isMine ? "(You)" : ""}
                    </span>
                    <span className="shrink-0 text-[10px] text-zinc-400">
                      {timeLabel}
                    </span>
                  </div>

                  {msg.text && (
                    <p className="mt-0.5 whitespace-pre-wrap break-words rounded-xl bg-zinc-100 px-3 py-2 text-xs text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                      {msg.text}
                    </p>
                  )}

                  {msg.type === "file" && msg.file && (
                    <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-700 dark:bg-zinc-950/60">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">
                          {msg.file.fileName}
                        </p>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                          {formatBytes(msg.file.sizeBytes)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={downloadingId === msg.id}
                        onClick={() => void handleDownloadFile(msg)}
                        className="shrink-0 cursor-pointer rounded-lg bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                      >
                        {downloadingId === msg.id ? "..." : "Download"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer */}
      <div className="relative border-t border-zinc-200 p-3 dark:border-zinc-800">
        {error && (
          <p className="mb-2 rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] font-medium text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        {selectedFile && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-xs">
            <div className="min-w-0">
              <p className="truncate font-semibold">{selectedFile.name}</p>
              <p className="text-[10px] text-zinc-500">
                {formatBytes(selectedFile.size)}
              </p>
            </div>
            <button
              type="button"
              disabled={sending}
              onClick={() => setSelectedFile(null)}
              className="cursor-pointer text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
            >
              Remove
            </button>
          </div>
        )}

        {uploadProgress !== null && (
          <div className="mb-2">
            <div className="mb-1 flex justify-between text-[10px] font-medium text-zinc-500">
              <span>Uploading file...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {showEmojiPicker && (
          <div className="absolute bottom-full left-3 right-3 mb-2 grid grid-cols-8 gap-1 rounded-2xl border border-zinc-200 bg-white p-2 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
            {QUICK_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => handleInsertEmoji(emoji)}
                className="cursor-pointer rounded-lg p-1.5 text-base transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {!canSendChat ? (
          <div className="rounded-xl bg-zinc-100 px-3 py-2 text-center text-xs text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            Chat is disabled for participants by the host.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_CALL_FILE_ACCEPT}
              onChange={handleFileChange}
              className="hidden"
            />

            <button
              type="button"
              disabled={sending}
              onClick={() => fileInputRef.current?.click()}
              title={`Attach file (max ${maxMb} MB)`}
              aria-label="Attach file"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-300 bg-white text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>

            <button
              type="button"
              disabled={sending}
              onClick={() => setShowEmojiPicker((prev) => !prev)}
              title="Insert emoji"
              aria-label="Insert emoji"
              className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-300 bg-white text-base transition hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            >
              😊
            </button>

            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                selectedFile ? "Add a caption (optional)..." : "Send a message..."
              }
              maxLength={1000}
              disabled={sending}
              className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs outline-none transition focus:border-blue-500 dark:border-zinc-700 dark:bg-zinc-950"
            />

            <button
              type="submit"
              disabled={sending || (!text.trim() && !selectedFile)}
              className="shrink-0 cursor-pointer rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
            >
              {sending ? "..." : "Send"}
            </button>
          </form>
        )}
      </div>
    </aside>
  );
}
