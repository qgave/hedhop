import { createElement } from 'react'

export default function PlainTsPage() {
    return createElement('main', null, createElement('h1', null, 'Plain TS page'))
}

export const config = { meta: { title: 'Plain TS page' } }
