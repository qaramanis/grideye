// The GRIDEYE logo. The mark is a gooey eye in a 3 x 3 grid of nodes. The eye looks at the one sand
// node: the risk that GRIDEYE finds in the grid. The colours are the palette tokens of globals.css.
// The files app/icon.svg and public/brand/*.svg contain the same drawing with fixed colour values.
import { cn } from "@/lib/utils";

// The outline of the eye: three metaballs (the centre and the two corners) that flow into each other.
const LENS_PATH =
  "M60.75 39.98C59.69 40.12 58.63 40.33 57.6 40.6C56.56 40.87 55.54 41.21 54.55 41.61C53.55 42.01 52.58 42.48 51.64 43C50.71 43.51 49.8 44.09 48.93 44.71C48.05 45.33 47.22 46.01 46.41 46.71C45.6 47.42 44.84 48.18 44.07 48.92C43.3 49.67 42.61 50.51 41.8 51.2C40.98 51.88 40.15 52.71 39.19 53.05C38.23 53.4 37.08 53.34 36.03 53.28C34.97 53.21 33.93 52.82 32.87 52.66C31.81 52.5 30.74 52.33 29.67 52.33C28.61 52.32 27.52 52.41 26.48 52.63C25.44 52.86 24.4 53.21 23.45 53.69C22.5 54.17 21.58 54.78 20.8 55.49C20.01 56.2 19.29 57.05 18.73 57.94C18.17 58.84 17.71 59.85 17.42 60.87C17.13 61.88 16.98 62.99 16.98 64.04C16.98 65.1 17.14 66.2 17.44 67.21C17.74 68.23 18.21 69.24 18.78 70.13C19.35 71.02 20.07 71.86 20.86 72.57C21.65 73.27 22.58 73.88 23.53 74.35C24.48 74.82 25.52 75.17 26.56 75.39C27.6 75.6 28.69 75.68 29.76 75.67C30.82 75.66 31.9 75.48 32.95 75.32C34.01 75.16 35.06 74.77 36.11 74.71C37.16 74.66 38.31 74.62 39.27 74.98C40.23 75.34 41.05 76.17 41.86 76.86C42.67 77.56 43.36 78.39 44.13 79.14C44.9 79.88 45.66 80.64 46.47 81.34C47.28 82.04 48.12 82.72 49 83.34C49.87 83.95 50.78 84.53 51.72 85.04C52.66 85.56 53.63 86.02 54.63 86.42C55.62 86.81 56.64 87.15 57.68 87.42C58.71 87.69 59.77 87.9 60.84 88.03C61.9 88.17 62.97 88.23 64.04 88.23C65.11 88.23 66.19 88.16 67.25 88.02C68.31 87.88 69.37 87.67 70.4 87.4C71.44 87.13 72.46 86.79 73.45 86.39C74.45 85.99 75.42 85.52 76.36 85C77.29 84.49 78.2 83.91 79.07 83.29C79.95 82.67 80.78 81.99 81.59 81.29C82.4 80.58 83.16 79.82 83.93 79.08C84.7 78.33 85.39 77.49 86.2 76.8C87.02 76.12 87.85 75.29 88.81 74.95C89.77 74.6 90.92 74.66 91.97 74.72C93.03 74.79 94.07 75.18 95.13 75.34C96.19 75.5 97.26 75.67 98.33 75.67C99.39 75.68 100.48 75.59 101.52 75.37C102.56 75.14 103.6 74.79 104.55 74.31C105.5 73.83 106.42 73.22 107.2 72.51C107.99 71.8 108.71 70.95 109.27 70.06C109.83 69.16 110.29 68.15 110.58 67.13C110.87 66.12 111.02 65.01 111.02 63.96C111.02 62.9 110.86 61.8 110.56 60.79C110.26 59.77 109.79 58.76 109.22 57.87C108.65 56.98 107.93 56.14 107.14 55.43C106.35 54.73 105.42 54.12 104.47 53.65C103.52 53.18 102.48 52.83 101.44 52.61C100.4 52.4 99.31 52.32 98.24 52.33C97.18 52.34 96.1 52.52 95.05 52.68C93.99 52.84 92.94 53.23 91.89 53.29C90.84 53.34 89.69 53.38 88.73 53.02C87.77 52.66 86.95 51.83 86.14 51.14C85.33 50.44 84.64 49.61 83.87 48.86C83.1 48.12 82.34 47.36 81.53 46.66C80.72 45.96 79.88 45.28 79 44.66C78.13 44.05 77.22 43.47 76.28 42.96C75.34 42.44 74.37 41.98 73.37 41.58C72.38 41.19 71.36 40.85 70.32 40.58C69.29 40.31 68.23 40.1 67.16 39.97C66.1 39.83 65.03 39.77 63.96 39.77C62.89 39.77 61.81 39.84 60.75 39.98Z";

const NODES = [
  [28, 24],
  [64, 24],
  [28, 104],
  [64, 104],
  [100, 104],
] as const;

/** The mark only. It is decorative by default: give `title` when no text names the app next to it. */
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 128 128"
      className={cn("size-8", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {NODES.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={7.5} className="fill-brand-green" />
      ))}
      <circle cx={100} cy={24} r={7.5} className="fill-brand-sand" />
      <path d={LENS_PATH} className="fill-brand-leaf" />
      <circle cx={64} cy={64} r={14} className="fill-brand-teal" />
      <circle cx={67.3} cy={60.3} r={6.5} className="fill-brand-sand" />
    </svg>
  );
}

/** The mark on its teal tile, with the name. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[28%] bg-brand-teal">
        <LogoMark className="size-8" />
      </span>
      <span className="text-base font-semibold tracking-[0.2em]">GRIDEYE</span>
    </span>
  );
}
