import type { PageProps } from 'hedhop'

export default function UnicodePage({ params }: PageProps) {
    return <main><h1>{`Unicode ${params.id ?? ''}`}</h1></main>
}

export const config = {
    meta: {
        title: 'Título 你好 🚀',
        description: 'Descripción ñ ✨',
    },
}
