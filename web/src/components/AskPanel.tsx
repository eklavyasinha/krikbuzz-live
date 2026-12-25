'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, api } from '../lib/api';

interface SpeechRecognitionResultEventLike {
  results: ArrayLike<ArrayLike<{ transcript?: string }>>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SAMPLE_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who has the best bowling figures?',
  'How was the previous over?',
];

export function AskPanel({ matchId = 'demo' }: { matchId?: string }) {
  const { user, token } = useAuth();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    setVoiceSupported(getSpeechRecognitionCtor() !== null);
    return () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    };
  }, []);

  async function submitQuestion(qText: string) {
    if (!token || asking) return;
    const trimmed = qText.trim();
    if (!trimmed) {
      setErrorMsg('Enter a question about this match.');
      return;
    }

    setErrorMsg(null);
    setAsking(true);
    try {
      const res = await api.askMatch(matchId, trimmed, token);
      setAskedQuestion(trimmed);
      setAnswer(res.answer);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Unable to answer right now. Please retry.'
      );
    } finally {
      setAsking(false);
    }
  }

  function handleVoiceToggle() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      setVoiceNote(null);
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      setVoiceNote('Voice Ask uses browser speech recognition (Chrome/Edge/Safari); type your question above.');
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = 'en-IN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      setErrorMsg(null);
      setVoiceNote('Listening… ask about scores, batters, bowlers, or overs.');
      setListening(true);

      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
        setListening(false);
        recognitionRef.current = null;
        if (!transcript) {
          setVoiceNote('Could not catch that question — try speaking again or type above.');
          return;
        }
        setVoiceNote(null);
        setQuestion(transcript);
        void submitQuestion(transcript);
      };

      recognition.onerror = (event) => {
        setListening(false);
        recognitionRef.current = null;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceNote('Microphone access denied — type your question above instead.');
        } else if (event.error === 'no-speech') {
          setVoiceNote('No speech detected — tap Voice to try again.');
        } else if (event.error !== 'aborted') {
          setVoiceNote('Voice input unavailable right now — type your question above.');
        } else {
          setVoiceNote(null);
        }
      };

      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };

      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
      setVoiceNote('Unable to start microphone — type your question above.');
    }
  }

  return (
    <section className="panel" aria-label="Ask the match">
      <div className="panel-header">
        <h2 className="panel-title">Ask the Match</h2>
        <span className="status-pill mono" style={{ padding: '2px 8px', fontSize: 11, color: 'var(--accent-teal)' }}>
          DB-grounded Q&A
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>
          Facts are computed directly from persisted deliveries in this cycle. Speculative or
          out-of-scope prompts are refused honestly.
        </p>

        {!user ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Sign in to ask live match statistics questions.
            </span>
            <Link href="/login" className="btn btn-primary btn-sm">
              Sign In to Ask
            </Link>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {SAMPLE_QUESTIONS.map((sq) => (
                <button
                  key={sq}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={asking}
                  onClick={() => {
                    setQuestion(sq);
                    void submitQuestion(sq);
                  }}
                >
                  {sq}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(question);
              }}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
            >
              <label htmlFor="ask-input" className="sr-only">
                Ask a match question
              </label>
              <input
                id="ask-input"
                className="input"
                type="text"
                maxLength={500}
                placeholder="Ask about scores, batters, bowlers, overs…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                style={{ flex: '1 1 200px' }}
              />
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleVoiceToggle}
                disabled={asking}
                aria-pressed={listening}
                aria-label={listening ? 'Stop voice question' : 'Ask by voice'}
                data-testid="voice-ask-btn"
                title={
                  voiceSupported
                    ? 'Ask the match by voice (Web Speech API)'
                    : 'Voice Ask (requires browser speech support)'
                }
              >
                {listening ? 'Stop Mic' : 'Voice'}
              </button>
              <button type="submit" className="btn btn-primary" disabled={asking}>
                {asking ? 'Checking…' : 'Ask'}
              </button>
            </form>

            {voiceNote && (
              <div
                className="mono"
                role="status"
                data-testid="voice-ask-status"
                style={{ fontSize: 12, color: listening ? 'var(--accent-lime)' : 'var(--text-secondary)' }}
              >
                {voiceNote}
              </div>
            )}
          </>
        )}

        {errorMsg && (
          <div className="alert alert--error" role="alert">
            {errorMsg}
          </div>
        )}

        {asking && !answer && <div className="skeleton" style={{ height: 64 }} />}

        {answer && (
          <div
            style={{
              padding: 16,
              borderRadius: 12,
              background: 'var(--bg-void)',
              border: '1px solid var(--border-bright)',
            }}
          >
            {askedQuestion && (
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent-lime)', marginBottom: 6 }}>
                Q: {askedQuestion}
              </div>
            )}
            <div style={{ fontSize: 14.5, lineHeight: 1.58 }}>{answer}</div>
          </div>
        )}
      </div>
    </section>
  );
}
