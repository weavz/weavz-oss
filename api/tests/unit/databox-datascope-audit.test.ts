import { expect, it } from 'vitest'
import { databox } from '../../../packages/core/src/integrations/databox'
import { datascope } from '../../../packages/core/src/integrations/datascope'
it('discloses provider retry and duplicate-name behavior',()=>{expect(databox.getAction('ingest_records')!.description).toContain('24 hours');const status=datascope.getAction('change_answer_status')!;expect(status.description).toContain('most recent form');expect(status.description).toContain('webhooks and push notifications')})
