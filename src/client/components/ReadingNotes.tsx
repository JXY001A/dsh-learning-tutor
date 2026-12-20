import { extractNote } from '../lib/note-summary'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { LibraryLesson } from '@/shared/types'
import type { TutorMessage } from '@/client/lib/tutor'
import { LessonMarkdown } from './LessonMarkdown'
import { Icon } from './Icon'

type EditNote = (note:Note,field:"summary"|"editedAnswer",value:string)=>boolean
type Note = { editedAnswer?:string; id:string; quote:string; answer:string; summary?:string; block:string; heading:string; folded:boolean; answerOnly?:boolean }
type Request = { quote:string; answer:string; summary?:string; heading:string; answerOnly?:boolean; done:(label:string)=>void }
const eventName = 'lr:save-reading-note'
// Paint the saved excerpt without inserting marks into selectable Markdown.
function excerptRanges(el:HTMLElement, block:string, quote:string) {
  const start=block.indexOf(quote)
  if(!quote || start<0 || start!==block.lastIndexOf(quote))return []
  const end=start+quote.length
  const lines=el.matches('.lr-codeBlock') ? Array.from(el.querySelectorAll('.lr-codeText')) : [el]
  const ranges:Range[]=[]
  let offset=0
  lines.forEach(line=>{
    const walker=document.createTreeWalker(line,NodeFilter.SHOW_TEXT)
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      const len=node.textContent?.length??0
      const a=Math.max(0,start-offset), b=Math.min(len,end-offset)
      if(a<b){
        const r=document.createRange()
        r.setStart(node,a);r.setEnd(node,b)
        ranges.push(r)
      }
      offset+=len
    }
    offset++
  })
  return ranges
}

function highlightNotes(ranges:Range[]){
  const registry=window.CSS?.highlights
  if(!registry || typeof Highlight==='undefined'||!ranges.length)return ()=>{}
  const name='lr-saved-excerpt'
  const group=registry.get(name)??new Highlight()
  group.priority=-1
  ranges.forEach(r=>group.add(r))
  registry.set(name,group)
  return ()=>{
    ranges.forEach(r=>group.delete(r))
    if(!group.size && registry.get(name)===group)registry.delete(name)
  }
}

function blocks(article: HTMLElement) {
  return Array.from(article.querySelectorAll<HTMLElement>('.lr-mdP,.lr-codeBlock'))
    .filter(el => !el.closest('[data-note]')).map(el => ({
      el, heading:el.dataset.headingId || '',
      text:el.matches('.lr-codeBlock') ? Array.from(el.querySelectorAll('.lr-codeText'), n=>n.textContent).join('\n') : el.textContent || '',
    }))
}
function match(article:HTMLElement, quote:string, heading:string, block?:string) {
  const matches=blocks(article).filter(b=>block ? b.text===block : b.text.includes(quote))
  const local=heading ? matches.filter(b=>b.heading===heading) : []
  const targets=local.length ? local : matches
  return targets.length===1 ? targets[0] : null
}

