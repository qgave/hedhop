import type { PageConfig } from 'hedhop'
import { Link } from 'hedhop'

export default function NotFoundPage() {
  return (
    <main className="page">
      <h1>404 - Not Found</h1>
      <p>That route does not exist.</p>
      <p>
        <Link href="/">Return home</Link>
      </p>
    </main>
  )
}

export const config: PageConfig = {
  meta: {
    title: '404 · Hedhop minimal example',
  },
}
