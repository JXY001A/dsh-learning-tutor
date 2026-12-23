import { memo, useEffect, useLayoutEffect, useRef, type CSSProperties, type Ref } from 'react'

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

const CAT_SHADOW_CSS = `
:host { display:block; position:relative; width:var(--lr-cat-size,56px); height:var(--lr-cat-size,56px); }
.lr-catAnim { display:block; width:100%; height:100%; transform-origin:center; }
.lr-catAnim > svg { display:block; width:100%; height:100%; overflow:visible; transform-origin:center; }
.lr-catBody { fill:var(--lr-cat-body,#1b1c1e); }
.lr-catBlink { fill:var(--lr-cat-eye,#fafafa); }
.lr-catHappy { stroke:var(--lr-cat-eye,#fafafa); }
.lr-catHead, .lr-catBlink { transform-box:fill-box; transform-origin:center; }
.lr-catEyes { transition:transform .105s ease-out; }
.lr-catSvg.is-happy .lr-catBlink { opacity:0; }
.lr-catSvg.is-happy .lr-catHappy { opacity:1; }
:host(.is-thinking) .lr-catAnim { animation:lr-cat-ponder 1.7s ease-in-out infinite; will-change:transform; }
:host-context(.lr-tutorRobot.is-open) .lr-catAnim { animation:none !important; }
@keyframes lr-cat-ponder { 0%,100% { transform:rotate(-4deg); } 50% { transform:rotate(5deg) translateY(-1px); } }
@media (prefers-reduced-motion: reduce) {
  .lr-catAnim { animation:none !important; }
  .lr-catEyes { transition:none !important; }
}
`

function catSvgMarkup(size: number): string {
  return `<svg class="lr-catSvg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" fill="none" stroke="none" aria-hidden="true" focusable="false"><g class="lr-catHead" data-cat-head=""><path class="lr-catBody" fill="#1b1c1e" d="${TUTOR_CAT_BODY_PATH}" /><g class="lr-catEyes" data-cat-eyes=""><g class="lr-catBlink" fill="#fafafa"><rect x="21" y="29" width="5.4" height="10" rx="2.7" /><rect x="37.6" y="29" width="5.4" height="10" rx="2.7" /></g><path class="lr-catHappy" d="${TUTOR_CAT_HAPPY_PATH}" stroke="#fafafa" strokeWidth="3.4" strokeLinecap="round" opacity="0" /></g></g></svg>`
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (ref === undefined || ref === null) return
  if (typeof ref === 'function') ref(value)
  else (ref as { current: T | null }).current = value
}

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)')?.matches === true
}

/**
 * Exact Mono-Cat-Gaze cat: rounded head with two upright electronic eyes,
 * no nose/mouth/whiskers/fur. The SVG renders inside a shadow root so its
 * animations and gaze transforms cannot invalidate the host lesson document.
 */
export const TutorCatAvatar = memo(function TutorCatAvatar({ size = 56, className = '', state = 'idle', headRef, eyesRef, style }: TutorCatAvatarProps) {
  const hostRef = useRef<HTMLSpanElement>(null)
  const shadowRef = useRef<ShadowRoot | null>(null)
  const head = useRef<SVGGElement | null>(null)
  const eyes = useRef<SVGGElement | null>(null)
  const happy = state === 'happy' || state === 'unread'
  const classes = ['lr-cat', 'lr-cat-' + state, happy ? 'is-happy' : '', state === 'thinking' ? 'is-thinking' : '', state === 'error' ? 'is-error' : '', className].filter(Boolean).join(' ')
  const hostStyle = { '--lr-cat-size': `${size}px`, ...style } as CSSProperties

  useLayoutEffect(() => {
    const host = hostRef.current
    if (host === null) return undefined
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    if (root.querySelector('svg') === null) {
      root.innerHTML = `<style>${CAT_SHADOW_CSS}</style><span class="lr-catAnim">${catSvgMarkup(size)}</span>`
    }
    shadowRef.current = root
    head.current = root.querySelector<SVGGElement>('[data-cat-head]')
    eyes.current = root.querySelector<SVGGElement>('[data-cat-eyes]')
    assignRef(headRef, head.current)
    assignRef(eyesRef, eyes.current)
    return () => {
      assignRef(headRef, null)
      assignRef(eyesRef, null)
      shadowRef.current = null
    }
    // The SVG is created once per mount; size changes only affect the outer host box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const svg = shadowRef.current?.querySelector('svg') ?? null
    if (svg === null) return
    const svgClasses = ['lr-catSvg', 'lr-cat-' + state, happy ? 'is-happy' : '', state === 'thinking' ? 'is-thinking' : '', state === 'error' ? 'is-error' : ''].filter(Boolean).join(' ')
    svg.setAttribute('class', svgClasses)
    svg.setAttribute('data-cat-state', state)
  }, [state, happy])

  // Blink is a rare one-shot WAAPI animation instead of an always-running SVG CSS animation.
  useEffect(() => {
    if (typeof window === 'undefined' || happy || reducedMotion()) return undefined
    let interval: number | undefined
    const blink = () => {
      if (reducedMotion()) return
      if (hostRef.current?.closest('.lr-tutorRobot.is-open') !== null) return
      const target = shadowRef.current?.querySelector('.lr-catBlink')
      if (!(target instanceof SVGElement) || typeof target.animate !== 'function') return
      target.animate(
        [
          { opacity: 1, transform: 'scaleY(1)' },
          { opacity: 0.15, transform: 'scaleY(0.12)' },
          { opacity: 1, transform: 'scaleY(1)' },
        ],
        { duration: 150, easing: 'ease-in-out' },
      )
    }
    const first = window.setTimeout(() => {
      blink()
      interval = window.setInterval(blink, 6500)
    }, 3150)
    return () => {
      window.clearTimeout(first)
      if (interval !== undefined) window.clearInterval(interval)
    }
  }, [happy])

  return <span ref={hostRef} className={classes} style={hostStyle} data-cat-state={state} aria-hidden="true" />
})
