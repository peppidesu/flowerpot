/** Small ink-outline UI icons in the app's doodle style (see ReactionIcon for the same stroke language). */
export type IconName = "lock" | "unlock" | "check" | "drop" | "crown" | "pencil" | "present" | "prev" | "next" | "close" | "trash";

export function Icon(props: { name: IconName; size?: number; fill?: string }) {
  // (defaults here, not in the parameter pattern: the React Compiler can't lower destructuring defaults)
  const { name } = props;
  const size = props.size ?? 20;
  const fill = props.fill ?? "#fffdf6";
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={fill}
      stroke="#2b2230"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="icon"
    >
      {name === "lock" && (
        <>
          <path d="M7.5 10.5 V7.5 a4.5 4.5 0 0 1 9 0 V10.5" fill="none" />
          <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" />
          <path d="M12 14.6 v2.4" />
        </>
      )}
      {name === "unlock" && (
        <>
          <path d="M7.5 10.5 V7.5 a4.5 4.5 0 0 1 8.6 -1.8" fill="none" />
          <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" />
          <path d="M12 14.6 v2.4" />
        </>
      )}
      {name === "check" && <path d="M4.5 12.5 L9.5 17.5 L19.5 6.5" fill="none" strokeWidth="3" />}
      {name === "drop" && <path d="M12 3 C 8 8.5 5.5 11.5 5.5 14.8 a6.5 6.5 0 0 0 13 0 C 18.5 11.5 16 8.5 12 3 Z" />}
      {name === "crown" && <path d="M3.5 18 L 3 7.5 L 8 11.5 L 12 5 L 16 11.5 L 21 7.5 L 20.5 18 Z" />}
      {name === "pencil" && (
        <>
          <path d="M15.5 4.5 L19.5 8.5 L9 19 L4 20 L5 15 Z" />
          <path d="M13.5 6.5 L17.5 10.5" fill="none" />
        </>
      )}
      {name === "present" && (
        <>
          <rect x="3" y="4.5" width="18" height="12" rx="2" />
          <path d="M12 16.5 V20 M8.5 20.5 H15.5" fill="none" />
          <path d="M10.2 8.2 L14.6 10.5 L10.2 12.8 Z" fill="#2b2230" />
        </>
      )}
      {name === "prev" && <path d="M14.5 5.5 L8 12 L14.5 18.5" fill="none" strokeWidth="3" />}
      {name === "next" && <path d="M9.5 5.5 L16 12 L9.5 18.5" fill="none" strokeWidth="3" />}
      {name === "trash" && (
        <>
          <path d="M4.5 7 H19.5" fill="none" />
          <path d="M9 7 V4.5 H15 V7" fill="none" />
          <path d="M6.5 7 L7.5 20 H16.5 L17.5 7 Z" />
          <path d="M10.2 11 V16.5 M13.8 11 V16.5" fill="none" />
        </>
      )}
      {name === "close" && <path d="M6 6 L18 18 M18 6 L6 18" fill="none" strokeWidth="3" />}
    </svg>
  );
}
