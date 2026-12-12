/** Penguin brand glyph (multi-colour, fixed palette like the app icon). */
export function PenguinIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role="img" aria-label="Penguin">
      {/* feet */}
      <ellipse cx="17" cy="42" rx="6" ry="3" fill="#f59e0b" />
      <ellipse cx="31" cy="42" rx="6" ry="3" fill="#f59e0b" />
      {/* body */}
      <ellipse cx="24" cy="24" rx="15" ry="19" fill="#22303c" />
      {/* flippers */}
      <ellipse cx="8.5" cy="27" rx="3.2" ry="8" fill="#22303c" transform="rotate(18 8.5 27)" />
      <ellipse cx="39.5" cy="27" rx="3.2" ry="8" fill="#22303c" transform="rotate(-18 39.5 27)" />
      {/* belly / face */}
      <ellipse cx="24" cy="29" rx="9.5" ry="13" fill="#ffffff" />
      <ellipse cx="24" cy="13.5" rx="8.5" ry="7" fill="#ffffff" />
      {/* eyes */}
      <circle cx="20" cy="13" r="2.1" fill="#22303c" />
      <circle cx="28" cy="13" r="2.1" fill="#22303c" />
      <circle cx="20.7" cy="12.2" r="0.7" fill="#ffffff" />
      <circle cx="28.7" cy="12.2" r="0.7" fill="#ffffff" />
      {/* beak */}
      <path d="M20.5 17.5 L27.5 17.5 L24 21.5 Z" fill="#f59e0b" />
    </svg>
  );
}
