import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { postFeedback } from '../api';
import {
  CATEGORY_CHOICES,
  COMMENT_MAX,
  draftProblem,
  EMPTY_DRAFT,
  feedbackErrorText,
  feedbackPayload,
  OFFLINE_TEXT,
  type FeedbackDraft,
} from '../lib/feedback';
import type { Route, Stop } from '../types';

interface Props {
  /** What the passenger has selected on the map; offered as what the message is about */
  route: Route | undefined;
  stop: Stop | undefined;
  hidden: boolean;
  onClose: () => void;
}

type Phase = 'editing' | 'sending' | 'sent';

/** Anonymous feedback (FR1, UC001). Takes the place of the vehicle list while it is open. */
export function FeedbackForm({ route, stop, hidden, onClose }: Props) {
  const [draft, setDraft] = useState<FeedbackDraft>(EMPTY_DRAFT);
  const [phase, setPhase] = useState<Phase>('editing');
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  const commentId = useId();
  const countId = useId();

  // Move focus into the form when it opens, and to the confirmation once sent
  useEffect(() => headingRef.current?.focus(), []);
  useEffect(() => {
    if (phase === 'sent') doneRef.current?.focus();
  }, [phase]);

  const change = (part: Partial<FeedbackDraft>) => setDraft((d) => ({ ...d, ...part }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = draftProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setPhase('sending');
    setError(null);
    try {
      const result = await postFeedback(
        feedbackPayload(draft, { routeId: route?.id, stopId: stop?.id }),
      );
      if (result.ok) {
        setPhase('sent');
        return;
      }
      setError(feedbackErrorText(result.status, result.body));
    } catch {
      setError(OFFLINE_TEXT);
    }
    setPhase('editing');
  };

  if (phase === 'sent') {
    return (
      <section className="feedback" aria-label="Feedback" hidden={hidden}>
        <p className="feedback__done" ref={doneRef} tabIndex={-1}>
          Thank you. Your message was sent to the operator.
        </p>
        <div className="feedback__actions">
          <button
            type="button"
            className="feedback__secondary"
            onClick={() => {
              setDraft(EMPTY_DRAFT);
              setPhase('editing');
            }}
          >
            Send another
          </button>
          <button type="button" className="feedback__primary" onClick={onClose}>
            Back to vehicles
          </button>
        </div>
      </section>
    );
  }

  const length = draft.comment.trim().length;

  return (
    <section className="feedback" aria-labelledby={`${commentId}-title`} hidden={hidden}>
      <h2 className="feedback__title" id={`${commentId}-title`} ref={headingRef} tabIndex={-1}>
        Send feedback
      </h2>
      <p className="feedback__note">
        The operator reads every message but cannot reply. Please leave out your name and contact
        details.
      </p>

      <form onSubmit={submit} noValidate>
        <fieldset className="feedback__choices">
          <legend>What is it about?</legend>
          {CATEGORY_CHOICES.map((c) => (
            <label key={c.value} className="feedback__choice">
              <input
                type="radio"
                name="category"
                value={c.value}
                checked={draft.category === c.value}
                onChange={() => change({ category: c.value })}
              />
              <span>
                <span className="feedback__choice-label">{c.label}</span>
                {c.hint && <span className="feedback__choice-hint">{c.hint}</span>}
              </span>
            </label>
          ))}
        </fieldset>

        {(route || stop) && (
          <fieldset className="feedback__about">
            <legend>Attach what you selected</legend>
            {route && (
              <label>
                <input
                  type="checkbox"
                  checked={draft.withRoute}
                  onChange={(e) => change({ withRoute: e.target.checked })}
                />
                Line {route.shortName}
              </label>
            )}
            {stop && (
              <label>
                <input
                  type="checkbox"
                  checked={draft.withStop}
                  onChange={(e) => change({ withStop: e.target.checked })}
                />
                Stop {stop.name}
              </label>
            )}
          </fieldset>
        )}

        <label className="feedback__label" htmlFor={commentId}>
          Your message
        </label>
        <textarea
          id={commentId}
          className="feedback__comment"
          rows={5}
          maxLength={COMMENT_MAX}
          aria-describedby={countId}
          value={draft.comment}
          onChange={(e) => change({ comment: e.target.value })}
        />
        <p className="feedback__count" id={countId}>
          {length} of {COMMENT_MAX} characters
        </p>

        {error && (
          <p className="feedback__error" role="alert">
            {error}
          </p>
        )}

        <div className="feedback__actions">
          <button type="button" className="feedback__secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="feedback__primary" disabled={phase === 'sending'}>
            {phase === 'sending' ? 'Sending…' : 'Send feedback'}
          </button>
        </div>
      </form>
    </section>
  );
}
