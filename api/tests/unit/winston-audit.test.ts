import { expect, it } from 'vitest'
import { winstonAi } from '../../../packages/core/src/integrations/winston-ai'
it('discloses returned input text and provider credit basis', () => {
 expect(winstonAi.getAction('detect_ai_text')!.description).toContain('analyzed sentences')
 expect(winstonAi.getAction('check_plagiarism')!.description).toContain('original text')
 expect(winstonAi.getAction('fact_check')!.description).toContain('original text')
 expect(winstonAi.getAction('fact_check')!.description).toContain('two provider credits per word')
 expect(winstonAi.getAction('compare_texts')!.description).toContain('half the total word count')
})