export function SaveReadingNote({message,lesson}:{message:TutorMessage;lesson:LibraryLesson}) {
  const [label,setLabel]=useState('')
  const [open,setOpen]=useState(false)
  const [draft,setDraft]=useState('')
  const box=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const r=message.reference
  const anchor = r && r.source==='readme' && r.courseId===lesson.courseId && r.lessonId===lesson.id && r.selectionText.trim() ? r : null
  useEffect(()=>{ if(label){const id=setTimeout(()=>setLabel(''),2800);return ()=>clearTimeout(id)} },[label])
  useEffect(()=>{
    if(!open)return
    const close=(e:Event)=>{if(!box.current?.contains(e.target as Node))setOpen(false)}
    document.addEventListener('pointerdown',close)
    box.current?.scrollIntoView?.({block:'nearest'})
    return ()=>document.removeEventListener('pointerdown',close)
  },[open])
  const save=(summary?:string)=>{
    const target=box.current?.closest('.lr-root')?.querySelector('[data-reading-notes]')
    if(!target){setLabel('请先打开讲义');return}
    const handled=target.dispatchEvent(new CustomEvent<Request>(eventName,{cancelable:true,detail:{
      quote:anchor?.selectionText ?? '',answer:message.text,summary,heading:anchor?.headingId ?? '',answerOnly:anchor===null,done:(result)=>{
        setLabel(result)
        if(result.startsWith('已'))setOpen(false)
      },
    }}))
    if(handled)setLabel('标注尚未就绪')
  }
  return <div ref={box} className={'lr-noteChoice'+(open?' is-open':'')} onKeyDown={e=>{
    if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.stopPropagation();setOpen(false);trigger.current?.focus()}
  }}>
    <button ref={trigger} type="button" className="lr-tutorAction lr-saveNote" aria-expanded={open} onClick={()=>{
      if(!open){setLabel('');setDraft(message.summary||extractNote(message.text))}
      setOpen(!open)
    }}><Icon name="book" size={14}/><span aria-live="polite">{label||'保存为标注'}</span><Icon name="expand" size={14}/></button>
    {open&&<div className="lr-noteOptions">
      <label>提炼要点<small>{message.summary?'助教提炼':anchor?'原文摘句':'回答摘句'} · 可编辑</small>
      <textarea aria-label="标注要点" value={draft} rows={3} placeholder="没有合适的摘句，可手动填写要点" maxLength={200}
        onChange={e=>setDraft(e.target.value)} /></label>
      <div><button type="button" onClick={()=>save()}>保存全文</button>
        <button type="button" disabled={!draft.trim()} onClick={()=>save(draft.trim())}>保存要点</button></div>
    </div>}
  </div>
}

function read(key:string):Note[]{
  const data=JSON.parse(localStorage.getItem(key)??'[]')
  if(!Array.isArray(data)||!data.every(n=>n && ['id','quote','answer','block','heading'].every(k=>typeof n[k]==='string')))throw Error()
  return data
}

export function ReadingNotes({lesson,profile}:{lesson:LibraryLesson;profile:string}){
  const anchor=useRef<HTMLDivElement>(null)
  const [items,setItems]=useState<{note:Note;host:HTMLElement;missing:boolean}[]>([])
  const [warning,warn]=useState('')
  const [version,refresh]=useState(0)
  const key='lr.notes.v1.'+JSON.stringify([profile,lesson.courseId,lesson.id])
  const edit:EditNote=(note,field,value)=>{
    try {
      const notes=read(key)
      const old=notes.find(item=>item.id===note.id)
      if(!old || old[field]!==note[field] || !value.trim())return false
      const next={...old,[field]:value}
      localStorage.setItem(key,JSON.stringify(notes.map(item=>item===old?next:item)))
      setItems(current=>current.map(item=>item.note.id===note.id?{...item,note:next}:item))
      warn('')
      return true
    }catch{return false}
  }
  const update=useCallback((change:(notes:Note[])=>Note[])=>{
    try{
      const next=change(read(key))
      localStorage.setItem(key,JSON.stringify(next))
      warn('');refresh(v=>v+1);return true
    }catch{warn('本地标注未能保存，请检查存储权限或剩余空间。');return false}
  },[key])
  useLayoutEffect(()=>{
    const marker=anchor.current
    const article=marker?.closest<HTMLElement>('.lr-article')
    if(!marker||!article||!profile)return
    let notes:Note[]
    try{notes=read(key)}catch{warn('本地标注无法读取，已保留原始数据。');return}
    const hosts=new Map<HTMLElement,HTMLElement>()
    const ranges:Range[]=[]
    setItems(notes.map(note=>{
      const target=note.answerOnly===true ? null : match(article,note.quote,note.heading,note.block)
      if(target)ranges.push(...excerptRanges(target.el,target.text,note.quote))
      const parent=note.answerOnly===true ? marker : target?.el??marker
      let host=hosts.get(parent)
      if(!host){
        host=document.createElement('div')
        host.dataset.note=''
        parent.after(host)
        hosts.set(parent,host)
      }
      return {host,note,missing:note.answerOnly===true ? false : !target}
    }))
    const release=highlightNotes(ranges)
    function save(event:Event){
      event.preventDefault()
      const {quote,answer,summary,heading,answerOnly,done}=(event as CustomEvent<Request>).detail
      const target=answerOnly===true ? null : match(article!,quote,heading)
      if(answerOnly!==true && !target){done('请重新选取一段可唯一定位的原文');return}
      const existing=notes.find(n=>n.answer===answer && (answerOnly===true ? n.answerOnly===true : n.answerOnly!==true && target!==null && n.quote===quote && n.block===target.text && (n.heading===target.heading || !n.heading)))
      const note=existing??{id:Date.now().toString(36)+Math.random().toString(36).slice(2),quote,answer,summary,block:answerOnly===true?'':target!.text,heading:answerOnly===true?'':target!.heading,folded:false,...(answerOnly===true?{answerOnly:true}:{})}
      if(update(list=>existing ? list.map(n=>n.id===note.id?{...n,summary:n.summary??summary,folded:summary===undefined}:n) : [...list,note])){
        done(existing?'已更新 ✓':'已保存 ✓')
      }else done('保存失败')
    }
    marker.addEventListener(eventName,save)
    return ()=>{release();marker.removeEventListener(eventName,save);hosts.forEach(host=>host.remove())}
  },[key,version,lesson.readme,profile,update])
  const groups=new Map<HTMLElement,Note[]>()
  items.forEach(({host,note})=>groups.set(host,[...(groups.get(host)??[]),note]))
  return <><div data-reading-notes="" ref={anchor} role="status">{warning}</div>
    {Array.from(groups,([host,notes])=>{
      const missing=items.some(item=>item.host===host&&item.missing)
      const groupsByText=missing?[notes]:Array.from(new Set(notes.map(n=>n.quote)),q=>notes.filter(n=>n.quote===q))
      return groupsByText.map(group=>createPortal(<NoteBubble host={host} notes={group} missing={missing} unanchored={notes.every(n=>n.answerOnly===true)}
        edit={edit} remove={id=>update(list=>list.filter(n=>n.id!==id))}/>,host,group[0].id))
    })}
  </>
}

