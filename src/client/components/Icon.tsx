import arrowBack from '@material-symbols/svg-400/outlined/arrow_back.svg?raw'
import starShine from '@material-symbols/svg-400/outlined/star_shine.svg?raw'
import check from '@material-symbols/svg-400/outlined/check.svg?raw'
import chevronRight from '@material-symbols/svg-400/outlined/chevron_right.svg?raw'
import close from '@material-symbols/svg-400/outlined/close.svg?raw'
import code from '@material-symbols/svg-400/outlined/code.svg?raw'
import contentCopy from '@material-symbols/svg-400/outlined/content_copy.svg?raw'
import description from '@material-symbols/svg-400/outlined/description.svg?raw'
import folder from '@material-symbols/svg-400/outlined/folder.svg?raw'
import forum from '@material-symbols/svg-400/outlined/forum.svg?raw'
import keyboardArrowDown from '@material-symbols/svg-400/outlined/keyboard_arrow_down.svg?raw'
import lock from '@material-symbols/svg-400/outlined/lock.svg?raw'
import editNote from '@material-symbols/svg-400/outlined/edit_note.svg?raw'
import menuBook from '@material-symbols/svg-400/outlined/menu_book.svg?raw'
import myLocation from '@material-symbols/svg-400/outlined/my_location.svg?raw'
import noteAdd from '@material-symbols/svg-400/outlined/note_add.svg?raw'
import refresh from '@material-symbols/svg-400/outlined/refresh.svg?raw'
import search from '@material-symbols/svg-400/outlined/search.svg?raw'
import send from '@material-symbols/svg-400/outlined/send.svg?raw'
import toc from '@material-symbols/svg-400/outlined/toc.svg?raw'
import verticalSplit from '@material-symbols/svg-400/outlined/vertical_split.svg?raw'
import { cx } from '@/client/lib/cx'

const ICONS = {
  book: menuBook,
  refresh,
  back: arrowBack,
  chevron: chevronRight,
  expand: keyboardArrowDown,
  ask: forum,
  copy: contentCopy,
  check,
  toc,
  code,
  split: verticalSplit,
  spark: starShine,
  lock,
  close,
  send,
  file: description,
  folder,
  locate: myLocation,
  note: editNote,
  noteAdd,
  search,
} as const

export type IconName = keyof typeof ICONS

export function Icon(props: { name: IconName; size?: number; className?: string }) {
  return (
    <span
      className={cx('lr-icon', props.className)}
      style={{ width: props.size ?? 18, height: props.size ?? 18 }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[props.name] }}
    />
  )
}

/** The icon component handed to DSH's sidebar and guide registrations. */
export function BookIcon(props: { size?: number }) {
  return <Icon name="book" size={props.size ?? 17} />
}
