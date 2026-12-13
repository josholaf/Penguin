/** Penguin brand icon — the real app-icon artwork (public/penguin-icon.png). */
export function PenguinIcon({ className }: { className?: string }) {
  const src = `${import.meta.env.BASE_URL}penguin-icon.png`;
  return <img src={src} alt="" aria-hidden="true" className={className} draggable={false} />;
}
