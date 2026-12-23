const tag='【LR_NOTE_V1】'

// A single trailing metadata line. Never interpret an in-body example as a note.
export function splitNote(text:string) {
  const at=text.lastIndexOf('\n'+tag)
  if(at<1)return {text}
  const value=text.slice(at+1+tag.length).trim()
  if(value.includes('\n'))return {text}
  return {text:text.slice(0,at).trimEnd(),summary:value && value.length<=160 && !/[<>]/.test(value)?value:undefined}
}

export function streamingBody(text:string) {
  const at=text.lastIndexOf('\n')
  if(at<1)return text
  const tail=text.slice(at+1)
  return tail && (tag.startsWith(tail)||tail.startsWith(tag))?text.slice(0,at):text
}

// Offline fallback for historic messages. Do not cut a sentence in half.
export function extractNote(text:string) {
  const body=text.replace(/^```[^]*?^```[^\n]*|^~~~[^]*?^~~~[^\n]*|\$\$[^]*?\$\$/gm,'')
  const candidates=body.split(/(?<=[。！？])|\n+/).map(v=>v.trim().replace(/^[-*>#\s]+/,'').replace(/\*\*/g,'').trim())
  const useful=candidates.filter(v=>v.length>=5 && v.length<=140 && !/^(例如|比如|举个|假设|想象|我们先|接下来|你可以|举例)|[？?：:]$/.test(v))
  return useful.find(v=>/关键|因此|本质|核心|所以|意味着|就是|表示|负责|必须/.test(v))??useful[0]??''
}
