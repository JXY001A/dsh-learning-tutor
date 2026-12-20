import { expect, it } from 'vitest'
import {splitNote,extractNote,streamingBody} from '@/client/lib/note-summary'
it('separates a one-line note without cutting the answer',()=>{
 expect(splitNote('解释内容。\n\n【LR_NOTE_V1】一条结论')).toEqual({text:'解释内容。',summary:'一条结论'})
})
it('keeps old messages and avoids showing partial metadata',()=>{
 expect(splitNote('旧回答')).toEqual({text:'旧回答'})
 expect(streamingBody('旧回答\n【LR_NO')).toBe('旧回答')
 expect(streamingBody('旧回答\n第二段')).toBe('旧回答\n第二段')
})
it('selects an intact key sentence from a prior answer',()=>{
 expect(extractNote('例如 2 与 4。**mean 就是求平均值。**')).toBe('mean 就是求平均值。')
})
