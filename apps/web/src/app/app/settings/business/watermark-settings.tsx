'use client';

import { useState, type FormEvent } from 'react';
import type { WatermarkProfile } from '@fsm/contracts';
import {
  WATERMARK_OPACITY,
  WATERMARK_POSITION_LABELS,
  WATERMARK_POSITIONS,
  WATERMARK_SCALE,
  watermarkPlacement,
  type WatermarkPosition,
} from '@fsm/domain';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { fieldErrors, sendJson } from '@/lib/client-api';

const SAMPLE = { width: 320, height: 200 };

/**
 * VIS-010: where and how large the logo is drawn on customer copies of photos (watermarked
 * downloads and report PDFs). The preview uses the same placement rule as the server.
 */
export function WatermarkSettings({
  organizationId,
  initial,
  logoUrl,
  canManage,
}: {
  organizationId: string;
  initial: WatermarkProfile;
  logoUrl: string | null;
  canManage: boolean;
}) {
  const { toast } = useFeedback();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState({
    position: initial.position,
    scalePercent: initial.scalePercent,
    opacityPercent: initial.opacityPercent,
  });
  const [logoSize, setLogoSize] = useState<{ width: number; height: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<WatermarkProfile>(
      '/api/v1/settings/branding/watermark',
      { ...draft, version: saved.version },
      { method: 'PUT', organizationId },
    );
    setPending(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      setAlert(
        result.status === 409
          ? 'Someone else changed the watermark. Reload the page to see their changes.'
          : (result.problem.detail ?? 'The watermark was not saved.'),
      );
      return;
    }
    setSaved(result.data);
    toast('Watermark saved.');
  }

  const place =
    logoSize &&
    watermarkPlacement(
      SAMPLE,
      logoSize,
      draft as { position: WatermarkPosition; scalePercent: number },
    );

  return (
    <section
      aria-labelledby="watermark-heading"
      className="grid gap-4 rounded-lg border border-border bg-surface p-4"
    >
      <div>
        <h2 id="watermark-heading" className="text-title-sm font-semibold">
          Logo watermark
        </h2>
        <p className="text-label text-secondary">
          Drawn on photos in reports that have the watermark turned on and on “Download with logo”
          copies. Original photos and everything inside the app stay unmarked.
        </p>
      </div>
      {!logoUrl ? (
        <p className="text-label text-secondary" data-testid="watermark-no-logo">
          Upload a logo above to use a watermark.
        </p>
      ) : null}
      <form onSubmit={save} className="grid gap-6 lg:grid-cols-2" noValidate>
        <div className="grid content-start gap-4">
          {alert ? <FormAlert>{alert}</FormAlert> : null}
          <Field id="watermark-position" label="Position" error={errors.position}>
            <Select
              id="watermark-position"
              value={draft.position}
              disabled={!canManage}
              onChange={(e) =>
                setDraft({ ...draft, position: e.target.value as WatermarkPosition })
              }
            >
              {WATERMARK_POSITIONS.map((p) => (
                <option key={p} value={p}>
                  {WATERMARK_POSITION_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="watermark-scale"
            label="Logo width (% of the photo)"
            error={errors.scalePercent}
            hint={`${WATERMARK_SCALE.min} to ${WATERMARK_SCALE.max}`}
          >
            <TextInput
              id="watermark-scale"
              type="number"
              min={WATERMARK_SCALE.min}
              max={WATERMARK_SCALE.max}
              value={draft.scalePercent}
              disabled={!canManage}
              onChange={(e) => setDraft({ ...draft, scalePercent: Number(e.target.value) })}
            />
          </Field>
          <Field
            id="watermark-opacity"
            label="Opacity (%)"
            error={errors.opacityPercent}
            hint={`${WATERMARK_OPACITY.min} to ${WATERMARK_OPACITY.max}`}
          >
            <TextInput
              id="watermark-opacity"
              type="number"
              min={WATERMARK_OPACITY.min}
              max={WATERMARK_OPACITY.max}
              value={draft.opacityPercent}
              disabled={!canManage}
              onChange={(e) => setDraft({ ...draft, opacityPercent: Number(e.target.value) })}
            />
          </Field>
          {canManage ? (
            <div>
              <PrimaryButton pending={pending}>Save watermark</PrimaryButton>
            </div>
          ) : null}
        </div>
        <div>
          <p className="mb-2 text-label text-secondary">Preview</p>
          <div
            data-testid="watermark-preview"
            className="relative overflow-hidden rounded-md bg-gradient-to-br from-slate-400 to-slate-600"
            style={{ width: SAMPLE.width, height: SAMPLE.height }}
          >
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoUrl}
                alt="Logo as it will appear"
                onLoad={(e) =>
                  setLogoSize({
                    width: e.currentTarget.naturalWidth || 1,
                    height: e.currentTarget.naturalHeight || 1,
                  })
                }
                className="absolute"
                style={
                  place
                    ? {
                        left: place.left,
                        top: place.top,
                        width: place.width,
                        height: place.height,
                        opacity: draft.opacityPercent / 100,
                      }
                    : { opacity: 0 }
                }
              />
            ) : null}
          </div>
        </div>
      </form>
    </section>
  );
}
