'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ImageOff, ImagePlus, Loader2, MessageSquare } from 'lucide-react';
import type {
  Collaboration,
  CollaborationComment,
  CollaborationPhoto,
  CollaborationUpload,
} from '@fsm/contracts';
import { FormAlert } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';

async function sha256(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** In the viewer's own locale and zone: collaborators do not see organization settings. */
const when = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

const ACCEPTED = 'image/jpeg,image/png,image/webp,image/heic';

/** VIS-020: one shared project as an outside collaborator sees it. */
export function CollaborationView({ initial }: { initial: Collaboration }) {
  const [data, setData] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [uploading, setUploading] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const canUpload = data.capabilities.includes('upload');
  const canComment = data.capabilities.includes('comment');
  const base = `/api/v1/collaborations/${data.id}`;
  const [savingEmails, setSavingEmails] = useState(false);

  async function setCommentEmails(on: boolean) {
    // Shown at once; put back if the server did not take it.
    setData((d) => ({ ...d, commentEmails: on }));
    setSavingEmails(true);
    const r = await sendJson<{ commentEmails: boolean }>(
      `${base}/preferences`,
      { commentEmails: on },
      { method: 'PUT' },
    );
    setSavingEmails(false);
    if (!r.ok) {
      setData((d) => ({ ...d, commentEmails: !on }));
      setProblem(r.problem.detail ?? 'Your email choice was not saved.');
    }
  }

  const reload = useCallback(async () => {
    const r = await getJson<Collaboration>(base);
    if (r.ok) setData(r.data);
    else setProblem(r.problem.detail ?? 'This project could not be loaded.');
  }, [base]);

  // Photos being processed appear on their own once ready.
  const processing = data.photos.some((p) => p.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => void reload(), 5000);
    return () => window.clearInterval(timer);
  }, [processing, reload]);

  async function upload(files: FileList) {
    setProblem(null);
    for (const file of Array.from(files)) {
      setUploading((n) => n + 1);
      try {
        const started = await sendJson<CollaborationUpload>(`${base}/uploads`, {
          fileName: file.name,
          contentType: file.type,
          sizeBytes: file.size,
          checksumSha256: await sha256(file),
          capturedAt: file.lastModified ? new Date(file.lastModified).toISOString() : null,
        });
        if (!started.ok) {
          setProblem(started.problem.detail ?? `${file.name} was not uploaded.`);
          continue;
        }
        if (started.data.upload) {
          const put = await fetch(started.data.upload.url, {
            method: 'PUT',
            headers: started.data.upload.headers,
            body: file,
          });
          if (!put.ok) {
            setProblem(`${file.name} did not upload. Try again.`);
            continue;
          }
        }
        const done = await sendJson<CollaborationPhoto>(
          `${base}/uploads/${started.data.photo.id}/complete`,
          undefined,
        );
        if (!done.ok) setProblem(done.problem.detail ?? `${file.name} was not confirmed.`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    await reload();
  }

  const photo = data.photos.find((p) => p.id === selected) ?? null;

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-border bg-surface p-4">
        <div className="grid gap-0.5">
          <p className="text-caption text-secondary">Shared by {data.organizationName}</p>
          <h1 className="text-title font-semibold">{data.projectName}</h1>
          <p className="text-caption text-secondary">Signed in as {data.you.email}</p>
          {canComment ? (
            <label className="mt-1 flex items-center gap-2 text-caption text-secondary">
              <input
                type="checkbox"
                checked={data.commentEmails}
                disabled={savingEmails}
                onChange={(e) => void setCommentEmails(e.currentTarget.checked)}
              />
              Email me when the team comments (at most once an hour)
            </label>
          ) : null}
        </div>
        {canUpload ? (
          <div>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPTED}
              multiple
              className="sr-only"
              id="collaboration-upload"
              aria-label="Add photos"
              onChange={(e) => {
                if (e.currentTarget.files?.length) void upload(e.currentTarget.files);
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              className={primaryButton}
              onClick={() => fileInput.current?.click()}
              disabled={uploading > 0}
            >
              {uploading > 0 ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <ImagePlus aria-hidden="true" className="size-4" />
              )}
              {uploading > 0 ? 'Uploading…' : 'Add photos'}
            </button>
          </div>
        ) : null}
      </header>
      {problem ? <FormAlert>{problem}</FormAlert> : null}
      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(0,22rem)]">
        <section
          aria-labelledby="photos-heading"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="photos-heading" className="mb-3 text-title-sm font-semibold">
            Photos <span className="text-secondary">({data.photos.length})</span>
          </h2>
          {data.photos.length === 0 ? (
            <p className="text-body text-secondary">No photos yet.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {data.photos.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    data-testid="collaboration-photo"
                    aria-pressed={selected === p.id}
                    onClick={() => setSelected(p.id)}
                    className={`grid w-full gap-1 rounded-md border p-1 text-left ${selected === p.id ? 'border-brand' : 'border-border'}`}
                  >
                    <Thumb photo={p} />
                    <span className="truncate px-1 text-caption">
                      {p.caption || (p.uploadedByYou ? 'Added by you' : 'Photo')}
                    </span>
                    {canComment && p.commentCount > 0 ? (
                      <span className="inline-flex items-center gap-1 px-1 text-caption text-secondary">
                        <MessageSquare aria-hidden="true" className="size-3.5" />
                        {p.commentCount} {p.commentCount === 1 ? 'comment' : 'comments'}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <aside className="rounded-lg border border-border bg-surface p-4">
          {photo ? (
            <PhotoDetail
              key={photo.id}
              base={base}
              photo={photo}
              canComment={canComment}
              onCommented={() => void reload()}
            />
          ) : (
            <p className="text-body text-secondary">
              Choose a photo to see it larger{canComment ? ' and read its comments' : ''}.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

function Thumb({ photo }: { photo: CollaborationPhoto }) {
  if (photo.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photo.imageUrl}
        alt={photo.caption || 'Project photo'}
        className="aspect-[4/3] w-full rounded-sm object-cover"
      />
    );
  }
  return (
    <span className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1 rounded-sm bg-surface-muted text-caption text-secondary">
      {photo.status === 'failed' ? (
        <>
          <ImageOff aria-hidden="true" className="size-5" />
          Upload failed
        </>
      ) : (
        <>
          <Loader2 aria-hidden="true" className="size-5 animate-spin" />
          {photo.status === 'processing' ? 'Processing' : 'Preparing'}
        </>
      )}
    </span>
  );
}

function PhotoDetail({
  base,
  photo,
  canComment,
  onCommented,
}: {
  base: string;
  photo: CollaborationPhoto;
  canComment: boolean;
  onCommented: () => void;
}) {
  const [comments, setComments] = useState<CollaborationComment[] | null>(null);
  const [body, setBody] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = photo.status === 'ready';

  useEffect(() => {
    if (!canComment || !ready) return;
    let live = true;
    void getJson<{ data: CollaborationComment[] }>(`${base}/comments?mediaId=${photo.id}`).then(
      (r) => {
        if (live) setComments(r.ok ? r.data.data : []);
      },
    );
    return () => {
      live = false;
    };
  }, [base, photo.id, canComment, ready]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const r = await sendJson<CollaborationComment>(`${base}/comments`, {
      mediaId: photo.id,
      body,
    });
    setPending(false);
    if (r.ok) {
      setComments((c) => [...(c ?? []), r.data]);
      setBody('');
      onCommented();
    } else setError(r.problem.detail ?? 'Comment not saved.');
  }

  return (
    <div className="grid gap-3">
      <Thumb photo={photo} />
      <div className="grid gap-0.5">
        {photo.caption ? <p className="text-body">{photo.caption}</p> : null}
        {photo.capturedAt ? (
          <p className="text-caption text-secondary" suppressHydrationWarning>
            Taken {when(photo.capturedAt)}
          </p>
        ) : null}
      </div>
      {canComment && ready ? (
        <section aria-labelledby="photo-comments-heading" className="grid gap-2">
          <h2 id="photo-comments-heading" className="text-label font-semibold">
            Comments
          </h2>
          {comments === null ? (
            <p className="text-label text-secondary">Loading…</p>
          ) : comments.length === 0 ? (
            <p className="text-label text-secondary">No comments yet.</p>
          ) : (
            <ol className="grid gap-2" data-testid="collaboration-comments">
              {comments.map((c) => (
                <li key={c.id} className="grid gap-0.5 text-label">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium">
                      {c.author.kind === 'you' ? 'You' : c.author.name}
                    </span>
                    <time dateTime={c.createdAt} className="text-caption text-secondary">
                      {when(c.createdAt)}
                    </time>
                  </span>
                  <span className="whitespace-pre-wrap">{c.body}</span>
                </li>
              ))}
            </ol>
          )}
          <form onSubmit={submit} className="grid gap-2">
            {error ? <FormAlert>{error}</FormAlert> : null}
            <label htmlFor="collaboration-comment" className="sr-only">
              Write a comment
            </label>
            <textarea
              id="collaboration-comment"
              required
              maxLength={5000}
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write a comment"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
            />
            <div className="flex justify-end">
              <button type="submit" className={secondaryButton} disabled={pending || !body.trim()}>
                Post comment
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
