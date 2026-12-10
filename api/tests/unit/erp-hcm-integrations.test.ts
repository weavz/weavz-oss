import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { acumatica } from '../../../packages/core/src/integrations/acumatica'
import { myob } from '../../../packages/core/src/integrations/myob'
import { sageAccounting } from '../../../packages/core/src/integrations/sage-accounting'
import { sageIntacct } from '../../../packages/core/src/integrations/sage-intacct'
import { sapSuccessFactors } from '../../../packages/core/src/integrations/sap-successfactors'

const pieces = {
  'sage-accounting': sageAccounting,
  'sage-intacct': sageIntacct,
  acumatica,
  myob,
  'sap-successfactors': sapSuccessFactors,
}

function source(slug: string): string {
  return readFileSync(new URL(`../../../packages/core/src/integrations/${slug}/index.ts`, import.meta.url), 'utf8')
}

function action(slug: keyof typeof pieces, actionName: string) {
  return pieces[slug].metadata().actions[actionName]
}

describe('Wave 7 Lane 09 ERP/HCM integrations', () => {
  it('exposes useful finance and HR action surfaces', () => {
    expect(Object.keys(sageAccounting.metadata().actions)).toEqual(expect.arrayContaining([
      'list_contacts',
      'create_contact',
      'list_sales_invoices',
      'create_sales_invoice',
      'list_purchase_invoices',
      'get_purchase_invoice',
      'update_purchase_invoice',
      'list_contact_payments',
      'list_ledger_accounts',
    ]))
    expect(Object.keys(sageIntacct.metadata().actions)).toEqual(expect.arrayContaining([
      'list_customers',
      'list_vendors',
      'list_invoices',
      'list_bills',
      'list_accounts',
      'list_payments',
      'list_employees',
      'query_records',
      'create_record',
      'update_record',
    ]))
    expect(Object.keys(acumatica.metadata().actions)).toEqual(expect.arrayContaining([
      'list_customers',
      'list_vendors',
      'list_invoices',
      'list_bills',
      'list_payments',
      'list_accounts',
      'list_employees',
      'create_record',
      'update_record',
    ]))
    expect(Object.keys(myob.metadata().actions)).toEqual(expect.arrayContaining([
      'list_customers',
      'list_suppliers',
      'list_employees',
      'list_accounts',
      'list_invoices',
      'list_bills',
      'list_customer_payments',
      'create_record',
      'update_record',
    ]))
    expect(Object.keys(sapSuccessFactors.metadata().actions)).toEqual(expect.arrayContaining([
      'list_users',
      'get_user',
      'list_persons',
      'list_employments',
      'list_jobs',
      'list_time_off',
      'upsert_time_off',
      'upsert_record',
    ]))
  })

  it('does not add provider client credential props or Node-only APIs to runtime sources', () => {
    for (const slug of Object.keys(pieces)) {
      const text = source(slug)
      expect(text).not.toMatch(/\bclient_?id\b/i)
      expect(text).not.toMatch(/\bclient_?secret\b/i)
      expect(text).not.toMatch(/from ['"]node:/)
      expect(text).not.toMatch(/\bBuffer\b/)
      expect(text).not.toMatch(/\brequire\(/)
      expect(text).not.toMatch(/cdn\.activepieces\.com/)
    }
  })

  it('requires confirmation before financial and HR mutations', async () => {
    await expect(action('sage-accounting', 'create_sales_invoice').run({
      auth: { access_token: 'token' },
      propsValue: { invoiceFields: { contact_id: 'c1' }, confirmCreate: false },
    })).rejects.toThrow(/confirmation/)

    await expect(action('sage-intacct', 'create_record').run({
      auth: { access_token: 'token' },
      propsValue: { resource: 'customer', record: { name: 'Acme' }, confirmCreate: false },
    })).rejects.toThrow(/confirmation/)

    await expect(action('myob', 'create_record').run({
      auth: { access_token: 'token' },
      propsValue: { businessId: 'business-1', endpoint: 'customer', record: { CompanyName: 'Acme' }, confirmCreate: false },
    })).rejects.toThrow(/confirmation/)

    await expect(action('sap-successfactors', 'upsert_time_off').run({
      auth: { props: { odataBaseUrl: 'https://api4.successfactors.com/odata/v2', accessToken: 'token' } },
      propsValue: { timeOffRecord: { userId: 'employee001' }, confirmUpsert: false },
    })).rejects.toThrow(/confirmation/)
  })

  it('rejects private or non-HTTPS tenant URLs before credentialed requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await expect(action('acumatica', 'list_customers').run({
      auth: {
        props: {
          instanceUrl: 'https://127.0.0.1',
          endpointName: 'Default',
          endpointVersion: '25.200.001',
          username: 'user',
          password: 'secret',
        },
      },
      propsValue: {},
    })).rejects.toThrow(/public host|private|local/)

    await expect(action('sap-successfactors', 'list_users').run({
      auth: { props: { odataBaseUrl: 'http://api4.successfactors.com/odata/v2', accessToken: 'token' } },
      propsValue: {},
    })).rejects.toThrow(/https/i)

    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
