import React, { useEffect, useRef } from 'react';
import type { OrbState } from '../types';

interface HolographicOrbProps {
  state: OrbState;
  size?: 'sm' | 'md' | 'lg';
  onClick?: () => void;
  label?: string;
}

const SIZE_PX = {
  sm: 64,
  md: 112,
  lg: 156,
};

const STATE_PALETTE: Record<OrbState, { primary: string; secondary: string; glow: string; statusText: string }> = {
  idle: {
    primary: '#22D3EE',
    secondary: '#3B82F6',
    glow: 'rgba(34, 211, 238, 0.28)',
    statusText: 'Standby',
  },
  listening: {
    primary: '#38BDF8',
    secondary: '#06B6D4',
    glow: 'rgba(56, 189, 248, 0.45)',
    statusText: 'Listening',
  },
  thinking: {
    primary: '#60A5FA',
    secondary: '#22D3EE',
    glow: 'rgba(59, 130, 246, 0.45)',
    statusText: 'Processing',
  },
  speaking: {
    primary: '#22D3EE',
    secondary: '#93C5FD',
    glow: 'rgba(34, 211, 238, 0.5)',
    statusText: 'Speaking',
  },
  error: {
    primary: '#F59E0B',
    secondary: '#EF4444',
    glow: 'rgba(245, 158, 11, 0.35)',
    statusText: 'Attention',
  },
};

export const HolographicOrb: React.FC<HolographicOrbProps> = ({
  state,
  size = 'md',
  onClick,
  label,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const px = SIZE_PX[size];
  const palette = STATE_PALETTE[state];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = px * dpr;
    canvas.height = px * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let phase = 0;

    const draw = () => {
      const cx = px / 2;
      const cy = px / 2;
      const baseR = px * 0.31;

      ctx.clearRect(0, 0, px, px);

      const speed =
        state === 'thinking' ? 0.065 : state === 'speaking' ? 0.08 : state === 'listening' ? 0.05 : 0.02;
      if (!reducedMotion) {
        phase += speed;
      }

      // Outer radial field
      const grad = ctx.createRadialGradient(cx, cy, baseR * 0.15, cx, cy, px * 0.48);
      grad.addColorStop(0, palette.glow);
      grad.addColorStop(0.55, 'rgba(15, 25, 43, 0.25)');
      grad.addColorStop(1, 'rgba(4, 7, 13, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, px * 0.48, 0, Math.PI * 2);
      ctx.fill();

      // Segmented outer HUD arc
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.7);
      ctx.strokeStyle = palette.secondary;
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = 0.65;
      const segments = 4;
      for (let i = 0; i < segments; i++) {
        const start = (i * Math.PI * 2) / segments + 0.18;
        const end = ((i + 1) * Math.PI * 2) / segments - 0.28;
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 1.38, start, end);
        ctx.stroke();
      }
      ctx.restore();

      // Counter-rotating dashed precision ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 1.1);
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Organic energy wave ring
      const points = 64;
      const amp =
        state === 'speaking'
          ? 4.2
          : state === 'listening'
            ? 3.4
            : state === 'thinking'
              ? 2.2
              : 1.0;

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const angle = (i / points) * Math.PI * 2;
        const wave =
          Math.sin(angle * 4 + phase * 2.4) * amp +
          Math.cos(angle * 7 - phase * 1.7) * (amp * 0.5);
        const r = baseR * 0.92 + wave;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 1.75;
      ctx.globalAlpha = 0.9;
      ctx.stroke();

      // Inner luminous core
      const corePulse = 1 + Math.sin(phase * 1.6) * (state === 'idle' ? 0.04 : 0.1);
      const coreGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, baseR * 0.68 * corePulse);
      coreGrad.addColorStop(0, '#E0F7FF');
      coreGrad.addColorStop(0.35, palette.primary);
      coreGrad.addColorStop(0.8, palette.secondary);
      coreGrad.addColorStop(1, 'rgba(6, 182, 212, 0)');
      ctx.fillStyle = coreGrad;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 0.68 * corePulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!reducedMotion) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => cancelAnimationFrame(rafId);
  }, [px, state, palette]);

  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-label={label || `Anthony orb (${palette.statusText})`}
      className={`group relative inline-flex flex-col items-center justify-center select-none ${
        onClick
          ? 'cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80'
          : ''
      }`}
    >
      <div
        className="relative flex items-center justify-center transition-transform duration-200 group-hover:scale-[1.03] group-active:scale-[0.98]"
        style={{ width: px, height: px }}
      >
        <canvas ref={canvasRef} style={{ width: px, height: px }} className="block" />
      </div>
      {label !== undefined && (
        <span className="mt-1 text-xs font-medium tracking-wide text-cyan-300/90 whitespace-nowrap">
          {label || palette.statusText}
        </span>
      )}
    </Wrapper>
  );
};
