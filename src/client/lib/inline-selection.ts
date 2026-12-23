import { useLayoutEffect, type RefObject } from 'react'
import { isTypingInFormControl } from '@/client/lib/selection-guard'

type Box = { left:number;right:number;top:number;bottom:number }
// Merge only on the same visual line. Ignore inline element border boxes.
export function lineBands(boxes:Box[], lineHeight:number, height:number) {
  const rows: {left:number;right:number;center:number}[]=[]
  for(const b of boxes.filter(b=>b.right>b.left && b.bottom>b.top).sort((a,b)=>a.top-b.top)){
    const mid=(b.top+b.bottom)/2
    const row=rows[rows.length-1]
    if(!row || mid-row.center>lineHeight*.5) rows.push({left:b.left,right:b.right,center:mid})
    else {row.left=Math.min(row.left,b.left);row.right=Math.max(row.right,b.right)}
  }
  return rows.map(row=>({left:row.left,width:row.right-row.left,top:Math.round(row.center/lineHeight-.5)*lineHeight+(lineHeight-height)/2,height}))
}

function measure(range:Range,p:HTMLElement){
  const base=p.getBoundingClientRect(), style=getComputedStyle(p)
  const lh=parseFloat(style.lineHeight), size=parseFloat(style.fontSize)
  if(!lh || !size || !base.width)return []
  const boxes:Box[]=[]
  const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT)
  for(let n=walker.nextNode();n;n=walker.nextNode()){
    if(!range.intersectsNode(n))continue
    const part=document.createRange()
    part.selectNodeContents(n)
    if(n===range.startContainer)part.setStart(n,range.startOffset)
    if(n===range.endContainer)part.setEnd(n,range.endOffset)
    if(part.collapsed || !part.getClientRects)continue
    for(const r of part.getClientRects()){
      boxes.push({left:r.left-base.left,right:r.right-base.left,top:r.top-base.top,bottom:r.bottom-base.top})
    }
  }
  return lineBands(boxes,lh,Math.min(lh,Math.round(size*1.36)))
}

export function useInlineSelection(root:RefObject<HTMLElement|null>,quote:unknown,view:string){
  useLayoutEffect(()=>{
    const host=root.current
    if(!host || typeof matchMedia==="undefined" || matchMedia('(forced-colors:active)')?.matches)return
    let frame=0,alive=true
    const painted=new Set<HTMLElement>()
    function clear(){
      for(const p of painted){p.removeAttribute('data-lr-band');p.style.removeProperty('--lr-bands')}
      painted.clear()
    }
    function draw(){
      frame=0
      clear()
      const sel=window.getSelection()
      const ranges:Range[]=[]
      if(sel && !sel.isCollapsed && sel.rangeCount)ranges.push(sel.getRangeAt(0))
      const registry=(window.CSS as unknown as {highlights?:Map<string,Set<Range>>})?.highlights
      if(quote)registry?.get('lr-tutor-quote')?.forEach(r=>{if(r instanceof Range)ranges.push(r)})
      for(const range of ranges){
        if(range.collapsed||!host?.contains(range.commonAncestorContainer))continue
        const el=range.startContainer instanceof Element?range.startContainer:range.startContainer.parentElement
        const p=el?.closest<HTMLElement>('.lr-article .lr-mdP')
        if(!p || painted.has(p) || !p.contains(range.endContainer)||p.closest('[data-note]')||!p.querySelector('.lr-inlineCode')||p.querySelector('img, .katex,br'))continue
        const bands=measure(range,p)
        if(!bands.length)continue
        const paint=bands.map(b=>'linear-gradient(var(--pick-bg),var(--pick-bg)) '+b.left+'px '+b.top+'px / '+b.width+'px '+b.height+'px no-repeat').join(',')
        p.style.setProperty('--lr-bands',paint)
        p.dataset.lrBand='true'
        painted.add(p)
      }
    }
    function schedule(){if(alive&&!frame)frame=requestAnimationFrame(draw)}
    function onSelectionChange(){
      if(isTypingInFormControl())return
      schedule()
    }
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(schedule)
    observer?.observe(host)
    host.querySelectorAll('.lr-article').forEach(el=>observer?.observe(el))
    document.addEventListener('selectionchange',onSelectionChange)
    window.addEventListener('resize',schedule)
    document.fonts?.ready.then(schedule)
    schedule()
    return ()=>{alive=false;clear();cancelAnimationFrame(frame);observer?.disconnect();document.removeEventListener('selectionchange',onSelectionChange);window.removeEventListener('resize',schedule)}
  },[root,quote,view])
}
