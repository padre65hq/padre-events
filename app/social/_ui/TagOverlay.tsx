"use client";

import { useRef, useState } from "react";

import styles from "../social.module.css";

/**
 * Tags as dot → line → label box. Every position is a fraction of the photo
 * (after EXIF rotation), so a tag lines up at any screen size: the dot marks
 * the person or product, and the box sits wherever an admin placed it
 * (dx, dy from the dot). The box is kept inside the frame.
 *
 * Products look different by shape and type, not only colour: a square dot,
 * a ◆ in the box, slab type, and they link to the product page.
 *
 * With `onMove`, boxes can be dragged (mouse, touch or pen); the new offset is
 * reported when the drag ends.
 */

export type OverlayTag = {
  key: string;
  kind: "person" | "product";
  label: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  url?: string;
};

const clampBox = (v: number) => Math.min(0.97, Math.max(0.03, v));

export default function TagOverlay({
  tags,
  onMove,
  linkProducts = true,
}: {
  tags: OverlayTag[];
  onMove?: (t: OverlayTag, dx: number, dy: number) => void;
  linkProducts?: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ key: string; bx: number; by: number } | null>(null);

  const boxOf = (t: OverlayTag) =>
    drag?.key === t.key ? { bx: drag.bx, by: drag.by } : { bx: clampBox(t.x + t.dx), by: clampBox(t.y + t.dy) };

  const pointer = (e: React.PointerEvent) => {
    const r = layer.current!.getBoundingClientRect();
    return { bx: clampBox((e.clientX - r.left) / r.width), by: clampBox((e.clientY - r.top) / r.height) };
  };

  return (
    <div ref={layer} className={`${styles.tagLayer} ${onMove ? styles.tagLayerEdit : ""}`} aria-hidden="true">
      <svg className={styles.tagLines} viewBox="0 0 100 100" preserveAspectRatio="none">
        {tags.map((t) => {
          const { bx, by } = boxOf(t);
          return <line key={t.key} x1={t.x * 100} y1={t.y * 100} x2={bx * 100} y2={by * 100} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      {tags.map((t) => (
        <span
          key={`dot-${t.key}`}
          className={`${styles.tagDot2} ${t.kind === "product" ? styles.tagDotProduct : ""}`}
          style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}
        />
      ))}
      {tags.map((t) => {
        const { bx, by } = boxOf(t);
        const cls = `${styles.tagBox} ${t.kind === "product" ? styles.tagBoxProduct : ""} ${drag?.key === t.key ? styles.tagBoxDragging : ""}`;
        const style = { left: `${bx * 100}%`, top: `${by * 100}%` };
        const content = (
          <>
            {t.kind === "product" && <span aria-hidden="true">◆ </span>}
            {t.label}
          </>
        );
        if (onMove) {
          return (
            <span
              key={`box-${t.key}`}
              className={cls}
              style={style}
              title="Drag to move this label"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
                setDrag({ key: t.key, ...pointer(e) });
              }}
              onPointerMove={(e) => drag?.key === t.key && setDrag({ key: t.key, ...pointer(e) })}
              onPointerUp={(e) => {
                if (drag?.key !== t.key) return;
                const p = pointer(e);
                setDrag(null);
                onMove(t, p.bx - t.x, p.by - t.y);
              }}
              onPointerCancel={() => setDrag(null)}
            >
              {content}
            </span>
          );
        }
        if (t.kind === "product" && t.url && linkProducts) {
          return (
            <a key={`box-${t.key}`} className={cls} style={style} href={t.url} target="_blank" rel="noopener noreferrer" tabIndex={-1}>
              {content}
            </a>
          );
        }
        return (
          <span key={`box-${t.key}`} className={cls} style={style}>
            {content}
          </span>
        );
      })}
    </div>
  );
}
