import {expect,it} from 'vitest'
import {lineBands} from '@/client/lib/inline-selection'
it('unifies mixed CJK and monospace metrics and leaves the wrapped tail unpainted',()=>{
  expect(lineBands([
    {left:0,right:135,top:4,bottom:24},{left:139,right:405,top:7,bottom:22},
    {left:409,right:623,top:4,bottom:24},{left:0,right:210,top:35,bottom:50},
    {left:214,right:258,top:32,bottom:52},
  ],28,20)).toEqual([{left:0,width:623,top:4,height:20},{left:0,width:258,top:32,height:20}])
})
it('keeps fractional offsets of a partially selected path',()=>{
  expect(lineBands([{left:33.5,right:122.25,top:7,bottom:23}],30,20)).toEqual([{left:33.5,width:88.75,top:5,height:20}])
})
it('ignores empty ranges',()=>expect(lineBands([],30,20)).toEqual([]))
