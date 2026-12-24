'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, api } from '../lib/api';
import type { ChatMessageRecord } from '../lib/types';

export function ChatPanel({
  matchId = 'demo',
  messages,
  setMessages,
}: {
  matchId?: string;
  messages: ChatMessageRecord[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessageRecord[]>>;
}) {
  const { user, token } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !user || sending) return;

    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMsg('Enter a message before sending.');
      return;
    }
    if (trimmed.length > 500) {
      setErrorMsg('Messages must be 500 characters or fewer.');
      return;
    }

    setErrorMsg(null);
    setSending(true);
    const tempId = `opt-chat-${Date.now()}`;
    const optimistic: ChatMessageRecord = {
      id: tempId,
      matchId,
      userId: user.id,
      name: user.name,
      text: trimmed,
      createdAt: new Date().toISOString(),
      optimistic: true,
    };

    setMessages((prev) => [...prev, optimistic]);
    setText('');

    try {
      const res = await api.sendChat(matchId, trimmed, token);
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        if (withoutTemp.some((m) => m.id === res.message.id)) {
          return withoutTemp;
        }
        return [...withoutTemp, res.message];
      });
    } catch (err) {
      // Visible rollback on 422 moderation or 429 rate-limit
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setText(trimmed);
      if (err instanceof ApiError) {
        const retryHint =
          err.status === 429 && err.retryAfterSeconds
            ? ` Try again in ${err.retryAfterSeconds}s.`
            : '';
        setErrorMsg(`${err.message}${retryHint}`);
      } else {
        setErrorMsg('Could not send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel" aria-label="Fan chat">
      <div className="panel-header">
        <h2 className="panel-title">Fan Chat</h2>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          5 msgs / 10s · AI moderated
        </span>
      </div>

      <div
        ref={listRef}
        style={{
          height: 280,
          overflowY: 'auto',
          padding: 14,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          background: 'var(--bg-void)',
        }}
      >
        {messages.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
            No messages yet. Start the match-day conversation.
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              style={{
                opacity: m.optimistic ? 0.65 : 1,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'var(--surface-1)',
                border: '1px solid rgba(52, 65, 76, 0.5)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                <strong style={{ color: 'var(--accent-lime)' }}>{m.name}</strong>
                <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                  {m.optimistic
                    ? 'sending…'
                    : new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                </span>
              </div>
              <div style={{ fontSize: 14, marginTop: 3, wordBreak: 'break-word' }}>{m.text}</div>
            </div>
          ))
        )}
      </div>

      <div className="panel-body" style={{ borderTop: '1px solid rgba(52, 65, 76, 0.7)' }}>
        {errorMsg && (
          <div className="alert alert--error" role="alert" style={{ marginBottom: 10 }}>
            {errorMsg}
          </div>
        )}

        {!user ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Sign in to join fan chat.
            </span>
            <Link href="/login" className="btn btn-primary btn-sm">
              Sign In to Chat
            </Link>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSend(e)} style={{ display: 'flex', gap: 8 }}>
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              className="input"
              type="text"
              maxLength={500}
              placeholder="Share a match reaction…"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={sending}>
              {sending ? 'Sending…' : 'Send Message'}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
