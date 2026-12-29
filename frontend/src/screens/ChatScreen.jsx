import { useEffect, useRef, useState } from "react";
import { Send, Trash2 } from "lucide-react";
import { clearChatHistory, getChatHistory, sendChatMessage } from "../api";
import { useApp } from "../hooks/useApp";
import { extractList } from "../utils/song";
import TrackRow from "../components/TrackRow";

const SUGGESTIONS = [
  "Recommend a calm playlist",
  "What should I listen to for focus?",
  "Find upbeat songs for a workout",
  "Play something relaxing",
];

let localMessageSeq = 0;

function nextLocalId(prefix) {
  localMessageSeq += 1;
  return `${prefix}-${localMessageSeq}`;
}

function normalizeMessage(raw, index) {
  if (!raw || typeof raw !== "object") return null;
  const role = raw.role || raw.sender || (raw.is_user ? "user" : "assistant");
  const content =
    raw.content ||
    raw.message ||
    raw.text ||
    raw.reply ||
    raw.response ||
    "";
  const songs = extractList(
    raw.songs || raw.tracks || raw.recommendations || raw.music || []
  );
  if (!content && !songs.length) return null;
  return {
    id: raw.id ?? `history-${index}`,
    role: role === "user" ? "user" : "assistant",
    content: String(content),
    songs,
  };
}

export default function ChatScreen() {
  const { confirm, toast } = useApp();
  const [messages, setMessages] = useState([]);
  const [clearing, setClearing] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState("");
  const listRef = useRef(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await getChatHistory(20);
        const list = Array.isArray(data)
          ? data
          : data?.messages || data?.history || data?.items || [];
        const parsed = (Array.isArray(list) ? list : [])
          .map(normalizeMessage)
          .filter(Boolean);
        if (active) setMessages(parsed);
      } catch {
        // A fresh conversation is fine if history cannot be loaded.
      } finally {
        if (active) setHistoryLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const handleClear = async () => {
    if (!messages.length || clearing) return;
    const ok = await confirm({
      title: "Clear chat history?",
      message: "This removes your past messages with LyriBotix AI.",
      confirmLabel: "Clear",
      danger: true,
    });
    if (!ok) return;
    setClearing(true);
    try {
      await clearChatHistory();
      setMessages([]);
      setError("");
      toast("Chat history cleared", "success");
    } catch (err) {
      toast(err.message || "Could not clear chat history", "error");
    } finally {
      setClearing(false);
    }
  };

  const send = async (text) => {
    const content = (text ?? input).trim();
    if (!content || sending) return;

    const userMessage = {
      id: nextLocalId("local-user"),
      role: "user",
      content,
      songs: [],
    };
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setError("");
    setSending(true);

    try {
      const data = await sendChatMessage(content);
      const reply =
        typeof data === "string"
          ? { content: data }
          : data?.reply ??
            data?.response ??
            data?.message ??
            data?.assistant_message ??
            data?.text ??
            data?.answer ??
            data?.content ??
            "";
      const songs = extractList(
        data?.songs ||
          data?.tracks ||
          data?.recommendations ||
          data?.music ||
          []
      );
      setMessages((prev) => [
        ...prev,
        {
          id: nextLocalId("local-assistant"),
          role: "assistant",
          content: typeof reply === "string" ? reply : String(reply || ""),
          songs,
        },
      ]);
    } catch (err) {
      const message = err.message || "The assistant is unavailable right now.";
      setError(message);
      setMessages((prev) => [
        ...prev,
        {
          id: nextLocalId("local-error"),
          role: "assistant",
          content: message,
          songs: [],
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="chat-screen">
      <div className="section-head chat-head">
        <h1 className="section-title">AI Chat</h1>
        {messages.length > 0 && !historyLoading && (
          <button
            className="link-action"
            onClick={handleClear}
            disabled={clearing || sending}
            aria-label="Clear chat history"
          >
            <Trash2 size={14} className="link-action-icon" />
            {clearing ? "Clearing..." : "Clear"}
          </button>
        )}
      </div>

      <div className="chat-messages" aria-live="polite" ref={listRef}>
        {historyLoading ? (
          <div className="chat-bubble assistant">Loading conversation...</div>
        ) : messages.length === 0 ? (
          <div className="empty-state chat-empty">
            <div className="row-title">Ask LyriBotix anything about music</div>
            <div className="sub-title">
              Get songs matched to your mood, artists you might like, or a playlist for the moment.
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`chat-msg ${msg.role}`}>
              <div className={`chat-bubble ${msg.role}${msg.isError ? " error" : ""}`}>
                {msg.content}
              </div>
              {msg.songs?.length > 0 && (
                <div className="chat-reply-songs">
                  {msg.songs.map((song, i) => (
                    <TrackRow key={song.id || i} song={song} list={msg.songs} />
                  ))}
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="chat-bubble assistant" aria-label="Assistant is typing">
            Thinking...
          </div>
        )}
      </div>

      <div className="chat-prompts">
        {SUGGESTIONS.map((prompt) => (
          <button
            key={prompt}
            className="tab-chip"
            type="button"
            onClick={() => send(prompt)}
            disabled={sending}
          >
            {prompt}
          </button>
        ))}
      </div>

      {error && (
        <div className="chat-error" role="alert">
          {error}
        </div>
      )}

      <form
        className="chat-input-bar"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          className="input-pill"
          type="text"
          placeholder="Ask for a song, mood or artist..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="Message LyriBotix AI"
        />
        <button
          type="submit"
          className="btn btn-accent chat-send"
          aria-label="Send message"
          disabled={sending || !input.trim()}
        >
          <Send size={18} />
        </button>
      </form>
    </div>
  );
}
