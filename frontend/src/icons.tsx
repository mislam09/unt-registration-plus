import type { ReactNode, SVGProps } from 'react'

/**
 * The product's own icons. Things are solid shapes with their details cut out, like the clock tower of
 * the mark. Signs, such as arrows and the cross, are heavy strokes with square ends. They take the
 * color and the size of the text rules around them, on a grid of 24.
 */
type Props = SVGProps<SVGSVGElement>

const thing = (d: string) =>
  function Icon(props: Props) {
    return svg(props, <path d={d} fill="currentColor" fillRule="evenodd" />)
  }

const sign = (d: string) =>
  function Icon(props: Props) {
    return svg(
      props,
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="square" />,
    )
  }

function svg(props: Props, art: ReactNode) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden {...props}>
      {art}
    </svg>
  )
}

export const Check = sign('m5 12.5 4.5 4.5L19 7.5')
export const X = sign('m6 6 12 12M18 6 6 18')
export const Plus = sign('M12 5v14M5 12h14')
export const ChevronLeft = sign('m14.5 6-6 6 6 6')
export const ChevronRight = sign('m9.5 6 6 6-6 6')
export const ChevronDown = sign('m6 9.5 6 6 6-6')
export const ArrowRight = sign('M4 12h15M13.5 6l6 6-6 6')
export const ArrowDown = sign('M12 4v15M6 13.5l6 6 6-6')
export const ArrowUpRight = sign('M6.5 17.5 17 7M8.5 6.5h9v9')
export const ArrowLeftRight = sign('M4 8h14M14.5 4 18.5 8l-4 4M20 16H6M9.5 12l-4 4 4 4')
export const RotateCcw = sign('M5.5 8.5A8 8 0 1 1 4 13.5M5 3.5v5.5h5.5')

/** A week with its classes at different hours. */
export const Calendar = thing(
  'M2 3h20v18H2ZM4.5 8v10.5h3.8V8ZM10.1 8v3h3.8V8ZM10.1 13v5.5h3.8V13ZM15.7 8v6.5h3.8V8ZM15.7 16.5v2h3.8v-2Z',
)
/** A week with a stretch of days marked, for classes that meet in part of the term. */
export const Dates = thing('M2 3h20v18H2ZM4.5 8v3h15V8ZM4.5 15.5v3h15v-3Z')
/** A sheet with lines to tick off. */
export const Checklist = thing(
  'M3 2h18v20H3ZM6 5.5v3h3v-3ZM11 6v2h7V6ZM6 10.5v3h3v-3ZM11 11v2h7v-2ZM6 15.5v3h3v-3ZM11 16v2h7v-2Z',
)
export const Lines = thing('M2 4h4v4H2ZM8 4h14v4H8ZM2 10h4v4H2ZM8 10h14v4H8ZM2 16h4v4H2ZM8 16h14v4H8Z')
/** Two sheets, one behind the other. */
export const Copy = thing('M8 7h13v15H8ZM3 2h13v3H6v12H3Z')
export const Download = thing('M9.5 2h5v7H20l-8 8-8-8h5.5ZM2 18.5h20V22H2Z')
/** The tower's clock. */
export const Clock = thing(
  'M12 1.5a10.5 10.5 0 1 0 0 21 10.5 10.5 0 0 0 0-21ZM10.6 5.5h2.8v5.8l4 2.5-1.5 2.4-5.3-3.4Z',
)
export const Warning = thing('M12 1.5 23.5 22H.5ZM10.5 9v6.5h3V9ZM10.5 17v2.8h3V17Z')
/** A campus building, for the place of a class. */
export const Place = thing(
  'M12 1.5 22.5 8v3h-21V8ZM3.5 12.5h3.6V19H3.5ZM10.2 12.5h3.6V19h-3.6ZM16.9 12.5h3.6V19h-3.6ZM1.5 20h21v2.5h-21Z',
)
/** A tack through the sheet. */
export const Pin = thing('M6.5 2h11v3l-2 1v5.5l4 3V17h-6.3v5.5h-2.4V17H4.5v-2.5l4-3V6l-2-1Z')
/** An instructor at the board. */
export const People = thing(
  'M8 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM1 21v-4.5C1 14 3.5 12.5 8 12.5s7 1.5 7 4V21ZM13.7 3.4a4 4 0 1 1 0 7.2 6 6 0 0 0 0-7.2ZM17 21v-4.5c0-1.5-.7-2.7-1.8-3.6 4.8-.2 7.8 1.2 7.8 3.600V21Z',
)
/** Sliders. */
export const Settings = thing('M2 5h9V3h5v2h6v3h-6v2h-5V8H2ZM2 16h3v-2h5v2h12v3H10v2H5v-2H2Z')
export const Funnel = thing('M1.5 3h21v3.5L14.5 14v8l-5-3v-5l-8-7.5Z')
export const Search = thing(
  'M10 2a8 8 0 1 0 4.7 14.5l5 5 2.3-2.3-5-5A8 8 0 0 0 10 2ZM10 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z',
)
export const Remove = thing(
  'M8.5 1.5h7V4H21v3H3V4h5.5ZM4.5 8.5h15l-1.2 14H5.7ZM8.5 11l.6 8.5h2L10.8 11ZM13.2 11l-.3 8.5h2l.6-8.5Z',
)
/** An extension: a block that fits into another. */
export const Puzzle = thing('M2 7h6V5.5a3 3 0 0 1 6 0V7h5v5h.5a2.8 2.8 0 0 1 0 5.6H19V22H2Z')
/** Books on a shelf. */
export const Courses = thing(
  'M2 3h5v16H2ZM8.5 5h4.5v14H8.5ZM14.5 4.8l4.3-1.2L22.8 18l-4.3 1.2ZM2 20.5h20V23H2ZM3.5 6v2h2V6ZM10 8v2h1.5V8Z',
)