function NoteBubble({host,notes,missing,unanchored=false,remove,edit}:{edit:EditNote;host:HTMLElement;notes:Note[];missing:boolean;unanchored?:boolean;remove:(id:string)=>boolean}){
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const panel=useRef<HTMLDivElement>(null)
  const line=useRef(0)
  const [discard,askDiscard]=useState(false)
  const close=useCallback(()=>{
    if(panel.current?.querySelector('[data-unsaved="yes"]')){
      askDiscard(true)
      return
    }
    askDiscard(false);setOpen(false)
  },[])
  const {id:identity,block:blockText,quote}=notes[0]
  useLayoutEffect(()=>{
    const btn=trigger.current, block=host.previousElementSibling
    if(!btn||!block)return
    const container=host.closest('.lr-article')
    const scroller=host.closest('.lr-readerMain,.lr-splitReader,.demoMain article')??container
    const quoteRanges=missing?[]:excerptRanges(block as HTMLElement,blockText,quote)
    function rects(){
      return quoteRanges.flatMap(r=>Array.from(r.getClientRects?.()??[])).filter(r=>r.width>0&&r.height>0)
    }
    function hit(e:MouseEvent){
      if((e.target as Element)?.closest?.('a,button,input,textarea,select'))return -1
      return rects().findIndex(r=>e.clientX>=r.left && e.clientX<=r.right && e.clientY>=r.top-1 && e.clientY<=r.bottom+2)
    }
    let start:{x:number;y:number}|null=null
    function down(e:PointerEvent){
      start=e.button===0&&hit(e)>=0?{x:e.clientX,y:e.clientY}:null
    }
    function click(e:MouseEvent){
      const from=start
      start=null
      if(!from||e.button!==0||e.detail>1||e.shiftKey||e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented)return
      if(Math.hypot(e.clientX-from.x,e.clientY-from.y)>4||window.getSelection()?.isCollapsed===false)return
      const index=hit(e)
      if(index<0)return
      line.current=index
      if(open)close();else setOpen(true)
    }
    function hover(e:PointerEvent){
      const el=block as HTMLElement
      if(!e.buttons&&hit(e)>=0)el.dataset.lrOverNote=identity
      else if(el.dataset.lrOverNote===identity)delete el.dataset.lrOverNote
    }
    function leave(){
      const el=block as HTMLElement
      if(el.dataset.lrOverNote===identity)delete el.dataset.lrOverNote
      start=null
    }
    const source=block as HTMLElement
    source.addEventListener('pointerdown',down)
    source.addEventListener('pointermove',hover)
    source.addEventListener('pointerleave',leave)
    source.addEventListener('click',click)
    function position(){
      if(!btn||!block)return
      const origin=host.getBoundingClientRect()
      const list=rects()
      const first=list[0]
      const bound=scroller?.getBoundingClientRect()
      const left=Math.max(0,bound?.left??0)+8
      const right=Math.min(innerWidth,bound?.right||innerWidth)-8
      const fallback=missing||unanchored?origin:block.getBoundingClientRect()
      const end=first?Math.max(...list.filter(r=>Math.abs(r.top-first.top)<5).map(r=>r.right)):fallback.right
      btn.style.left=Math.min(right-14,end-3)-origin.left+'px'
      btn.style.top=(first?first.top-12:fallback.top)-origin.top+'px'
      const popup=panel.current
      if(!popup)return
      const target=list[line.current]??first??btn.getBoundingClientRect()
      const bottom=Math.min(innerHeight,bound?.bottom||innerHeight)-6
      const top=Math.max(0,bound?.top??0)+6
      if(target.height>0&&(target.bottom<top||target.top>bottom)){
        if(!popup.querySelector('[data-unsaved="yes"]'))setOpen(false)
        return
      }
      const above=target.top-top-14,below=bottom-target.bottom-9
      const useTop=above>=Math.min(170,popup.scrollHeight+2)||above>=below
      popup.style.width=Math.min(350,Math.max(120,right-left))+'px'
      popup.style.maxHeight=Math.max(85,Math.min(innerHeight*.58,useTop?above:below))+'px'
      const y=useTop?target.top-popup.offsetHeight-14:target.bottom+9
      popup.style.top=Math.max(top,Math.min(bottom-popup.offsetHeight,y))+'px'
      const x=(target.left+target.right-popup.offsetWidth)/2
      popup.style.left=Math.max(left,Math.min(x,right-popup.offsetWidth))+'px'
    }
    const popup=panel.current
    if(open&&popup?.showPopover)popup.showPopover()
    position()
    if(open)popup?.focus({preventScroll:true})
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(position)
    observer?.observe(block)
    if(container)observer?.observe(container)
    if(popup)observer?.observe(popup)
    function outside(e:Event){
      if(btn?.contains(e.target as Node)||popup?.contains(e.target as Node))return
      if(e instanceof MouseEvent && source.contains(e.target as Node) && hit(e)>=0)return
      close()
    }
    function key(e:KeyboardEvent){
      if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();close()}
    }
    window.addEventListener('resize',position)
    if(open){
      document.addEventListener('pointerdown',outside,true)
      document.addEventListener('focusin',outside,true)
      window.addEventListener('keydown',key,true)
      document.addEventListener('scroll',position,true)
    }
    return ()=>{
      source.removeEventListener('pointerdown',down)
      source.removeEventListener('pointermove',hover)
      source.removeEventListener('pointerleave',leave)
      source.removeEventListener('click',click)
      leave()
      observer?.disconnect()
      window.removeEventListener('resize',position)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      window.removeEventListener('keydown',key,true)
      document.removeEventListener('scroll',position,true)
    }
  },[open,host,missing,unanchored,identity,blockText,quote,close])
  return <>
    <button ref={trigger} type="button" className="lr-notePin" aria-expanded={open} aria-haspopup="dialog"
      title={'查看标注 · '+notes.length} aria-label={'查看标注 · '+(quote||notes[0]?.summary||notes[0]?.answer.slice(0,32)||'').slice(0,32)} onClick={()=>{line.current=0;if(open)close();else setOpen(true)}}>
      <svg viewBox="0 0 20 20" width="17" height="17" stroke="currentColor" strokeWidth="1.55" fill="none" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <path d="M5 3h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H9l-5 3v-3.2A3 3 0 0 1 2 12V6a3 3 0 0 1 3-3Z"/>
        <path d="M6 7h8M6 11h5"/>
      </svg>
    </button>
    {open&&<div ref={panel} className="lr-notePopup" onInput={()=>askDiscard(false)} role="dialog" tabIndex={-1} popover="manual" aria-label="助教标注">
      <div className="lr-popupTop"><strong>{missing?'原文有变 · 保留的标注':'助教标注'}{notes.length>1?' · '+notes.length:''}</strong>
      <button type="button" aria-label="关闭标注" onClick={()=>{close()}}><Icon name="close" size={17}/></button></div>
      {discard&&<div className="lr-noteDiscard">放弃未保存的修改？
        <button type="button" onClick={()=>{askDiscard(false);panel.current?.querySelector('textarea')?.focus()}}>继续编辑</button>
        <button type="button" className="lr-deleteNote" onClick={()=>{askDiscard(false);setOpen(false)}}>放弃</button>
      </div>}
      {notes.map(note=><NoteView missing={missing} cancel={()=>askDiscard(false)} key={note.id} note={note} edit={(n,f,v)=>{askDiscard(false);return edit(n,f,v)}} remove={()=>remove(note.id)}/>)}
    </div>}
  </>
}

