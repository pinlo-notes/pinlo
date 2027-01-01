/**
 * The line icons the note overlays, the hover peek and the right-click menu
 * share. Drawn on a 24px grid with a 1.7px stroke in `currentColor`,
 * so one set serves every surface and both themes; each caller sets the size.
 * Hand-drawn rather than pulled from an icon package — fourteen glyphs do not
 * justify a dependency, and the mockups' own icons are this simple.
 */
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };

function Icon({ size = 20, children, ...rest }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const PinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 16v6M8.5 3h7l-.8 6 2.8 2.8V14H6.5v-2.2L9.3 9z" />
  </Icon>
);
/** A speaker with its sound, and the same speaker muted. */
export const SoundIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
    <path d="M15.5 9.2a4 4 0 010 5.6M18.2 6.5a7.8 7.8 0 010 11" />
  </Icon>
);
export const MutedIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
    <path d="M16 9.5l5 5M21 9.5l-5 5" />
  </Icon>
);
export const PinFilledIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 16v6" />
    <path d="M8.5 3h7l-.8 6 2.8 2.8V14H6.5v-2.2L9.3 9z" fill="currentColor" />
  </Icon>
);
export const BellIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" />
  </Icon>
);
export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Icon>
);
export const PencilIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5zM13.5 7l3 3" />
  </Icon>
);
export const DownloadIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />
  </Icon>
);
export const ArchiveIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 5h16v4H4zM5.5 9v9.5A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4" />
  </Icon>
);
export const TrashIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 6.5h16M9 6.5V4h6v2.5M6 6.5l1 13.5h10l1-13.5" />
  </Icon>
);
export const ChevronLeftIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14.5 6 8.5 12l6 6" />
  </Icon>
);
export const ChevronRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.5 6l6 6-6 6" />
  </Icon>
);
export const EyeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </Icon>
);
export const PaletteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.1-1.6-1.1-2.8 0-1 .8-1.7 1.8-1.7h2.2a3.8 3.8 0 0 0 3.8-3.8c0-4-3.9-7-8.5-7z" />
    <circle cx="8" cy="11" r="1" fill="currentColor" />
    <circle cx="10.5" cy="7.5" r="1" fill="currentColor" />
    <circle cx="15" cy="8" r="1" fill="currentColor" />
  </Icon>
);
export const MonitorIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="11.5" rx="1.5" />
    <path d="M9 20h6M12 16v4" />
  </Icon>
);
export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);
export const PlusBoxIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <path d="M12 8.5v7M8.5 12h7" />
  </Icon>
);
export const PlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
export const ChevronUpIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 14.5l6-6 6 6" />
  </Icon>
);
export const ChevronDownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 9.5l6 6 6-6" />
  </Icon>
);
export const ListBulletIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20" />
    <circle cx="5" cy="6.5" r="1.1" fill="currentColor" />
    <circle cx="5" cy="12" r="1.1" fill="currentColor" />
    <circle cx="5" cy="17.5" r="1.1" fill="currentColor" />
  </Icon>
);
export const ListNumberIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M10 6.5h10M10 12h10M10 17.5h10M4.2 5.2 5.5 4.5v4M4 15.2c.3-.6.9-.9 1.5-.8.8.1 1.2.8.9 1.5L4 19h3" />
  </Icon>
);
export const LinkIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M10 14a4 4 0 0 0 5.7.3l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7-.3l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
  </Icon>
);
export const CodeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5" />
  </Icon>
);
export const TaskIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="6" height="6" rx="1.2" />
    <path d="M4.8 7.6l1.3 1.3 2.4-2.6M13 7.5h7.5M3.5 15h6v5h-6zM13 17.5h7.5" />
  </Icon>
);

// -- Your Notes -------------------------------------------------------

