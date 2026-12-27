import { parseArgs } from 'node:util'
import { settings } from '@travel/config'
import { importLegacyTrips } from '@travel/legacy'
import { Store } from '@travel/store'

const {
  values: { apply, user },
  positionals,
} = parseArgs({
  allowPositionals: true,
  options: {
    apply: { type: 'boolean', default: false },
    user: { type: 'string', default: 'default' },
  },
})
if (positionals.length !== 1 || !/^[a-zA-Z0-9_:@.-]{1,128}$/.test(user)) {
  console.error('用法 pnpm import:legacy /path/to/trips [--apply] [--user default]')
  process.exitCode = 1
} else {
  const config = settings()
  const store = apply ? await Store.open(config.database, config.base) : null
  try {
    const result = await importLegacyTrips(positionals[0], {
      dryRun: !apply,
      save: store ? (trip) => store.importTrip(user, trip) : undefined,
    })
    console.log(JSON.stringify(result, null, 2))
    if (result.failed > 0) process.exitCode = 1
  } finally {
    await store?.close()
  }
}
