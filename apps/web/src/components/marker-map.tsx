'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';

/**
 * SCH-006 / VIS-014: a small, dependency-free map of points. It fits every point into view on
 * a Web Mercator grid and, when a tile server is configured (ADR-0006), draws its raster tiles
 * underneath. Without tiles, or if they fail to load, the points still show on a plain grid:
 * the page's list stays the primary way to read the same information.
 */

export type MapItem = {
  id: string;
  latitude: number;
  longitude: number;
  title: string;
  detail?: string;
  href: string;
};

type Props = {
  label: string;
  items: MapItem[];
  /** An XYZ tile URL template with {z}, {x} and {y}; null for no base map. */
  tilesUrl: string | null;
  attribution: string | null;
};

const W = 800;
const H = 480;
const PAD = 48;
const TILE = 256;
const MAX_ZOOM = 16;

function project(lat: number, lng: number, zoom: number) {
  const scale = TILE * 2 ** zoom;
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

type Group = { key: string; latitude: number; longitude: number; items: MapItem[] };

function groupItems(items: MapItem[]): Group[] {
  const groups = new Map<string, Group>();
  for (const item of items) {
    const key = `${item.latitude.toFixed(5)},${item.longitude.toFixed(5)}`;
    const group = groups.get(key);
    if (group) group.items.push(item);
    else
      groups.set(key, { key, latitude: item.latitude, longitude: item.longitude, items: [item] });
  }
  return [...groups.values()];
}

/** The deepest zoom at which every point fits inside the padded frame. */
function fit(groups: Group[]) {
  for (let zoom = MAX_ZOOM; zoom >= 0; zoom--) {
    const points = groups.map((g) => project(g.latitude, g.longitude, zoom));
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    if (maxX - minX <= W - 2 * PAD && maxY - minY <= H - 2 * PAD) {
      return { zoom, originX: (minX + maxX) / 2 - W / 2, originY: (minY + maxY) / 2 - H / 2 };
    }
  }
  return { zoom: 0, originX: TILE / 2 - W / 2, originY: TILE / 2 - H / 2 };
}

const pct = (value: number, of: number) => `${(value / of) * 100}%`;

export function MarkerMap({ label, items, tilesUrl, attribution }: Props) {
  const groups = useMemo(() => groupItems(items), [items]);
  const view = useMemo(() => (groups.length ? fit(groups) : null), [groups]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  const showTiles = Boolean(tilesUrl) && !tilesFailed && view !== null;

  const tiles = useMemo(() => {
    if (!view || !tilesUrl) return [];
    const count = 2 ** view.zoom;
    const out: { key: string; src: string; left: number; top: number }[] = [];
    for (
      let ty = Math.floor(view.originY / TILE);
      ty <= Math.floor((view.originY + H) / TILE);
      ty++
    ) {
      if (ty < 0 || ty >= count) continue;
      for (
        let tx = Math.floor(view.originX / TILE);
        tx <= Math.floor((view.originX + W) / TILE);
        tx++
      ) {
        const wrapped = ((tx % count) + count) % count;
        out.push({
          key: `${tx}-${ty}`,
          src: tilesUrl
            .replace('{z}', String(view.zoom))
            .replace('{x}', String(wrapped))
            .replace('{y}', String(ty)),
          left: tx * TILE - view.originX,
          top: ty * TILE - view.originY,
        });
      }
    }
    return out;
  }, [view, tilesUrl]);

  if (!view) return null;
  const active = groups.find((g) => g.key === selected) ?? null;

  return (
    <figure className="grid gap-2" aria-label={label}>
      <div
        className="relative w-full overflow-hidden rounded-md border border-border bg-surface-muted"
        style={{
          aspectRatio: `${W} / ${H}`,
          backgroundImage: showTiles
            ? undefined
            : 'linear-gradient(var(--color-border) 1px, transparent 1px), linear-gradient(90deg, var(--color-border) 1px, transparent 1px)',
          backgroundSize: showTiles ? undefined : '10% 16.6667%',
        }}
        data-testid="marker-map"
      >
        {showTiles
          ? tiles.map((t) => (
              // eslint-disable-next-line @next/next/no-img-element -- raster tiles from a configured server
              <img
                key={t.key}
                src={t.src}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute max-w-none select-none"
                style={{
                  left: pct(t.left, W),
                  top: pct(t.top, H),
                  width: pct(TILE, W),
                  height: pct(TILE, H),
                }}
                onError={() => setTilesFailed(true)}
              />
            ))
          : null}
        {groups.map((g) => {
          const p = project(g.latitude, g.longitude, view.zoom);
          const name = g.items.length === 1 ? g.items[0]!.title : `${g.items.length} at this place`;
          const isActive = g.key === selected;
          return (
            <button
              key={g.key}
              type="button"
              aria-pressed={isActive}
              aria-label={`Show ${name}`}
              data-testid="map-marker"
              onClick={() => setSelected(isActive ? null : g.key)}
              className="absolute flex size-8 -translate-x-1/2 -translate-y-full items-end justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              style={{ left: pct(p.x - view.originX, W), top: pct(p.y - view.originY, H) }}
            >
              <MapPin
                aria-hidden="true"
                className={`size-8 drop-shadow ${isActive ? 'fill-brand text-surface' : 'fill-surface text-brand'}`}
              />
              {g.items.length > 1 ? (
                <span className="absolute -top-1 -right-1 rounded-full bg-brand px-1.5 text-caption font-semibold text-brand-contrast">
                  {g.items.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <figcaption className="flex flex-wrap justify-between gap-2 text-caption text-secondary">
        <span role="status">
          {!tilesUrl
            ? 'No base map is configured, so places are drawn on a plain grid.'
            : tilesFailed
              ? 'The base map could not load. Places are still shown on a plain grid.'
              : null}
        </span>
        {showTiles && attribution ? <span>Map data: {attribution}</span> : null}
      </figcaption>
      {active ? (
        <section
          aria-label="Selected place"
          className="rounded-md border border-border bg-surface p-3"
          data-testid="map-selection"
        >
          <ul className="grid gap-2">
            {active.items.map((item) => (
              <li key={item.id}>
                <Link href={item.href} className="font-medium text-brand underline">
                  {item.title}
                </Link>
                {item.detail ? <p className="text-label text-secondary">{item.detail}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </figure>
  );
}
