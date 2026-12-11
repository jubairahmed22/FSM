'use client';

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Undo2 } from 'lucide-react';
import { ANNOTATION_COLORS, type AnnotationColor, type AnnotationObject } from '@fsm/contracts';
import { secondaryButton } from '@/components/ui';

/** Width of the drawing space; height follows the photo's aspect ratio. */
const W = 1000;
const HEX: Record<AnnotationColor, string> = {
  red: '#e5484d',
  yellow: '#ffc53d',
  blue: '#3e63dd',
  green: '#30a46c',
  white: '#ffffff',
  black: '#111111',
};
const COLOR_LABELS: Record<AnnotationColor, string> = {
  red: 'Red',
  yellow: 'Yellow',
  blue: 'Blue',
  green: 'Green',
  white: 'White',
  black: 'Black',
};
const STROKES = { thin: 3, medium: 6, thick: 10 } as const;
type Stroke = keyof typeof STROKES;

type Point = { x: number; y: number };

function Shape({ o, h }: { o: AnnotationObject; h: number }) {
  const px = (p: Point) => [p.x * W, p.y * h] as const;
  switch (o.type) {
    case 'blur':
      // The blur itself is the HTML layer underneath; this marks its edge.
      return (
        <rect
          x={o.x * W}
          y={o.y * h}
          width={o.width * W}
          height={o.height * h}
          fill="none"
          stroke="#ffffff"
          strokeWidth={3}
          strokeDasharray="12 8"
        />
      );
    case 'arrow':
    case 'line': {
      const [x1, y1] = px(o.from);
      const [x2, y2] = px(o.to);
      const width = STROKES[o.stroke];
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = 14 + width * 2;
      const wing = (side: 1 | -1) =>
        `${x2 - head * Math.cos(angle + (side * Math.PI) / 7)},${y2 - head * Math.sin(angle + (side * Math.PI) / 7)}`;
      return (
        <g stroke={HEX[o.color]} fill={HEX[o.color]} strokeLinecap="round">
          <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={width} />
          {o.type === 'arrow' ? <polygon points={`${x2},${y2} ${wing(1)} ${wing(-1)}`} /> : null}
        </g>
      );
    }
    case 'rectangle':
    case 'ellipse': {
      const props = { stroke: HEX[o.color], strokeWidth: STROKES[o.stroke], fill: 'none' };
      return o.type === 'rectangle' ? (
        <rect x={o.x * W} y={o.y * h} width={o.width * W} height={o.height * h} {...props} />
      ) : (
        <ellipse
          cx={(o.x + o.width / 2) * W}
          cy={(o.y + o.height / 2) * h}
          rx={(o.width / 2) * W}
          ry={(o.height / 2) * h}
          {...props}
        />
      );
    }
    case 'pen':
    case 'highlighter': {
      const highlight = o.type === 'highlighter';
      return (
        <polyline
          points={o.points.map((p) => px(p).join(',')).join(' ')}
          fill="none"
          stroke={HEX[o.color]}
          strokeWidth={STROKES[o.stroke] * (highlight ? 4 : 1)}
          strokeOpacity={highlight ? 0.4 : 1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    case 'text': {
      const [x, y] = px(o.at);
      return (
        <text
          x={x}
          y={y}
          fontSize={36}
          fontWeight={600}
          fill={HEX[o.color]}
          stroke={o.color === 'black' ? '#ffffff' : '#000000'}
          strokeWidth={5}
          paintOrder="stroke"
        >
          {o.text}
        </text>
      );
    }
    case 'marker': {
      const [x, y] = px(o.at);
      return (
        <g>
          <circle cx={x} cy={y} r={24} fill={HEX[o.color]} stroke="#ffffff" strokeWidth={4} />
          <text
            x={x}
            y={y}
            dy="0.35em"
            textAnchor="middle"
            fontSize={26}
            fontWeight={700}
            fill={o.color === 'white' || o.color === 'yellow' ? '#000000' : '#ffffff'}
          >
            {o.number}
          </text>
        </g>
      );
    }
  }
}

/** Plain-language description of markup, the text alternative for the drawing. */
export function describeMarkup(objects: AnnotationObject[]) {
  const counts = new Map<string, number>();
  const texts: string[] = [];
  for (const o of objects) {
    if (o.type === 'text') texts.push(`“${o.text}”`);
    else if (o.type === 'marker') texts.push(`marker ${o.number}`);
    else counts.set(o.type, (counts.get(o.type) ?? 0) + 1);
  }
  const names: Record<string, [string, string]> = {
    arrow: ['arrow', 'arrows'],
    line: ['line', 'lines'],
    rectangle: ['rectangle', 'rectangles'],
    ellipse: ['circle', 'circles'],
    pen: ['drawing', 'drawings'],
    highlighter: ['highlight', 'highlights'],
    blur: ['blurred area', 'blurred areas'],
  };
  return [
    ...[...counts].map(([type, n]) => `${n} ${names[type]![n === 1 ? 0 : 1]}`),
    ...texts,
  ].join(', ');
}

/**
 * Blur areas as staff see them: the photo blurred in place by the browser. Customers never get
 * this; their exports use the blurred copy the worker makes (VIS-009).
 */
function BlurLayer({ objects }: { objects: AnnotationObject[] }) {
  return objects.map((o, i) =>
    o.type === 'blur' ? (
      <span
        key={i}
        aria-hidden="true"
        data-testid="blur-area"
        style={{
          left: `${o.x * 100}%`,
          top: `${o.y * 100}%`,
          width: `${o.width * 100}%`,
          height: `${o.height * 100}%`,
        }}
        className="pointer-events-none absolute bg-white/10 backdrop-blur-xl"
      />
    ) : null,
  );
}

/** A read-only overlay drawn over a photo of the given aspect ratio. */
export function MarkupLayer({ objects, aspect }: { objects: AnnotationObject[]; aspect: number }) {
  const h = W / aspect;
  return (
    <>
      <BlurLayer objects={objects} />
      <svg
        viewBox={`0 0 ${W} ${h}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        data-testid="markup-layer"
        className="pointer-events-none absolute inset-0 size-full"
      >
        {objects.map((o, i) => (
          <Shape key={i} o={o} h={h} />
        ))}
      </svg>
    </>
  );
}

const TOOLS = [
  ['arrow', 'Arrow'],
  ['line', 'Line'],
  ['rectangle', 'Rectangle'],
  ['ellipse', 'Circle'],
  ['pen', 'Pen'],
  ['highlighter', 'Highlighter'],
  ['text', 'Text'],
  ['marker', 'Numbered marker'],
  ['blur', 'Blur'],
] as const;
type Tool = (typeof TOOLS)[number][0];

const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1e4) / 1e4));

/**
 * The drawing surface (VIS-009). Shapes are drawn with a pointer; the toolbar is reachable from
 * the keyboard and the result is described in words. Nothing is saved until "Save markup".
 */
export function MarkupCanvas({
  objects,
  aspect,
  tool,
  color,
  stroke,
  text,
  onAdd,
}: {
  objects: AnnotationObject[];
  aspect: number;
  tool: Tool;
  color: AnnotationColor;
  stroke: Stroke;
  text: string;
  onAdd: (o: AnnotationObject) => void;
}) {
  const h = W / aspect;
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<AnnotationObject | null>(null);
  const start = useRef<Point | null>(null);

  const at = (e: ReactPointerEvent) => {
    const box = svg.current!.getBoundingClientRect();
    return {
      x: clamp((e.clientX - box.left) / box.width),
      y: clamp((e.clientY - box.top) / box.height),
    };
  };

  function shape(from: Point, to: Point, points?: Point[]): AnnotationObject | null {
    switch (tool) {
      case 'arrow':
      case 'line':
        return { type: tool, from, to, color, stroke };
      case 'rectangle':
      case 'ellipse':
        return {
          type: tool,
          x: Math.min(from.x, to.x),
          y: Math.min(from.y, to.y),
          width: clamp(Math.abs(to.x - from.x)),
          height: clamp(Math.abs(to.y - from.y)),
          color,
          stroke,
        };
      case 'pen':
      case 'highlighter':
        return { type: tool, points: points ?? [from, to], color, stroke };
      case 'blur':
        return {
          type: 'blur',
          x: Math.min(from.x, to.x),
          y: Math.min(from.y, to.y),
          width: clamp(Math.abs(to.x - from.x)),
          height: clamp(Math.abs(to.y - from.y)),
        };
      default:
        return null;
    }
  }

  const shown = [...objects, ...(draft ? [draft] : [])];
  return (
    <>
      <BlurLayer objects={shown} />
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${h}`}
        preserveAspectRatio="none"
        data-testid="markup-canvas"
        aria-label="Drawing area"
        role="img"
        className="absolute inset-0 size-full cursor-crosshair touch-none"
        onPointerDown={(e) => {
          const p = at(e);
          if (tool === 'text') {
            if (text.trim()) onAdd({ type: 'text', at: p, text: text.trim().slice(0, 200), color });
            return;
          }
          if (tool === 'marker') {
            const next = objects.filter((o) => o.type === 'marker').length + 1;
            if (next <= 99) onAdd({ type: 'marker', at: p, number: next, color });
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = p;
          setDraft(shape(p, p, [p]));
        }}
        onPointerMove={(e) => {
          if (!start.current || !draft) return;
          const p = at(e);
          if (draft.type === 'pen' || draft.type === 'highlighter') {
            const last = draft.points.at(-1)!;
            if (Math.hypot(p.x - last.x, p.y - last.y) < 0.004 || draft.points.length >= 500)
              return;
            setDraft({ ...draft, points: [...draft.points, p] });
          } else {
            setDraft(shape(start.current, p));
          }
        }}
        onPointerUp={() => {
          if (draft) {
            const big =
              draft.type === 'pen' || draft.type === 'highlighter'
                ? draft.points.length >= 2
                : draft.type === 'arrow' || draft.type === 'line'
                  ? Math.hypot(draft.to.x - draft.from.x, draft.to.y - draft.from.y) > 0.01
                  : draft.type === 'rectangle' || draft.type === 'ellipse' || draft.type === 'blur'
                    ? draft.width > 0.005 && draft.height > 0.005
                    : true;
            if (big) onAdd(draft);
          }
          start.current = null;
          setDraft(null);
        }}
      >
        {shown.map((o, i) => (
          <Shape key={i} o={o} h={h} />
        ))}
      </svg>
    </>
  );
}

/** Toolbar state for the editor; the viewer owns the objects being edited. */
export function useMarkupTools() {
  const [tool, setTool] = useState<Tool>('arrow');
  const [color, setColor] = useState<AnnotationColor>('red');
  const [stroke, setStroke] = useState<Stroke>('medium');
  const [text, setText] = useState('');
  return { tool, setTool, color, setColor, stroke, setStroke, text, setText };
}

export function MarkupToolbar({
  tools,
  canUndo,
  onUndo,
  onClear,
}: {
  tools: ReturnType<typeof useMarkupTools>;
  canUndo: boolean;
  onUndo: () => void;
  onClear: () => void;
}) {
  const { tool, setTool, color, setColor, stroke, setStroke, text, setText } = tools;
  const chip =
    'h-8 rounded-md border border-border px-2 text-label font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-contrast';
  return (
    <div className="grid gap-3" data-testid="markup-toolbar">
      <div role="group" aria-label="Tool" className="flex flex-wrap gap-1">
        {TOOLS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={tool === value}
            onClick={() => setTool(value)}
            className={chip}
          >
            {label}
          </button>
        ))}
      </div>
      {tool === 'blur' ? (
        <p className="text-caption text-secondary" data-testid="blur-help">
          Drag over faces, number plates or papers. Customers never see a blurred area: reports and
          links use a blurred copy, even when the rest of the markup is internal. The original stays
          unchanged.
        </p>
      ) : null}
      {tool === 'text' ? (
        <label className="grid gap-1 text-label font-medium">
          Text to place
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            placeholder="Type, then click the photo"
            className="h-9 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          />
        </label>
      ) : null}
      <div
        role="group"
        aria-label="Colour"
        hidden={tool === 'blur'}
        className="flex flex-wrap gap-1.5"
      >
        {ANNOTATION_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={color === c}
            aria-label={COLOR_LABELS[c]}
            title={COLOR_LABELS[c]}
            onClick={() => setColor(c)}
            style={{ background: HEX[c] }}
            className="size-8 rounded-full border-2 border-border-strong aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-brand"
          />
        ))}
      </div>
      <label hidden={tool === 'blur'} className="flex items-center gap-2 text-label font-medium">
        Line width
        <select
          value={stroke}
          onChange={(e) => setStroke(e.target.value as Stroke)}
          className="h-9 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
        >
          <option value="thin">Thin</option>
          <option value="medium">Medium</option>
          <option value="thick">Thick</option>
        </select>
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={!canUndo} onClick={onUndo} className={secondaryButton}>
          <Undo2 aria-hidden="true" className="size-4" />
          Undo
        </button>
        <button type="button" disabled={!canUndo} onClick={onClear} className={secondaryButton}>
          Clear all
        </button>
      </div>
    </div>
  );
}
