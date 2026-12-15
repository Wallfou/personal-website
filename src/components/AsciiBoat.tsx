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
 * A small boat, drawn as a plain black outline seen from above, that glides
 * in from off the side of the screen and then wanders around this element on
 * a random course. Its wake ripples out behind it as text art.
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

      // a resize starts the water fresh but keeps the boat where it was; on
      // first load the boat glides in from off the side of the screen
      const next = new Pond(cols, rows, charWidth, lineHeight);
      if (pond) next.carryBoatFrom(pond);
      else if (!reduceMotion) next.enterFromSide();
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
          {/* hull: slender, with a flat stern softened at the corners and a long
              taper to a pointed bow */}
          <path
            d="M -28 -9 L -2 -9 C 16 -9 27 -5 32 0 C 27 5 16 9 -2 9 L -28 9 C -30.5 9 -32 7.5 -32 5 L -32 -5 C -32 -7.5 -30.5 -9 -28 -9 Z"
            fill="#fff"
            strokeWidth={1.1}
          />
        </g>
      </svg>
    </div>
  );
}
