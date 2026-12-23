import type { ReactNode } from "react";

const glyph = (children: ReactNode) =>
  function Glyph({ size = "1em" }: { size?: string | number }) {
    return (
      <svg width={size} height={size} viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    );
  };

export const CloudPlus = glyph(<><path d="M72 184a44 44 0 0 1-2-88 68 68 0 0 1 132-8 48 48 0 0 1 22 62" /><path d="M176 160v64M144 192h64" /></>);
export const Diameter = glyph(<><circle cx="128" cy="128" r="92" /><path d="M63 193 193 63M193 104V63h-41M63 152v41h41" /></>);
export const Radius = glyph(<><circle cx="128" cy="128" r="92" /><circle cx="128" cy="128" r="6" /><path d="m128 128 65-65M193 104V63h-41" /></>);
export const Lone = glyph(<rect x="40" y="48" width="176" height="160" rx="4" />);
export const Beside = glyph(<><rect x="40" y="48" width="176" height="160" rx="4" /><path d="M128 48v160" /></>);
export const Stacked = glyph(<><rect x="40" y="48" width="176" height="160" rx="4" /><path d="M40 128h176" /></>);
export const FitPage = glyph(<><rect x="56" y="32" width="144" height="192" rx="4" /><path d="M128 72v112M104 96l24-24 24 24M104 160l24 24 24-24" /></>);
export const FitWidth = glyph(<><path d="M56 32h144v40M56 72V32M56 184v40h144v-40" /><path d="M40 128h176M68 100l-28 28 28 28M188 100l28 28-28 28" /></>);
