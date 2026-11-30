import Model from '@db/model'

import { FilterLogFn, filterRecordsByMarket } from '@/worker/lib/filterRecordsByMarket'

export const insertRecords = (records, Model: Model, onLog?: FilterLogFn) => {
  for (const record of filterRecordsByMarket(records, onLog)) {
    Model.insertMany([record])
  }
  records.length = 0
}
