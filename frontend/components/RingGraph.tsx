'use client';

import { motion } from 'framer-motion';
import { useId, useMemo } from 'react';

export interface GraphNode {
  id: string;
  label: string;
  avatar: string;
}
export type EdgeKind = 'exclude' | 'assign' | 'changed' | 'removed';
export interface GraphEdge {
  key: string;
  from: string;
  to: string;
  kind: EdgeKind;
  /** Draw arrowheads at both ends (bidirectional exclusion). */
  both?: boolean;
}

const W = 400;
const CX = 200;
const CY = 190;
const R = 138;

const STYLE: Record<EdgeKind, { color: string; width: number; marker: string }> = {
  exclude: { color: 'var(--danger-line)', width: 2.6, marker: 'red' },
  assign: { color: 'var(--mint)', width: 2.6, marker: 'mint' },
  changed: { color: 'var(--gold)', width: 4, marker: 'gold' },
  removed: { color: 'var(--muted)', width: 2, marker: 'grey' },
};

/**
 * Participants as nodes on a ring, relationships as arrows.
 * Red dashed = prohibited, mint = assignment, gold = changed by repair.
 */
export function RingGraph({
  nodes,
  edges,
  selected = [],
  dimmed = [],
  onNodeClick,
  label,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selected?: string[];
  dimmed?: string[];
  onNodeClick?: (id: string) => void;
  label: string;
}) {
  const uid = useId().replace(/:/g, '');
  const n = nodes.length;
  const nr = n > 14 ? 16 : n > 9 ? 20 : 25;

  const pos = useMemo(() => {
    const m = new Map<string, { x: number; y: number; angle: number }>();
    nodes.forEach((node, i) => {
      const angle = (i / Math.max(n, 1)) * Math.PI * 2 - Math.PI / 2;
      m.set(node.id, { x: CX + R * Math.cos(angle), y: CY + R * Math.sin(angle), angle });
    });
    return m;
  }, [nodes, n]);

  const path = (e: GraphEdge) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    // bow the curve sideways so opposite directions between the same pair stay separate
    const bow = e.both ? 0 : e.from < e.to ? 16 : -16;
    const mx = (a.x + b.x) / 2 - uy * bow * 2;
    const my = (a.y + b.y) / 2 + ux * bow * 2;
    const gap = nr + 5;
    const sx = a.x + ux * gap;
    const sy = a.y + uy * gap;
    const ex = b.x - ux * (gap + 3);
    const ey = b.y - uy * (gap + 3);
    return `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  };

  const marker = (c: string) => `url(#${uid}-${c})`;

  return (
    <svg viewBox={`-30 -10 ${W + 60} ${W + 10}`} role="group" aria-label={label} className="mx-auto block h-auto w-full max-w-[34rem] select-none touch-manipulation">
      <defs>
        {(['red', 'mint', 'gold', 'grey'] as const).map((c) => (
          <marker key={c} id={`${uid}-${c}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path
              d="M0 0 L10 5 L0 10 z"
              fill={c === 'red' ? 'var(--danger-line)' : c === 'mint' ? 'var(--mint)' : c === 'gold' ? 'var(--gold)' : 'var(--muted)'}
            />
          </marker>
        ))}
      </defs>

      {edges.map((e) => {
        const d = path(e);
        if (!d) return null;
        const s = STYLE[e.kind];
        const dashed = e.kind === 'exclude' || e.kind === 'removed';
        return dashed ? (
          <motion.path
            key={e.key}
            d={d}
            fill="none"
            stroke={s.color}
            strokeWidth={s.width}
            strokeLinecap="round"
            className={e.kind === 'exclude' ? 'excl-line' : undefined}
            strokeDasharray={e.kind === 'removed' ? '3 6' : undefined}
            markerEnd={marker(s.marker)}
            markerStart={e.both ? marker(s.marker) : undefined}
            initial={{ opacity: 0 }}
            animate={{ opacity: e.kind === 'removed' ? 0.55 : 1 }}
            exit={{ opacity: 0 }}
          />
        ) : (
          <motion.path
            key={e.key}
            d={d}
            fill="none"
            stroke={s.color}
            strokeWidth={s.width}
            strokeLinecap="round"
            markerEnd={marker(s.marker)}
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.7, ease: 'easeOut' }}
            style={e.kind === 'changed' ? { filter: 'drop-shadow(0 0 5px var(--gold))' } : undefined}
          />
        );
      })}

      {nodes.map((node) => {
        const p = pos.get(node.id)!;
        const dim = dimmed.includes(node.id);
        const sel = selected.includes(node.id) && !dim;
        const lx = CX + (R + nr + 14) * Math.cos(p.angle);
        const ly = CY + (R + nr + 14) * Math.sin(p.angle);
        const anchor = Math.abs(Math.cos(p.angle)) < 0.25 ? 'middle' : Math.cos(p.angle) > 0 ? 'start' : 'end';
        const clickable = !!onNodeClick && !dim;
        return (
          <g
            key={node.id}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            aria-label={`${node.label}${sel ? ' (selected)' : ''}${dim ? ' (withdrawn)' : ''}`}
            aria-pressed={clickable ? sel : undefined}
            onClick={() => clickable && onNodeClick?.(node.id)}
            onKeyDown={(ev) => {
              if (clickable && (ev.key === 'Enter' || ev.key === ' ')) {
                ev.preventDefault();
                onNodeClick?.(node.id);
              }
            }}
            style={{ cursor: clickable ? 'pointer' : 'default', outline: 'none' }}
          >
            <motion.g animate={{ scale: sel ? 1.18 : 1, opacity: dim ? 0.35 : 1 }} style={{ transformOrigin: `${p.x}px ${p.y}px`, transformBox: 'view-box' }} whileHover={clickable ? { scale: 1.1 } : undefined}>
              <circle
                cx={p.x}
                cy={p.y}
                r={nr}
                fill="var(--bg-2)"
                stroke={sel ? 'var(--gold)' : 'var(--fg)'}
                strokeOpacity={sel ? 1 : 0.55}
                strokeWidth={sel ? 3.5 : 2}
                style={sel ? { filter: 'drop-shadow(0 0 8px var(--gold))' } : undefined}
              />
              <text x={p.x} y={p.y} textAnchor="middle" dominantBaseline="central" fontSize={nr * 0.95}>
                {node.avatar}
              </text>
            </motion.g>
            <text x={lx} y={ly} textAnchor={anchor} dominantBaseline="central" fontSize="12" fontWeight="700" fill="var(--fg)" opacity={dim ? 0.4 : 0.95}>
              {node.label.length > 10 ? `${node.label.slice(0, 9)}…` : node.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
