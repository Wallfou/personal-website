"use client";

import { useEffect, useRef } from "react";
import { BOAT_LENGTH, Pond } from "@/lib/asciiBoat";

const FRAME_MS = 1000 / 30;
// the still frame for reduced-motion visitors is simulated this many steps
// first, so it shows the boat with a wake behind it
const STILL_FRAME_STEPS = 90;

// The boat drawing is laid out in a box 80 wide and 28 tall, centered on the
// hull's midpoint with the bow pointing right; its hull is 64 long.
const DRAWING_WIDTH = 80;
const DRAWING_HEIGHT = 28;
const DRAWING_SCALE = BOAT_LENGTH / 64;

/**
 * A small black-and-white motorboat, seen from above, that wanders around
 * this element on a random course. Its wake ripples out behind it as text art.
 */
export default function AsciiBoat({ className = "" }: { className?: string }) {
  const waterRef = useRef<HTMLPreElement>(null);
  const boatRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const pre = waterRef.current;
    const boatEl = boatRef.current;
    if (!pre || !boatEl) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let pond: Pond | null = null;

    const resize = () => {
      const probe = document.createElement("span");
      probe.textContent = "M".repeat(20);
      pre.replaceChildren(probe);
      const charWidth = probe.getBoundingClientRect().width / 20;
      const lineHeight = parseFloat(getComputedStyle(pre).lineHeight);
      pre.replaceChildren();

      const cols = Math.floor(pre.clientWidth / charWidth);
      const rows = Math.floor(pre.clientHeight / lineHeight);
      if (!charWidth || cols < 20 || rows < 8) {
        pond = null;
        return;
      }
      if (pond && pond.cols === cols && pond.rows === rows) return;

      // a resize starts the water fresh but keeps the boat where it was
      const next = new Pond(cols, rows, charWidth, lineHeight);
      if (pond) next.carryBoatFrom(pond);
      if (reduceMotion) {
        for (let i = 0; i < STILL_FRAME_STEPS; i++) next.step(1 / 30);
      }
      pond = next;
    };

    const render = () => {
      if (!pond) {
        pre.textContent = "";
        boatEl.style.visibility = "hidden";
        return;
      }
      pre.textContent = pond.toString();
      const { x, y, heading } = pond.boat;
      boatEl.style.visibility = "visible";
      boatEl.style.transform = `translate(${x}px, ${y}px) rotate(${heading}rad)`;
    };

    const resizeObserver = new ResizeObserver(() => {
      resize();
      render();
    });
    resizeObserver.observe(pre);

    // visitors who ask for less motion get a single still frame
    if (reduceMotion) return () => resizeObserver.disconnect();

    // pause while the hero is scrolled out of view
    let visible = true;
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    });
    visibilityObserver.observe(pre);

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const elapsed = now - last;
      if (!visible) {
        last = now;
        return;
      }
      if (elapsed < FRAME_MS) return;
      last = now;
      pond?.step(Math.min(0.1, elapsed / 1000));
      render();
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
    };
  }, []);

  const width = DRAWING_WIDTH * DRAWING_SCALE;
  const height = DRAWING_HEIGHT * DRAWING_SCALE;

  return (
    <div aria-hidden="true" className={`relative select-none ${className}`}>
      <pre
        ref={waterRef}
        className="absolute inset-0 overflow-hidden whitespace-pre font-mono text-[8px] leading-[9px] text-[#2a2a2a]"
      />
      {/* the boat: its center sits at the element's top-left corner, and each
          frame moves and turns it to the boat's position and heading */}
      <svg
        ref={boatRef}
        width={width}
        height={height}
        viewBox={`${-DRAWING_WIDTH / 2} ${-DRAWING_HEIGHT / 2} ${DRAWING_WIDTH} ${DRAWING_HEIGHT}`}
        className="invisible absolute top-0 left-0 overflow-visible"
        style={{ marginLeft: -width / 2, marginTop: -height / 2 }}
      >
        <g stroke="#111" strokeLinejoin="round" strokeLinecap="round">
          {/* outboard motor hanging off the stern */}
          <rect x={-32.6} y={-2} width={1.6} height={4} fill="#111" stroke="none" />
          <rect x={-39} y={-4} width={7.5} height={8} rx={2.5} fill="#111" stroke="none" />
          <rect x={-37.5} y={-2.4} width={3} height={4.8} rx={1.2} fill="#5a5a5a" stroke="none" />

          {/* hull: square stern, straight sides, pointed bow */}
          <path
            d="M -30 -12 L 2 -12 C 17 -12 27 -7 32 0 C 27 7 17 12 2 12 L -30 12 Q -32 12 -32 10 L -32 -10 Q -32 -12 -30 -12 Z"
            fill="#fff"
            strokeWidth={1.5}
          />
          {/* cockpit floor, inside the gunwales */}
          <path
            d="M -29.5 -9.5 L 4 -9.5 C 9 -9.5 12 -8 13 -6.5 L 13 6.5 C 12 8 9 9.5 4 9.5 L -29.5 9.5 Z"
            fill="#e6e6e6"
            strokeWidth={0.7}
          />

          {/* foredeck: centerline seam, hatch, and a cleat at the bow */}
          <line x1={15} y1={0} x2={29} y2={0} strokeWidth={0.5} strokeOpacity={0.45} />
          <rect x={16} y={-3} width={6} height={6} rx={1} fill="#fff" strokeWidth={0.6} />
          <line x1={26.5} y1={-1.3} x2={26.5} y2={1.3} strokeWidth={1.3} />

          {/* tinted windshield curving across the front of the cockpit */}
          <path d="M 9 -8.5 Q 14 0 9 8.5 L 7 8.5 Q 11.5 0 7 -8.5 Z" fill="#1a1a1a" stroke="none" />

          {/* center console with the steering wheel on its aft side */}
          <rect x={-1} y={-3.5} width={7} height={7} rx={1.2} fill="#fff" strokeWidth={0.8} />
          <circle cx={-3} cy={0} r={2} fill="none" strokeWidth={0.8} />

          {/* helm seat */}
          <rect x={-12} y={-4} width={4.5} height={8} rx={1.2} fill="#bdbdbd" strokeWidth={0.6} />

          {/* bench across the stern, with cushion seams */}
          <rect x={-28} y={-9} width={6} height={18} rx={1.5} fill="#cfcfcf" strokeWidth={0.6} />
          <line x1={-28} y1={-3} x2={-22} y2={-3} strokeWidth={0.5} />
          <line x1={-28} y1={3} x2={-22} y2={3} strokeWidth={0.5} />
        </g>
      </svg>
    </div>
  );
}
