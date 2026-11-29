import { useMemo } from 'react';
import { ArrowDown, ArrowUp, Activity } from 'lucide-react';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { formatByteRate, formatRate } from '../../services/format';
import type { TrafficSample } from '../../services/types';
import { Card } from '../common/Card';

const DOWN = '#3b82f6';
const UP = '#2dd4bf';
const W = 600;
const H = 150;

function pathFor(samples: TrafficSample[], key: 'rx' | 'tx', max: number, slots: number) {
  if (samples.length < 2) return { line: '', area: '' };
  const step = W / (slots - 1);
  const offset = slots - samples.length;
  const pts = samples.map((s, i) => [(i + offset) * step, H - 4 - (s[key] / max) * (H - 12)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
  return { line, area };
}

export function TrafficCard() {
  const { traffic, wan } = useRouterStatus();
  const latest = traffic[traffic.length - 1];
  const max = useMemo(() => Math.max(1, ...traffic.map((t) => Math.max(t.rx, t.tx))) * 1.15, [traffic]);
  // Spread early samples across the full width; the line densifies as history fills up
  const slots = Math.max(traffic.length, 2);
  const down = pathFor(traffic, 'rx', max, slots);
  const up = pathFor(traffic, 'tx', max, slots);

  return (
    <Card>
      <div className="card-head">
        <div>
          <div className="card-label">
            <Activity size={15} aria-hidden /> Network Traffic
          </div>
          <p className="card-desc">Internet (WAN{wan ? '' : ''}) throughput, last few minutes</p>
        </div>
        <div className="traffic-legend" aria-hidden>
          <span className="muted" style={{ fontSize: 13 }}>
            <span className="legend-swatch" style={{ background: DOWN }} />
            Download
          </span>
          <span className="muted" style={{ fontSize: 13 }}>
            <span className="legend-swatch" style={{ background: UP }} />
            Upload
          </span>
        </div>
      </div>

      <div style={{ position: 'relative' }}>
        <span className="faint num" style={{ position: 'absolute', top: 0, left: 0, fontSize: 11 }}>
          {traffic.length > 1 ? formatRate(max) : ''}
        </span>
        <svg
          className="traffic-chart"
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={latest ? `Download ${formatRate(latest.rx)}, upload ${formatRate(latest.tx)}` : 'Collecting traffic data'}
        >
          <defs>
            <linearGradient id="g-down" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={DOWN} stopOpacity="0.28" />
              <stop offset="1" stopColor={DOWN} stopOpacity="0" />
            </linearGradient>
            <linearGradient id="g-up" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={UP} stopOpacity="0.22" />
              <stop offset="1" stopColor={UP} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="#2a3039" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
          ))}
          <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="#2a3039" vectorEffect="non-scaling-stroke" />
          {down.area && <path d={down.area} fill="url(#g-down)" />}
          {up.area && <path d={up.area} fill="url(#g-up)" />}
          {down.line && <path d={down.line} fill="none" stroke={DOWN} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
          {up.line && <path d={up.line} fill="none" stroke={UP} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
        </svg>
        {traffic.length < 2 && (
          <div className="muted" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 13 }}>
            Collecting traffic data…
          </div>
        )}
      </div>

      <div className="grid grid-3 mt-16" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div>
          <div className="stat-label">Current</div>
          <div className="stat-value">{latest ? formatByteRate(latest.rx + latest.tx) : '—'}</div>
        </div>
        <div>
          <div className="stat-label flex items-center gap-8">
            <ArrowDown size={13} color={DOWN} aria-hidden /> Download
          </div>
          <div className="stat-value">{latest ? formatRate(latest.rx) : '—'}</div>
        </div>
        <div>
          <div className="stat-label flex items-center gap-8">
            <ArrowUp size={13} color={UP} aria-hidden /> Upload
          </div>
          <div className="stat-value">{latest ? formatRate(latest.tx) : '—'}</div>
        </div>
      </div>
    </Card>
  );
}