/** All notes, and the grid half of the grid/list toggle. */
export const GridIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1.2" />
    <rect x="13" y="4" width="7" height="7" rx="1.2" />
    <rect x="4" y="13" width="7" height="7" rx="1.2" />
    <rect x="13" y="13" width="7" height="7" rx="1.2" />
  </Icon>
);
export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4 4" />
  </Icon>
);
export const DotsIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </Icon>
);
/** An app's window: the attachment chip and the Attached to rows. */
export const AppIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="1.8" />
    <path d="M3.5 9h17M6.5 7h.01M9 7h.01" />
  </Icon>
);
/** "Hide desktop notes": the monitor, struck through. */
export const MonitorOffIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="11.5" rx="1.5" />
    <path d="M9 20h6M12 16v4M3 3l18 18" />
  </Icon>
);
/** The checklist chip on a card: two ticked lines. */
export const ChecklistIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7l1.5 1.5L8 6M4 15l1.5 1.5L8 14M11 7.5h9M11 15.5h9" />
  </Icon>
);
export const ClockIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);
export const TagIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1 1 0 0 1 0 1.4l-7.2 7.2a1 1 0 0 1-1.4 0z" />
    <circle cx="8" cy="8" r="1.3" />
  </Icon>
);
export const RestoreIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5" />
    <path d="M4 4v4.5h4.5" />
  </Icon>
);

// -- the Focused board --------------------------------------------

/** A locked note's card. */
export const LockIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="5" y="10.5" width="14" height="10" rx="2" />
    <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
  </Icon>
);
/** The board's Filter. */
export const FilterIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 5h16l-6.2 7.4V19l-3.6-1.8v-4.8z" />
  </Icon>
);
/** A picture: a frame, a sun and a hill (images in notes). */
export const ImageIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="M4 17.5l5-4.5 3.5 3 3-2.5 4.5 4" />
  </Icon>
);

// Your Notes as a management page.
/** A Simple note: lines of text. */
export const TextLinesIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 6.5h14M5 11.5h14M5 16.5h9" />
  </Icon>
);
/** A Complex (Markdown) note: M and a down arrow. */
export const MarkdownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 17.5v-11l4 5 4-5v11M17 6.5v11M14 14.5l3 3 3-3" />
  </Icon>
);
/** The Compact view: small cards, more of them. */
export const CompactIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="5" width="7" height="5.5" rx="1.2" />
    <rect x="13" y="5" width="7" height="5.5" rx="1.2" />
    <rect x="4" y="13.5" width="7" height="5.5" rx="1.2" />
    <rect x="13" y="13.5" width="7" height="5.5" rx="1.2" />
  </Icon>
);
/** The Cards view (wide) and the Stack (narrow): tall cards. */
export const CardsIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="7" height="11" rx="1.2" />
    <rect x="13" y="4" width="7" height="11" rx="1.2" />
    <path d="M4 19h7M13 19h7" />
  </Icon>
);
export const ArrowDownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M6.5 13.5 12 19l5.5-5.5" />
  </Icon>
);
export const ArrowUpIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />
  </Icon>
);
/** Manage (tags): two sliders. */
export const SlidersIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7.5h9.5M17.5 7.5H20M4 16.5h3.5M11.5 16.5H20" />
    <circle cx="15.5" cy="7.5" r="2" />
    <circle cx="9.5" cy="16.5" r="2" />
  </Icon>
);
/** Untitled: a T. */
export const TitleIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5.5 6h13M12 6v13" />
  </Icon>
);
/** Empty: a blank page. */
export const BlankIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="6" y="3.5" width="12" height="17" rx="2" />
  </Icon>
);
/** Same title: two pages. */
export const CopyIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
    <path d="M4.5 15.5V6a1.5 1.5 0 0 1 1.5-1.5h9.5" />
  </Icon>
);
/** A tick in a box (the drawn tick boxes). */
export const TickIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6.5 12.5 3.8 3.8 7.2-8.3" />
  </Icon>
);
/** Details / the inspector: a panel on the right. */
export const PanelRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M14.5 4.5v15" />
  </Icon>
);
/** Desktop notes hidden: the eye, struck through. */
export const EyeOffIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
    <path d="M4 20 20 4" />
  </Icon>
);
