'use client';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { ApiError, api } from '../lib/api';
import type { MatchScorecardFacts, MatchSummary } from '../lib/types';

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

export function AskPanel({
  matchId = 'demo',
  match = null,
  scorecard = null,
}: {
  matchId?: string;
  match?: MatchSummary | null;
  scorecard?: MatchScorecardFacts | null;
}) {
  const activeInnCard =
    scorecard?.innings.find((i) => i.innings === (match?.currentInnings ?? scorecard.currentInnings)) ??
    scorecard?.innings[scorecard.innings.length - 1];
  const topBatter = activeInnCard
    ? [...activeInnCard.batters].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)[0]
    : null;
  const topBowler = activeInnCard
    ? [...activeInnCard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
    : null;
  const { user, token } = useAuth();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [guestPromptedQuestion, setGuestPromptedQuestion] = useState<string | null>(null);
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
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Match Stats Q&amp;A
        </span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>
          Instant answers grounded strictly in live demo ball-by-ball scoring data. Speculative or
          out-of-scope prompts are refused honestly.
        </p>

        {!user ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {SAMPLE_QUESTIONS.map((sq) => (
                <button
                  key={sq}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    background:
                      guestPromptedQuestion === sq ? '#FFF5F2' : 'var(--surface-raised)',
                    borderColor:
                      guestPromptedQuestion === sq ? 'var(--accent-coral)' : 'var(--border-hairline)',
                  }}
                  onClick={() => setGuestPromptedQuestion(sq)}
                >
                  {sq}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', paddingTop: 2 }}>
              <span role="status" style={{ fontSize: 13, color: guestPromptedQuestion ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                {guestPromptedQuestion
                  ? `Sign in as a fan to ask: “${guestPromptedQuestion}”`
                  : 'Sign in to ask live match statistics questions.'}
              </span>
              <Link href="/login" className="btn btn-primary btn-sm">
                Sign In to Ask
              </Link>
            </div>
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
                style={{ fontSize: 12, color: listening ? 'var(--text-primary)' : 'var(--text-secondary)' }}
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
              padding: 14,
              borderRadius: 10,
              background: 'var(--surface-raised)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            {askedQuestion && (
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Q: {askedQuestion}
              </div>
            )}
            <div style={{ fontSize: 14.5, lineHeight: 1.58 }}>{answer}</div>
          </div>
        )}

        {match && (
          <div
            style={{
              paddingTop: 12,
              borderTop: '1px solid var(--border-hairline)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 10,
            }}
            aria-label="Current match quick reference"
          >
            <div style={{ padding: '10px 12px', borderRadius: 8, background: 'var(--surface-raised)', border: '1px solid var(--border-hairline)' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--text-muted)' }}>
                Current Score
              </div>
              <div className="mono" style={{ fontSize: 13.5, fontWeight: 700, marginTop: 3 }}>
                {match.score.runs}/{match.score.wickets} ({match.score.overs} ov)
              </div>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: 8, background: 'var(--surface-raised)', border: '1px solid var(--border-hairline)' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--text-muted)' }}>
                Top Scorer
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 700, marginTop: 3 }}>
                {topBatter ? `${topBatter.name} ${topBatter.runs}(${topBatter.ballsFaced})` : 'Pending'}
              </div>
            </div>
            <div style={{ padding: '10px 12px', borderRadius: 8, background: 'var(--surface-raised)', border: '1px solid var(--border-hairline)' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'var(--text-muted)' }}>
                Top Bowler
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 700, marginTop: 3 }}>
                {topBowler ? `${topBowler.name} ${topBowler.wickets}-${topBowler.runsConceded}` : 'Pending'}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
