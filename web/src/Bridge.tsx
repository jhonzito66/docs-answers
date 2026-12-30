import { useEffect, useLayoutEffect } from 'react'

/** Joins the element with data-bridge="from" to the one with data-bridge="to". The design guide describes the shape. */
export function drawBridge() {
  const svg = document.querySelector<SVGElement>('.bridge')
  if (!svg) return
  const row = document.querySelector('[data-bridge=from]')
  const from = row?.checkVisibility() ? row.getBoundingClientRect() : undefined // Not a row in closed details.
  const to = document.querySelector('[data-bridge=to]')
  const scroller = to?.closest('.scroll')?.getBoundingClientRect()
  svg.classList.toggle('on', !!(from && scroller))
  if (!from || !to || !scroller) return
  const place = to.getBoundingClientRect()
  const [left, right] = [from.right - 0.5, scroller.left + 0.5]
  const middle = (left + right) / 2
  // A place out of view keeps 3px at the edge of the document, on the side where it is.
  const top = Math.max(scroller.top, Math.min(scroller.bottom - 3, place.top))
  const bottom = Math.max(top + 3, Math.min(scroller.bottom, place.bottom))
  const header = document.querySelector('header')!.getBoundingClientRect().bottom
  const rowTop = Math.max(header, from.top)
  const rowBottom = Math.max(rowTop + 2, from.bottom)
  const curve = (y0: number, y1: number) => `M${left} ${y0}C${middle} ${y0} ${middle} ${y1} ${right} ${y1}`
  const [fill, upper, lower] = svg.children
  fill!.setAttribute('d', `${curve(rowTop, top)}L${right} ${bottom}C${middle} ${bottom} ${middle} ${rowBottom} ${left} ${rowBottom}Z`)
  upper!.setAttribute('d', curve(rowTop + 0.75, top + 0.75))
  lower!.setAttribute('d', curve(rowBottom - 0.75, bottom - 0.75))
}

export function Bridge() {
  useLayoutEffect(drawBridge)
  useEffect(() => {
    // Scroll events of the two sides do not bubble, but they can be captured.
    addEventListener('scroll', drawBridge, { capture: true, passive: true })
    addEventListener('toggle', drawBridge, { capture: true }) // Opened details move the rows below.
    addEventListener('resize', drawBridge)
    document.fonts.addEventListener('loadingdone', drawBridge)
    return () => {
      removeEventListener('scroll', drawBridge, { capture: true })
      removeEventListener('toggle', drawBridge, { capture: true })
      removeEventListener('resize', drawBridge)
      document.fonts.removeEventListener('loadingdone', drawBridge)
    }
  }, [])
  return <svg className="bridge" aria-hidden="true"><path className="fill" /><path /><path /></svg>
}
