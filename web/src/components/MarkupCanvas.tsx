import { useEffect, useRef, useState } from 'react';
import { Stage, Layer, Image as KImage, Rect, Arrow, Line, Circle, Group, Text } from 'react-konva';
import type Konva from 'konva';
import type { Comment, Pt, Shape } from '../api';

export type Tool = 'select' | 'pin' | 'rect' | 'arrow' | 'draw';

function useHtmlImage(src: string) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setImg(null);
    setFailed(false);
    const i = new window.Image();
    i.onload = () => setImg(i);
    i.onerror = () => setFailed(true);
    i.src = src;
    return () => {
      i.onload = null;
      i.onerror = null;
    };
  }, [src]);
  return { img, failed };
}

/** Where a comment's number badge sits on its markup. */
export function anchorOf(s: Shape): Pt {
  switch (s.type) {
    case 'pin':
      return { x: s.x, y: s.y };
    case 'rect':
      return { x: s.x, y: s.y };
    case 'arrow':
      return s.from;
    case 'draw':
      return s.points[0]!;
  }
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Makes a finished draft sensible: tiny boxes/arrows/lines become pins; boxes get positive size. */
function finalize(s: Shape): Shape {
  if (s.type === 'rect') {
    const x = Math.min(s.x, s.x + s.w), y = Math.min(s.y, s.y + s.h);
    const w = Math.abs(s.w), h = Math.abs(s.h);
    return w < 0.008 && h < 0.008 ? { type: 'pin', x: s.x, y: s.y } : { type: 'rect', x, y, w, h };
  }
  if (s.type === 'arrow') {
    return Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y) < 0.01 ? { type: 'pin', ...s.from } : s;
  }
  if (s.type === 'draw') {
    if (s.points.length < 3) return { type: 'pin', ...s.points[0]! };
    // Thin out dense freehand strokes before saving.
    const pts = s.points.filter((_, i) => i % 2 === 0 || i === s.points.length - 1);
    return { type: 'draw', points: pts.map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) })) };
  }
  return s;
}

interface Props {
  src: string;
  width: number; // displayed size in screen pixels
  height: number;
  comments: Comment[]; // top-level comments to draw on this page
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  tool: Tool;
  color: string;
  draft: Shape | null;
  onDraft: (s: Shape | null, done: boolean) => void;
  canDraw: boolean;
}

export function MarkupCanvas({ src, width, height, comments, selectedId, onSelect, tool, color, draft, onDraft, canDraw }: Props) {
  const { img, failed } = useHtmlImage(src);
  const drawing = useRef(false);
  const W = width, H = height;
  const P = (p: Pt) => [p.x * W, p.y * H] as const;

  const pos = (e: Konva.KonvaEventObject<PointerEvent>): Pt | null => {
    const p = e.target.getStage()?.getPointerPosition();
    return p ? { x: clamp(p.x / W), y: clamp(p.y / H) } : null;
  };

  const down = (e: Konva.KonvaEventObject<PointerEvent>) => {
    if (tool === 'select' || !canDraw) {
      if (e.target === e.target.getStage() || e.target.name() === 'page') onSelect(null);
      return;
    }
    const p = pos(e);
    if (!p) return;
    if (tool === 'pin') return onDraft({ type: 'pin', ...p }, true);
    drawing.current = true;
    if (tool === 'rect') onDraft({ type: 'rect', x: p.x, y: p.y, w: 0, h: 0 }, false);
    if (tool === 'arrow') onDraft({ type: 'arrow', from: p, to: p }, false);
    if (tool === 'draw') onDraft({ type: 'draw', points: [p] }, false);
  };

  const move = (e: Konva.KonvaEventObject<PointerEvent>) => {
    if (!drawing.current || !draft) return;
    const p = pos(e);
    if (!p) return;
    if (draft.type === 'rect') onDraft({ ...draft, w: p.x - draft.x, h: p.y - draft.y }, false);
    if (draft.type === 'arrow') onDraft({ ...draft, to: p }, false);
    if (draft.type === 'draw') onDraft({ ...draft, points: [...draft.points, p] }, false);
  };

  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (draft) onDraft(finalize(draft), true);
  };

  const renderShape = (s: Shape, c: string, strong: boolean, dashed = false) => {
    const sw = strong ? 3.5 : 2.5;
    const dash = dashed ? [8, 5] : undefined;
    switch (s.type) {
      case 'pin':
        return null; // pins are drawn as their number badge only
      case 'rect':
        return <Rect x={s.x * W} y={s.y * H} width={s.w * W} height={s.h * H} stroke={c} strokeWidth={sw} dash={dash} listening={false} />;
      case 'arrow': {
        const [x1, y1] = P(s.from), [x2, y2] = P(s.to);
        return <Arrow points={[x1, y1, x2, y2]} stroke={c} fill={c} strokeWidth={sw} pointerLength={12} pointerWidth={12} dash={dash} listening={false} />;
      }
      case 'draw':
        return <Line points={s.points.flatMap((p) => [p.x * W, p.y * H])} stroke={c} strokeWidth={sw} lineCap="round" lineJoin="round" tension={0.3} dash={dash} listening={false} />;
    }
  };

  const badge = (cm: Comment) => {
    const a = anchorOf(cm.shape!);
    const [x, y] = P(a);
    const sel = cm.id === selectedId;
    const r = sel ? 14 : 12;
    return (
      <Group
        key={`b${cm.id}`}
        x={x}
        y={y}
        onClick={(e) => {
          e.cancelBubble = true;
          onSelect(cm.id);
        }}
        onTap={(e) => {
          e.cancelBubble = true;
          onSelect(cm.id);
        }}
        onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'pointer')}
        onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
      >
        <Circle radius={r} fill={cm.resolved ? '#8a95a5' : cm.color} stroke="#fff" strokeWidth={2} shadowBlur={4} shadowOpacity={0.3} />
        <Text text={String(cm.pin_number)} width={r * 2} height={r * 2} offsetX={r} offsetY={r} align="center" verticalAlign="middle" fill="#fff" fontStyle="bold" fontSize={sel ? 13 : 12} />
      </Group>
    );
  };

  if (failed) return <div className="center-msg">This page could not be loaded.</div>;

  return (
    <div className="sheet" style={{ width: W, height: H, cursor: canDraw && tool !== 'select' ? 'crosshair' : 'default' }}>
      <Stage width={W} height={H} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}>
        <Layer>
          {img ? <KImage image={img} width={W} height={H} name="page" /> : <Rect width={W} height={H} fill="#fff" name="page" />}
        </Layer>
        <Layer>
          {comments.map((c) => c.shape && <Group key={c.id}>{renderShape(c.shape, c.resolved ? '#8a95a5' : c.color, c.id === selectedId)}</Group>)}
          {draft && renderShape(draft, color, true, true)}
          {draft && (
            <Circle x={anchorOf(draft).x * W} y={anchorOf(draft).y * H} radius={9} fill={color} stroke="#fff" strokeWidth={2} dash={[3, 2]} listening={false} />
          )}
          {comments.filter((c) => c.shape).map(badge)}
        </Layer>
      </Stage>
    </div>
  );
}