function NoteView({note,remove,edit,cancel,missing}:{missing:boolean;cancel:()=>void;note:Note;remove:()=>boolean;edit:EditNote}){
  const [full,setFull]=useState(note.folded === true)
  useEffect(()=>{setFull(note.folded === true)},[note.folded])
  const [confirm,setConfirm]=useState(false)
  const [draft,setDraft]=useState<string|null>(null)
  const [error,setError]=useState('')
  const [saved,setSaved]=useState(false)
  const brief=!!note.summary&&!full
  const value=brief?note.summary!:(note.editedAnswer??note.answer)
  const changed=draft!==null&&draft!==value
  useEffect(()=>{
    if(!saved)return
    const timer=setTimeout(()=>setSaved(false),1800)
    return ()=>clearTimeout(timer)
  },[saved])
  function save(){
    if(!changed||!draft?.trim())return
    if(!edit(note,brief?'summary':'editedAnswer',draft)){
      setError('保存失败，内容已保留。请检查本地存储或重新打开标注。')
      return
    }
    setDraft(null);setSaved(true);setError('')
  }
  return <section className="lr-readingNote">
    {missing&&<div className="lr-noteTop"><span>{note.quote}</span></div>}
    {draft!==null?<div className="lr-noteEdit">
      <label>{brief?'编辑要点':'编辑全文'}<small>{brief?'仅修改要点':'支持 Markdown'}</small>
        <textarea rows={Math.max(3,Math.min(8,Math.ceil(draft.length/22)+1))}
          autoFocus value={draft} data-unsaved={changed?'yes':'no'} onChange={e=>setDraft(e.target.value)}
          onKeyDown={e=>{
            e.stopPropagation()
            if(!e.nativeEvent.isComposing && (e.metaKey||e.ctrlKey) && e.key==='Enter'){e.preventDefault();save()}
          }}/>
      </label>
      <div className="lr-noteBottom">
        <span>{draft.trim()?'':'内容不能为空'}</span>
        <button type="button" onClick={()=>{cancel();setDraft(null);setError('')}}>取消</button>
        <button type="button" className="lr-editCommit" disabled={!changed||!draft.trim()} onClick={save}>保存修改</button>
      </div>
    </div>:<>
      <div className="lr-noteAnswer lr-tutorMarkdown">
        {brief?<p className="lr-noteBrief">{value}</p>:<LessonMarkdown variant="tutor" markdown={value} idPrefix={'note-'+note.id}/>}
      </div>
      <div className="lr-noteBottom">
        {confirm?<><span>删除整条标注？</span>
          <button type="button" onClick={()=>{setConfirm(false);setError('')}}>取消</button>
          <button type="button" className="lr-deleteNote" onClick={()=>{if(!remove())setError('删除失败，标注仍然保留。')}}>确认删除</button></>:<>
          {note.summary&&<button type="button" className="lr-noteSwitch" aria-expanded={full} onClick={()=>setFull(!full)}>{full?'收起全文':'查看完整回答'}<Icon name={full?'expand':'chevron'} size={14}/></button>}
          <span role="status">{saved?'已保存 ✓':''}</span>
          <button type="button" className="lr-editNote" onClick={()=>{setSaved(false);setDraft(value)}}>编辑</button>
          <button type="button" onClick={()=>{setSaved(false);setConfirm(true)}}>删除</button>
        </>}
      </div>
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
