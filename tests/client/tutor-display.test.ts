import { expect, it } from 'vitest'
import { splitTutorPrompt } from '@/client/lib/tutor'
import { TUTOR_MARKER } from '@/shared/constants'

it('keeps paragraphs and hides tutor prompt framing', () => {
  const question = 'mean 是什么？\n\n能举个例子吗？'
  const prompt = TUTOR_MARKER + '\n【第 1 课】\n【补充的局部上下文（仅相关资料，可裁剪）】\n资料\n\n【本次问题】\n' + question
  expect(splitTutorPrompt(prompt).question).toBe(question)
})
