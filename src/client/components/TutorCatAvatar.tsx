import { memo, type CSSProperties, type Ref } from 'react'

export type TutorCatState = 'idle' | 'thinking' | 'happy' | 'unread' | 'error'

export const TUTOR_CAT_BODY_PATH = 'M5 35C5 29 6 18 8 11Q9 6 13 9L23 16Q32 14 41 16L51 9Q55 6 56 11C58 18 59 29 59 35C59 49 49 55 32 55S5 49 5 35Z'
export const TUTOR_CAT_HAPPY_PATH = 'M20 35Q23.7 28 27.4 35M36.6 35Q40.3 28 44 35'

interface TutorCatAvatarProps {
  size?: number
  className?: string
  state?: TutorCatState
  headRef?: Ref<SVGGElement>
  eyesRef?: Ref<SVGGElement>
  style?: CSSProperties
}

/**
 * Exact Mono-Cat-Gaze cat: rounded head with two upright electronic eyes,
 * no nose/mouth/whiskers/fur. The SVG is kept verbatim from the approved
 * prototype and the eyes/head groups are exposed so global gaze and thinking
 * motion can update the SVG transform without re-rendering React.
 */
export const TutorCatAvatar = memo(function TutorCatAvatar({ size = 56, className = '', state = 'idle', headRef, eyesRef, style }: TutorCatAvatarProps) {
  const happy = state === 'happy' || state === 'unread'
  const classes = ['lr-cat', 'lr-cat-' + state, happy ? 'is-happy' : '', state === 'thinking' ? 'is-thinking' : '', state === 'error' ? 'is-error' : '', className].filter(Boolean).join(' ')
  return (
    <svg className={classes} style={style} data-cat-state={state} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width={size} height={size} fill="none" stroke="none" aria-hidden="true" focusable="false">
      <g ref={headRef} className="lr-catHead" data-cat-head="">
        <path className="lr-catBody" fill="#1b1c1e" d={TUTOR_CAT_BODY_PATH} />
        <g ref={eyesRef} className="lr-catEyes" data-cat-eyes="">
          <g className="lr-catBlink" fill="#fafafa">
            <rect x="21" y="29" width="5.4" height="10" rx="2.7" />
            <rect x="37.6" y="29" width="5.4" height="10" rx="2.7" />
          </g>
          <path className="lr-catHappy" d={TUTOR_CAT_HAPPY_PATH} stroke="#fafafa" strokeWidth="3.4" strokeLinecap="round" opacity="0" />
        </g>
      </g>
    </svg>
  )
})
