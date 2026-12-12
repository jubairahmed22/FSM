'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { MapPin } from 'lucide-react';
import type { Comment } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';

export type Anchor = { x: number; y: number };

const CHANGED = 'fsm:comments-changed';

/**
 * A comment thread (VIS-018) for a whole project or one photo. Comments on a photo may mark a
 * point; points are numbered in the order they were made so the list and the photo agree.
 * Withdrawn comments keep their place in the thread.
 */
export function CommentThread({
  organizationId,
  projectId,
  mediaId,
  canComment,
  anchor,
  onClearAnchor,
  onComments,
  headingLevel = 'h3',
}: {
  organizationId: string;
  projectId: string;
  mediaId?: string;
  canComment: boolean;
  anchor?: Anchor | null;
  onClearAnchor?: () => void;
  onComments?: (comments: Comment[]) => void;
  headingLevel?: 'h2' | 'h3';
}) {
  const { toast } = useFeedback();
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `/api/v1/projects/${projectId}/comments${mediaId ? `?mediaId=${mediaId}` : ''}`;

  // Held in a ref so a parent re-rendering with a new callback does not refetch the thread.
  const listener = useRef(onComments);
  useEffect(() => {
    listener.current = onComments;
  });
  const update = useCallback((next: Comment[]) => {
    setComments(next);
    listener.current?.(next);
  }, []);

  useEffect(() => {
    let live = true;
    const fetchThread = () =>
      void getJson<{ data: Comment[] }>(url, organizationId).then((r) => {
        if (live) update(r.ok ? r.data.data : []);
      });
    fetchThread();
    // Another thread on the page (the project's, or a photo's in the viewer) changed.
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ projectId: string; source: string }>).detail;
      if (detail.projectId === projectId && detail.source !== url) fetchThread();
    };
    window.addEventListener(CHANGED, onChanged);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, onChanged);
    };
  }, [url, organizationId, projectId, update]);

  const announce = () =>
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: { projectId, source: url } }));

  const dates = useDisplayFormat();
  const fmt = (iso: string) => dates.dateTime(iso);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    const result = await sendJson<Comment>(
      `/api/v1/projects/${projectId}/comments`,
      { body, mediaId: mediaId ?? null, anchor: mediaId && anchor ? anchor : null },
      { organizationId },
    );
    setBusy(false);
    if (result.ok) {
      setBody('');
      onClearAnchor?.();
      update([...(comments ?? []), result.data]);
      announce();
    } else {
      toast(result.problem.detail ?? 'Comment not posted.', 'error');
    }
  }

  async function withdraw(id: string) {
    const result = await sendJson<Comment>(
      `/api/v1/comments/${id}/withdraw`,
      {},
      { organizationId },
    );
    if (result.ok) {
      update((comments ?? []).map((c) => (c.id === id ? result.data : c)));
      announce();
    } else toast(result.problem.detail ?? 'Not withdrawn.', 'error');
  }

  const Heading = headingLevel;
  const points = pointNumbers(comments ?? []);
  const headingId = `comments-${mediaId ?? projectId}`;

  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <Heading
        id={headingId}
        className={headingLevel === 'h2' ? 'text-title-sm font-semibold' : 'font-semibold'}
      >
        Comments
      </Heading>
      {comments === null ? (
        <p className="text-label text-secondary">Loading…</p>
      ) : comments.length === 0 ? (
        <p className="text-label text-secondary">No comments yet.</p>
      ) : (
        <ol className="grid gap-3" data-testid="comment-list">
          {comments.map((c) => (
            <li key={c.id} className="grid gap-0.5 text-label" data-testid="comment">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{c.author.name}</span>
                {c.fromCollaborator ? (
                  <span className="text-caption text-secondary">External collaborator</span>
                ) : null}
                <time dateTime={c.createdAt} className="text-caption text-secondary">
                  {fmt(c.createdAt)}
                </time>
                {!mediaId && c.mediaId ? (
                  <span className="text-caption text-secondary">On a photo</span>
                ) : null}
                {points.has(c.id) ? (
                  <span className="inline-flex items-center gap-0.5 text-caption text-secondary">
                    <MapPin aria-hidden="true" className="size-3" />
                    Point {points.get(c.id)}
                  </span>
                ) : null}
              </span>
              {c.withdrawnAt ? (
                <span className="italic text-secondary">Comment withdrawn</span>
              ) : (
                <span className="whitespace-pre-line break-words">{c.body}</span>
              )}
              {c.canWithdraw ? (
                <button
                  type="button"
                  onClick={() => void withdraw(c.id)}
                  className="justify-self-start text-caption text-secondary underline"
                >
                  Withdraw<span className="sr-only"> comment by {c.author.name}</span>
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {canComment ? (
        <form onSubmit={submit} className="grid gap-2">
          <label className="grid gap-1 text-label font-medium">
            {mediaId ? 'Comment on this photo' : 'Add a comment'}
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={5000}
              rows={2}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
            />
          </label>
          {anchor ? (
            <p className="flex items-center gap-2 text-caption text-secondary">
              <MapPin aria-hidden="true" className="size-3" />
              Marks the point you chose on the photo.
              <button type="button" onClick={onClearAnchor} className="underline">
                Clear point
              </button>
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy || !body.trim()}
            className={`${secondaryButton} justify-self-start`}
          >
            Post comment
          </button>
        </form>
      ) : null}
    </section>
  );
}

/** Numbers the anchored, live comments 1, 2, 3… in thread order. */
export function pointNumbers(comments: Comment[]) {
  const map = new Map<string, number>();
  for (const c of comments) if (c.anchor && !c.withdrawnAt) map.set(c.id, map.size + 1);
  return map;
}
