import type { TravelClient } from '@travel/sdk'
import { TravelPage } from '@travel/travel-ui'
import '@travel/travel-ui/styles.css'
import type { Config } from './client'
import { Brand, Notice, Spinner, Unavailable } from './primitives'
import { TripHeading, Waiting } from './TripHeading'
import { useTrip } from './useTrip'
import './workspace.css'

export default function Workspace({ id, api }: { id: string; api: TravelClient; config: Config }) {
  const { trip, failure, refresh } = useTrip(id, api)
  if (!trip) return failure
    ? <Unavailable reason={failure} retry={refresh} />
    : <main className="center-state" aria-busy="true"><Spinner /></main>
  return (
    <main className="workspace">
      <header className="workspace-nav"><Brand compact /><a href="/" className="button secondary">新建行程</a></header>
      {failure && <Notice>{failure}</Notice>}
      <section className="document">
        {trip.page
          ? <article><TripHeading page={trip.page} demo={trip.demo} /><TravelPage page={trip.page} /></article>
          : <Waiting task={trip.task} />}
      </section>
    </main>
  )
}
