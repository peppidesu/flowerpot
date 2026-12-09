import type { ReactionIcon as Icon } from "./protocol";

/**
 * Hand-drawn outline reaction icons in the app's ink style (thick round strokes, flat paper fill),
 * replacing system emoji, which render differently on every OS and don't match the doodles.
 */
const LABELS: Record<Icon, string> = { laugh: "Laugh", heart: "Love it", "thumbs-up": "Thumbs up" };

export function reactionLabel(icon: Icon): string {
  return LABELS[icon];
}

export function ReactionIcon(props: { icon: Icon; size?: number; fill?: string }) {
  // (defaults here, not in the parameter pattern: the React Compiler can't lower destructuring defaults)
  const { icon } = props;
  const size = props.size ?? 28;
  const fill = props.fill ?? "#fffdf6";
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill={fill}
      stroke="#2b2230"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ overflow: "visible" }}
    >
      {icon === "heart" && (
        <path d="M16 27.5 C 6.5 21 3 15.8 3 11 C 3 6.8 6 4 9.7 4 C 12.6 4 14.6 5.8 16 8.4 C 17.4 5.8 19.4 4 22.3 4 C 26 4 29 6.8 29 11 C 29 15.8 25.5 21 16 27.5 Z" />
      )}
      {icon === "laugh" && (
        <>
          <circle cx="16" cy="16" r="12.8" />
          <path d="M9.6 12.8 Q 11.8 9.8 14 12.8 M18 12.8 Q 20.2 9.8 22.4 12.8" fill="none" />
          <path d="M9 17.4 H 23 Q 22.6 25 16 25 Q 9.4 25 9 17.4 Z" />
        </>
      )}
      {icon === "thumbs-up" && (
        <>
          <path d="M10 14.5 L 14.6 6.2 Q 16 3.8 18 4.8 Q 19.6 5.8 19.1 8.4 L 18.2 12.6 H 25.2 Q 28.4 12.6 27.8 15.8 L 26.3 24.6 Q 25.8 27.4 23 27.4 H 10 Z" />
          <rect x="3.6" y="13.6" width="6.4" height="14" rx="1.6" />
        </>
      )}
    </svg>
  );
}
