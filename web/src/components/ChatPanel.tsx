'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, api } from '../lib/api';
import type { ChatMessageRecord } from '../lib/types';

function getAvatarStyle(userId: string, isMine: boolean): string {
  if (isMine) return 'initials-badge initials-badge--self';
  let sum = 0;
  for (let i = 0; i < userId.length; i++) sum += userId.charCodeAt(i);
  return sum % 2 === 0 ? 'initials-badge initials-badge--mar' : 'initials-badge initials-badge--blz';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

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
  const [notice, setNotice] = useState<{ kind: 'error' | 'moderation'; text: string } | null>(null);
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
      setNotice({ kind: 'error', text: 'Enter a message before sending.' });
      return;
    }
    if (trimmed.length > 500) {
      setNotice({ kind: 'error', text: 'Messages must be 500 characters or fewer.' });
      return;
    }

    setNotice(null);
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
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setText(trimmed);
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setNotice({
            kind: 'moderation',
            text: err.message || 'Blocked by match safety moderation — please keep fan chat respectful.',
          });
        } else {
          const retryHint =
            err.status === 429 && err.retryAfterSeconds
              ? ` Try again in ${err.retryAfterSeconds}s.`
              : '';
          setNotice({ kind: 'error', text: `${err.message}${retryHint}` });
        }
      } else {
        setNotice({ kind: 'error', text: 'Could not send message. Please try again.' });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel" aria-label="Fan chat">
      <div className="panel-header">
        <h2 className="panel-title">Fan Chat</h2>
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Live Fan Thread
        </span>
      </div>

      <div
        ref={listRef}
        style={{
          maxHeight: 280,
          minHeight: messages.length === 0 ? 0 : 120,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--surface-panel)',
        }}
      >
        {messages.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', padding: '14px 16px' }}>
            No fan messages yet — drop the first reaction below.
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className="chat-bubble"
                style={{
                  opacity: m.optimistic ? 0.6 : 1,
                  padding: '10px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  background: isMine ? '#FFF8F6' : 'transparent',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <span className={getAvatarStyle(m.userId, isMine)} aria-hidden="true">
                  {getInitials(m.name)}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {m.name}
                    </strong>
                    <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 10.5 }}>
                      {m.optimistic
                        ? 'sending…'
                        : new Date(m.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                    </span>
                  </div>
                  <div style={{ fontSize: 13.5, marginTop: 2, color: 'var(--text-secondary)', wordBreak: 'break-word' }}>{m.text}</div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="panel-body" style={{ borderTop: '1px solid var(--border-hairline)' }}>
        {notice && (
          <div
            className={notice.kind === 'moderation' ? 'alert alert--moderation' : 'alert alert--error'}
            role="alert"
            style={{ marginBottom: 10 }}
          >
            {notice.kind === 'moderation' ? (
              <>
                <span className="mono" style={{ fontWeight: 700, flexShrink: 0 }}>
                  [FILTERED]
                </span>
                <span>{notice.text}</span>
              </>
            ) : (
              notice.text
            )}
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
              {sending ? 'Sending…' : 'Send'}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
